/** 包管理各组固定路由共享 SaaS 准入。仅索引声明，每次授权仍从当前请求取身份。 */
import { ForbiddenException } from "@nestjs/common";
import type { RegisteredCoreHttpAccess } from "@rental-os/platform-server";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { CORE_PACKAGE_HTTP_BASE } from "./core-package-ports";

const prefix = `/${CORE_PACKAGE_HTTP_BASE}/`;
const denied = () => new ForbiddenException("当前主体缺少 SaaS Core 包管理权限");

export function corePackageAccess(routes: Record<string, { method: string; path: string }>,
  unregistered: () => Error = denied): RegisteredCoreHttpAccess {
  const paths = new Map<string, Set<string>>();
  for (const route of Object.values(routes)) {
    const methods = paths.get(prefix + route.path) ?? new Set<string>();
    methods.add(route.method);
    if (route.method === "GET") methods.add("HEAD");
    paths.set(prefix + route.path, methods);
  }
  const matches = (verb: string, path: string) => paths.get(path)?.has(verb.toUpperCase()) === true;
  return {
    registered: (verb, path, audience) => audience === "operator" && matches(verb, path),
    async authorize(verb, path) {
      if (!matches(verb, path)) throw unregistered();
      const identity = getRequestIdentity(), permissions = identity?.permissions ?? [];
      if (!identity?.userId || identity.audience !== "operator" || !identity.isSaasAdmin
        || !permissions.includes("*") && !permissions.includes("system:tenant:manage")) throw denied();
    }
  };
}
