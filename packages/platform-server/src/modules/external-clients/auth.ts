/** 外部凭据源只扩展原认证读取及同库会话提交，不复制密码格式、JWT或刷新算法。 */
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { PlatformAuthenticationSource, NewPlatformAuthenticationSession } from "../auth/auth-session.service";
import type { PlatformAuthenticationRepository } from "../platform/platform-authentication.source";
import { PlatformClientAuthService } from "../client-auth/service";
import { normalizeClientPhone, type ExternalAccountRow, type ExternalClientDatabase, type ExternalClientTransaction } from "./store";
import { verifyPassword, hashOpaqueToken } from "../../common/password";
import { ExternalCustomerService } from "./service";
import type { ChangePasswordRequest } from "@rental-os/platform-contracts";
import type { PlatformClientLoginResponse } from "@rental-os/platform-contracts/client-session";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";

class ExternalClientAuthenticationSource<Tx extends ExternalClientTransaction> implements PlatformAuthenticationSource {
  constructor(private readonly base: PlatformAuthenticationRepository, private readonly customers: ExternalCustomerService<Tx>) {}
  async findUserForLogin(tenantCode: string, account: string, password: string) {
    if (account.startsWith("client:")) return undefined;
    let phone: string;
    try { phone = normalizeClientPhone(account); }
    catch (error) { if (!(error instanceof BadRequestException)) throw error; return this.base.findUserForLogin(tenantCode, account, password); }
    const tenant = await this.base.findTenantByCode(tenantCode);
    if (!tenant || tenant.tenantStatus !== "active") return undefined;
    const candidate = await this.customers.passwordCandidate(tenant.tenantId, phone);
    if (!candidate) return this.base.findUserForLogin(tenantCode, account, password);
    if (!verifyPassword(candidate.passwordHash, password)) return undefined;
    const user = await this.base.findUserById(candidate.userId);
    if (!user || user.identityKind !== "external" || user.tenantId !== tenant.tenantId) return undefined;
    return { tenant, user, credentialVersion: candidate.tokenVersion, needsTenantOnboarding: false };
  }
  async findUserById(id: string) {
    const user = await this.base.findUserById(id);
    if (user?.identityKind === "external" && !await this.customers.available(user.tenantId, id)) return undefined;
    return user;
  }
  getAuthSession(id: string) { return this.base.getAuthSession(id); }
  getAuthSessionByRefreshHash(hash: string) { return this.base.getAuthSessionByRefreshHash(hash); }
  async createAuthSession(input: NewPlatformAuthenticationSession, version?: number, mode?: "login" | "recovery") {
    const user = await this.base.findUserById(input.userId);
    if (user?.identityKind === "external") {
      if (mode === "recovery") throw new UnauthorizedException("外部客户不采用员工联邦恢复");
      return this.customers.createPasswordSession(input, version);
    }
    return this.base.createAuthSession(input, version, mode);
  }
  async rotateAuthSession(id: string, input: NewPlatformAuthenticationSession) {
    const user = await this.base.findUserById(input.userId);
    return user?.identityKind === "external" ? this.customers.rotateSession(id, input) : this.base.rotateAuthSession(id, input);
  }
  revokeAuthSession(id: string) { return this.base.revokeAuthSession(id); }
  async changeUserPassword(id: string, current: string, next: string) {
    const user = await this.base.findUserById(id);
    if (user?.identityKind === "external") throw new UnauthorizedException("客户改密须经过原客户会话提交入口");
    return this.base.changeUserPassword(id, current, next);
  }
  findTenantByIdForAuth(id: string) { return this.base.findTenantByIdForAuth(id); }
  getSecurityBaseline() { return this.base.getSecurityBaseline(); }
  recordSecurityAudit(input: Parameters<PlatformAuthenticationRepository["recordSecurityAudit"]>[0]) { return this.base.recordSecurityAudit(input); }
}

export class ExternalClientAuthService<Tx extends ExternalClientTransaction = ExternalClientTransaction> extends PlatformClientAuthService {
  protected readonly acceptsExternalClients = true;
  constructor(private readonly original: PlatformAuthenticationRepository, config: ConfigService, private readonly customers: ExternalCustomerService<Tx>, database: ExternalClientDatabase<Tx>) {
    const base = original;
    super(new ExternalClientAuthenticationSource(base, customers), config, undefined, undefined, database);
    customers.attachIssuer({ assertPassword: async password => this.assertPasswordPolicy(password, (await base.getSecurityBaseline()).passwordPolicy),
      prepare: async (account: ExternalAccountRow) => {
        const user = await base.findUserById(account.userId), tenant = await base.findTenantByIdForAuth(account.tenantId);
        if (!user || user.identityKind !== "external" || user.tenantId !== account.tenantId) throw new UnauthorizedException("外部客户账号不可用");
        const prepared = await this.prepareClientSession(user, tenant);
        const response = { ...prepared.response, session: { ...prepared.response.session, authorizationRevision: requestFingerprint([
          prepared.response.session.authorizationRevision, await customers.authorizationRevision(account.tenantId, account.userId)]) } };
        return { ...prepared, response, credentialVersion: account.tokenVersion };
      } });
  }
  async clientSession(authorization?: string) {
    const value = await super.clientSession(authorization);
    if (value.user.identityKind !== "external") return value;
    return { ...value, authorizationRevision: requestFingerprint([value.authorizationRevision,
      await this.customers.authorizationRevision(value.tenant.id, value.user.id)]) };
  }
  async assertRefreshTenant(refreshToken: string, tenantId: string): Promise<void> {
    const session = await this.identity.getAuthSessionByRefreshHash(hashOpaqueToken(refreshToken));
    if (session) {
      // 登出必须能撤销已停用账号的原会话，不以活跃身份投影作为归属证据。
      const owners = await this.customers.host.database.$queryRaw<Array<{ tenantId: string }>>`SELECT tenantId FROM User WHERE id=${session.userId}`;
      if (owners.length !== 1 || owners[0].tenantId !== tenantId || session.audience !== "client" || !session.id.startsWith("zc1.") || session.currentWorkspaceId != null)
        throw new UnauthorizedException("客户会话不属于当前官网");
    }
  }
  async clientChangePassword(authorization: string | undefined, input: ChangePasswordRequest): Promise<PlatformClientLoginResponse> {
    const context = await this.resolveAccessContext(authorization);
    if (!context) throw new UnauthorizedException("请先登录本人客户账号");
    if (context.user.identityKind !== "external") return super.clientChangePassword(authorization, input);
    this.assertPasswordPolicy(input.newPassword, (await this.original.getSecurityBaseline()).passwordPolicy);
    return this.customers.changePassword(context.user.tenantId, { tenantId: context.user.tenantId, userId: context.user.id,
      sessionId: context.accessSession.sessionId, accessExpiresAt: context.accessSession.expiresAt }, input.currentPassword, input.newPassword);
  }
}
