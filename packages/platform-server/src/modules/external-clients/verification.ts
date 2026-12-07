/** 目的化手机号证明：先提交唯一发送占用再外发；错误次数先提交再报错，unknown不重发。 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { randomInt, randomUUID } from "node:crypto";
import type { ClientVerificationPurpose, ClientVerificationRequest, ClientVerificationSummary, ClientVerificationProof,
  ExternalClientPolicySummary } from "@rental-os/platform-contracts/external-client";
import type { VerificationSmsResult } from "../../common/notification-delivery";
import { NotificationDeliveryUnknownError } from "../../common/notification-delivery";
import { consumeRateLimitBucket, clientAddress } from "../public-rate-limit/mysql-rate-limit";
import { PLATFORM_API_RATE_LIMIT_TABLE } from "../public-rate-limit/rate-limit.store";
import { clientHmac, equalClientHash, normalizeClientPhone, lockClientTenant, readClientPolicy, readExternalAccount,
  activeAccount, type ExternalClientDatabase, type ExternalClientTransaction } from "./store";

export interface VerifiedExternalActor { readonly tenantId: string; readonly userId: string;
  readonly sessionId: string; readonly accessExpiresAt: number }
export interface PublicGrantRow {
  id: string; tenantId: string; coreId: string; purpose: string; objectType: string; objectId: string;
  batchId: string; version: string; phone: string; expiresAt: Date; revokedAt: Date | null;
  consumedAt: Date | null; operationId: string | null; verifiedAt: Date | null;
}
export interface VerificationHost<Tx extends ExternalClientTransaction> {
  readonly database: ExternalClientDatabase<Tx>;
  readonly secret: string;
  readonly sms: { hasEnabledProvider(tenantId: string): Promise<boolean>;
    sendVerificationSms(tenantId: string, phone: string, code: string, idempotencyKey: string): Promise<VerificationSmsResult> };
  /** 原Core需核当前对象、批次、指定收件人/司机和版本；缺参加者拒绝。 */
  readonly checkGrant?: (tx: Tx, grant: PublicGrantRow, purpose: "business" | "original_receipt") => Promise<void>;
}
export interface ChallengeRow {
  id: string; tenantId: string; inputHash: string; purpose: ClientVerificationPurpose; phone: string;
  subjectId: string | null; credentialVersion: number | null; bindingHash: string; codeHash: string;
  attempts: number; delivery: ClientVerificationSummary["delivery"]; expiresAt: Date; createdAt: Date;
  proofHash: string | null; proofExpiresAt: Date | null; consumedAt: Date | null; operationId: string | null;
  provider?: string | null; externalRequestId?: string | null;
}
export async function lockExternalActor<Tx extends ExternalClientTransaction>(tx: Tx, actor: VerifiedExternalActor, tenantId: string) {
  if (actor.tenantId !== tenantId || !actor.sessionId.startsWith("zc1.") || actor.accessExpiresAt <= Date.now() / 1000)
    throw new UnauthorizedException("客户会话不可用");
  const account = await readExternalAccount(tx, tenantId, { userId: actor.userId });
  if (!account || !activeAccount(account)) throw new ForbiddenException("客户账号已不可用");
  const sessions = await tx.$queryRaw<Array<{ expiresAt: Date; revokedAt: Date | null }>>`
    SELECT expiresAt,revokedAt FROM auth_sessions WHERE id=${actor.sessionId} AND userId=${actor.userId}
    AND audience='client' AND currentWorkspaceId IS NULL FOR UPDATE`;
  if (sessions.length !== 1 || sessions[0].revokedAt || sessions[0].expiresAt <= new Date()
    || actor.accessExpiresAt <= Date.now() / 1000) throw new UnauthorizedException("客户会话已经失效");
  return account;
}
const challengeSummary = (row: ChallengeRow): ClientVerificationSummary => ({ challengeId: row.id, purpose: row.purpose,
  delivery: row.delivery === "sending" && row.createdAt.getTime() + 30_000 < Date.now() ? "unknown" : row.delivery,
  expiresAt: row.expiresAt.toISOString(), consumed: row.consumedAt !== null,
  retryAfterSeconds: Math.max(0, Math.ceil((row.createdAt.getTime() + 60_000 - Date.now()) / 1000)) });

export class ClientVerificationService<Tx extends ExternalClientTransaction = ExternalClientTransaction> {
  constructor(readonly host: VerificationHost<Tx>) {
    if (Buffer.byteLength(host.secret, "utf8") < 32) throw new Error("外部客户认证需要至少32字节的原认证密钥");
  }
  hash(kind: string, value: unknown) { return clientHmac(this.host.secret, kind, value); }
  private async limitRead(tenantId: string, address: Parameters<typeof clientAddress>[0]) {
    const count = await consumeRateLimitBucket(this.host.database, { code: "external_client_verification_read", windowSeconds: 60 },
      this.hash("verification-read-rate", [tenantId, clientAddress(address)]), Date.now(), tx => lockClientTenant(tx, tenantId), PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > 120) throw new HttpException("验证码请求核对过于频繁", 429);
  }
  async limitRecovery(tenantId: string, address: Parameters<typeof clientAddress>[0], writing = false) {
    const count = await consumeRateLimitBucket(this.host.database, { code: `external_client_recovery_${writing ? "cancel" : "read"}`, windowSeconds: 60 },
      this.hash("recovery-rate", [tenantId, clientAddress(address)]), Date.now(), tx => lockClientTenant(tx, tenantId), PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > (writing ? 20 : 120)) throw new HttpException("原办理结果核对过于频繁", 429);
  }
  async limitCredentialSubmission(tenantId: string, address: Parameters<typeof clientAddress>[0]) {
    const count = await consumeRateLimitBucket(this.host.database, { code: "external_client_credential_submit", windowSeconds: 60 },
      this.hash("credential-submit-rate", [tenantId, clientAddress(address)]), Date.now(), tx => lockClientTenant(tx, tenantId), PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > 20) throw new HttpException("客户账号办理过于频繁，请稍后核对原结果", 429);
  }
  private async reconcile(tx: Tx, row: ChallengeRow): Promise<ChallengeRow> {
    if (!["sending", "unknown"].includes(row.delivery)) return row;
    // 发送应答后的原SMS审计可恢复崩溃窗口；没有确定原回执继续unknown，不再调用发送。
    const logs = await tx.$queryRaw<Array<{ provider: string; status: string; responseJson: unknown }>>`
      SELECT provider,status,responseJson FROM ExternalAdapterLog WHERE tenantId=${row.tenantId}
        AND capability='sms' AND operation='send_verification_sms' AND createdAt>=${row.createdAt}
        AND JSON_UNQUOTE(JSON_EXTRACT(requestJson,'$.requestId'))=${`external-client:${row.id}`}
      ORDER BY createdAt,id LIMIT 2`;
    if (logs.length !== 1) return row;
    const log = logs[0], response = log.responseJson;
    if (log.status !== "success" || !["aliyun_sms", "tencent_sms"].includes(log.provider)
      || !response || typeof response !== "object" || Array.isArray(response)) return row;
    const reference = (response as Record<string, unknown>).externalRequestId;
    if (typeof reference !== "string" || !reference.trim() || reference.length > 191) return row;
    await tx.$executeRaw`UPDATE platform_client_challenges SET delivery='sent',provider=${log.provider},externalRequestId=${reference},updatedAt=NOW(3)
      WHERE tenantId=${row.tenantId} AND id=${row.id} AND delivery IN ('sending','unknown')`;
    return { ...row, delivery: "sent", provider: log.provider, externalRequestId: reference };
  }
  async grant(tx: Tx, tenantId: string, token: string, verified = false, purpose: "business" | "original_receipt" = "business"): Promise<PublicGrantRow> {
    const tokenHash = this.hash(verified ? "verified-grant" : "grant", token);
    const rows = verified ? await tx.$queryRaw<PublicGrantRow[]>`SELECT * FROM platform_public_action_grants
      WHERE tenantId=${tenantId} AND verifiedTokenHash=${tokenHash} FOR UPDATE`
      : await tx.$queryRaw<PublicGrantRow[]>`SELECT * FROM platform_public_action_grants
      WHERE tenantId=${tenantId} AND tokenHash=${tokenHash} FOR UPDATE`;
    if (rows.length !== 1 || verified && !rows[0].verifiedAt
      || purpose === "business" && (rows[0].revokedAt || rows[0].expiresAt <= new Date())) throw new ForbiddenException("办理凭证不可用或已到期");
    return rows[0];
  }
  private async binding(tx: Tx, tenantId: string, policy: ExternalClientPolicySummary,
    input: Pick<ClientVerificationRequest, "purpose" | "phone" | "grant" | "invitation">, actor?: VerifiedExternalActor) {
    if (!policy.enabled) throw new ForbiddenException("外部客户入口已关闭");
    const phone = normalizeClientPhone(input.phone);
    let subjectId: string | null = null, credentialVersion: number | null = null, grantId: string | null = null;
    if (input.purpose !== "public_action" && input.grant || input.purpose !== "register" && input.invitation)
      throw new BadRequestException("验证凭证与用途不匹配");
    if (input.purpose === "register") {
      if (input.invitation) {
        const account = await readExternalAccount(tx, tenantId, { phone });
        if (!account || account.state !== "pending" || !equalClientHash(this.hash("invitation", input.invitation), account.invitationHash)
          || !account.invitationExpiresAt || account.invitationExpiresAt <= new Date()) throw new ForbiddenException("客户开户邀请不可用");
        subjectId = account.userId; credentialVersion = account.tokenVersion;
      } else if (policy.registration === "disabled") throw new ForbiddenException("当前租户未开放自助注册");
    } else if (input.purpose === "change_phone" || input.purpose === "closure") {
      if (!actor) throw new UnauthorizedException("请先登录本人客户账号");
      const account = await lockExternalActor(tx, actor, tenantId);
      if (account.state !== "active") throw new ForbiddenException("当前账号不能变更凭据或再次申请注销");
      if (input.purpose === "closure" ? account.phone !== phone : account.phone === phone) throw new BadRequestException("手机号与本次办理用途不匹配");
      subjectId = account.userId; credentialVersion = account.tokenVersion;
    } else if (input.purpose === "public_action") {
      if (!input.grant || !this.host.checkGrant) throw new ForbiddenException("单次办理权威未配置");
      const grant = await this.grant(tx, tenantId, input.grant);
      if (grant.phone !== phone || grant.consumedAt) throw new ForbiddenException("号码或办理批次不匹配");
      await this.host.checkGrant(tx, grant, "business");
      grantId = grant.id;
    } else {
      if (input.purpose === "login" && !policy.smsLogin) throw new ForbiddenException("当前租户未启用短信登录");
      const account = await readExternalAccount(tx, tenantId, { phone });
      // 不存在、审核中或停用账号仍使用同样的发送/验证投影，避免验证码入口枚举账号。
      if (account) { subjectId = account.userId; credentialVersion = account.tokenVersion; }
    }
    return { phone, subjectId, credentialVersion,
      bindingHash: this.hash("binding", [tenantId, policy.revision, input.purpose, phone, subjectId, credentialVersion, grantId,
        input.invitation ? this.hash("invitation", input.invitation) : null]) };
  }
  async request(tenantId: string, input: ClientVerificationRequest,
    address: Parameters<typeof clientAddress>[0], actor?: VerifiedExternalActor): Promise<ClientVerificationSummary> {
    await this.limitRead(tenantId, address);
    const phone = normalizeClientPhone(input.phone), requestKeyHash = this.hash("challenge-key", [tenantId, input.requestKey]);
    const inputHash = this.hash("challenge-input", { ...input, phone });
    const original = await this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const rows = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges
        WHERE tenantId=${tenantId} AND requestKeyHash=${requestKeyHash} FOR UPDATE`;
      if (rows[0] && rows[0].delivery !== "cancelled" && !equalClientHash(inputHash, rows[0].inputHash)) throw new ConflictException("原请求键已用于另一验证目的");
      return rows[0] ? this.reconcile(tx, rows[0]) : undefined;
    }, { isolationLevel: "ReadCommitted" });
    if (original) return challengeSummary(original);
    if (!await this.host.sms.hasEnabledProvider(tenantId)) throw new ServiceUnavailableException("当前租户尚未配置可用的短信服务");
    const windows = [{ code: "external_client_sms_ip", seconds: 60, limit: 10, key: clientAddress(address) },
      { code: "external_client_sms_phone", seconds: 600, limit: 5, key: phone },
      { code: "external_client_sms_tenant", seconds: 60, limit: 200, key: "tenant" }];
    for (const window of windows) {
      const count = await consumeRateLimitBucket(this.host.database, { code: window.code, windowSeconds: window.seconds },
        this.hash("rate", [tenantId, window.key]), Date.now(), tx => lockClientTenant(tx, tenantId), PLATFORM_API_RATE_LIMIT_TABLE);
      if (count > window.limit) throw new HttpException("验证码请求过于频繁，请稍后再试", 429);
    }
    const id = randomUUID(), code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const row = await this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const existing = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges
        WHERE tenantId=${tenantId} AND requestKeyHash=${requestKeyHash} FOR UPDATE`;
      if (existing[0]) {
        if (existing[0].delivery !== "cancelled" && !equalClientHash(inputHash, existing[0].inputHash)) throw new ConflictException("原请求键不能改目的");
        return { row: await this.reconcile(tx, existing[0]), send: false };
      }
      const policy = await readClientPolicy(tx, tenantId), bound = await this.binding(tx, tenantId, policy, input, actor);
      const recent = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM platform_client_challenges
        WHERE tenantId=${tenantId} AND phone=${phone} AND createdAt>DATE_SUB(NOW(3),INTERVAL 60 SECOND) LIMIT 1 FOR UPDATE`;
      if (recent.length) throw new HttpException("同一手机号请间隔60秒再申请验证码", 429);
      const expiresAt = new Date(Date.now() + 5 * 60_000), codeHash = this.hash("code", [id, tenantId, bound.bindingHash, code]);
      await tx.$executeRaw`INSERT INTO platform_client_challenges
        (id,tenantId,requestKeyHash,inputHash,purpose,phone,subjectId,credentialVersion,bindingHash,codeHash,attempts,delivery,expiresAt,createdAt,updatedAt)
        VALUES (${id},${tenantId},${requestKeyHash},${inputHash},${input.purpose},${phone},${bound.subjectId},${bound.credentialVersion},
          ${bound.bindingHash},${codeHash},0,'sending',${expiresAt},NOW(3),NOW(3))`;
      return { row: { id, tenantId, inputHash, purpose: input.purpose, ...bound, codeHash, attempts: 0,
        delivery: "sending" as const, expiresAt, createdAt: new Date(), proofHash: null, proofExpiresAt: null,
        consumedAt: null, operationId: null }, send: true };
    }, { isolationLevel: "ReadCommitted" });
    if (!row.send) return challengeSummary(row.row);
    let delivery: ClientVerificationSummary["delivery"] = "unknown", provider: string | null = null, externalRequestId: string | null = null;
    try {
      const result = await this.host.sms.sendVerificationSms(tenantId, phone, code, `external-client:${id}`);
      if (!result.configured) delivery = "failed";
      else if (result.provider && result.externalRequestId) { delivery = "sent"; provider = result.provider; externalRequestId = result.externalRequestId; }
    } catch (error) {
      // Provider明确失败才记failed；进程失应答、日志异常或未知异常均不能证明没有外发。
      delivery = error instanceof ServiceUnavailableException && !(error instanceof NotificationDeliveryUnknownError) ? "failed" : "unknown";
    }
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      await tx.$executeRaw`UPDATE platform_client_challenges SET delivery=${delivery},provider=${provider},externalRequestId=${externalRequestId},updatedAt=NOW(3)
        WHERE tenantId=${tenantId} AND id=${id} AND delivery='sending'`;
      const current = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges WHERE tenantId=${tenantId} AND id=${id} FOR UPDATE`;
      if (current.length !== 1) throw new ServiceUnavailableException("原短信请求记录不可核定");
      return challengeSummary(current[0]);
    }, { isolationLevel: "ReadCommitted" });
  }
  async cancel(tenantId: string, originalRequestKey: string, purpose: ClientVerificationPurpose, address: Parameters<typeof clientAddress>[0]): Promise<ClientVerificationSummary> {
    const count = await consumeRateLimitBucket(this.host.database, { code: "external_client_cancel_verification", windowSeconds: 60 },
      this.hash("verify-cancel-rate", [tenantId, clientAddress(address)]), Date.now(), tx => lockClientTenant(tx, tenantId), PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > 20) throw new HttpException("验证码请求操作过于频繁", 429);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const keyHash = this.hash("challenge-key", [tenantId, originalRequestKey]);
      const rows = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges WHERE tenantId=${tenantId} AND requestKeyHash=${keyHash} FOR UPDATE`;
      if (rows[0]) {
        if (rows[0].purpose !== purpose) throw new ConflictException("原验证码用途不匹配");
        // 已消费的证明必须先核原办理结果；取消发送不能撤销已提交的业务。
        if (rows[0].consumedAt) return challengeSummary(rows[0]);
        await tx.$executeRaw`UPDATE platform_client_challenges SET delivery='cancelled',expiresAt=NOW(3),proofExpiresAt=NOW(3),updatedAt=NOW(3)
          WHERE tenantId=${tenantId} AND id=${rows[0].id} AND consumedAt IS NULL`;
        return challengeSummary({ ...rows[0], delivery: "cancelled", expiresAt: new Date() });
      }
      // 同一父锁内占住尚未到达的原键，阻止迟到请求外发；取消不证明短信供应商已撤回投递。
      const id = randomUUID(), cancelledHash = this.hash("challenge-cancelled", [tenantId, originalRequestKey, purpose]);
      await tx.$executeRaw`INSERT INTO platform_client_challenges
        (id,tenantId,requestKeyHash,inputHash,purpose,phone,bindingHash,codeHash,attempts,delivery,expiresAt,createdAt,updatedAt)
        VALUES (${id},${tenantId},${keyHash},${cancelledHash},${purpose},'',${cancelledHash},${cancelledHash},5,'cancelled',NOW(3),NOW(3),NOW(3))`;
      return { challengeId: id, purpose, delivery: "cancelled", expiresAt: new Date().toISOString(), retryAfterSeconds: 0, consumed: false };
    }, { isolationLevel: "ReadCommitted" });
  }
  async read(tenantId: string, id: string | undefined, originalRequestKey: string, address: Parameters<typeof clientAddress>[0]): Promise<ClientVerificationSummary> {
    await this.limitRead(tenantId, address);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const rows = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges WHERE tenantId=${tenantId}
        AND requestKeyHash=${this.hash("challenge-key", [tenantId, originalRequestKey])} FOR UPDATE`;
      if (rows.length !== 1) throw new ForbiddenException("原验证码请求不可用");
      if (id !== undefined && rows[0].id !== id) throw new ForbiddenException("原验证码请求定位不匹配");
      return challengeSummary(await this.reconcile(tx, rows[0]));
    }, { isolationLevel: "ReadCommitted" });
  }
  async verify(tenantId: string, id: string, code: string, address: Parameters<typeof clientAddress>[0]): Promise<ClientVerificationProof> {
    const count = await consumeRateLimitBucket(this.host.database, { code: "external_client_verify", windowSeconds: 60 },
      this.hash("verify-rate", [tenantId, clientAddress(address)]), Date.now(), tx => lockClientTenant(tx, tenantId), PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > 30) throw new HttpException("验证码核对过于频繁，请稍后再试", 429);
    const result = await this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const rows = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges WHERE tenantId=${tenantId} AND id=${id} FOR UPDATE`;
      const row = rows[0];
      if (rows.length !== 1 || row.expiresAt <= new Date() || row.consumedAt || row.attempts >= 5 || ["failed", "cancelled"].includes(row.delivery))
        return { error: true as const };
      const valid = equalClientHash(this.hash("code", [id, tenantId, row.bindingHash, code]), row.codeHash);
      if (!valid) {
        await tx.$executeRaw`UPDATE platform_client_challenges SET attempts=attempts+1,updatedAt=NOW(3) WHERE tenantId=${tenantId} AND id=${id}`;
        return { error: true as const };
      }
      const proof = this.hash("proof-value", [tenantId, id, row.codeHash]), proofHash = this.hash("proof", proof);
      const expiresAt = row.proofExpiresAt ?? new Date(Math.min(row.expiresAt.getTime(), Date.now() + 2 * 60_000));
      if (expiresAt <= new Date()) return { error: true as const };
      await tx.$executeRaw`UPDATE platform_client_challenges SET verifiedAt=COALESCE(verifiedAt,NOW(3)),proofHash=${proofHash},
        proofExpiresAt=${expiresAt},updatedAt=NOW(3) WHERE tenantId=${tenantId} AND id=${id}`;
      return { proof: { challengeId: id, proof, expiresAt: expiresAt.toISOString() } };
    }, { isolationLevel: "ReadCommitted" });
    if (result.error) throw new BadRequestException("验证码无效、已到期或尝试次数已用完");
    return result.proof!;
  }
  async usableProof(tx: Tx, tenantId: string, policy: ExternalClientPolicySummary,
    input: { challengeId: string; proof: string; phone: string; purpose: ClientVerificationPurpose; grant?: string; invitation?: string },
    actor?: VerifiedExternalActor): Promise<ChallengeRow> {
    const bound = await this.binding(tx, tenantId, policy, input, actor);
    const rows = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges WHERE tenantId=${tenantId} AND id=${input.challengeId} FOR UPDATE`;
    const row = rows[0];
    if (rows.length !== 1 || row.purpose !== input.purpose || row.phone !== bound.phone || row.expiresAt <= new Date()
      || !row.proofExpiresAt || row.proofExpiresAt <= new Date() || row.consumedAt || row.attempts >= 5
      || ["failed", "cancelled"].includes(row.delivery)
      || !equalClientHash(bound.bindingHash, row.bindingHash) || !equalClientHash(this.hash("proof", input.proof), row.proofHash))
      throw new ForbiddenException("手机号证明已失效或不属于本次目的");
    return row;
  }
  async consume(tx: Tx, tenantId: string, policy: ExternalClientPolicySummary,
    input: { challengeId: string; proof: string; phone: string; purpose: ClientVerificationPurpose; grant?: string; invitation?: string },
    operationId: string, actor?: VerifiedExternalActor): Promise<ChallengeRow> {
    const row = await this.usableProof(tx, tenantId, policy, input, actor);
    const changed = await tx.$executeRaw`UPDATE platform_client_challenges SET consumedAt=NOW(3),operationId=${operationId},updatedAt=NOW(3)
      WHERE tenantId=${tenantId} AND id=${row.id} AND consumedAt IS NULL AND proofExpiresAt>NOW(3)`;
    if (changed !== 1) throw new ConflictException("手机号证明已被消费");
    return row;
  }
  async assertOriginalProof(tx: Tx, tenantId: string, challengeId: string, proof: string, operationId: string): Promise<void> {
    const rows = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges WHERE tenantId=${tenantId} AND id=${challengeId} FOR UPDATE`;
    if (rows.length !== 1 || rows[0].operationId !== operationId || !rows[0].consumedAt
      || !equalClientHash(this.hash("proof", proof), rows[0].proofHash)) throw new ForbiddenException("原操作证明不匹配");
    // 过期只终止新消费，不把已消费的证明变成再次执行许可；这里只读原最小回执。
  }
  /** 原恢复证明只用于查询/关闭同一目的；过期不会抹掉未知提交，也不会恢复新消费权。 */
  async recoveryProof(tx: Tx, tenantId: string, challengeId: string, proof: string,
    purpose: ClientVerificationPurpose, operationId: string): Promise<ChallengeRow> {
    const rows = await tx.$queryRaw<ChallengeRow[]>`SELECT * FROM platform_client_challenges WHERE tenantId=${tenantId} AND id=${challengeId} FOR UPDATE`;
    const row = rows[0];
    if (rows.length !== 1 || row.purpose !== purpose || !equalClientHash(this.hash("proof", proof), row.proofHash)
      || row.consumedAt && row.operationId !== operationId) throw new ForbiddenException("原办理证明不属于本次目的或请求");
    return row;
  }
  /** 恢复不依赖已变化的客户政策；核短信原输入中的同一请求键和办理凭证，不能只比手机号。 */
  assertPublicActionRecoveryBinding(row: ChallengeRow, input: { grant: string; verificationRequestKey?: string }): void {
    if (!input.verificationRequestKey || row.purpose !== "public_action"
      || !equalClientHash(this.hash("challenge-input", { requestKey: input.verificationRequestKey,
        purpose: "public_action", phone: row.phone, grant: input.grant }), row.inputHash))
      throw new ForbiddenException("原短信请求不属于本次办理凭证");
  }
}
