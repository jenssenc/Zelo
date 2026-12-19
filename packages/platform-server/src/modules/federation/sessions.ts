/** 联邦参加者只在原Auth事务内消费票据和关联会话；绝对期限不因refresh重置。
 * 平台停用/解绑沿原auth_sessions撤销；外部IdP无通知时只承诺到绝对期限重新认证。 */
import { UnauthorizedException, ForbiddenException } from "@nestjs/common";
import { hashOpaqueToken } from "../../common/password";
import type { PlatformAuthSessionExtension, PlatformAuthTransaction, PlatformFederatedSessionGrant } from "../platform/platform-auth-data-store";
import { isFederatedAuthSession } from "../platform/platform-auth-data-store";
import type { AuthAudience, NewPlatformAuthenticationSession, PlatformAuthenticationSession } from "../auth/auth-session.service";
import { serviceClock } from "../service-identities/store";
import { federationTransaction, lockFederationTenant, federationProvider, federationVersion, assertFederationMember,
  federationAudit, jsonValue, type StoredFederationPolicy, type StoredFederationBinding, type StoredFederationFlow,
  type StoredFederationSession, type FederationTransaction } from "./store";

export class FederationSessionAuthority implements PlatformAuthSessionExtension {
  /** 仅宿主静态选择；空间准入仍由其原Auth/空间仓储逐次核定，不从登录请求接受空间授权。 */
  constructor(private readonly options: { allowWorkspaceSessions?: boolean } = {}) {}
  private workspaceAllowed(workspaceId: string | null | undefined) {
    return workspaceId == null || this.options.allowWorkspaceSessions === true;
  }
  async assertPassword(input: PlatformAuthTransaction, userId: string, audience: AuthAudience, mode: "login" | "recovery") {
    const tx = federationTransaction(input);
    const rows = await tx.$queryRaw<Array<{ tenantId: string; isSaasAdmin: number | boolean }>>`SELECT "tenantId", "isSaasAdmin" FROM "User" WHERE "id" = ${userId}`;
    if (rows.length !== 1) throw new UnauthorizedException("账号已不可用");
    if (mode === "login" && (audience !== "operator" || rows[0].isSaasAdmin)) return;
    if (audience !== "operator" || rows[0].isSaasAdmin) throw new ForbiddenException("企业联邦恢复仅供已登记租户维护成员");
    const tenantId = rows[0].tenantId;
    await lockFederationTenant(tx, tenantId);
    const policies = await tx.$queryRaw<StoredFederationPolicy[]>`SELECT * FROM federation_policies WHERE "tenantId" = ${tenantId} FOR UPDATE`;
    const policy = policies[0], maintainers = policy ? jsonValue<string[]>(policy.maintainers) : [];
    if (mode === "recovery") {
      if (!policy || !maintainers.includes(userId)) throw new ForbiddenException("当前成员未登记为联邦维护者");
      await assertFederationMember(tx, tenantId, userId);
      await federationAudit(tx, tenantId, userId, "federation.local_recovery", userId, { policyRevision: policy.revision });
    } else if (policy?.passwordMode === "maintainers_only") {
      throw new ForbiddenException("此租户需使用企业登录；登记维护者请使用明确的维护恢复入口");
    }
  }

  async consumeTicket(input: PlatformAuthTransaction, ticket: string): Promise<PlatformFederatedSessionGrant> {
    const tx = federationTransaction(input);
    if (!/^[A-Za-z0-9_-]{64}$(?![\s\S])/.test(ticket)) throw new UnauthorizedException("联邦登录票据无效");
    const hash = hashOpaqueToken(ticket);
    // 先只定位tenant；所有消费在该租户原锁后复读，不能把这次定位当授权。
    const lookup = await tx.$queryRaw<Array<{ tenantId: string; id: string }>>`SELECT "tenantId", "id" FROM federation_flows WHERE "ticketHash" = ${hash}`;
    if (lookup.length !== 1) throw new UnauthorizedException("联邦登录票据无效");
    const tenantId = lookup[0].tenantId;
    await lockFederationTenant(tx, tenantId);
    const rows = await tx.$queryRaw<StoredFederationFlow[]>`SELECT * FROM federation_flows WHERE "tenantId" = ${tenantId} AND "id" = ${lookup[0].id} FOR UPDATE`;
    const flow = rows[0], now = await serviceClock(tx);
    if (!flow || flow.ticketHash !== hash || flow.ticketConsumedAt || !flow.ticketExpiresAt || flow.ticketExpiresAt <= now
      || !flow.bindingId || !flow.authenticatedAt) throw new UnauthorizedException("联邦登录票据已消费或到期");
    const provider = await federationProvider(tx, tenantId, flow.providerId), version = await federationVersion(tx, tenantId, provider.id, flow.providerVersion);
    if (provider.version !== flow.providerVersion) throw new UnauthorizedException("联邦配置已轮换，请重新开始登录");
    const bindings = await tx.$queryRaw<StoredFederationBinding[]>`SELECT * FROM federation_bindings
      WHERE "tenantId" = ${tenantId} AND "id" = ${flow.bindingId} AND "providerId" = ${provider.id} FOR UPDATE`;
    const binding = bindings[0];
    if (!binding || !binding.enabled || binding.revokedAt) throw new UnauthorizedException("联邦绑定已撤销");
    await assertFederationMember(tx, tenantId, binding.userId);
    const expiresAt = new Date(Math.min(flow.authenticatedAt.getTime() + version.sessionSeconds * 1000, version.metadataExpiresAt.getTime()));
    if (expiresAt <= now) throw new UnauthorizedException("联邦认证已到期");
    const consumed = await tx.$executeRaw`UPDATE federation_flows SET "ticketConsumedAt" = ${now}
      WHERE "tenantId" = ${tenantId} AND "id" = ${flow.id} AND "ticketConsumedAt" IS NULL AND "ticketHash" = ${hash}`;
    if (consumed !== 1) throw new UnauthorizedException("联邦登录票据已消费");
    await federationAudit(tx, tenantId, binding.userId, "federation.session_issued", binding.id,
      { providerId: provider.id, providerVersion: version.version, flowId: flow.id });
    return { tenantId, userId: binding.userId, bindingId: binding.id, bindingRevision: binding.revision,
      providerId: provider.id, providerVersion: version.version, expiresAt };
  }
  async associate(input: PlatformAuthTransaction, grant: PlatformFederatedSessionGrant, session: PlatformAuthenticationSession) {
    const tx = federationTransaction(input);
    if (!isFederatedAuthSession(session.id) || session.userId !== grant.userId || session.audience !== "operator" || !this.workspaceAllowed(session.currentWorkspaceId)
      || session.expiresAt > grant.expiresAt) throw new UnauthorizedException("联邦会话关联不匹配");
    await tx.$executeRaw`INSERT INTO federation_sessions ("sessionId", "tenantId", "providerId", "providerVersion", "bindingId", "bindingRevision", "expiresAt")
      VALUES (${session.id}, ${grant.tenantId}, ${grant.providerId}, ${grant.providerVersion}, ${grant.bindingId}, ${grant.bindingRevision}, ${grant.expiresAt})`;
  }
  private async link(tx: FederationTransaction, sessionId: string) {
    const rows = await tx.$queryRaw<StoredFederationSession[]>`SELECT * FROM federation_sessions WHERE "sessionId" = ${sessionId}`;
    return rows[0];
  }
  async assertSession(input: PlatformAuthTransaction, session: Omit<PlatformAuthenticationSession, "refreshTokenHash">) {
    const tx = federationTransaction(input), link = await this.link(tx, session.id);
    if (!link) {
      if (isFederatedAuthSession(session.id)) throw new UnauthorizedException("原联邦会话关联不可用");
      return;
    }
    if (!isFederatedAuthSession(session.id)) throw new UnauthorizedException("原联邦会话来源标记不一致");
    await lockFederationTenant(tx, link.tenantId);
    const now = await serviceClock(tx);
    if (session.audience !== "operator" || !this.workspaceAllowed(session.currentWorkspaceId) || session.revokedAt
      || link.expiresAt <= now || session.expiresAt > link.expiresAt) throw new UnauthorizedException("联邦会话已失效");
    await federationProvider(tx, link.tenantId, link.providerId);
    await federationVersion(tx, link.tenantId, link.providerId, link.providerVersion);
    const rows = await tx.$queryRaw<StoredFederationBinding[]>`SELECT * FROM federation_bindings
      WHERE "tenantId" = ${link.tenantId} AND "id" = ${link.bindingId} AND "providerId" = ${link.providerId} FOR UPDATE`;
    const binding = rows[0];
    if (!binding || !binding.enabled || binding.revokedAt || binding.revision !== link.bindingRevision || binding.userId !== session.userId)
      throw new UnauthorizedException("联邦绑定已停用或变化");
    await assertFederationMember(tx, link.tenantId, session.userId);
  }
  async rotate(input: PlatformAuthTransaction, previous: PlatformAuthenticationSession, next: NewPlatformAuthenticationSession) {
    const tx = federationTransaction(input), link = await this.link(tx, previous.id);
    if (!link) {
      if (isFederatedAuthSession(previous.id) || isFederatedAuthSession(next.id)) throw new UnauthorizedException("原联邦刷新关联不可用");
      return { input: next, associate: async () => undefined };
    }
    await this.assertSession(tx, previous);
    if (next.userId !== previous.userId || next.audience !== "operator" || !this.workspaceAllowed(next.currentWorkspaceId))
      throw new UnauthorizedException("联邦刷新不能切换主体或分面");
    return { input: { ...next, expiresAt: new Date(Math.min(next.expiresAt.getTime(), link.expiresAt.getTime())) },
      associate: (session: PlatformAuthenticationSession) => this.associate(tx, { ...link, userId: previous.userId }, session) };
  }
}
