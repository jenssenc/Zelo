/** 公共operator会话适配：复用原签名/刷新/改密，不解析或创建任何行业空间。 */
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { PlatformLoginResponse, PlatformTenantSummary, SystemUserRow } from "@rental-os/platform-contracts";
import {
  AuthSessionService,
  type AuthAudience,
  type PlatformAuthAccessContext,
} from "./auth-session.service";
import { PlatformAuthenticationRepository } from "../platform/platform-authentication.source";
import { PLATFORM_AUTH_DATA_STORE, type PlatformAuthDataStore } from "../platform/platform-auth-data-store";
import { TenantAppearanceProfileService } from "../client/tenant-appearance-profile.service";
import { AccountAppearanceService } from "../client/account-appearance.service";

@Injectable()
export class PlatformAuthService extends AuthSessionService<
  PlatformLoginResponse,
  PlatformAuthAccessContext
> {
  constructor(
    identity: PlatformAuthenticationRepository,
    config: ConfigService,
    tenantAppearance: TenantAppearanceProfileService,
    accountAppearance: AccountAppearanceService,
    @Inject(PLATFORM_AUTH_DATA_STORE) database: PlatformAuthDataStore,
  ) {
    super(identity, config, tenantAppearance, accountAppearance, database);
  }

  async resolveAccessContext(
    authorization?: string,
    options: { audience?: AuthAudience } = {},
  ): Promise<PlatformAuthAccessContext | undefined> {
    if (options.audience !== undefined && options.audience !== "operator") return undefined;
    const token = authorization?.replace(/^Bearer\s+/i, "").trim();
    if (!token) return undefined;
    const payload = this.verifyAccessToken(token);
    if (!payload || payload.aud !== undefined && payload.aud !== "operator") return undefined;
    if (typeof this.identity.canResolveOperatorAccessInPostgres === "function"
      && typeof this.identity.resolveOperatorAccessInPostgres === "function"
      && this.identity.canResolveOperatorAccessInPostgres()) {
      const resolved = await this.identity.resolveOperatorAccessInPostgres({
        sessionId: payload.sid,
        userId: payload.sub,
        tenantId: payload.tid,
        workspaceId: payload.wid ?? null,
        now: new Date(),
      });
      if (!resolved) return undefined;
      return {
        user: resolved.user,
        tenantUser: resolved.user,
        hasWorkspaces: false,
        workspaceValid: false,
        accessSession: { sessionId: payload.sid, expiresAt: payload.exp, workspaceId: resolved.workspaceId },
      };
    }
    const session = await this.identity.getAuthSession(payload.sid);
    if (!session || session.userId !== payload.sub || this.sessionAudience(session) !== "operator")
      return undefined;
    if ((payload.wid ?? null) !== session.currentWorkspaceId)
      throw new ConflictException("原会话范围已变化，请刷新页面后核对");
    const user = await this.identity.findUserById(payload.sub);
    if (!user?.isActive || user.tenantId !== payload.tid) return undefined;
    // 原会话可能仍关联已移除Core的空间；公共操作只消费租户身份，绝不沿旧ID恢复业务权。
    return {
      user,
      tenantUser: user,
      hasWorkspaces: false,
      workspaceValid: false,
      accessSession: { sessionId: payload.sid, expiresAt: payload.exp, workspaceId: session.currentWorkspaceId ?? null },
    };
  }

  async getSessionContext(authorization?: string) {
    const context = await this.resolveAccessContext(authorization);
    if (!context) throw new UnauthorizedException("会话已失效，请重新登录");
    // The verified member and tenant are fixed before the two independent
    // appearance lookups. Each keeps its existing fallback on a read failure.
    const [tenant, branding, user] = await Promise.all([
      this.identity.findTenantByIdForAuth(context.user.tenantId),
      context.user.isSaasAdmin ? Promise.resolve({}) : this.tenantBranding(context.user.tenantId),
      this.toAuthUser(context.user, context.tenantUser),
    ]);
    return {
      tenant: { ...tenant, ...branding },
      user,
    };
  }

  protected async resolveSessionWorkspaceId(_userId: string, _requested?: string): Promise<undefined> {
    // 刷新原签名会话时可进入公共面；新令牌不保留已移除Core的业务范围。
    return undefined;
  }

  protected findWorkspaceScopedUser(userId: string, workspaceId?: string) {
    if (workspaceId) return Promise.resolve(undefined);
    return this.identity.findUserById(userId);
  }

  protected async buildLoginResponse(
    user: SystemUserRow,
    tenant: PlatformTenantSummary,
    sessionId: string,
    workspaceId: string | undefined,
    refreshToken: string | undefined,
    _needsTenantOnboarding = false,
    audience: AuthAudience = "operator",
  ): Promise<PlatformLoginResponse> {
    if (audience !== "operator" || workspaceId)
      throw new ForbiddenException("公共宿主不签发业务空间或员工会话");
    const now = Math.floor(Date.now() / 1000);
    const [branding, authUser] = await Promise.all([
      user.isSaasAdmin ? Promise.resolve({}) : this.tenantBranding(tenant.tenantId),
      this.toAuthUser(user),
    ]);
    return {
      accessToken: this.signAccessToken({
        sub: user.id,
        tid: user.tenantId,
        sid: sessionId,
        aud: audience,
        iat: now,
        exp: now + this.accessTtlSeconds,
      }),
      refreshToken: refreshToken ?? "",
      expiresIn: this.accessTtlSeconds,
      tenant: { ...tenant, ...branding },
      user: authUser,
      needsTenantOnboarding: false,
    };
  }
}
