/** 显式公共客户适配：沿同一公共账号/密码/会话算法签发client，领域客户关系仍由Core裁定。 */
import { UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { RoleScope, type AuthUser, type ChangePasswordRequest, type LoginRequest, type RefreshSessionRequest,
  type PlatformLoginResponse, type PlatformTenantSummary, type SystemUserRow } from "@rental-os/platform-contracts";
import type { PlatformClientLoginResponse, PlatformClientSession } from "@rental-os/platform-contracts/client-session";
import { AuthSessionService, type AuthAudience, type PlatformAuthAccessContext } from "../auth/auth-session.service";
import { isPlatformClientSession } from "../platform/platform-auth-data-store";
import { CLIENT_AUTH_SESSION_PREFIX } from "../platform/platform-auth-data-store";
import { hashOpaqueToken } from "../../common/password";

const revision = (values: unknown) => createHash("sha256").update(JSON.stringify(values)).digest("hex");

export class PlatformClientAuthService extends AuthSessionService<PlatformLoginResponse, PlatformAuthAccessContext> {
  protected readonly supportedAudiences: readonly AuthAudience[] = ["client"];
  protected readonly requireCredentialVersion = true;
  protected readonly acceptsExternalClients: boolean = false;

  async resolveAccessContext(authorization?: string, options: { audience?: AuthAudience } = {}): Promise<PlatformAuthAccessContext | undefined> {
    if (options.audience !== undefined && options.audience !== "client") return undefined;
    const token = authorization?.replace(/^Bearer\s+/i, "").trim();
    if (!token) return undefined;
    const payload = this.verifyAccessToken(token);
    if (!payload || payload.aud !== "client" || !isPlatformClientSession(payload.sid) || payload.wid != null) return undefined;
    const session = await this.identity.getAuthSession(payload.sid);
    if (!session || session.userId !== payload.sub || this.sessionAudience(session) !== "client"
      || session.currentWorkspaceId != null || session.revokedAt || session.expiresAt <= new Date()) return undefined;
    const user = await this.identity.findUserById(payload.sub);
    if (!user?.isActive || user.isSaasAdmin || user.tenantId !== payload.tid
      || user.identityKind === "external" && !this.acceptsExternalClients) return undefined;
    const tenant = await this.identity.findTenantByIdForAuth(user.tenantId);
    if (tenant.tenantStatus !== "active") return undefined;
    return { user, tenantUser: user, hasWorkspaces: false, workspaceValid: false,
      accessSession: { sessionId: session.id, expiresAt: payload.exp, workspaceId: null } };
  }

  async clientLogin(input: LoginRequest): Promise<PlatformClientLoginResponse> {
    return this.projectLogin(await super.login(input, "client"));
  }
  async clientRefresh(input: RefreshSessionRequest): Promise<PlatformClientLoginResponse> {
    return this.projectLogin(await super.refresh(input, "client"));
  }
  clientLogout(input: RefreshSessionRequest) { return super.logout(input, "client"); }
  async clientChangePassword(authorization: string | undefined, input: ChangePasswordRequest): Promise<PlatformClientLoginResponse> {
    return this.projectLogin(await super.changePassword(authorization, input, "client"));
  }
  async clientSession(authorization?: string): Promise<PlatformClientSession> {
    const context = await this.resolveAccessContext(authorization);
    if (!context) throw new UnauthorizedException("客户会话已失效，请重新登录");
    const tenant = await this.identity.findTenantByIdForAuth(context.user.tenantId), user = context.user;
    return this.projectClientSession(user, tenant, context.accessSession.sessionId);
  }
  protected projectClientSession(user: SystemUserRow, tenant: PlatformTenantSummary, sessionId: string): PlatformClientSession {
    return { audience: "client", tenant: { id: user.tenantId, code: tenant.tenantCode, name: tenant.tenantName },
      user: { id: user.id, displayName: user.displayName, mustChangePassword: Boolean(user.mustChangePassword), identityKind: user.identityKind ?? "internal" },
      sessionRevision: revision(sessionId),
      authorizationRevision: revision([user.id, user.isActive, user.mustChangePassword, user.permissions,
        user.roleIds, user.dataScope, user.organizationId, user.identityKind]) };
  }
  /** 原签名及刷新哈希的事务前准备；没有原auth_sessions提交便不是可用会话。 */
  protected async prepareClientSession(user: SystemUserRow, tenant: PlatformTenantSummary) {
    const sessionId = `${CLIENT_AUTH_SESSION_PREFIX}${randomUUID()}`, refreshToken = randomBytes(48).toString("base64url");
    const original = await this.buildLoginResponse(user, tenant, sessionId, undefined, refreshToken, false, "client");
    return { session: { id: sessionId, userId: user.id, audience: "client" as const, currentWorkspaceId: null,
      refreshTokenHash: hashOpaqueToken(refreshToken), expiresAt: new Date(Date.now() + this.refreshTtlMs) },
      response: { accessToken: original.accessToken, refreshToken, expiresIn: original.expiresIn,
        session: this.projectClientSession(user, tenant, sessionId) } };
  }
  private async projectLogin(result: PlatformLoginResponse): Promise<PlatformClientLoginResponse> {
    return { accessToken: result.accessToken, refreshToken: result.refreshToken, expiresIn: result.expiresIn,
      session: await this.clientSession(`Bearer ${result.accessToken}`) };
  }
  protected async resolveSessionWorkspaceId(_userId: string, requested?: string): Promise<undefined> {
    if (requested) throw new UnauthorizedException("公共客户会话不采用业务空间");
    return undefined;
  }
  protected findWorkspaceScopedUser(userId: string, workspaceId?: string) {
    return workspaceId ? Promise.resolve(undefined) : this.identity.findUserById(userId);
  }
  protected async toAuthUser(user: SystemUserRow): Promise<AuthUser> {
    // 旧算法的内部响应仍采用原类型，但任何公共客户投影都不能带运营能力。
    if (!user.isActive || user.isSaasAdmin || user.identityKind === "external" && !this.acceptsExternalClients)
      throw new UnauthorizedException("该账号不可用于当前客户入口");
    return { id: user.id, tenantId: user.tenantId, account: user.account, displayName: user.displayName,
      roleNames: [], roleIds: [], scope: RoleScope.Operator, dataScope: "own", permissions: [],
      isPlatformAdmin: false, isSaasAdmin: false, mustChangePassword: user.mustChangePassword };
  }
  protected async buildLoginResponse(user: SystemUserRow, tenant: PlatformTenantSummary, sessionId: string,
    workspaceId: string | undefined, refreshToken: string | undefined, _onboarding = false,
    audience: AuthAudience = "client"): Promise<PlatformLoginResponse> {
    if (audience !== "client" || !isPlatformClientSession(sessionId) || workspaceId || user.isSaasAdmin)
      throw new UnauthorizedException("客户会话来源或范围不匹配");
    const now = Math.floor(Date.now() / 1000);
    return { accessToken: this.signAccessToken({ sub: user.id, tid: user.tenantId, sid: sessionId,
      aud: "client", iat: now, exp: now + this.accessTtlSeconds }), refreshToken: refreshToken ?? "",
      expiresIn: this.accessTtlSeconds, tenant, user: await this.toAuthUser(user), needsTenantOnboarding: false };
  }
}
