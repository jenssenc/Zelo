/** 检验文件宿主的同Native业务参加者；只核原对象、企业及办理阶段，不读取文件、不调用模型或授文件/外发权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { withMultimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalAccess, MultimodalRepository } from "../../service";
import type { MultimodalResourceSafetyService } from "../../resource-safety/service";
import type { MultimodalHandoversService } from "../../handovers/service";
import { InspectionMaterialDocumentBasis, InspectionMaterialDocumentTarget } from "../../resource-safety/material-document-contracts";

export interface InspectionMaterialDocumentCore {
  principal: CorePrincipal; store: MultimodalRepository; access: MultimodalAccess;
  services: { safety?: Pick<MultimodalResourceSafetyService, "inspectionMaterialDocumentBasisIn">;
    handovers?: Pick<MultimodalHandoversService, "workflow" | "quality"> };
  /** 原当前企业Core/Auth范围复权；普通文件与Task宿主分别提供自己的真实准入，不能用恒真回调。 */
  revalidate(purpose: "read" | "write"): Promise<void>;
}
export interface InspectionMaterialDocumentAuthority {
  authorizeIn(tx: MultimodalSqlTransaction, core: InspectionMaterialDocumentCore, target: unknown, write: boolean): Promise<InspectionMaterialDocumentBasis>;
}
const denied = (): never => { throw new MultimodalError("denied", "检验文件缺少原企业、当前范围或同一Native业务依据"); };
function current(core: InspectionMaterialDocumentCore) {
  const access = core.access;
  if (core.principal.audience !== "operator" || core.principal.tenantId !== access.tenantId || core.principal.subjectId !== access.userId
    || access.supervisionRead || !["all", "organization", "own"].includes(access.dataScope)
    || access.dataScope === "organization" && !access.organizationId || typeof core.revalidate !== "function") return denied();
}
function snapshot(core: InspectionMaterialDocumentCore) {
  return requestFingerprint([core.principal, core.access.tenantId, core.access.userId, core.access.dataScope, core.access.organizationId,
    core.access.supervisionRead, core.access.resourceSafetyPermissions, core.access.handoverPermissions,
    core.access.orderPermissions, core.access.planPermissions, core.access.transportPermissions, core.access.waybillPermissions]);
}
export function createInspectionMaterialDocumentAuthority(): InspectionMaterialDocumentAuthority {
  return { async authorizeIn(tx, core, input, write) {
    current(core); if (typeof write !== "boolean") return denied();
    const target = InspectionMaterialDocumentTarget.parse(input), store = core.store, principal = core.principal,
      access = core.access, services = core.services, safety = services.safety, handovers = services.handovers,
      workflow = handovers?.workflow, quality = handovers?.quality, fixed = snapshot(core),
      repositories = [store.resourceSafety, store.handovers, store.orders, store.transportPlans, store.waybills, store.transportResources];
    return withMultimodalNative(store, async native => {
      const assert = () => {
        current(core);
        if (!tx || typeof tx !== "object" || "$transaction" in tx || tx !== native || core.store !== store || core.principal !== principal
          || core.access !== access || core.services !== services || core.services.safety !== safety || core.services.handovers !== handovers
          || handovers?.workflow !== workflow || handovers?.quality !== quality || snapshot(core) !== fixed
          || [store.resourceSafety, store.handovers, store.orders, store.transportPlans, store.waybills, store.transportResources]
            .some((value, index) => value !== repositories[index])) return denied();
      };
      assert(); await core.revalidate(write ? "write" : "read"); assert();
      let result: InspectionMaterialDocumentBasis;
      if (target.kind === "resource") {
        if (!safety) throw new MultimodalError("state_conflict", "原检查文件业务来源未接");
        result = await safety.inspectionMaterialDocumentBasisIn({ store, access }, target, write);
      } else {
        if (!quality || !workflow) throw new MultimodalError("state_conflict", "原货物检验文件业务来源未接");
        result = await quality.materialDocumentBasisIn(workflow.context(principal, { store, access }), target, write);
      }
      assert(); await core.revalidate(write ? "write" : "read"); assert();
      return InspectionMaterialDocumentBasis.parse(result);
    });
  } };
}
