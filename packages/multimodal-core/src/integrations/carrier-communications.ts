/** 原Core上下文到承运客服的窄桥接；复用同一仓储、Native及完整授权投影，不另开事务。 */
import { MultimodalError } from "../contracts";
import { multimodalNative } from "../postgres";
import type { MultimodalAccess, MultimodalRepository } from "../service";
import type { createCarrierManagement, CarrierManagementHost } from "../carrier-management";
import type { CommunicationContext, CommunicationSources } from "../communications/ports";
import type { MultimodalCommunicationService } from "../communications/service";
import type { CarrierManagementContext } from "./carriers/ports";
import type { CarrierSourceNative } from "./carrier-sources/ports";
import { createCarrierSupportCreationLookup } from "./carrier-logistics/support-creation-lookup";
import { withCarrierExchangeClosure } from "./carrier-logistics/intake";

function originalContext(context: CommunicationContext | CarrierManagementContext<CarrierSourceNative>, host: CarrierManagementHost) {
  const store = context.store as MultimodalRepository, access = context.access as MultimodalAccess;
  const originalNative = multimodalNative(store), native = host.transaction(originalNative);
  if (!Object.is(native, originalNative) || "$transaction" in native || "native" in context && context.native !== native
    || context.principal.audience !== "operator" || context.principal.tenantId !== access.tenantId
    || context.principal.subjectId !== access.userId
    || !Array.isArray(access.carrierPermissions) || !Array.isArray(access.communicationPermissions))
    throw new MultimodalError("denied", "承运客服必须使用原人工身份、完整权限及同一Native");
  return { store, access, principal: context.principal, native, tenantId: access.tenantId };
}
export function createCarrierCommunicationSources(
  management: ReturnType<typeof createCarrierManagement> | undefined,
  sources: CommunicationSources,
  host: CarrierManagementHost | undefined,
  delegatedBusinessClosure?: NonNullable<CommunicationSources["closure"]>,
  communication?: () => Pick<MultimodalCommunicationService, "assertSupport" | "sources">
): CommunicationSources {
  if (!management) return withCarrierExchangeClosure(sources);
  if (!host) throw new MultimodalError("state_conflict", "承运客服缺少原Native宿主");
  return management.composeCommunicationSources({ sources, delegatedBusinessClosure,
    supportCreationIn: communication ? async (context, supportId) => {
      const current = originalContext(context, host), original = communication();
      if (!original) throw new MultimodalError("state_conflict", "原MM20最终来源组合尚未就绪");
      // 在调用时取得最终同一实例；构造来源时不能另建MM20服务或缓存另一份授权。
      const lookup = createCarrierSupportCreationLookup({ communication: original,
        nativeIn: value => originalContext(value, host).native });
      return lookup.readIn(current.native, context, { supportId });
    } : undefined,
    joinIn: async context => originalContext(context, host),
    joinCommunicationIn: async context => originalContext(context, host)
  }).sources;
}
