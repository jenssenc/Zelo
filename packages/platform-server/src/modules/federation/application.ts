/** 联邦入口管理与浏览器流程。首次绑定只能由同一原会话成员主动发起；回调不按邮箱建号或授角色。
 * 协议I/O不占数据库锁，提交前重核原provider版本、绑定许可及原会话，失败不降级为密码登录。 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { ConflictException, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { FederationIdSchema, FederationProviderDefinitionSchema, FederationStableIdentitySchema, isFederationSocialProvider,
  type FederationProtocol, type FederationProviderDefinition, type FederationStableIdentity } from "@rental-os/core-contracts/federation";
import type { FederationProviderSummary, FederationBindingSummary, FederationRevocationBoundary } from "@rental-os/platform-contracts/federation";
import type { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { assertIntegrationManagementUser, type ServiceIdentityManagement } from "../service-identities/authority";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { SecretBox } from "../../common/secret-box";
import { getRequestIdentity } from "../../common/request-identity";
import { hashOpaqueToken } from "../../common/password";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { serviceClock } from "../service-identities/store";
import { FederationProtocols, type FederationProtocolFlow, type FederationConfiguration } from "./protocols";
import { FederationSessionAuthority } from "./sessions";
import { FEDERATION_POLICY, lockFederationTenant, federationProvider, federationVersion, assertFederationMember,
  federationAudit, jsonValue, type FederationDatabase, type FederationTransaction, type StoredFederationProvider,
  type StoredFederationVersion, type StoredFederationBinding, type StoredFederationFlow, type StoredFederationPolicy } from "./store";

interface PrivateFlow extends FederationProtocolFlow {
  bind: null | { userId: string; sessionId: string; accessExpiresAt: number; workspaceId: string | null };
  /** 只由原Tenant行派生；不接受客户端returnTo。旧企业流程保持/login。 */
  tenantLoginCode?: string;
}
export interface FederationStartResult { providerId: string; protocol: FederationProtocol; redirect: string; loginFlowRef?: string;
  browser: { name: string; value: string; seconds: number; secure: boolean; sameSite: "none" | "lax" } }
// A public correlation only. Never return the protocol state, browser binding or exchange ticket.
const loginFlowRef = (id: string) => createHash("sha256").update("federation-login-return:v1:" + id).digest("hex");
const equalHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const flowId = (state: string) => {
  if (!/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{32}$(?![\s\S])/.test(state)) throw new UnauthorizedException("联邦流程定位无效");
  return FederationIdSchema.parse(state.slice(0, 36));
};

export class FederationApplication {
  readonly boundary: FederationRevocationBoundary = { audience: "operator", supportsExternalBackchannelLogout: false,
    localRevocation: "original_session_transaction", maximumFederatedSessionSeconds: 900,
    externalRevocation: "next_idp_login_or_absolute_expiry", localRecovery: "registered_maintainer_with_password_and_audit" };
  constructor(private readonly database: FederationDatabase, private readonly management: ServiceIdentityManagement<FederationTransaction>,
    private readonly principals: PlatformPrincipalAuthority<FederationTransaction>, private readonly secrets: SecretBox,
    private readonly protocols: FederationProtocols,
    private readonly sessions: FederationSessionAuthority = new FederationSessionAuthority()) {}
  /** 止损可撤销发起者自己的联邦会话。复权在精确撤销提交前，避免末次检查把已授权撤销整体回滚。 */
  private withRevocation<T>(work: (tx: FederationTransaction, user: SystemUserRow, revalidate: () => Promise<void>) => Promise<T>): Promise<T> {
    return this.database.$transaction(async tx => {
      const principal = this.principals.current(), lease = await this.principals.lock(tx, principal, principal.tenantId);
      assertIntegrationManagementUser(lease.user);
      return work(tx, lease.user, async () => { assertIntegrationManagementUser(await lease.revalidate()); });
    });
  }
  private async summary(tx: FederationTransaction, row: StoredFederationProvider): Promise<FederationProviderSummary> {
    const versions = await tx.$queryRaw<StoredFederationVersion[]>`SELECT * FROM federation_provider_versions
      WHERE "tenantId" = ${row.tenantId} AND "providerId" = ${row.id} AND "version" = ${row.version}`;
    const version = versions[0]; if (!version) throw new Error("federation_version_missing");
    const configuration = jsonValue<FederationConfiguration>(version.configuration);
    return { id: row.id, name: row.name, protocol: row.protocol, revision: row.revision, version: row.version, enabled: Boolean(row.enabled),
      issuer: version.issuer, metadataExpiresAt: version.metadataExpiresAt.toISOString(), sessionSeconds: version.sessionSeconds,
      configurationHash: version.configurationHash, callbackUrl: this.protocols.callback(row.id, row.protocol),
      signingFingerprints: configuration.protocol === "saml" ? configuration.idpCertificates.map(pem => createHash("sha256").update(pem).digest("hex")) : [],
      createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
  }
  async list() {
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const rows = await tx.$queryRaw<StoredFederationProvider[]>`SELECT * FROM federation_providers WHERE "tenantId" = ${user.tenantId} ORDER BY "id" LIMIT 14`;
      if (rows.filter(row => !isFederationSocialProvider(row.protocol)).length > FEDERATION_POLICY.maxProviders
        || rows.filter(row => isFederationSocialProvider(row.protocol)).length > FEDERATION_POLICY.maxSocialProviders)
        throw new Error("federation_provider_capacity");
      const items = []; for (const row of rows) items.push(await this.summary(tx, row));
      const policies = await tx.$queryRaw<StoredFederationPolicy[]>`SELECT * FROM federation_policies WHERE "tenantId" = ${user.tenantId}`;
      return { items, policy: policies.length ? { revision: policies[0].revision, password: policies[0].passwordMode,
        recoveryUserIds: jsonValue<string[]>(policies[0].maintainers) } : { revision: 0, password: "allowed", recoveryUserIds: [] }, boundary: this.boundary };
    }));
  }
  async save(input: unknown, previous?: { id: string; revision: number }) {
    const definition = FederationProviderDefinitionSchema.parse(input);
    if (previous) FederationIdSchema.parse(previous.id);
    const actor = await this.database.$transaction(tx => this.management.withCurrent(tx, async user => ({ tenantId: user.tenantId, userId: user.id })));
    const inspected = await this.protocols.inspect(definition);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      if (user.tenantId !== actor.tenantId || user.id !== actor.userId) throw new ForbiddenException("配置检查期间主体已变化");
      const now = await serviceClock(tx), old = previous ? await federationProvider(tx, user.tenantId, previous.id, false) : null;
      if (old && (old.revision !== previous!.revision || old.protocol !== definition.protocol)) throw new ConflictException("联邦配置已变化或协议不能原地替换");
      if (!old) {
        const rows = await tx.$queryRaw<Array<{ protocol: string }>>`SELECT "protocol" FROM federation_providers WHERE "tenantId" = ${user.tenantId}`;
        const social = isFederationSocialProvider(definition.protocol);
        if (rows.filter(row => isFederationSocialProvider(row.protocol) === social).length
          >= (social ? FEDERATION_POLICY.maxSocialProviders : FEDERATION_POLICY.maxProviders)) throw new ConflictException("登录提供方达到容量上限");
      } else {
        const original = await tx.$queryRaw<Array<{ issuer: string; configuration: unknown }>>`SELECT "issuer", "configuration" FROM federation_provider_versions
          WHERE "tenantId" = ${user.tenantId} AND "providerId" = ${old.id} AND "version" = ${old.version}`;
        if (original[0]?.issuer !== inspected.issuer) throw new ConflictException("更换发行者必须创建新提供方并重新绑定，不能转移原稳定身份");
        if (definition.protocol !== "oidc" && definition.protocol !== "saml") {
          const before = jsonValue<{ clientId: string; teamId?: string }>(original[0].configuration);
          if (before.clientId !== definition.clientId || definition.protocol === "apple" && before.teamId !== definition.teamId)
            throw new ConflictException("更换第三方应用或开发者团队须新建提供方并重新绑定账号");
        }
      }
      const id = old?.id ?? randomUUID(), version = (old?.version ?? 0) + 1;
      const configuration = JSON.stringify(inspected.configuration), hash = requestFingerprint(inspected.configuration), expires = new Date(definition.metadataExpiresAt);
      if (expires <= now) throw new ConflictException("配置元数据已到期");
      if (!old) await tx.$executeRaw`INSERT INTO federation_providers ("id", "tenantId", "name", "protocol", "enabled", "revision", "version", "createdAt", "updatedAt")
        VALUES (${id}, ${user.tenantId}, ${definition.name}, ${definition.protocol}, FALSE, 1, ${version}, ${now}, ${now})`;
      else await tx.$executeRaw`UPDATE federation_providers SET "name" = ${definition.name}, "version" = ${version}, "revision" = "revision" + 1, "updatedAt" = ${now}
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await tx.$executeRaw`INSERT INTO federation_provider_versions
        ("tenantId", "providerId", "version", "protocol", "issuer", "configuration", "configurationHash", "credentialsEncrypted", "sessionSeconds", "metadataExpiresAt", "createdAt")
        VALUES (${user.tenantId}, ${id}, ${version}, ${definition.protocol}, ${inspected.issuer}, CAST(${configuration} AS JSONB), ${hash}, ${inspected.credentialsEncrypted},
          ${definition.sessionSeconds}, ${expires}, ${now})`;
      // 旧流程不能用旧元数据完成新登录；已发会话仍由原绑定及绝对期限收尾，不延长有效期。
      await tx.$executeRaw`UPDATE federation_flows SET "consumedAt" = COALESCE("consumedAt", ${now}), "ticketConsumedAt" = COALESCE("ticketConsumedAt", ${now})
        WHERE "tenantId" = ${user.tenantId} AND "providerId" = ${id}`;
      await federationAudit(tx, user.tenantId, user.id, old ? "federation.provider_rotated" : "federation.provider_created", id, { version, configurationHash: hash });
      return this.summary(tx, await federationProvider(tx, user.tenantId, id, false));
    }));
  }
  async setEnabled(id: string, revision: number, enabled: boolean) {
    id = FederationIdSchema.parse(id);
    return this.withRevocation(async (tx, user, revalidate) => {
      const row = await federationProvider(tx, user.tenantId, id, false);
      if (row.revision !== revision) throw new ConflictException("联邦配置已变化");
      if (enabled) await federationVersion(tx, user.tenantId, id, row.version);
      if (enabled && isFederationSocialProvider(row.protocol)) {
        // withRevocation已持原Tenant父锁，并发启用也只能在这个计数之后提交。
        const active = await tx.$queryRaw<Array<{ id: string; protocol: string }>>`SELECT "id", "protocol" FROM federation_providers
          WHERE "tenantId" = ${user.tenantId} AND "enabled" = TRUE AND "id" <> ${id}`;
        const social = active.filter(value => isFederationSocialProvider(value.protocol));
        if (social.length >= FEDERATION_POLICY.maxEnabledSocialProviders) throw new ConflictException("每个租户最多启用三种第三方登录");
        if (social.some(value => value.protocol === row.protocol)) throw new ConflictException("同一种第三方登录只能启用一个应用");
      }
      const now = await serviceClock(tx);
      await revalidate();
      await tx.$executeRaw`UPDATE federation_providers SET "enabled" = ${enabled}, "revision" = "revision" + 1, "updatedAt" = ${now} WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      if (!enabled) {
        await tx.$executeRaw`UPDATE auth_sessions s SET "revokedAt" = ${now}
          FROM federation_sessions f WHERE f."sessionId" = s."id" AND f."tenantId" = ${user.tenantId} AND f."providerId" = ${id} AND s."revokedAt" IS NULL`;
        await tx.$executeRaw`UPDATE federation_flows SET "consumedAt" = COALESCE("consumedAt", ${now}), "ticketConsumedAt" = COALESCE("ticketConsumedAt", ${now})
          WHERE "tenantId" = ${user.tenantId} AND "providerId" = ${id}`;
      }
      await federationAudit(tx, user.tenantId, user.id, enabled ? "federation.provider_enabled" : "federation.provider_disabled", id, { revision: revision + 1 });
      return { id, revision: revision + 1, enabled };
    });
  }
  async policy(input: { revision: number; password: "allowed" | "maintainers_only"; recoveryUserIds: string[] }) {
    if (new Set(input.recoveryUserIds).size !== input.recoveryUserIds.length || !input.recoveryUserIds.length || input.recoveryUserIds.length > 5)
      throw new ConflictException("须显式保留1至5位不同维护者");
    return this.withRevocation(async (tx, user, revalidate) => {
      const rows = await tx.$queryRaw<StoredFederationPolicy[]>`SELECT * FROM federation_policies WHERE "tenantId" = ${user.tenantId} FOR UPDATE`;
      if ((rows[0]?.revision ?? 0) !== input.revision) throw new ConflictException("登录政策已变化");
      for (const id of [...input.recoveryUserIds].sort()) await assertFederationMember(tx, user.tenantId, id);
      if (input.password === "maintainers_only") {
        const providers = await tx.$queryRaw<Array<{ id: string }>>`SELECT p."id" FROM federation_providers p
          JOIN federation_provider_versions v ON v."tenantId" = p."tenantId" AND v."providerId" = p."id" AND v."version" = p."version"
          WHERE p."tenantId" = ${user.tenantId} AND p."enabled" = TRUE AND p."protocol" IN ('oidc', 'saml') AND v."metadataExpiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') LIMIT 1`;
        if (!providers.length) throw new ConflictException("须先启用有效企业登录，并保留明确维护者恢复入口");
      }
      const maintainers = JSON.stringify(input.recoveryUserIds), now = await serviceClock(tx);
      await revalidate();
      await tx.$executeRaw`INSERT INTO federation_policies ("tenantId", "revision", "passwordMode", "maintainers")
        VALUES (${user.tenantId}, 1, ${input.password}, CAST(${maintainers} AS JSONB))
        ON CONFLICT ("tenantId") DO UPDATE SET "revision" = federation_policies."revision" + 1, "passwordMode" = EXCLUDED."passwordMode", "maintainers" = EXCLUDED."maintainers"`;
      if (input.password === "maintainers_only") await tx.$executeRaw`UPDATE auth_sessions s
        SET "revokedAt" = ${now} FROM "User" u
        WHERE u."id" = s."userId" AND u."tenantId" = ${user.tenantId} AND u."isSaasAdmin" = FALSE AND s."audience" = 'operator'
          AND s."revokedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM federation_sessions f WHERE f."sessionId" = s."id")`;
      await federationAudit(tx, user.tenantId, user.id, "federation.policy_updated", user.tenantId,
        { revision: input.revision + 1, password: input.password, recoveryMaintainers: input.recoveryUserIds.length });
      return { revision: input.revision + 1, password: input.password, recoveryUserIds: [...input.recoveryUserIds] };
    });
  }
  async discover(tenantCode: string, social = false) {
    return this.database.$transaction(async tx => {
      const tenants = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Tenant" WHERE "code" = ${tenantCode.toLowerCase()} AND "status"::text = 'active'`;
      if (tenants.length !== 1) return { items: [] };
      const rows = await tx.$queryRaw<Array<{ id: string; name: string; protocol: FederationProtocol }>>`
        SELECT p."id", p."name", p."protocol" FROM federation_providers p JOIN federation_provider_versions v
        ON v."tenantId" = p."tenantId" AND v."providerId" = p."id" AND v."version" = p."version"
        WHERE p."tenantId" = ${tenants[0].id} AND p."enabled" = TRUE AND v."metadataExpiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ORDER BY p."id" LIMIT 14`;
      const items = rows.filter(row => isFederationSocialProvider(row.protocol) === social);
      if (items.length > (social ? FEDERATION_POLICY.maxEnabledSocialProviders : FEDERATION_POLICY.maxProviders))
        throw new Error("federation_discovery_capacity");
      return { items };
    });
  }
  async startLogin(tenantCode: string, providerId: string, social = false): Promise<FederationStartResult> {
    FederationIdSchema.parse(providerId);
    return this.start(async tx => {
      const tenants = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Tenant" WHERE "code" = ${tenantCode.toLowerCase()} AND "status"::text = 'active'`;
      if (tenants.length !== 1) throw new UnauthorizedException("企业登录入口不可用");
      await lockFederationTenant(tx, tenants[0].id);
      return { tenantId: tenants[0].id, bind: null };
    }, providerId, social ? "social" : "enterprise");
  }
  async startBinding(providerId: string): Promise<FederationStartResult> {
    FederationIdSchema.parse(providerId);
    return this.start(async tx => {
      const principal = this.principals.current(), lease = await this.principals.lock(tx, principal, principal.tenantId);
      if (lease.user.isSaasAdmin) throw new ForbiddenException("企业SSO不接受SaaS主体");
      const identity = getRequestIdentity();
      if (identity?.audience !== "operator" || !identity.accessSession) throw new UnauthorizedException("缺少原身份验证");
      await lease.revalidate();
      return { tenantId: principal.tenantId, bind: { userId: principal.subjectId, sessionId: identity.accessSession.sessionId,
        accessExpiresAt: identity.accessSession.expiresAt, workspaceId: identity.accessSession.workspaceId ?? null } };
    }, providerId);
  }
  async memberProviders() {
    return this.database.$transaction(async tx => {
      const principal = this.principals.current(), lease = await this.principals.lock(tx, principal, principal.tenantId);
      if (lease.user.isSaasAdmin) throw new ForbiddenException("仅租户成员可以绑定外部身份");
      const items = await tx.$queryRaw<Array<{ id: string; name: string; protocol: FederationProtocol }>>`
        SELECT p."id", p."name", p."protocol" FROM federation_providers p JOIN federation_provider_versions v
        ON v."tenantId" = p."tenantId" AND v."providerId" = p."id" AND v."version" = p."version"
        WHERE p."tenantId" = ${principal.tenantId} AND p."enabled" = TRUE AND v."metadataExpiresAt" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ORDER BY p."id" LIMIT 14`;
      await lease.revalidate();
      return { items };
    });
  }
  private async start(authorize: (tx: FederationTransaction) => Promise<{ tenantId: string; bind: PrivateFlow["bind"] }>, providerId: string,
    loginKind?: "social" | "enterprise") {
    const id = randomUUID(), state = `${id}.${randomBytes(24).toString("base64url")}`, browser = randomBytes(32).toString("base64url");
    const stored = await this.database.$transaction(async tx => {
      const actor = await authorize(tx), provider = await federationProvider(tx, actor.tenantId, providerId), version = await federationVersion(tx, actor.tenantId, providerId, provider.version);
      const social = isFederationSocialProvider(provider.protocol);
      if (loginKind && (loginKind === "social") !== social) throw new ForbiddenException("第三方登录必须从对应租户专用入口发起");
      const tenants = social ? await tx.$queryRaw<Array<{ code: string }>>`SELECT "code" FROM "Tenant" WHERE "id" = ${actor.tenantId}` : [];
      if (social && (tenants.length !== 1 || !/^[a-zA-Z0-9_-]{1,100}$/.test(tenants[0].code))) throw new UnauthorizedException("租户登录入口不可用");
      const now = await serviceClock(tx), expires = new Date(now.getTime() + FEDERATION_POLICY.flowSeconds * 1000);
      const material: PrivateFlow = { state, nonce: randomBytes(32).toString("base64url"), verifier: randomBytes(48).toString("base64url"), bind: actor.bind,
        ...(social ? { tenantLoginCode: tenants[0].code } : {}) };
      const encrypted = this.secrets.encrypt({ material: JSON.stringify(material) }), stateHash = hashOpaqueToken(state), browserHash = hashOpaqueToken(browser);
      await tx.$executeRaw`INSERT INTO federation_flows
        ("id", "tenantId", "providerId", "providerVersion", "browserHash", "stateHash", "privateEncrypted", "expiresAt", "createdAt")
        VALUES (${id}, ${actor.tenantId}, ${providerId}, ${provider.version}, ${browserHash}, ${stateHash}, ${encrypted}, ${expires}, ${now})`;
      return { version, material };
    });
    const redirect = await this.protocols.start(stored.version, stored.material), secure = this.protocols.origin.startsWith("https:");
    return { providerId, protocol: stored.version.protocol, redirect, ...(loginKind ? { loginFlowRef: loginFlowRef(id) } : {}),
      browser: { name: `${secure ? "__Host-" : ""}zf-${id}`,
      value: browser, seconds: FEDERATION_POLICY.flowSeconds, secure,
      sameSite: stored.version.protocol === "saml" || stored.version.protocol === "apple" ? "none" as const : "lax" as const } };
  }
  browserCookie(state: string) { return `${this.protocols.origin.startsWith("https:") ? "__Host-" : ""}zf-${flowId(state)}`; }
  async finish(providerId: string, state: string, browser: string, input: { url?: string; samlResponse?: string; form?: Record<string, string | undefined> }) {
    FederationIdSchema.parse(providerId); const id = flowId(state);
    if (!/^[A-Za-z0-9_-]{43}$(?![\s\S])/.test(browser)) throw new UnauthorizedException("联邦浏览器状态无效");
    const loaded = await this.database.$transaction(async tx => {
      const locations = await tx.$queryRaw<Array<{ tenantId: string }>>`SELECT "tenantId" FROM federation_flows WHERE "id" = ${id} AND "providerId" = ${providerId}`;
      if (locations.length !== 1) throw new UnauthorizedException("联邦流程不存在");
      const tenantId = locations[0].tenantId; await lockFederationTenant(tx, tenantId);
      const rows = await tx.$queryRaw<StoredFederationFlow[]>`SELECT * FROM federation_flows WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
      const flow = rows[0], now = await serviceClock(tx);
      if (!flow || flow.consumedAt || flow.expiresAt <= now || !equalHash(flow.stateHash, hashOpaqueToken(state))
        || !equalHash(flow.browserHash, hashOpaqueToken(browser))) throw new UnauthorizedException("联邦流程已过期或重放");
      const provider = await federationProvider(tx, tenantId, providerId);
      if (provider.version !== flow.providerVersion) throw new UnauthorizedException("联邦配置已变化，请重新登录");
      const version = await federationVersion(tx, tenantId, providerId, provider.version);
      await tx.$executeRaw`UPDATE federation_flows SET "consumedAt" = ${now} WHERE "tenantId" = ${tenantId} AND "id" = ${id} AND "consumedAt" IS NULL`;
      return { flow, version, material: JSON.parse(this.secrets.decrypt(flow.privateEncrypted).material) as PrivateFlow };
    });
    const identity = FederationStableIdentitySchema.parse(await this.protocols.callbackIdentity(loaded.version, loaded.material, input));
    return this.database.$transaction(async tx => {
      const tenantId = loaded.flow.tenantId;
      await lockFederationTenant(tx, tenantId);
      const provider = await federationProvider(tx, tenantId, providerId);
      if (provider.version !== loaded.flow.providerVersion || identity.issuer !== loaded.version.issuer || identity.protocol !== provider.protocol)
        throw new UnauthorizedException("联邦回调不属于本次受信配置");
      await federationVersion(tx, tenantId, providerId, provider.version);
      const now = await serviceClock(tx);
      const loginCode = loaded.material.tenantLoginCode;
      if (isFederationSocialProvider(provider.protocol)) {
        const tenants = await tx.$queryRaw<Array<{ code: string }>>`SELECT "code" FROM "Tenant" WHERE "id" = ${tenantId}`;
        if (!loginCode || tenants[0]?.code !== loginCode) throw new UnauthorizedException("租户登录入口已变化");
      }
      const returnPath = loginCode ? `/login/${encodeURIComponent(loginCode)}` : "/login";
      if (loaded.flow.expiresAt <= now) throw new UnauthorizedException("联邦登录流程已到期");
      const subjectHash = this.secrets.fingerprint(JSON.stringify([tenantId, providerId, identity]));
      const bindings = await tx.$queryRaw<StoredFederationBinding[]>`SELECT * FROM federation_bindings
        WHERE "tenantId" = ${tenantId} AND "providerId" = ${providerId} AND "subjectHash" = ${subjectHash} FOR UPDATE`;
      let binding = bindings[0];
      const currentFlows = await tx.$queryRaw<StoredFederationFlow[]>`SELECT * FROM federation_flows WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
      if (currentFlows.length !== 1 || !currentFlows[0].consumedAt || currentFlows[0].ticketConsumedAt)
        throw new UnauthorizedException("联邦流程已撤销");
      if (loaded.material.bind) {
        const bind = loaded.material.bind;
        if (bind.accessExpiresAt <= now.getTime() / 1000) throw new UnauthorizedException("原绑定会话已到期");
        const sessions = await tx.authSession.findFirst({ where: { id: bind.sessionId, userId: bind.userId, audience: "operator", revokedAt: null, expiresAt: { gt: now } } });
        if (!sessions || sessions.currentWorkspaceId !== bind.workspaceId) throw new UnauthorizedException("原绑定会话已撤销或切换");
        await this.sessions.assertSession(tx, sessions);
        await assertFederationMember(tx, tenantId, bind.userId);
        if (binding && binding.userId !== bind.userId) throw new ConflictException("外部稳定身份已绑定其他成员");
        if (binding && (!binding.enabled || binding.revokedAt)) throw new ForbiddenException("原绑定已撤销，请管理员核实后明确恢复");
        if (!binding) {
          const bindingId = randomUUID(), encrypted = this.secrets.encrypt({ identity: JSON.stringify(identity) });
          await tx.$executeRaw`INSERT INTO federation_bindings
            ("id", "tenantId", "providerId", "protocol", "subjectHash", "identityEncrypted", "userId", "revision", "enabled", "createdAt")
            VALUES (${bindingId}, ${tenantId}, ${providerId}, ${provider.protocol}, ${subjectHash}, ${encrypted}, ${bind.userId}, 1, TRUE, ${now})`;
          await federationAudit(tx, tenantId, bind.userId, "federation.identity_bound", bindingId, { providerId, protocol: provider.protocol });
          binding = { id: bindingId, tenantId, providerId, protocol: provider.protocol, subjectHash, identityEncrypted: encrypted,
            userId: bind.userId, revision: 1, enabled: true, createdAt: now, revokedAt: null };
        }
        await tx.$executeRaw`UPDATE federation_flows SET "privateEncrypted" = '', "ticketConsumedAt" = ${now} WHERE "tenantId" = ${tenantId} AND "id" = ${id}`;
        return { bound: true as const, bindingId: binding.id, ticket: null, returnPath };
      }
      if (!binding || !binding.enabled || binding.revokedAt) throw new UnauthorizedException("此企业身份尚未由原账号主动绑定，请先完成原身份或邀请流程");
      await assertFederationMember(tx, tenantId, binding.userId);
      const ticket = randomBytes(48).toString("base64url"), ticketHash = hashOpaqueToken(ticket), expiresAt = new Date(now.getTime() + FEDERATION_POLICY.ticketSeconds * 1000);
      const written = await tx.$executeRaw`UPDATE federation_flows SET "ticketHash" = ${ticketHash}, "ticketExpiresAt" = ${expiresAt}, "privateEncrypted" = '',
        "bindingId" = ${binding.id}, "authenticatedAt" = ${now} WHERE "tenantId" = ${tenantId} AND "id" = ${id} AND "ticketHash" IS NULL AND "ticketConsumedAt" IS NULL`;
      if (written !== 1) throw new UnauthorizedException("联邦流程已完成或撤销");
      return { bound: false as const, bindingId: binding.id, ticket, returnPath };
    });
  }
  async bindings(cursor: string | null = null) {
    if (cursor) FederationIdSchema.parse(cursor);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const rows = await tx.$queryRaw<StoredFederationBinding[]>`SELECT * FROM federation_bindings
        WHERE "tenantId" = ${user.tenantId} AND "id" > ${cursor ?? ""} ORDER BY "id" LIMIT 51`;
      const items: FederationBindingSummary[] = rows.slice(0, 50).map(row => ({ id: row.id, providerId: row.providerId,
        userId: row.userId, revision: row.revision, enabled: Boolean(row.enabled), protocol: row.protocol,
        createdAt: row.createdAt.toISOString(), revokedAt: row.revokedAt?.toISOString() ?? null }));
      return { items, nextCursor: rows.length > 50 ? items.at(-1)!.id : null };
    }));
  }
  /** 只核入口归属；票据消费和当前绑定复验仍在原Auth事务内完成。 */
  async assertTicketEntry(ticket: string, tenantCode?: string) {
    if (!/^[A-Za-z0-9_-]{64}$(?![\s\S])/.test(ticket)) throw new UnauthorizedException("登录票据无效");
    const hash = hashOpaqueToken(ticket);
    const rows = await this.database.$transaction(async tx => tx.$queryRaw<Array<{ id: string; protocol: string; code: string }>>`
      SELECT f."id", p."protocol", t."code" FROM federation_flows f JOIN federation_providers p ON p."id" = f."providerId" AND p."tenantId" = f."tenantId"
      JOIN "Tenant" t ON t."id" = f."tenantId" WHERE f."ticketHash" = ${hash}`);
    if (rows.length !== 1) throw new UnauthorizedException("登录票据无效");
    const social = isFederationSocialProvider(rows[0].protocol);
    if (social ? !tenantCode || rows[0].code !== tenantCode : tenantCode !== undefined)
      throw new UnauthorizedException("登录票据不属于当前租户登录入口");
    return loginFlowRef(rows[0].id);
  }
  async revokeBinding(id: string, revision: number) {
    FederationIdSchema.parse(id);
    return this.withRevocation(async (tx, user, revalidate) => {
      const rows = await tx.$queryRaw<StoredFederationBinding[]>`SELECT * FROM federation_bindings WHERE "tenantId" = ${user.tenantId} AND "id" = ${id} FOR UPDATE`;
      if (rows.length !== 1 || rows[0].revision !== revision) throw new ConflictException("绑定不存在或已变化");
      const now = await serviceClock(tx);
      await revalidate();
      await tx.$executeRaw`UPDATE federation_bindings SET "enabled" = FALSE, "revokedAt" = ${now}, "revision" = "revision" + 1 WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await tx.$executeRaw`UPDATE auth_sessions s SET "revokedAt" = ${now}
        FROM federation_sessions f WHERE f."sessionId" = s."id" AND f."tenantId" = ${user.tenantId} AND f."bindingId" = ${id} AND s."revokedAt" IS NULL`;
      await federationAudit(tx, user.tenantId, user.id, "federation.binding_revoked", id, { revision: revision + 1 });
      return { id, revision: revision + 1, enabled: false };
    });
  }
  /** 仅恢复原稳定身份与原成员的既有映射；不改User/subject，也不复活已撤销会话。 */
  async restoreBinding(id: string, revision: number) {
    FederationIdSchema.parse(id);
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const rows = await tx.$queryRaw<StoredFederationBinding[]>`SELECT * FROM federation_bindings WHERE "tenantId" = ${user.tenantId} AND "id" = ${id} FOR UPDATE`;
      const binding = rows[0];
      if (rows.length !== 1 || binding.revision !== revision || binding.enabled || !binding.revokedAt)
        throw new ConflictException("原绑定不存在、未撤销或修订已变化");
      const provider = await federationProvider(tx, user.tenantId, binding.providerId);
      await federationVersion(tx, user.tenantId, provider.id, provider.version);
      await assertFederationMember(tx, user.tenantId, binding.userId);
      await tx.$executeRaw`UPDATE federation_bindings SET "enabled" = TRUE, "revokedAt" = NULL, "revision" = "revision" + 1 WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await federationAudit(tx, user.tenantId, user.id, "federation.binding_restored", id, { revision: revision + 1 });
      return { id, revision: revision + 1, enabled: true };
    }));
  }
  async metadata(providerId: string) {
    FederationIdSchema.parse(providerId);
    const version = await this.database.$transaction(async tx => {
      const rows = await tx.$queryRaw<StoredFederationProvider[]>`SELECT * FROM federation_providers WHERE "id" = ${providerId} AND "protocol" = 'saml'`;
      if (rows.length !== 1) throw new UnauthorizedException("SAML入口不可用");
      return federationVersion(tx, rows[0].tenantId, rows[0].id, rows[0].version);
    });
    return this.protocols.metadata(version);
  }
  /** 只清已过协议有效期的临时材料；绑定/政策/原会话和审计保留各自权威，不把过期当成业务回滚。 */
  async prune() {
    return this.database.$transaction(tx => this.management.withCurrent(tx, async user => {
      const now = await serviceClock(tx), cutoff = new Date(now.getTime() - FEDERATION_POLICY.replayRetentionSeconds * 1000);
      const flows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM federation_flows WHERE "tenantId" = ${user.tenantId}
        AND "expiresAt" < ${cutoff} AND ("ticketExpiresAt" IS NULL OR "ticketExpiresAt" < ${cutoff}) ORDER BY "expiresAt", "id" LIMIT 50 FOR UPDATE`;
      for (const row of flows) await tx.$executeRaw`DELETE FROM federation_flows WHERE "tenantId" = ${user.tenantId} AND "id" = ${row.id}`;
      const replay = await tx.$queryRaw<Array<{ keyHash: string }>>`SELECT "keyHash" FROM federation_replay WHERE "tenantId" = ${user.tenantId}
        AND "expiresAt" < ${cutoff} ORDER BY "expiresAt", "keyHash" LIMIT 50 FOR UPDATE`;
      for (const row of replay) await tx.$executeRaw`DELETE FROM federation_replay WHERE "tenantId" = ${user.tenantId} AND "keyHash" = ${row.keyHash}`;
      const sessions = await tx.$queryRaw<Array<{ sessionId: string }>>`SELECT f."sessionId" FROM federation_sessions f
        JOIN auth_sessions s ON s."id" = f."sessionId" WHERE f."tenantId" = ${user.tenantId} AND f."expiresAt" < ${cutoff}
        AND (s."revokedAt" IS NOT NULL OR s."expiresAt" < ${cutoff}) ORDER BY f."expiresAt", f."sessionId" LIMIT 50 FOR UPDATE`;
      for (const row of sessions) await tx.$executeRaw`DELETE FROM federation_sessions WHERE "tenantId" = ${user.tenantId} AND "sessionId" = ${row.sessionId}`;
      const result = { flows: flows.length, replay: replay.length, sessionLinks: sessions.length, limitPerKind: 50, expiryGraceSeconds: FEDERATION_POLICY.replayRetentionSeconds };
      await federationAudit(tx, user.tenantId, user.id, "federation.expired_material_pruned", user.tenantId, result);
      return result;
    }));
  }
}
