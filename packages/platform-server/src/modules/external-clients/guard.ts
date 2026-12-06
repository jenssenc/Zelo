/** 公开入口不带principal；客户入口沿原client Guard，管理入口沿原operator Guard与当前权限。 */
import { ForbiddenException, UnauthorizedException, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { PLATFORM_EXTERNAL_CLIENT_PATH, PLATFORM_CLIENT_MANAGE_PERMISSION } from "@rental-os/platform-contracts/external-client";
import { PLATFORM_PUBLIC_CORE_PATH } from "@rental-os/core-contracts/public-portal";
import { PLATFORM_CLIENT_AUTH_PATH } from "@rental-os/platform-contracts/client-session";
import { isObservable, lastValueFrom } from "rxjs";
import { matchableRequestPath } from "../../common/request-path";
import { enterRequestIdentity, getRequestIdentity } from "../../common/request-identity";
import type { RegisteredCoreHttpAccess } from "../../platform-auth.guard";
import { EXTERNAL_CLIENT_HTTP } from "./http";
import type { ExternalClientRuntime } from "./runtime";
export function withExternalClientGuard(previous: CanActivate, runtime: ExternalClientRuntime): CanActivate {
  return { canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ method: string; url: string; headers: Record<string, string | string[] | undefined> }>();
    const method = request.method.toUpperCase(), path = matchableRequestPath(request.url);
    if (path.startsWith(`${PLATFORM_CLIENT_AUTH_PATH}/`) || path.startsWith(`${PLATFORM_EXTERNAL_CLIENT_PATH}/`)
      || path.startsWith(`${PLATFORM_PUBLIC_CORE_PATH}/`) || path.startsWith("/platform/customer-management/")) {
      // 验证证明、邀请、私有账号和短时文件引用不进入浏览器/代理响应缓存。
      context.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>().setHeader("Cache-Control", "no-store");
    }
    if (method === "OPTIONS") return previous.canActivate(context);
    if (path.startsWith(`${PLATFORM_CLIENT_AUTH_PATH}/`)) return (async () => {
      runtime.assertReady(); await runtime.portal.site(request);
      const decision = previous.canActivate(context); return isObservable(decision) ? lastValueFrom(decision) : decision;
    })();
    const operation = EXTERNAL_CLIENT_HTTP.find(value => value.method === method && value.path === path);
    if (operation?.access === "operator") { runtime.assertReady(); return previous.canActivate(context); }
    if (operation || path.startsWith(`${PLATFORM_PUBLIC_CORE_PATH}/`)) return (async () => {
      runtime.assertReady(); const { tenantId } = await runtime.portal.site(request);
      if (!operation) { if (!runtime.portal.registered(method, path)) throw new ForbiddenException("公开操作未登记"); return true; }
      if (operation.access === "anonymous") return true;
      const header = request.headers.authorization, current = await runtime.auth.resolveAccessContext(typeof header === "string" ? header : undefined);
      if (!current || current.user.tenantId !== tenantId || current.user.identityKind !== "external" || current.user.mustChangePassword)
        throw new UnauthorizedException("需要当前官网的本人外部客户会话");
      enterRequestIdentity({ tenantId: current.user.tenantId, userId: current.user.id, audience: "client", accessSession: current.accessSession,
        permissions: [], dataScope: "own", isSaasAdmin: false, isPlatformAdmin: false }); return true;
    })();
    if (path === PLATFORM_EXTERNAL_CLIENT_PATH || path.startsWith(`${PLATFORM_EXTERNAL_CLIENT_PATH}/`) || path === PLATFORM_PUBLIC_CORE_PATH)
      throw new ForbiddenException("外部客户操作未登记");
    if (runtime.clientCoreHttp?.registered(method, path, "client")) return (async () => {
      const header = request.headers.authorization, current = await runtime.auth.resolveAccessContext(typeof header === "string" ? header : undefined);
      if (current) {
        const { tenantId } = await runtime.portal.site(request);
        if (current.user.tenantId !== tenantId) throw new UnauthorizedException("客户会话不属于当前官网");
      }
      const decision = previous.canActivate(context); return isObservable(decision) ? lastValueFrom(decision) : decision;
    })();
    return previous.canActivate(context);
  } };
}
export function withExternalClientManagementAccess(previous: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess {
  const find = (method: string, path: string) => EXTERNAL_CLIENT_HTTP.find(value => value.access === "operator" && value.method === method && value.path === path);
  return { registered(method, path, audience) { return audience === "operator" && Boolean(find(method, path)) || previous.registered(method, path, audience); },
    async authorize(method, path) {
      if (!find(method, path)) return previous.authorize(method, path);
      const identity = getRequestIdentity();
      if (identity?.audience !== "operator" || !identity.userId || identity.isSaasAdmin
        || !identity.isPlatformAdmin && (identity.dataScope !== "all" || !identity.permissions?.includes(PLATFORM_CLIENT_MANAGE_PERMISSION)))
        throw new ForbiddenException("客户管理需要当前租户完整范围与客户管理权限");
    } };
}
