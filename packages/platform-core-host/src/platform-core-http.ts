/** 公共Guard只准入受控模块的标准管理/范围/业务HTTP。最终对象及提交点仍由所属服务核验。 */
import { ForbiddenException, HttpException } from "@nestjs/common";
import { CoreAccessError } from "@rental-os/core-host";
import { coreAiConfigurationHttpPolicy, createCoreAiConfigurationOpenApi, CORE_AI_MEMBER_CAPABILITIES_HTTP } from "@rental-os/core-contracts/ai/http";
import { CORE_SCOPE_HTTP, CORE_SESSION_HTTP, coreManagementHttpPolicy,
  createCoreManagementOpenApi, createCoreScopeOpenApi, createCoreSessionOpenApi, composeCoreOpenApi,
  type CoreOpenApiSource, type PlatformOpenApiDocument } from "@rental-os/core-contracts";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { RegisteredCoreHttpAccess } from "@rental-os/platform-server";
import type { CoreHostHttpApplication } from "./core-host.module";

export function createPlatformCoreHttpAccess(application: CoreHostHttpApplication): RegisteredCoreHttpAccess {
  const method = (verb: string) => {
    const upper = verb.toUpperCase();
    return upper === "HEAD" ? "GET" : upper;
  };
  const selfRoute = (verb: string, path: string) => verb === CORE_SESSION_HTTP.method && path === `/${CORE_SESSION_HTTP.path}`
    || verb === CORE_SCOPE_HTTP.method && path === `/${CORE_SCOPE_HTTP.path}`;
  const memberCapabilities = (verb: string, path: string) => verb === CORE_AI_MEMBER_CAPABILITIES_HTTP.method
    && path === `/${CORE_AI_MEMBER_CAPABILITIES_HTTP.path}`;
  return {
    registered(verb, path, audience) {
      const readMethod = method(verb);
      return Boolean(coreManagementHttpPolicy(readMethod, path) || coreAiConfigurationHttpPolicy(readMethod, path) || selfRoute(readMethod, path)
        || audience === "operator" && memberCapabilities(readMethod, path)
        || application.http.resolve(verb, path, audience));
    },
    async authorize(verb, path) {
      const identity = getRequestIdentity();
      if (!identity?.userId || identity.audience !== "operator") throw new ForbiddenException("缺少当前Core操作身份");
      const readMethod = method(verb);
      if (memberCapabilities(readMethod, path)) {
        if (identity.isSaasAdmin) throw new ForbiddenException("平台运营身份不自动取得企业工作能力");
        return; // 同源服务继续核当前租户/成员、配置和逐项业务权限。
      }
      const policy = coreManagementHttpPolicy(readMethod, path) ?? coreAiConfigurationHttpPolicy(readMethod, path);
      if (policy) {
        const permissions = identity.permissions ?? [];
        const canManage = policy.audience === "saas" ? identity.isSaasAdmin && hasEffectivePermission(permissions, policy.permission)
          : !identity.isSaasAdmin && (identity.isPlatformAdmin || identity.dataScope === "all" && hasEffectivePermission(permissions, policy.permission));
        if (!canManage) throw new ForbiddenException("当前主体缺少对应Core管理权限");
        return;
      }
      if (selfRoute(readMethod, path)) return;
      try { await application.authorizeHttp(verb, path); }
      catch (error) {
        if (error instanceof CoreAccessError) throw new HttpException({ code: error.code, message: error.message },
          error.code === "denied" ? 403 : error.code === "core_unavailable" ? 503 : 409);
        throw error;
      }
    }
  };
}

export function createPlatformCoreOpenApi(platform: PlatformOpenApiDocument, sources: readonly CoreOpenApiSource[] = []) {
  const document = structuredClone(platform);
  // 标准管理片段属于平台；Core片段仍通过其命名空间和公共schema引用校验。
  for (const contribution of [createCoreManagementOpenApi(), createCoreSessionOpenApi(), createCoreScopeOpenApi(), createCoreAiConfigurationOpenApi()]) {
    for (const [path, operations] of Object.entries(contribution.paths)) {
      if (document.paths[path]) throw new Error("公共Core接口文档路径与平台重复");
      document.paths[path] = operations;
    }
    for (const [name, schema] of Object.entries(contribution.schemas)) {
      if (document.components.schemas[name]) throw new Error("公共Core接口文档schema与平台重复");
      document.components.schemas[name] = schema;
    }
  }
  const composed = composeCoreOpenApi(document, sources);
  if (!composed.document) throw new Error(composed.issues.map(issue => `${issue.field}: ${issue.message}`).join("\n"));
  return composed.document;
}
