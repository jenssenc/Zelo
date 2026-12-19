/** 只声明本Core的tenant绑定及可读数据范围；实际迁移/结构准入由原宿主观察。 */
import { isCoreVersionSupported, type CoreBinding, type CoreScopeRequest, type CoreServerContribution } from "@rental-os/core-contracts";
import { MULTIMODAL_CORE_ID, MULTIMODAL_CORE_VERSION, MULTIMODAL_DATA_READABLE } from "./contracts";
export function createMultimodalServer(authority: {
  resolveAuthorizedBinding(request: CoreScopeRequest): Promise<CoreBinding | undefined>;
  assessRemoval: NonNullable<CoreServerContribution["assessRemoval"]>;
}): CoreServerContribution {
  return { coreId: MULTIMODAL_CORE_ID, implementationVersion: MULTIMODAL_CORE_VERSION,
    async resolveScope(request) {
      if (request.scope.coreId !== MULTIMODAL_CORE_ID || !["operator", "client"].includes(request.principal.audience)
        || request.scope.tenantId !== request.principal.tenantId || request.scope.container) return { status: "denied" };
      const binding = await authority.resolveAuthorizedBinding(request);
      if (!binding) return { status: "unbound" };
      if (binding.tenantId !== request.principal.tenantId || binding.coreId !== MULTIMODAL_CORE_ID || binding.container) return { status: "denied" };
      return { status: "resolved", binding };
    },
    async readReadiness(binding) {
      return binding.coreId === MULTIMODAL_CORE_ID && !binding.container && isCoreVersionSupported(binding.dataVersion, MULTIMODAL_DATA_READABLE)
        ? { status: "ready" } : { status: "unavailable", code: "multimodal_binding", message: "多式联运绑定或数据版本不兼容" };
    }, assessRemoval: authority.assessRemoval
  };
}
