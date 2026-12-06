/** 公开读取、准备、原事务执行与原收据分开；unknown不重新执行，不制造客户principal。 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, ServiceUnavailableException } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { CorePublicPortalSchema, PLATFORM_PUBLIC_CORE_PATH, type CorePublicPortalContribution, type CorePublicOperation,
  type CorePublicHandler, type CorePublicContext, type PublicOperationReference, type PublicOperationPreparation } from "@rental-os/core-contracts/public-portal";
import type { PublicActionVerificationRequest, PublicActionVerificationOriginal,
  PublicActionVerificationResult, PublicActionVerificationResponse } from "@rental-os/platform-contracts/external-client";
import { consumeRateLimitBucket, clientAddress } from "../public-rate-limit/mysql-rate-limit";
import { PLATFORM_API_RATE_LIMIT_TABLE } from "../public-rate-limit/rate-limit.store";
import { lockClientTenant, readClientPolicy, readClientOperation, saveClientOperation, normalizeClientPhone,
  equalClientHash, type ExternalClientDatabase, type ExternalClientTransaction } from "./store";
import { ClientVerificationService, type PublicGrantRow } from "./verification";
import { requestKey, secret } from "./contracts";
import { assertPublicJsonSchema, boundedPublicJson } from "./public-schema";

export interface TrustedPublicRequest { readonly headers: Record<string, string | string[] | undefined>;
  readonly ip?: string; readonly socket?: { remoteAddress?: string } }
export interface TrustedPublicSite { readonly id: string; readonly host: string; readonly tenantCode: string; readonly origin: string }
export interface PublicPortalHost<Tx extends ExternalClientTransaction> {
  readonly database: ExternalClientDatabase<Tx>;
  readonly verification: ClientVerificationService<Tx>;
  readonly sites: readonly TrustedPublicSite[];
  readonly cores: readonly CorePublicPortalContribution<Tx>[];
  requireCore(tx: Tx, tenantId: string, coreId: string, purpose: "business" | "original_receipt", startsNewBusiness: boolean): Promise<void>;
  checkGrant(tx: Tx, grant: PublicGrantRow, purpose: "business" | "original_receipt"): Promise<void>;
}
const operationId = z.string().min(1).max(128).regex(/^[a-z][a-z0-9.-]*$(?![\s\S])/);
export const publicPreparationRequest = z.object({ coreId: operationId, operationId, requestKey,
  input: z.unknown().refine(value => value !== undefined, "必须提供当前Core操作输入"), grant: secret.optional() }).strict();
export const publicPreparationStatus = publicPreparationRequest.pick({ coreId: true, operationId: true, requestKey: true });
export const publicPreparationResponse = z.object({ reference: z.object({ coreId: operationId, operationId, operationKey: z.string().length(64) }).strict(),
  receiptToken: secret, receiptOperations: z.array(operationId).max(200), state: z.enum(["prepared", "completed", "cancelled"]) }).strict();
const submission = publicPreparationRequest.omit({ coreId: true, operationId: true });
const receiptQuery = z.object({ reference: publicPreparationResponse.shape.reference, receiptToken: secret,
  input: z.unknown().optional(), grant: secret.optional() }).strict();
interface PublicRecord { readonly reference: PublicOperationReference; readonly siteId: string; readonly grantId?: string }
type Entry<Tx> = { coreId: string; operation: CorePublicOperation; handler: CorePublicHandler<Tx> };
const sameReference = (a: PublicOperationReference | undefined, b: PublicOperationReference) => a?.coreId === b.coreId
  && a.operationId === b.operationId && a.operationKey === b.operationKey;

/** HTTP运行与OpenAPI共用同一静态贡献检查，登记不构成租户/对象授权。 */
export function publicCoreEntries<Tx>(cores: readonly CorePublicPortalContribution<Tx>[]) {
  if (cores.length > 100 || new Set(cores.map(core => core.manifest.id)).size !== cores.length) throw new Error("公开Core目录重复或过大");
  const operations = new Map<string, Entry<Tx>>();
    for (const core of cores) {
      const declared = CorePublicPortalSchema.parse(core.declaration);
      if (declared.coreId === "operations" || declared.coreId !== core.manifest.id || declared.implementationVersion !== core.manifest.version
        || new Set(core.handlers.map(handler => handler.id)).size !== core.handlers.length) throw new Error("公开Core必须固定同一清单/版本");
      for (const operation of declared.operations) {
        const handler = core.handlers.find(value => value.id === operation.id), key = `${declared.coreId}:${operation.id}`;
        if (operations.has(key) || !handler || typeof handler.authorize !== "function"
          || typeof handler.input?.safeParse !== "function" || typeof handler.output?.safeParse !== "function"
          || ["submission", "verified_action"].includes(operation.purpose) && typeof handler.execute !== "function"
          || operation.purpose === "anonymous_read" && typeof handler.read !== "function"
          || operation.purpose === "original_receipt" && typeof handler.readReceipt !== "function") throw new Error("公开Core接点不完整或重复");
        assertPublicJsonSchema(handler.input, "公开输入"); assertPublicJsonSchema(handler.output, "公开输出");
        operations.set(key, { coreId: declared.coreId, operation, handler });
      }
      if (core.handlers.length !== declared.operations.length) throw new Error("公开处理器没有对应声明");
      for (const operation of declared.operations) {
        if (["submission", "verified_action"].includes(operation.purpose)
          && !declared.operations.some(receipt => receipt.receiptFor?.includes(operation.id))) throw new Error("公开提交必须有登记的原收据读取");
        if (operation.receiptFor?.some(source => !declared.operations.some(value => value.id === source && ["submission", "verified_action"].includes(value.purpose))))
          throw new Error("原收据来源须为本Core已登记的提交或办理");
      }
    }
  return [...operations.values()];
}

export class PublicPortalService<Tx extends ExternalClientTransaction = ExternalClientTransaction> {
  private readonly operations = new Map<string, Entry<Tx>>();
  private readonly sites: readonly TrustedPublicSite[];
  constructor(readonly host: PublicPortalHost<Tx>) {
    if (host.sites.length > 100) throw new Error("官网来源登记数量超出上限");
    this.sites = host.sites.map(site => {
      const url = new URL(site.origin);
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(site.id) || !/^[a-z0-9_-]{1,100}$/i.test(site.tenantCode)
        || url.username || url.password || url.search || url.hash || url.pathname !== "/"
        || url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
        || !site.host || site.host !== url.host.toLowerCase()
        || /[\s/\\@?#]/.test(site.host)) throw new Error("官网来源必须由受信宿主固定");
      return Object.freeze({ ...site, origin: url.origin });
    });
    if (new Set(this.sites.map(site => site.host)).size !== this.sites.length || new Set(this.sites.map(site => site.id)).size !== this.sites.length)
      throw new Error("官网Host及网站ID必须唯一");
    for (const entry of publicCoreEntries(host.cores)) this.operations.set(`${entry.coreId}:${entry.operation.id}`, entry);
  }
  entries() { return [...this.operations.values()].map(({ coreId, operation, handler }) => ({ coreId, operation: structuredClone(operation), input: handler.input, output: handler.output })); }
  registered(method: string, path: string) {
    if (method === "GET" && path === `${PLATFORM_PUBLIC_CORE_PATH}/operations/media`) return true;
    if (method === "POST" && ["prepare", "status", "cancel"].some(id => path === `${PLATFORM_PUBLIC_CORE_PATH}/operations/${id}`)) return true;
    const match = new RegExp(`^${PLATFORM_PUBLIC_CORE_PATH}/([a-z][a-z0-9.-]*)/([a-z][a-z0-9.-]*)$`).exec(path);
    return Boolean(match && this.operations.get(`${match[1]}:${match[2]}`)?.operation.method === method);
  }
  async site(request: TrustedPublicRequest) {
    const host = typeof request.headers.host === "string" ? request.headers.host.toLowerCase() : "", origin = request.headers.origin;
    const site = this.sites.find(value => value.host === host);
    if (!site || origin !== undefined && (typeof origin !== "string" || origin !== site.origin)) throw new ForbiddenException("官网来源未登记");
    const tenant = await this.host.database.tenant.findUnique({ where: { code: site.tenantCode } });
    if (!tenant || tenant.status !== "ACTIVE") throw new ForbiddenException("官网租户不可用");
    return { site, tenantId: tenant.id };
  }
  private entry(coreId: string, id: string, method?: string): Entry<Tx> {
    const value = this.operations.get(`${coreId}:${id}`);
    if (!value || method && value.operation.method !== method) throw new ForbiddenException("公开操作未登记");
    return value;
  }
  private async rate(http: TrustedPublicRequest, tenantId: string, key: string, read = false) {
    const count = await consumeRateLimitBucket(this.host.database, { code: `public_core_${read ? "read" : "submission"}`, windowSeconds: 60 },
      this.host.verification.hash("public-rate", [tenantId, key, clientAddress(http)]), Date.now(), tx => lockClientTenant(tx, tenantId), PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > (read ? 120 : 20)) throw new HttpException("请求过于频繁，请稍后再试", 429);
  }
  limitMedia(http: TrustedPublicRequest, tenantId: string) { return this.rate(http, tenantId, "media", true); }
  private parse(handler: CorePublicHandler<Tx>, value: unknown) {
    if (!boundedPublicJson(value, 128 * 1024)) throw new BadRequestException("公开输入超出JSON范围");
    const result = handler.input.safeParse(value);
    if (!result.success) throw new BadRequestException("公开业务输入不符合合同");
    return result.data;
  }
  private output(handler: CorePublicHandler<Tx>, value: unknown) {
    const result = handler.output.safeParse(value);
    if (!result.success || !boundedPublicJson(result.data)) throw new ServiceUnavailableException("公开结果不符合有界发布合同");
    return result.data;
  }
  private reference(tenantId: string, siteId: string, coreId: string, id: string, key: string): PublicOperationReference {
    return { coreId, operationId: id, operationKey: this.host.verification.hash("public-operation", [tenantId, siteId, coreId, id, key]) };
  }
  private preparation(tenantId: string, siteId: string, reference: PublicOperationReference, kind: string): PublicOperationPreparation {
    return { reference, receiptToken: this.host.verification.hash("public-receipt-token", [tenantId, siteId, reference]),
      receiptOperations: [...this.operations.values()].filter(entry => entry.coreId === reference.coreId && entry.operation.receiptFor?.includes(reference.operationId))
        .map(entry => entry.operation.id), state: kind === "public_submission" ? "completed" : kind === "public_cancelled" ? "cancelled" : "prepared" };
  }
  private record(original: NonNullable<Awaited<ReturnType<typeof readClientOperation>>>, reference: PublicOperationReference, siteId: string): PublicRecord {
    const record = original.receipt as unknown as PublicRecord;
    if (!["public_preparation", "public_submission", "public_cancelled"].includes(original.kind) || !record || record.siteId !== siteId || !sameReference(record.reference, reference))
      throw new ForbiddenException("原公开操作来源不匹配");
    return record;
  }
  private async action(tx: Tx, tenantId: string, entry: Entry<Tx>, token?: string, original = false) {
    if (entry.operation.purpose !== "verified_action") {
      if (token !== undefined) throw new BadRequestException("普通公开提交不采用办理凭证");
      return undefined;
    }
    if (!token) throw new ForbiddenException("办理需要已验证的原凭证");
    const grant = await this.host.verification.grant(tx, tenantId, token, true, original ? "original_receipt" : "business");
    if (grant.coreId !== entry.coreId || grant.purpose !== entry.operation.grantPurpose || !original && grant.consumedAt)
      throw new ForbiddenException("办理凭证与原Core/目的不匹配，或已消费");
    await this.host.checkGrant(tx, grant, original ? "original_receipt" : "business"); return grant;
  }
  async prepare(http: TrustedPublicRequest, value: unknown): Promise<PublicOperationPreparation> {
    const parsed = publicPreparationRequest.safeParse(value); if (!parsed.success) throw new BadRequestException("公开准备字段不符合合同");
    const input = parsed.data, entry = this.entry(input.coreId, input.operationId);
    if (!["submission", "verified_action"].includes(entry.operation.purpose)) throw new BadRequestException("只为已登记提交准备原请求");
    const data = this.parse(entry.handler, input.input), { site, tenantId } = await this.site(http);
    await this.rate(http, tenantId, `${input.coreId}:${input.operationId}:prepare`);
    const reference = this.reference(tenantId, site.id, input.coreId, input.operationId, input.requestKey);
    const body = submission.parse({ requestKey: input.requestKey, input: input.input, ...(input.grant ? { grant: input.grant } : {}) });
    const inputHash = this.host.verification.hash("public-input", body);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const original = await readClientOperation(tx, tenantId, reference.operationKey);
      if (original) {
        this.record(original, reference, site.id);
        if (original.kind === "public_cancelled") return this.preparation(tenantId, site.id, reference, original.kind);
        if (!equalClientHash(inputHash, original.inputHash)) throw new ConflictException("原公开请求不能更换输入");
        return this.preparation(tenantId, site.id, reference, original.kind);
      }
      await this.host.requireCore(tx, tenantId, entry.coreId, "business", false);
      const grant = await this.action(tx, tenantId, entry, input.grant);
      const context: CorePublicContext = Object.freeze({ tenantId, coreId: entry.coreId, siteId: site.id,
        purpose: entry.operation.purpose, phase: "prepare", operation: reference, ...(grant ? { verifiedAction: this.actionScope(grant) } : {}) });
      await entry.handler.authorize(tx, context, data);
      await tx.$executeRaw`INSERT INTO platform_client_operations (id,tenantId,kind,inputHash,receipt,createdAt)
        VALUES (${reference.operationKey},${tenantId},'public_preparation',${inputHash},${JSON.stringify({ reference, siteId: site.id, grantId: grant?.id })},NOW(3))`;
      return this.preparation(tenantId, site.id, reference, "public_preparation");
    }, { isolationLevel: "ReadCommitted" });
  }
  async preparationStatus(http: TrustedPublicRequest, value: unknown): Promise<PublicOperationPreparation> {
    const parsed = publicPreparationStatus.safeParse(value); if (!parsed.success) throw new BadRequestException("原公开准备定位无效");
    const { site, tenantId } = await this.site(http), input = parsed.data;
    if (!["submission", "verified_action"].includes(this.entry(input.coreId, input.operationId).operation.purpose))
      throw new BadRequestException("原定位须属于已登记的提交或办理");
    await this.rate(http, tenantId, `${input.coreId}:${input.operationId}:status`, true);
    const reference = this.reference(tenantId, site.id, input.coreId, input.operationId, input.requestKey);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const original = await readClientOperation(tx, tenantId, reference.operationKey);
      if (!original) throw new ForbiddenException("原公开准备尚无可核定记录");
      this.record(original, reference, site.id); return this.preparation(tenantId, site.id, reference, original.kind);
    }, { isolationLevel: "ReadCommitted" });
  }
  async cancelPreparation(http: TrustedPublicRequest, value: unknown): Promise<PublicOperationPreparation> {
    const parsed = publicPreparationStatus.safeParse(value); if (!parsed.success) throw new BadRequestException("原公开准备定位无效");
    const { site, tenantId } = await this.site(http), input = parsed.data;
    if (!["submission", "verified_action"].includes(this.entry(input.coreId, input.operationId).operation.purpose))
      throw new BadRequestException("只能取消已登记提交的原准备");
    await this.rate(http, tenantId, `${input.coreId}:${input.operationId}:cancel`);
    const reference = this.reference(tenantId, site.id, input.coreId, input.operationId, input.requestKey);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const original = await readClientOperation(tx, tenantId, reference.operationKey);
      if (!original) {
        // 与prepare同一租户父锁，记录取消墓碑以阻止已在途的迟到准备；查询缺行本身不证明未执行。
        await tx.$executeRaw`INSERT INTO platform_client_operations (id,tenantId,kind,inputHash,receipt,createdAt)
          VALUES (${reference.operationKey},${tenantId},'public_cancelled',${this.host.verification.hash("public-cancelled", reference)},
            ${JSON.stringify({ reference, siteId: site.id })},NOW(3))`;
        return this.preparation(tenantId, site.id, reference, "public_cancelled");
      }
      this.record(original, reference, site.id);
      // 与execute共用原行和Native锁；已提交返回completed，只有未执行准备才能关闭派发。
      if (original.kind === "public_preparation") {
        const changed = await tx.$executeRaw`UPDATE platform_client_operations SET kind='public_cancelled'
          WHERE tenantId=${tenantId} AND id=${reference.operationKey} AND kind='public_preparation'`;
        if (changed !== 1) throw new ConflictException("原准备状态已变化");
        return this.preparation(tenantId, site.id, reference, "public_cancelled");
      }
      return this.preparation(tenantId, site.id, reference, original.kind);
    }, { isolationLevel: "ReadCommitted" });
  }
  async execute(http: TrustedPublicRequest, coreId: string, id: string, method: string, value: unknown) {
    const entry = this.entry(coreId, id, method), { operation, handler } = entry, { site, tenantId } = await this.site(http);
    await this.rate(http, tenantId, `${coreId}:${id}`, ["anonymous_read", "original_receipt"].includes(operation.purpose));
    const context: CorePublicContext = Object.freeze({ tenantId, coreId, siteId: site.id, purpose: operation.purpose });
    if (operation.purpose === "anonymous_read") {
      const data = this.parse(handler, value);
      return this.host.database.$transaction(async tx => {
        await lockClientTenant(tx, tenantId); await this.host.requireCore(tx, tenantId, coreId, "business", false);
        await handler.authorize(tx, context, data); const result = this.output(handler, await handler.read!(tx, context, data));
        await handler.authorize(tx, context, data); return result;
      }, { isolationLevel: "ReadCommitted" });
    }
    if (operation.purpose === "original_receipt") {
      const parsed = receiptQuery.safeParse(value); if (!parsed.success) throw new BadRequestException("原公开操作定位无效");
      const { reference, receiptToken, grant: token } = parsed.data, data = this.parse(handler, parsed.data.input ?? {});
      if (reference.coreId !== coreId || !operation.receiptFor?.includes(reference.operationId)
        || !equalClientHash(this.host.verification.hash("public-receipt-token", [tenantId, site.id, reference]), receiptToken))
        throw new ForbiddenException("原公开操作查询证明或来源不匹配");
      return this.host.database.$transaction(async tx => {
        await lockClientTenant(tx, tenantId); const original = await readClientOperation(tx, tenantId, reference.operationKey);
        if (!original || original.kind !== "public_submission") throw new ConflictException("原操作尚无已提交结果，请保留原定位继续查询");
        const record = this.record(original, reference, site.id), source = this.entry(coreId, reference.operationId);
        const grant = await this.action(tx, tenantId, source, token, true);
        if (grant && (grant.id !== record.grantId || grant.operationId !== reference.operationKey)) throw new ForbiddenException("原办理批次不匹配");
        const scoped = Object.freeze({ ...context, phase: "original_receipt" as const, operation: reference,
          ...(grant ? { verifiedAction: this.actionScope(grant) } : {}) });
        await this.host.requireCore(tx, tenantId, coreId, "original_receipt", false);
        await handler.authorize(tx, scoped, data); const result = this.output(handler, await handler.readReceipt!(tx, scoped, reference));
        await handler.authorize(tx, scoped, data); return result;
      }, { isolationLevel: "ReadCommitted" });
    }
    const parsed = submission.safeParse(value); if (!parsed.success) throw new BadRequestException("公开提交必须带原请求键及业务输入");
    const input = parsed.data, data = this.parse(handler, input.input), reference = this.reference(tenantId, site.id, coreId, id, input.requestKey);
    const inputHash = this.host.verification.hash("public-input", input);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const original = await readClientOperation(tx, tenantId, reference.operationKey);
      if (!original) throw new ConflictException("请先保存公开准备及查询证明，再提交原操作");
      const record = this.record(original, reference, site.id);
      if (!equalClientHash(inputHash, original.inputHash)) throw new ConflictException("原公开操作键不能更换输入");
      if (original.kind === "public_submission") return { ...this.preparation(tenantId, site.id, reference, original.kind), original: true };
      if (original.kind === "public_cancelled") throw new ConflictException("原公开准备已经取消，不能执行");
      await this.host.requireCore(tx, tenantId, coreId, "business", operation.startsNewBusiness);
      const grant = await this.action(tx, tenantId, entry, input.grant);
      if (grant?.id !== record.grantId) throw new ForbiddenException("原准备与办理凭证不匹配");
      const scoped: CorePublicContext = Object.freeze({ ...context, phase: "execute", operation: reference,
        ...(grant ? { verifiedAction: this.actionScope(grant) } : {}) });
      await handler.authorize(tx, scoped, data); const result = this.output(handler, await handler.execute!(tx, scoped, data));
      await handler.authorize(tx, scoped, data); await this.host.requireCore(tx, tenantId, coreId, "business", operation.startsNewBusiness);
      if (grant) {
        const changed = await tx.$executeRaw`UPDATE platform_public_action_grants SET consumedAt=NOW(3),operationId=${reference.operationKey}
          WHERE tenantId=${tenantId} AND id=${grant.id} AND consumedAt IS NULL AND revokedAt IS NULL AND expiresAt>NOW(3) AND verifiedAt IS NOT NULL`;
        if (changed !== 1) throw new ConflictException("办理凭证已被消费、撤回或到期");
      }
      const changed = await tx.$executeRaw`UPDATE platform_client_operations SET kind='public_submission'
        WHERE tenantId=${tenantId} AND id=${reference.operationKey} AND kind='public_preparation'`;
      if (changed !== 1) throw new ConflictException("原公开准备已被提交");
      await tx.$executeRaw`INSERT INTO OperationLog (id,tenantId,action,detail,createdAt)
        VALUES (UUID(),${tenantId},'public.submission.completed',${JSON.stringify({ targetId: reference.operationKey, coreId, operationId: id })},NOW(3))`;
      return { ...this.preparation(tenantId, site.id, reference, "public_submission"), original: false, result };
    }, { isolationLevel: "ReadCommitted" });
  }
  private actionScope(grant: PublicGrantRow): NonNullable<CorePublicContext["verifiedAction"]> {
    return Object.freeze({ grantId: grant.id, purpose: grant.purpose, objectType: grant.objectType,
      objectId: grant.objectId, batchId: grant.batchId, version: grant.version });
  }
  async createActionGrant(tx: Tx, input: Omit<PublicGrantRow, "id" | "revokedAt" | "consumedAt" | "operationId" | "verifiedAt">) {
    if (!(input.expiresAt instanceof Date) || input.expiresAt <= new Date() || input.expiresAt.getTime() > Date.now() + 24 * 60 * 60_000
      || !operationId.safeParse(input.coreId).success || !operationId.safeParse(input.purpose).success || !input.objectType || input.objectType.length > 80
      || [input.objectId, input.batchId, input.version].some(value => !value || value.length > 191)) throw new BadRequestException("办理范围或期限无效");
    await lockClientTenant(tx, input.tenantId);
    const grant: PublicGrantRow = { ...input, phone: normalizeClientPhone(input.phone), id: randomUUID(), revokedAt: null, consumedAt: null, operationId: null, verifiedAt: null };
    await this.host.requireCore(tx, grant.tenantId, grant.coreId, "business", false); await this.host.checkGrant(tx, grant, "business");
    const token = randomBytes(48).toString("base64url");
    await tx.$executeRaw`INSERT INTO platform_public_action_grants
      (id,tenantId,tokenHash,coreId,purpose,objectType,objectId,batchId,version,phone,expiresAt,createdAt)
      VALUES (${grant.id},${grant.tenantId},${this.host.verification.hash("grant", token)},${grant.coreId},${grant.purpose},${grant.objectType},
        ${grant.objectId},${grant.batchId},${grant.version},${grant.phone},${grant.expiresAt},NOW(3))`;
    return { token, expiresAt: grant.expiresAt.toISOString() };
  }
  private verificationResponse(tenantId: string, id: string, grant: PublicGrantRow): PublicActionVerificationResponse {
    return { verifiedToken: this.host.verification.hash("verified-grant-value", [tenantId, id]),
      scope: { coreId: grant.coreId, purpose: grant.purpose, objectType: grant.objectType,
        objectId: grant.objectId, batchId: grant.batchId, version: grant.version, expiresAt: grant.expiresAt.toISOString() } };
  }
  async verifyAction(tenantId: string, input: PublicActionVerificationRequest, http: TrustedPublicRequest) {
    await this.host.verification.limitRecovery(tenantId, http, true);
    const id = this.host.verification.hash("public-verification", [tenantId, input.requestKey]);
    const verifiedToken = this.host.verification.hash("verified-grant-value", [tenantId, id]);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const original = await readClientOperation(tx, tenantId, id);
      const grant = await this.host.verification.grant(tx, tenantId, input.grant, false, original ? "original_receipt" : "business");
      if (original) {
        if (original.kind !== "public_verification" || original.challengeId !== input.challengeId
          || (original.receipt as typeof original.receipt & { grantId?: string }).grantId !== grant.id
          || !equalClientHash(this.host.verification.hash("operation-input", input), original.inputHash))
          throw new ConflictException("原办理核验输入不匹配");
        await this.host.verification.assertOriginalProof(tx, tenantId, input.challengeId, input.proof, id);
        await this.host.checkGrant(tx, grant, "original_receipt");
      } else {
        const policy = await readClientPolicy(tx, tenantId);
        await this.host.requireCore(tx, tenantId, grant.coreId, "business", false);
        const challenge = await this.host.verification.consume(tx, tenantId, policy, { ...input, purpose: "public_action" }, id);
        this.host.verification.assertPublicActionRecoveryBinding(challenge, input);
        if (grant.verifiedAt) throw new ConflictException("办理凭证已有原核验，不换键重复核验");
        await this.host.checkGrant(tx, grant, "business");
        const changed = await tx.$executeRaw`UPDATE platform_public_action_grants SET verifiedAt=NOW(3),verifiedTokenHash=${this.host.verification.hash("verified-grant", verifiedToken)}
          WHERE tenantId=${tenantId} AND id=${grant.id} AND verifiedAt IS NULL AND revokedAt IS NULL AND expiresAt>NOW(3)`;
        if (changed !== 1) throw new ConflictException("办理凭证已核验、撤回或到期");
        const receipt = { operationId: id, kind: "public_verification", state: "completed" as const, grantId: grant.id };
        await saveClientOperation(tx, tenantId, receipt,
          this.host.verification.hash("operation-input", input), undefined, input.challengeId);
      }
      return this.verificationResponse(tenantId, id, grant);
    }, { isolationLevel: "ReadCommitted" });
  }
  /** 原证明可过期查询/关闭；关闭与核验共用父锁和消费行，不能撤销已核验或已完成的Core业务。 */
  async verificationOriginal(tenantId: string, input: PublicActionVerificationOriginal, http: TrustedPublicRequest,
    cancel = false): Promise<PublicActionVerificationResult> {
    await this.host.verification.limitRecovery(tenantId, http, cancel);
    const id = this.host.verification.hash("public-verification", [tenantId, input.requestKey]);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const challenge = await this.host.verification.recoveryProof(tx, tenantId, input.challengeId, input.proof, "public_action", id);
      const grant = await this.host.verification.grant(tx, tenantId, input.grant, false, "original_receipt");
      if (challenge.phone !== grant.phone) throw new ForbiddenException("原号码证明与办理凭证不匹配");
      const original = await readClientOperation(tx, tenantId, id);
      if (original) {
        if (!["public_verification", "public_verification_cancelled"].includes(original.kind) || original.challengeId !== input.challengeId
          || (original.receipt as typeof original.receipt & { grantId?: string }).grantId !== grant.id)
          throw new ForbiddenException("原办理核验定位不匹配");
        await this.host.verification.assertOriginalProof(tx, tenantId, input.challengeId, input.proof, id);
        if (original.kind === "public_verification_cancelled") return { state: "cancelled" };
        await this.host.checkGrant(tx, grant, "original_receipt");
        return { state: "completed", verification: this.verificationResponse(tenantId, id, grant) };
      }
      // 同号的另一张办理凭证不能消费本次证明；政策修订/期限变化也不能改写原短信绑定。
      this.host.verification.assertPublicActionRecoveryBinding(challenge, input);
      if (!cancel) return { state: "unknown" };
      if (challenge.consumedAt) throw new ConflictException("号码证明已消费但原核验结果不可核定");
      const changed = await tx.$executeRaw`UPDATE platform_client_challenges SET consumedAt=NOW(3),operationId=${id},updatedAt=NOW(3)
        WHERE tenantId=${tenantId} AND id=${input.challengeId} AND consumedAt IS NULL`;
      if (changed !== 1) throw new ConflictException("原号码证明已变化");
      const receipt = { operationId: id, kind: "public_verification_cancelled", state: "completed" as const, grantId: grant.id };
      await saveClientOperation(tx, tenantId, receipt, this.host.verification.hash("public-verification-cancel", [input.challengeId, grant.id]), undefined, input.challengeId);
      return { state: "cancelled" };
    }, { isolationLevel: "ReadCommitted" });
  }
}
