/** ETA只读原计划/发到，再在原事务保存观察；不取得运输或项目协调执行权。 */
import type { ExecutionRequest } from "../service";
import type { OptimizationPermission } from "./contracts";
import type { OptimizationAccess } from "./ports";
import type { WaybillsStore } from "../waybills/ports";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalOrdersService } from "../orders/service";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { MultimodalWaybillsService } from "../waybills/service";
import type { PlanEtaObservation, PlanEtaQuery, PlanEtaReceipt } from "./eta-contracts";
export interface EtaServices {
  orders: Pick<MultimodalOrdersService, "assertReadIn">;
  plans: Pick<MultimodalTransportPlansService, "assertReadIn" | "workflow" | "projects">;
  waybills: Pick<MultimodalWaybillsService, "workflow" | "assertReadIn">;
}
export type EtaStore = WaybillsStore & { planEtas: PlanEtaRepository };
export interface EtaContext { principal: CorePrincipal; store: EtaStore; access: OptimizationAccess }
export interface EtaExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: OptimizationPermission }, work: (store: EtaStore, access: OptimizationAccess) => Promise<T>): Promise<T>;
}
export interface StoredPlanEtaReceipt extends PlanEtaReceipt { actorId: string; fingerprint: string }
export interface PlanEtaRepository {
  get(id: string): Promise<PlanEtaObservation | undefined>;
  page(enterpriseId: string, query: PlanEtaQuery): Promise<{ rows: PlanEtaObservation[]; total: number }>;
  save(value: PlanEtaObservation): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredPlanEtaReceipt }>;
  saveReceipt(receipt: StoredPlanEtaReceipt): Promise<void>;
}
export function planEtaAuditProjection(value: StoredPlanEtaReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId,
    targetType: "multimodal-plan-eta", targetId: value.etaId, revision: value.revision, state: "recorded", action: value.action, fingerprint: value.fingerprint };
}
