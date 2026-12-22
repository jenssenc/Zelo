/** 显式服务身份、短期凭据与当前范围准入。创建/轮换仅一次返回原令牌，不创建 User/AuthSession。
 * 业务调用须使用 withCredential 的同一原事务和 Core 权威，不能拿解析结果当永久授权。 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { ConflictException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ServiceIdentityDefinitionSchema, ServiceIdentityIdSchema, ServiceOperationScopeSchema, serviceOperationSource,
  type ServiceIdentityDefinition, type ServiceOperationScope, type ServicePrincipal, type ServiceOperationTarget,
  type ServiceIdentityLease, type CoreServiceIdentityAuthority, type PlatformServiceIdentityAuthority } from "@rental-os/core-contracts/service-identities";
import type { ServiceCredentialIssued, ServiceIdentitySummary, ServiceIdentityRevoked } from "@rental-os/platform-contracts/service-identities";
import { hashOpaqueToken } from "../../common/password";
import type { ServiceIdentityManagement, ServiceIdentityEntitlements } from "./authority";
import { SERVICE_IDENTITY_POLICY, serviceAudit, serviceClock, serviceIdentityRow, serviceScopes,
  type ServiceIdentityTransaction, type ServiceIdentityDatabase, type StoredServiceCredential, type StoredServiceIdentity } from "./store";

const credentialPattern = /^zsi1\.([0-9a-f-]{36})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$(?![\s\S])/;
function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function expiry(value: string, now: Date, upper?: Date): Date {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime()) || at <= now || at.getTime() > now.getTime() + SERVICE_IDENTITY_POLICY.maxDays * 86400000
    || upper && at > upper) throw new ConflictException("凭据期限须在身份有效期内且不超过90天");
  return at;
}
function assertRevision(row: StoredServiceIdentity, revision: number) {
  if (row.revision !== revision) throw new ConflictException("服务身份配置已变化，请重新读取后操作");
}
function assertLive(row: StoredServiceIdentity, now: Date) {
  if (row.revokedAt || row.expiresAt <= now) throw new UnauthorizedException("服务身份已失效");
}
type CredentialSummaryRow = Pick<StoredServiceCredential, "id" | "createdAt" | "expiresAt" | "revokedAt" | "lastUsedAt">;

export class ServiceIdentitiesApplication<Tx extends ServiceIdentityTransaction = ServiceIdentityTransaction> {
  private readonly cores: ReadonlyMap<string, CoreServiceIdentityAuthority<Tx>>;
  private readonly platform: ReadonlyMap<string, PlatformServiceIdentityAuthority<Tx>>;
  constructor(private readonly database: ServiceIdentityDatabase<Tx>, private readonly management: ServiceIdentityManagement<Tx>,
    cores: readonly CoreServiceIdentityAuthority<Tx>[], private readonly entitlements?: ServiceIdentityEntitlements<Tx>,
    platform: readonly PlatformServiceIdentityAuthority<Tx>[] = []) {
    if (cores.length > 100 || new Set(cores.map(core => core.coreId)).size !== cores.length) throw new Error("service_core_registration_invalid");
    for (const core of cores) {
      if (core.operations.length > 100 || new Set(core.operations.map(op => `${op.id}:${op.version}`)).size !== core.operations.length)
        throw new Error("service_operation_registration_invalid");
      for (const operation of core.operations) ServiceOperationScopeSchema.parse({ coreId: core.coreId, operation: operation.id,
        version: operation.version, fields: [...operation.fields], objects: { mode: "tenant" } });
    }
    this.cores = new Map(cores.map(core => [core.coreId, Object.freeze({ coreId: core.coreId,
      operations: structuredClone(core.operations), assertGrant: core.assertGrant.bind(core), assertCurrent: core.assertCurrent.bind(core) })]));
    if (platform.length > 16 || new Set(platform.map(value => value.source)).size !== platform.length) throw new Error("service_platform_registration_invalid");
    for (const source of platform) {
      if (!source.operations.length || source.operations.length > 100 || new Set(source.operations.map(op => `${op.id}:${op.version}`)).size !== source.operations.length)
        throw new Error("service_platform_operations_invalid");
      for (const operation of source.operations) ServiceOperationScopeSchema.parse({ kind: "platform", source: source.source, operation: operation.id,
        version: operation.version, fields: [...operation.fields], objects: { mode: "tenant" } });
    }
    this.platform = new Map(platform.map(value => [value.source, Object.freeze({ source: value.source, operations: structuredClone(value.operations),
      assertGrant: value.assertGrant.bind(value), assertCurrent: value.assertCurrent.bind(value) })]));
  }
  private entitlement(): ServiceIdentityEntitlements<Tx> {
    if (!this.entitlements) throw new ServiceUnavailableException("当前宿主未装配服务身份权益权威");
    return this.entitlements;
  }
  private authority(scope: ServiceOperationScope) {
    const core = "source" in scope ? this.platform.get(scope.source) : this.cores.get(scope.coreId);
    const operation = core?.operations.find(op => op.id === scope.operation && op.version === scope.version);
    if (!core || !operation || scope.fields.some(field => !operation.fields.includes(field)))
      throw new ForbiddenException("服务身份操作或字段未在当前来源登记");
    return {
      assertGrant: (tx: Tx, tenantId: string, managerUserId: string, ownerUserId: string) => "source" in scope
        ? this.platform.get(scope.source)!.assertGrant(tx, { tenantId, managerUserId, ownerUserId, scope })
        : this.cores.get(scope.coreId)!.assertGrant(tx, { tenantId, managerUserId, ownerUserId, scope }),
      assertCurrent: (tx: Tx, principal: ServicePrincipal, target: ServiceOperationTarget) => {
        if ("source" in scope && "source" in target && scope.source === target.source)
          return this.platform.get(scope.source)!.assertCurrent(tx, principal, scope, target);
        if ("coreId" in scope && "coreId" in target && scope.coreId === target.coreId)
          return this.cores.get(scope.coreId)!.assertCurrent(tx, principal, scope, target);
        throw new ForbiddenException("服务范围与当前来源不一致");
      }
    };
  }
  private async owner(tx: Tx, tenantId: string, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; isActive: number | boolean; isSaasAdmin: number | boolean; mustChangePassword: number | boolean }>>`
      SELECT "id", "isActive", "isSaasAdmin", "mustChangePassword" FROM "User" WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
    if (rows.length !== 1 || !rows[0].isActive || rows[0].isSaasAdmin || rows[0].mustChangePassword)
      throw new ForbiddenException("服务身份负责人已停用或不属于当前租户成员");
  }
  private async validate(tx: Tx, tenantId: string, managerUserId: string, definition: ServiceIdentityDefinition) {
    const keys = definition.scopes.map(scope => `${serviceOperationSource(scope)}:${scope.operation}:${scope.version}`);
    if (new Set(keys).size !== keys.length) throw new ConflictException("同一操作只允许一份明确范围");
    await this.owner(tx, tenantId, definition.ownerUserId);
    for (const scope of definition.scopes) {
      if (new Set(scope.fields).size !== scope.fields.length
        || scope.objects.mode === "selected" && new Set(scope.objects.ids).size !== scope.objects.ids.length)
        throw new ConflictException("字段或对象范围不能重复");
      await this.authority(scope).assertGrant(tx, tenantId, managerUserId, definition.ownerUserId);
    }
  }
  private async summary(tx: Tx, row: StoredServiceIdentity): Promise<ServiceIdentitySummary<ServiceOperationScope>> {
    const now = await serviceClock(tx), credentials = await tx.$queryRaw<CredentialSummaryRow[]>`
      SELECT "id", "createdAt", "expiresAt", "revokedAt", "lastUsedAt" FROM service_identity_credentials
      WHERE "tenantId" = ${row.tenantId} AND "serviceId" = ${row.id} ORDER BY "createdAt" DESC, "id" DESC LIMIT 20`;
    return this.projectSummary(row, now, credentials);
  }
  private projectSummary(row: StoredServiceIdentity, now: Date, credentials: readonly CredentialSummaryRow[]): ServiceIdentitySummary<ServiceOperationScope> {
    return { id: row.id, name: row.name, ownerUserId: row.ownerUserId, revision: row.revision,
      status: row.revokedAt ? "revoked" : row.expiresAt <= now ? "expired" : "active",
      expiresAt: row.expiresAt.toISOString(), revokedAt: row.revokedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), scopes: serviceScopes(row),
      credentials: credentials.map(value => ({ id: value.id, createdAt: value.createdAt.toISOString(), expiresAt: value.expiresAt.toISOString(),
        revokedAt: value.revokedAt?.toISOString() ?? null, lastUsedAt: value.lastUsedAt?.toISOString() ?? null })) };
  }
  private async issue(tx: Tx, row: StoredServiceIdentity, expiresAt: Date) {
    const id = randomUUID(), token = `zsi1.${row.id}.${id}.${randomBytes(32).toString("base64url")}`, hash = hashOpaqueToken(token);
    await tx.$executeRaw`INSERT INTO service_identity_credentials ("id", "tenantId", "serviceId", "tokenHash", "expiresAt", "createdAt")
      VALUES (${id}, ${row.tenantId}, ${row.id}, ${hash}, ${expiresAt}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
    return { id, token, expiresAt: expiresAt.toISOString(), display: "once" as const };
  }
  async create(input: unknown): Promise<ServiceCredentialIssued<ServiceOperationScope>> {
    const definition = ServiceIdentityDefinitionSchema.parse(input);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const now = await serviceClock(tx), expiresAt = expiry(definition.expiresAt, now);
      await this.validate(tx, user.tenantId, user.id, definition);
      const counts = await tx.$queryRaw<Array<{ count: bigint | number }>>`
        SELECT COUNT(*) AS "count" FROM service_identities WHERE "tenantId" = ${user.tenantId} AND "revokedAt" IS NULL AND "expiresAt" > ${now}`;
      const count = Number(counts[0].count);
      if (count >= SERVICE_IDENTITY_POLICY.maxPerTenant) throw new ConflictException("服务身份已达到宿主有界容量");
      const id = randomUUID(), scopes = JSON.stringify(definition.scopes);
      await tx.$executeRaw`INSERT INTO service_identities
        ("id", "tenantId", "name", "ownerUserId", "revision", "scopes", "expiresAt", "createdAt", "updatedAt")
        VALUES (${id}, ${user.tenantId}, ${definition.name}, ${definition.ownerUserId}, 1, CAST(${scopes} AS JSONB), ${expiresAt}, ${now}, ${now})`;
      await this.entitlement().synchronize(tx, { tenantId: user.tenantId, serviceId: id, active: true });
      const row = await serviceIdentityRow(tx, user.tenantId, id), credential = await this.issue(tx, row, expiresAt);
      await serviceAudit(tx, user.tenantId, user.id, "service_identity.created", id, { credentialId: credential.id, revision: 1 });
      return { identity: await this.summary(tx, row), credential };
    }));
  }
  async update(id: string, revision: number, input: unknown): Promise<ServiceIdentitySummary<ServiceOperationScope>> {
    const definition = ServiceIdentityDefinitionSchema.parse(input); id = ServiceIdentityIdSchema.parse(id);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const row = await serviceIdentityRow(tx, user.tenantId, id), now = await serviceClock(tx);
      assertRevision(row, revision); assertLive(row, now);
      const expiresAt = expiry(definition.expiresAt, now);
      await this.validate(tx, user.tenantId, user.id, definition);
      const scopes = JSON.stringify(definition.scopes);
      await tx.$executeRaw`UPDATE service_identities SET "name" = ${definition.name}, "ownerUserId" = ${definition.ownerUserId},
        "scopes" = CAST(${scopes} AS JSONB), "expiresAt" = ${expiresAt}, "revision" = "revision" + 1, "updatedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await this.entitlement().synchronize(tx, { tenantId: user.tenantId, serviceId: id, active: true });
      // 扩权/换负责人不自动扩大已有令牌，调用方须显式轮换后采用新授权。
      await tx.$executeRaw`UPDATE service_identity_credentials SET "revokedAt" = ${now}
        WHERE "tenantId" = ${user.tenantId} AND "serviceId" = ${id} AND "revokedAt" IS NULL`;
      await serviceAudit(tx, user.tenantId, user.id, "service_identity.updated", id, { revision: revision + 1, credentialsRevoked: true });
      return this.summary(tx, await serviceIdentityRow(tx, user.tenantId, id));
    }));
  }
  async rotate(id: string, revision: number, expires: string, overlapSeconds: number): Promise<ServiceCredentialIssued<ServiceOperationScope>> {
    id = ServiceIdentityIdSchema.parse(id);
    if (!Number.isInteger(overlapSeconds) || overlapSeconds < 0 || overlapSeconds > 600) throw new ConflictException("轮换过渡窗口最多10分钟");
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const row = await serviceIdentityRow(tx, user.tenantId, id), now = await serviceClock(tx);
      assertRevision(row, revision); assertLive(row, now);
      await this.entitlement().synchronize(tx, { tenantId: user.tenantId, serviceId: id, active: true });
      await this.validate(tx, user.tenantId, user.id, { name: row.name, ownerUserId: row.ownerUserId,
        expiresAt: row.expiresAt.toISOString(), scopes: serviceScopes(row) });
      const expiresAt = expiry(expires, now, row.expiresAt), cutoff = new Date(now.getTime() + overlapSeconds * 1000);
      // 每次只保留最近一个旧凭据；反复轮换不能累积有效密钥或延长旧有效期。
      const active = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM service_identity_credentials
        WHERE "tenantId" = ${user.tenantId} AND "serviceId" = ${id} AND "revokedAt" IS NULL AND "expiresAt" > ${now}
        ORDER BY "createdAt" DESC, "id" DESC FOR UPDATE`;
      for (const [index, credential] of active.entries()) {
        if (index === 0 && overlapSeconds > 0) await tx.$executeRaw`UPDATE service_identity_credentials
          SET "expiresAt" = LEAST("expiresAt", ${cutoff}) WHERE "tenantId" = ${user.tenantId} AND "id" = ${credential.id}`;
        else await tx.$executeRaw`UPDATE service_identity_credentials SET "revokedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "id" = ${credential.id}`;
      }
      await tx.$executeRaw`UPDATE service_identities SET "revision" = "revision" + 1, "updatedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      const current = await serviceIdentityRow(tx, user.tenantId, id), credential = await this.issue(tx, current, expiresAt);
      await serviceAudit(tx, user.tenantId, user.id, "service_identity.rotated", id, { credentialId: credential.id, revision: current.revision, overlapSeconds });
      return { identity: await this.summary(tx, current), credential };
    }));
  }
  async revoke(id: string, revision: number): Promise<ServiceIdentityRevoked> {
    id = ServiceIdentityIdSchema.parse(id);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const row = await serviceIdentityRow(tx, user.tenantId, id); assertRevision(row, revision);
      const now = row.revokedAt ?? await serviceClock(tx);
      if (!row.revokedAt) {
        await tx.$executeRaw`UPDATE service_identities SET "revokedAt" = ${now}, "updatedAt" = ${now}, "revision" = "revision" + 1 WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
        await this.entitlement().synchronize(tx, { tenantId: user.tenantId, serviceId: id, active: false });
        await tx.$executeRaw`UPDATE service_identity_credentials SET "revokedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "serviceId" = ${id} AND "revokedAt" IS NULL`;
        await serviceAudit(tx, user.tenantId, user.id, "service_identity.revoked", id, { revision: revision + 1 });
      }
      return { id, revision: row.revokedAt ? revision : revision + 1, status: "revoked", revokedAt: now.toISOString() };
    }));
  }
  async restore(id: string, revision: number, expires: string): Promise<ServiceCredentialIssued<ServiceOperationScope>> {
    id = ServiceIdentityIdSchema.parse(id);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const row = await serviceIdentityRow(tx, user.tenantId, id), now = await serviceClock(tx);
      assertRevision(row, revision);
      if (!row.revokedAt && row.expiresAt > now) throw new ConflictException("当前服务身份仍有效");
      const expiresAt = expiry(expires, now);
      await this.validate(tx, user.tenantId, user.id, { name: row.name, ownerUserId: row.ownerUserId,
        expiresAt: expiresAt.toISOString(), scopes: serviceScopes(row) });
      await tx.$executeRaw`UPDATE service_identities SET "revokedAt" = NULL, "expiresAt" = ${expiresAt}, "revision" = "revision" + 1, "updatedAt" = ${now}
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await this.entitlement().synchronize(tx, { tenantId: user.tenantId, serviceId: id, active: true });
      await tx.$executeRaw`UPDATE service_identity_credentials SET "revokedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "serviceId" = ${id} AND "revokedAt" IS NULL`;
      const current = await serviceIdentityRow(tx, user.tenantId, id), credential = await this.issue(tx, current, expiresAt);
      await serviceAudit(tx, user.tenantId, user.id, "service_identity.restored", id, { revision: current.revision, credentialId: credential.id });
      return { identity: await this.summary(tx, current), credential };
    }));
  }
  /** 到期不会授予调用权；显式有限维护释放占用，不删除原凭据摘要/审计/结果引用。 */
  async releaseExpired() {
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const rows = await tx.$queryRaw<StoredServiceIdentity[]>`SELECT * FROM service_identities
        WHERE "tenantId" = ${user.tenantId} AND "revokedAt" IS NULL AND "expiresAt" <= (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ORDER BY "expiresAt", "id" LIMIT 20 FOR UPDATE`;
      const now = await serviceClock(tx);
      for (const row of rows) {
        await tx.$executeRaw`UPDATE service_identities SET "revokedAt" = ${now}, "revision" = "revision" + 1, "updatedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "id" = ${row.id}`;
        await this.entitlement().synchronize(tx, { tenantId: user.tenantId, serviceId: row.id, active: false });
        await tx.$executeRaw`UPDATE service_identity_credentials SET "revokedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "serviceId" = ${row.id} AND "revokedAt" IS NULL`;
        await serviceAudit(tx, user.tenantId, user.id, "service_identity.expired_released", row.id, { revision: row.revision + 1 });
      }
      return { released: rows.length, limit: 20 };
    }));
  }
  async list(cursor: string | null = null) {
    if (cursor) cursor = ServiceIdentityIdSchema.parse(cursor);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const rows = await tx.$queryRaw<StoredServiceIdentity[]>`SELECT * FROM service_identities
        WHERE "tenantId" = ${user.tenantId} AND "id" > ${cursor ?? ""} ORDER BY "id" LIMIT 51`;
      const page = rows.slice(0, SERVICE_IDENTITY_POLICY.pageSize);
      if (!page.length) return { items: [], nextCursor: null };
      const credentials = new Map(page.map(row => [row.id, [] as CredentialSummaryRow[]]));
      // PostgreSQL 17 逐项限量取 20 条，保留可用原历史索引的筛选/排序；不把整租户历史载入应用再截断。
      // JSONB 数组参数固定为已读取页的 ID，区间只用于索引；并发新增身份不能混入本页。
      const history = await tx.$queryRaw<Array<CredentialSummaryRow & { serviceId: string }>>`
        SELECT recent."serviceId", recent."id", recent."createdAt", recent."expiresAt", recent."revokedAt", recent."lastUsedAt"
        FROM (SELECT "tenantId", "id" FROM service_identities
          WHERE "tenantId" = ${user.tenantId} AND "id" >= ${page[0].id} AND "id" <= ${page.at(-1)!.id}
          AND "id" IN (SELECT jsonb_array_elements_text(CAST(${JSON.stringify(page.map(row => row.id))} AS JSONB)))
          ORDER BY "id" LIMIT 50) AS selected_identity
        JOIN LATERAL (SELECT "serviceId", "id", "createdAt", "expiresAt", "revokedAt", "lastUsedAt" FROM service_identity_credentials
          WHERE "tenantId" = selected_identity."tenantId" AND "serviceId" = selected_identity."id"
          ORDER BY "createdAt" DESC, "id" DESC LIMIT 20) AS recent ON TRUE
        ORDER BY recent."serviceId", recent."createdAt" DESC, recent."id" DESC`;
      for (const value of history) {
        const selected = credentials.get(value.serviceId);
        if (!selected || selected.length >= 20) throw new Error("service_credential_page_mismatch");
        selected.push(value);
      }
      const now = await serviceClock(tx);
      const items = page.map(row => this.projectSummary(row, now, credentials.get(row.id)!));
      return { items, nextCursor: rows.length > SERVICE_IDENTITY_POLICY.pageSize ? items.at(-1)!.id : null };
    }));
  }
  async catalog() {
    return this.database.$transaction(tx => this.management.withCurrent(tx, async () => ({
      cores: [...this.cores.values()].map(core => ({ coreId: core.coreId, operations: structuredClone(core.operations) })),
      platform: [...this.platform.values()].map(source => ({ source: source.source, operations: structuredClone(source.operations) })),
      configured: Boolean(this.entitlements), maxCredentialDays: SERVICE_IDENTITY_POLICY.maxDays, rotationOverlapSeconds: 600
    })));
  }

  async withCredential<T>(tx: Tx, authorization: string, tenantId: string, target: ServiceOperationTarget,
    work: (lease: ServiceIdentityLease) => Promise<T>): Promise<T> {
    // 此端口只接受原事务。重复 Authorization 头须由 HTTP 入口拒绝，不能挑一个解释。
    if (!tx || "$transaction" in tx) throw new Error("service_requires_original_transaction");
    if (!["business", "original_receipt"].includes(target.purpose)) throw new ForbiddenException("服务操作用途无效");
    target = structuredClone(target);
    const match = /^Bearer (\S+)$(?![\s\S])/i.exec(authorization), token = match?.[1] ?? "", parsed = credentialPattern.exec(token);
    if (!parsed) throw new UnauthorizedException("服务凭据无效");
    const [, id, credentialId] = parsed;
    ServiceIdentityIdSchema.parse(id); ServiceIdentityIdSchema.parse(credentialId);
    const tenants = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
    if (tenants.length !== 1 || tenants[0].status.toLowerCase() !== "active") throw new UnauthorizedException("服务租户不可用");
    const row = await serviceIdentityRow(tx, tenantId, id), now = await serviceClock(tx); assertLive(row, now);
    const credentials = await tx.$queryRaw<StoredServiceCredential[]>`SELECT * FROM service_identity_credentials
      WHERE "tenantId" = ${tenantId} AND "serviceId" = ${id} AND "id" = ${credentialId} FOR UPDATE`;
    const credential = credentials[0];
    if (!credential || credential.revokedAt || credential.expiresAt <= now || !sameHash(hashOpaqueToken(token), credential.tokenHash))
      throw new UnauthorizedException("服务凭据已失效");
    const principal: ServicePrincipal = Object.freeze({ kind: "service", audience: "service", tenantId, serviceId: id,
      credentialId, authentication: { kind: "credential" as const, id: credentialId }, ownerUserId: row.ownerUserId, revision: row.revision,
      expiresAt: new Date(Math.min(row.expiresAt.getTime(), credential.expiresAt.getTime())).toISOString() });
    const scope = serviceScopes(row).find(value => serviceOperationSource(value) === serviceOperationSource(target) && value.operation === target.operation && value.version === target.version);
    if (!scope || target.fields.some(field => !scope.fields.includes(field))
      || scope.objects.mode === "selected" && (!target.objectId || !scope.objects.ids.includes(target.objectId)))
      throw new ForbiddenException("服务凭据不包含本次操作、对象或字段范围");
    const authority = this.authority(scope);
    const revalidate = async () => {
      const current = await serviceIdentityRow(tx, tenantId, id), time = await serviceClock(tx);
      assertLive(current, time); assertRevision(current, principal.revision);
      if (time.getTime() >= Date.parse(principal.expiresAt)) throw new UnauthorizedException("服务凭据已到期");
      const keys = await tx.$queryRaw<Array<{ revokedAt: Date | null; expiresAt: Date }>>`
        SELECT "revokedAt", "expiresAt" FROM service_identity_credentials WHERE "tenantId" = ${tenantId} AND "id" = ${credentialId} FOR UPDATE`;
      if (keys.length !== 1 || keys[0].revokedAt || keys[0].expiresAt <= time) throw new UnauthorizedException("服务凭据已撤销");
      await this.owner(tx, tenantId, row.ownerUserId);
      await this.entitlement().assertUse(tx, principal, target);
      await authority.assertCurrent(tx, principal, target);
    };
    await revalidate();
    const result = await work({ principal, scope: structuredClone(scope), revalidate });
    await revalidate();
    await tx.$executeRaw`UPDATE service_identity_credentials SET "lastUsedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "tenantId" = ${tenantId} AND "id" = ${credentialId}`;
    // 不把负责人写成该业务动作的执行人；详细服务主体沿原审计的结构化引用留下。
    await serviceAudit(tx, tenantId, null, "service_identity.used", id, { credentialId, source: serviceOperationSource(target),
      operation: target.operation, version: target.version, purpose: target.purpose,
      objectReferenceHash: target.objectId ? createHash("sha256").update(target.objectId).digest("hex") : null });
    return result;
  }

  /** 仅静态宿主的已持久连接使用。参加者须按原表锁核版本/服务归属，不接受HTTP直接声明连接许可。 */
  async withConnection<T>(tx: Tx, input: { tenantId: string; serviceId: string; connectionId: string; version: number },
    target: ServiceOperationTarget, assertBinding: (tx: Tx) => Promise<void>, work: (lease: ServiceIdentityLease) => Promise<T>): Promise<T> {
    if (!tx || "$transaction" in tx) throw new Error("service_requires_original_transaction");
    ServiceIdentityIdSchema.parse(input.serviceId); ServiceIdentityIdSchema.parse(input.connectionId);
    if (!Number.isSafeInteger(input.version) || input.version < 1 || !["business", "original_receipt"].includes(target.purpose))
      throw new ForbiddenException("服务连接用途无效");
    const tenants = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${input.tenantId} FOR UPDATE`;
    if (tenants.length !== 1 || tenants[0].status.toLowerCase() !== "active") throw new ForbiddenException("服务租户不可用");
    await assertBinding(tx);
    const row = await serviceIdentityRow(tx, input.tenantId, input.serviceId), now = await serviceClock(tx); assertLive(row, now);
    const scope = serviceScopes(row).find(value => serviceOperationSource(value) === serviceOperationSource(target) && value.operation === target.operation && value.version === target.version);
    if (!scope || target.fields.some(field => !scope.fields.includes(field))
      || scope.objects.mode === "selected" && (!target.objectId || !scope.objects.ids.includes(target.objectId))) throw new ForbiddenException("服务连接范围已失效");
    const authority = this.authority(scope), principal: ServicePrincipal = Object.freeze({ kind: "service", audience: "service", tenantId: input.tenantId,
      serviceId: row.id, credentialId: null, authentication: { kind: "connection" as const, id: input.connectionId, version: input.version },
      ownerUserId: row.ownerUserId, revision: row.revision, expiresAt: row.expiresAt.toISOString() });
    const revalidate = async () => {
      await assertBinding(tx);
      const current = await serviceIdentityRow(tx, input.tenantId, input.serviceId), time = await serviceClock(tx);
      assertLive(current, time); assertRevision(current, principal.revision);
      await this.owner(tx, input.tenantId, current.ownerUserId);
      await this.entitlement().assertUse(tx, principal, target);
      await authority.assertCurrent(tx, principal, target);
    };
    await revalidate();
    const result = await work({ principal, scope: structuredClone(scope), revalidate });
    await revalidate();
    await serviceAudit(tx, input.tenantId, null, "service_identity.connection_used", row.id,
      { connectionId: input.connectionId, connectionVersion: input.version, source: serviceOperationSource(target), operation: target.operation,
        version: target.version, purpose: target.purpose, fields: target.fields.join(",") });
    return result;
  }
}
