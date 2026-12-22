/** 受信宿主显式包装原Guard；客户只进入固定认证操作或登记client业务，其他请求继续原Guard。 */
import { ForbiddenException, UnauthorizedException, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { isObservable, lastValueFrom } from "rxjs";
import { PLATFORM_CLIENT_AUTH_PATH } from "@rental-os/platform-contracts/client-session";
import { indexHttpOperations, normalizeHttpReadMethod } from "../../common/http-operation-index";
import { enterRequestIdentity } from "../../common/request-identity";
import { matchableRequestPath } from "../../common/request-path";
import { PLATFORM_CLIENT_AUTH_HTTP } from "./http";
import type { PlatformClientAuthService } from "./service";

export interface RegisteredClientCoreHttpAccess {
  registered(method: string, path: string, audience: "client"): boolean;
  authorize(method: string, path: string): Promise<unknown>;
}
const indexedClientAuthHttp = indexHttpOperations(PLATFORM_CLIENT_AUTH_HTTP);
export function withPlatformClientGuard(ordinary: CanActivate, auth: PlatformClientAuthService,
  cores?: RegisteredClientCoreHttpAccess): CanActivate {
  return { canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ method: string; url: string; headers: Record<string, string | string[] | undefined> }>();
    const method = request.method.toUpperCase(), path = matchableRequestPath(request.url);
    const normalizedMethod = normalizeHttpReadMethod(method);
    const policy = indexedClientAuthHttp(normalizedMethod, path);
    if (method === "OPTIONS") return ordinary.canActivate(context);
    if (!policy && (path === PLATFORM_CLIENT_AUTH_PATH || path.startsWith(`${PLATFORM_CLIENT_AUTH_PATH}/`)))
      throw new ForbiddenException("客户认证操作未登记");
    if (policy?.anonymous) return true;
    if (!policy && !cores?.registered(normalizedMethod, path, "client")) return ordinary.canActivate(context);
    return (async () => {
      const header = request.headers.authorization;
      const current = await auth.resolveAccessContext(Array.isArray(header) ? header[0] : header);
      if (!current) {
        if (!policy) {
          const result = ordinary.canActivate(context);
          return isObservable(result) ? lastValueFrom(result) : result;
        }
        throw new UnauthorizedException("请先登录客户入口");
      }
      if (!policy && current.user.mustChangePassword) throw new ForbiddenException("首次登录或密码重置后必须先修改密码");
      enterRequestIdentity({ tenantId: current.user.tenantId, userId: current.user.id, audience: "client",
        accessSession: current.accessSession, isSaasAdmin: false, isPlatformAdmin: false, permissions: [], dataScope: "own" });
      if (!policy) await cores!.authorize(normalizedMethod, path);
      return true;
    })();
  } };
}
