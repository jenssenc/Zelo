/** 可恢复开通：原邮件凭证→验证→同事务Tenant/User/原订阅/首次管理角色。
 * 邮件在事务外只派一次；unknown保留原记录，返回结果不签发会话或泄露密码。 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CommerceChangePreview, CommerceOnboardingNotCreated, CommerceOnboardingResult, StartCommerceOnboardingRequest } from "@rental-os/platform-contracts/commerce";
import { hashPassword } from "../../common/password";
import { normalizeEmail, SmtpDeliveryUnknownError, runSmtp, type SmtpConnection, type SmtpMessage } from "../integrations/smtp-transport";
import { PlatformManagementRepository } from "../platform/platform-management.repository";
import { readPlatformSecurityBaseline } from "../platform/platform-security-baseline";
import type { SubscriptionService } from "../subscription/subscription.service";
import { consumeRateLimitBucket, hashRateLimitScope } from "../public-rate-limit/postgres-rate-limit";
import { PLATFORM_API_RATE_LIMIT_TABLE, type SqlRateLimitStore } from "../public-rate-limit/rate-limit.store";
import { CommerceConfigService } from "./commerce-config.service";
import { commerceOperationKey } from "./commerce-policy";
import { readCommercePlan, type CommerceDatabase, type CommerceSql, type StoredCommerceOnboarding } from "./commerce-store";
import { commerceUnknown } from "./commerce-access";
import type { CommerceEvents } from "./commerce-events";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const validSecret = (value: string) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
function proof(value: string, expected: string) {
  if (!validSecret(value) || !/^[a-f0-9]{64}$/u.test(expected) || !timingSafeEqual(Buffer.from(hash(value), "hex"), Buffer.from(expected, "hex")))
    throw new NotFoundException("原开通记录不可用，请使用原浏览器中的恢复凭证");
}
type SendMail = (connection: SmtpConnection, message: SmtpMessage) => Promise<{ messageId?: string }>;

export class CommerceOnboardingService {
  private readonly accounts: PlatformManagementRepository;
  constructor(private readonly database: CommerceDatabase & SqlRateLimitStore, private readonly configs: CommerceConfigService,
    private readonly subscriptions: SubscriptionService, private readonly send: SendMail = runSmtp, private readonly events?: CommerceEvents) {
    this.accounts = new PlatformManagementRepository(database);
  }

  async rate(ip: string, operation: "start" | "verify" | "read" | "finish") {
    const count = await consumeRateLimitBucket(this.database, { code: `commerce_onboarding_${operation}`, windowSeconds: 600 },
      hashRateLimitScope(ip), Date.now(), undefined, PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > (operation === "start" ? 5 : 30)) throw new HttpException("开通请求过于频繁，请保留原操作稍后核对", 429);
  }

  private async original(tx: Pick<CommerceSql, "$queryRaw">, key: string) {
    const rows = await tx.$queryRaw<StoredCommerceOnboarding[]>`SELECT * FROM commerce_onboardings WHERE "operationKey" = ${key}`;
    return rows[0] ?? null;
  }
  private view(row: StoredCommerceOnboarding): CommerceOnboardingResult {
    const expired = row.state !== "completed" && row.expiresAt <= new Date();
    return { id: row.id, status: expired ? "expired" : row.state, delivery: row.delivery,
      tenantCode: row.state === "completed" ? row.tenantCode : null,
      nextAction: row.state === "completed" ? "login" : expired ? "contact_operator" : row.state === "verified" ? "finish_original" : "verify_email" };
  }

  async read(key: string, recoverySecret: string) {
    commerceOperationKey(key);
    return this.database.$transaction(async tx => {
      const row = await this.original(tx, key);
      if (!row) throw new NotFoundException("尚未读到原开通结果，不能由此认定从未提交");
      proof(recoverySecret, row.recoveryHash);
      return this.view(row);
    });
  }

  async availability() {
    return this.database.$transaction(async tx => {
      const config = await this.configs.active(tx);
      const security = await readPlatformSecurityBaseline(tx), minPasswordLength = Math.max(8, security.passwordPolicy.minLength);
      const enabled = this.configs.deployment.allowSelfService && !!config?.selfService;
      if (!enabled) return { enabled: false, plans: [], minPasswordLength };
      const plans = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_plan_versions WHERE "retiredAt" IS NULL ORDER BY "planCode", "version" DESC LIMIT 100`;
      return { enabled: true, plans: await Promise.all(plans.map(row => readCommercePlan(tx, row.id))), minPasswordLength };
    });
  }

  async start(input: StartCommerceOnboardingRequest): Promise<CommerceOnboardingResult> {
    commerceOperationKey(input.operationKey);
    if (!validSecret(input.recoverySecret)) throw new BadRequestException("需要客户端生成的32字节随机恢复凭证");
    const email = normalizeEmail(input.email), tenantCode = input.tenantCode.trim().toLowerCase();
    const emailAttempts = await consumeRateLimitBucket(this.database, { code: "commerce_onboarding_email", windowSeconds: 3600 },
      hashRateLimitScope(email), Date.now(), undefined, PLATFORM_API_RATE_LIMIT_TABLE);
    if (emailAttempts > 5) throw new HttpException("该邮箱申请过于频繁，请使用原申请核对", 429);
    const clean = { email, tenantCode, tenantName: input.tenantName.trim(), displayName: input.displayName.trim(), planVersionId: input.planVersionId };
    const fingerprint = requestFingerprint(clean), token = randomBytes(32).toString("base64url"), id = randomUUID();
    const prepared = await this.database.$transaction(async tx => {
      // 平台保留Tenant父锁同时串行经营配置发布与自助入口关闭。
      const parent = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Tenant" WHERE "code" = 'platform' FOR UPDATE`;
      if (parent.length !== 1) throw new ServiceUnavailableException("原平台主体不可用，申请未取得确定结果");
      const prior = await this.original(tx, input.operationKey);
      if (prior) {
        proof(input.recoverySecret, prior.recoveryHash);
        if (prior.requestHash !== fingerprint) throw new ConflictException("原开通操作键不能用于另一份申请");
        return { row: prior, created: false };
      }
      // 只有取得与start/finish相同的父锁并确认原键不存在，才可证明本次写前拒绝。
      // 先正常结束这个无申请写入的事务，再交付纠错信号；事务异常不转换成未创建。
      const reject = (status: 400 | 403 | 409, message: string) => ({ rejection: { status, message } });
      // 与原租户登录入口的32位上限一致，不能建立无法按原登录别名定位的自助账号。
      if (!/^[a-z][a-z0-9-]{2,31}$/u.test(tenantCode) || tenantCode === "platform")
        return reject(400, "租户编码须为3–32位小写字母、数字或连字符，不能使用保留编码");
      if (![input.tenantName, input.displayName].every(value => typeof value === "string" && value.trim() && !/[\r\n\0]/u.test(value))
        || input.tenantName.length > 120 || input.displayName.length > 100) return reject(400, "租户名称或姓名无效");
      const config = await this.configs.active(tx), plan = await readCommercePlan(tx, clean.planVersionId);
      if (!this.configs.deployment.allowSelfService || !config?.selfService) return reject(403, "本部署未开放自助开通，请联系经营者");
      if (!plan || plan.retiredAt || plan.policy.trialDays <= 0) return reject(409, "所选目录没有开放试用，请选择当前目录或联系经营者办理");
      if (!this.configs.runtime(config).mail) throw new ServiceUnavailableException("经营者邮件未配置");
      if (await tx.tenant.findUnique({ where: { code: tenantCode } })) return reject(409, "该租户编码已被使用，请修改编码或登录原租户");
      const reserved = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_onboardings
        WHERE "tenantCode" = ${tenantCode} AND "state" <> 'completed' AND "expiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') LIMIT 1`;
      if (reserved.length) return reject(409, "该租户编码已有有效原申请，请修改编码或恢复原申请；到期前不重复占用");
      await tx.$executeRaw`INSERT INTO commerce_onboardings ("id", "operationKey", "requestHash", "recoveryHash", "tokenHash", "verificationCiphertext", "email",
        "tenantCode", "tenantName", "displayName", "planVersionId", "configId", "state", "delivery", "expiresAt", "createdAt")
        VALUES (${id}, ${input.operationKey}, ${fingerprint}, ${hash(input.recoverySecret)}, ${hash(token)}, ${this.configs.sealVerification(token)}, ${email}, ${tenantCode},
        ${clean.tenantName}, ${clean.displayName}, ${plan.id}, ${config.id}, 'awaiting_email', 'queued', ${new Date(Date.now() + 24 * 3600000)}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
      return { row: (await this.original(tx, input.operationKey))!, created: true };
    }, { isolationLevel: "Serializable" });
    if ("rejection" in prepared) throw new HttpException({ code: "commerce_onboarding_not_created", operationKey: input.operationKey,
      message: prepared.rejection.message } satisfies CommerceOnboardingNotCreated, prepared.rejection.status);
    if (!prepared.created) return this.view(prepared.row);
    return this.dispatchOriginal(input.operationKey, input.recoverySecret);
  }

  /** 已保存而尚未派发的原邮件可明确继续；unknown/sent绝不因恢复而重新发送。 */
  async dispatchOriginal(operationKey: string, recoverySecret: string) {
    commerceOperationKey(operationKey);
    let claimed = false;
    try {
    // 提交不明时本次执行不会到这里；queued保持可核对，绝不在重试start时派第二封。
    const prepared = await this.database.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "code" = 'platform' FOR UPDATE`;
      const row = await this.original(tx, operationKey);
      if (!row) throw new NotFoundException("尚未读到原申请");
      proof(recoverySecret, row.recoveryHash);
      const current = await this.configs.active(tx);
      if (!this.configs.deployment.allowSelfService || !current?.selfService || current.id !== row.configId)
        throw new ConflictException("经营配置已关闭或变化，邮件未派发，请核对原申请");
      if (!row.verificationCiphertext) throw new ConflictException("原验证凭证已释放，不能重建令牌");
      const token = this.configs.openVerification(row.verificationCiphertext);
      proof(token, row.tokenHash);
      claimed = true;
      const changed = await tx.$executeRaw`UPDATE commerce_onboardings SET "delivery" = 'unknown'
        WHERE "id" = ${row.id} AND "delivery" = 'queued' AND "state" = 'awaiting_email' AND "expiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')`;
      if (changed !== 1) throw new ConflictException("原邮件状态已变化，不能重派");
      return { runtime: this.configs.runtime(current), row, token };
    });
    const { runtime, row, token } = prepared, id = row.id;
    const url = new URL("/onboarding", runtime.publicBaseUrl); url.hash = `verify=${token}`;
    let delivery: "sent" | "unknown" | "failed" = "unknown";
    try {
      if (!runtime.mail) throw new ServiceUnavailableException("经营邮件配置不可用");
      await this.send(runtime.mail, { to: row.email, subject: "验证邮箱并完成 Zelo 租户开通",
        text: `请在24小时内打开以下链接验证邮箱：\n${url.toString()}\n验证本身不会登录或开通任何业务Core。若非本人申请，请忽略。`,
        messageId: `${id}@${runtime.mail.fromEmail.split("@")[1]}` });
      delivery = "sent";
    } catch (error) { delivery = error instanceof SmtpDeliveryUnknownError ? "unknown" : "failed"; }
    try {
      await this.database.$transaction(tx => Promise.resolve(tx.$executeRaw`UPDATE commerce_onboardings SET "delivery" = ${delivery} WHERE "id" = ${id} AND "delivery" = 'unknown'`));
    } catch { throw commerceUnknown(); }
    return await this.read(operationKey, recoverySecret);
    } catch (error) { if (claimed) throw commerceUnknown(); throw error; }
  }

  async verify(token: string) {
    if (!validSecret(token)) throw new NotFoundException("验证凭证无效");
    return this.database.$transaction(async tx => {
      const rows = await tx.$queryRaw<StoredCommerceOnboarding[]>`SELECT * FROM commerce_onboardings WHERE "tokenHash" = ${hash(token)} FOR UPDATE`;
      const row = rows[0];
      if (!row || row.state !== "completed" && row.expiresAt <= new Date()) throw new NotFoundException("验证凭证无效或已到期");
      if (row.state === "awaiting_email") await tx.$executeRaw`UPDATE commerce_onboardings SET "state" = 'verified', "verifiedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "id" = ${row.id} AND "state" = 'awaiting_email'`;
      return { verified: true, completed: row.state === "completed" };
    });
  }

  async finish(input: { operationKey: string; recoverySecret: string; verificationToken: string; password: string }): Promise<CommerceOnboardingResult> {
    commerceOperationKey(input.operationKey);
    const prior = await this.read(input.operationKey, input.recoverySecret);
    if (prior.status === "completed") return prior;
    const checkPassword = (min: number) => {
      if (typeof input.password !== "string" || input.password.length < min || input.password.length > 128
        || !/[A-Za-z]/u.test(input.password) || !/\d/u.test(input.password) || !/[^A-Za-z0-9]/u.test(input.password))
        throw new BadRequestException(`密码须为${min}–128位并包含字母、数字及特殊字符`);
    };
    checkPassword(Math.max(8, (await readPlatformSecurityBaseline(this.database)).passwordPolicy.minLength));
    const passwordHash = hashPassword(input.password);
    let wrote = false;
    try {
      return await this.database.$transaction(async tx => {
        const parent = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Tenant" WHERE "code" = 'platform' FOR UPDATE`;
        if (parent.length !== 1) throw new ServiceUnavailableException("原平台主体不可用，开通未取得确定结果");
        const row = (await tx.$queryRaw<StoredCommerceOnboarding[]>`SELECT * FROM commerce_onboardings WHERE "operationKey" = ${input.operationKey} FOR UPDATE`)[0];
        if (!row) throw new NotFoundException("原申请不存在");
        proof(input.recoverySecret, row.recoveryHash);
        // 申请者持有恢复凭证不等于控制邮箱；最终设密仍须提交只发往邮箱的原凭证。
        proof(input.verificationToken, row.tokenHash);
        if (row.state === "completed") return this.view(row);
        const config = await this.configs.active(tx), plan = await readCommercePlan(tx, row.planVersionId);
        if (!this.configs.deployment.allowSelfService || !config?.selfService) throw new ForbiddenException("自助开通已关闭，原申请保留供核对");
        if (row.state !== "verified" || !row.verifiedAt || row.expiresAt <= new Date()) throw new ConflictException("请先完成原邮箱验证，过期申请须经营者核对");
        if (!plan || plan.retiredAt || plan.policy.trialDays <= 0) throw new ConflictException("原目录已停止新开通，请经营者核对，不能自动更换套餐");
        // 安全基线保存也持有platform父锁。锁外散列不证明取得锁后仍符合当前政策，
        // 必须在任何账号写入前沿原Native重读；拒绝仍保留已验证申请供原键继续。
        checkPassword(Math.max(8, (await readPlatformSecurityBaseline(tx)).passwordPolicy.minLength));
        // 原公共建租户权威只在已验证邮箱与原申请绑定后进入；临时密码不离开本方法。
        wrote = true;
        const created = await this.accounts.createTenant(tx, { tenantCode: row.tenantCode, tenantName: row.tenantName,
          adminAccount: row.email, adminDisplayName: row.displayName });
        await tx.user.update({ where: { id: created.adminId }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() } });
        const at = new Date(), end = new Date(at.getTime() + plan.policy.trialDays * 86400000);
        const quote: CommerceChangePreview = { kind: "purchase", sourcePlanVersionId: null, targetPlanVersionId: plan.id,
          expectedRevision: 0, effectiveAt: at.toISOString(), periodStart: at.toISOString(), periodEnd: end.toISOString(), billingAnchor: at.toISOString(),
          price: { currency: "USD", minorUnit: 2, amountMinor: "0" }, taxInclusive: plan.policy.taxInclusive,
          quotedAt: at.toISOString(), expiresAt: end.toISOString(), overLimit: [], pendingItems: [], digest: "" };
        quote.digest = requestFingerprint({ ...quote, digest: undefined });
        const subscriptionEventId = await this.subscriptions.applyCommerceInTransaction(tx, created.tenantId, { quote, plan, originalId: row.id, operator: created.adminId, trial: true });
        await tx.$executeRaw`UPDATE commerce_onboardings SET "state" = 'completed', "verificationCiphertext" = NULL, "tenantId" = ${created.tenantId}, "userId" = ${created.adminId}, "completedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "id" = ${row.id} AND "state" = 'verified'`;
        await tx.operationLog.create({ data: { tenantId: created.tenantId, userId: created.adminId, action: "commerce.onboarding.completed",
          detail: { originalId: row.id, planVersionId: plan.id, emailVerified: true } } });
        await this.events?.append(tx, created.tenantId, "commerce.subscription.changed", subscriptionEventId);
        await this.events?.append(tx, created.tenantId, "commerce.onboarding.completed", row.id);
        return this.view((await this.original(tx, row.operationKey))!);
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      if (wrote && !(error instanceof BadRequestException || error instanceof ConflictException || error instanceof ForbiddenException || error instanceof NotFoundException)) throw commerceUnknown();
      throw error;
    }
  }
}
