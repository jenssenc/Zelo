/** 薄读取handler复用原项目检验来源；参数不授予保管权，查询不保存Quality或原操作收据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ProjectQualityParams } from "./http-contracts";
import type { ProjectQualitySources } from "./service";
export { MULTIMODAL_PROJECT_QUALITY_HTTP } from "./http-contracts";
export function createProjectQualityHttpHandlers(service: ProjectQualitySources) {
  return { projectQualitySources(principal: CorePrincipal, params: unknown, query: unknown) {
    const target = ProjectQualityParams.parse(params), input = query && typeof query === "object" && !Array.isArray(query) ? { ...query } as Record<string, unknown> : query;
    if (input && typeof input === "object") for (const key of ["offset", "limit"]) {
      const value = (input as Record<string, unknown>)[key]; if (typeof value === "string" && /^\d+$/.test(value)) (input as Record<string, unknown>)[key] = Number(value);
    }
    return service.page(principal, target.enterpriseId, target.id, input);
  } };
}
