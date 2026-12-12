/** 优化沿同一Core执行边界，只读运输权威；原操作仍写唯一multimodal_operations。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { MultimodalWaybillsService } from "../waybills/service";
import type { WaybillsAccess, WaybillsStore } from "../waybills/ports";
import type { Trip, Waybill } from "../waybills/contracts";
import type { DispatchCandidate, DispatchRun, OptimizationPermission, OptimizationQuery, OptimizationReceipt } from "./contracts";
export type OptimizationStore = WaybillsStore & { optimization: OptimizationRepository;
  routePreferences?: Pick<import("./route-preference-ports").RoutePreferenceRepository, "get" | "version"> };
export type OptimizationAccess = WaybillsAccess & { optimizationPermissions: readonly OptimizationPermission[] };
export interface OptimizationContext { principal: CorePrincipal; store: OptimizationStore; access: OptimizationAccess }
export interface OptimizationExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: OptimizationPermission },
    work: (store: OptimizationStore, access: OptimizationAccess) => Promise<Result>): Promise<Result>;
}
export interface StoredOptimizationReceipt extends OptimizationReceipt { actorId: string; fingerprint: string }
export interface OptimizationRepository {
  get(id: string): Promise<DispatchRun | undefined>;
  version(id: string, revision: number): Promise<DispatchRun | undefined>;
  page(enterpriseId: string, query: OptimizationQuery): Promise<{ rows: DispatchRun[]; total: number }>;
  save(value: DispatchRun, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredOptimizationReceipt }>;
  saveReceipt(value: StoredOptimizationReceipt): Promise<void>;
}
export interface OptimizationDependencies {
  waybills: Pick<MultimodalWaybillsService, "workflow" | "resources" | "assertReadIn">;
  /** 原费用业务提供本次准确运单/趟次成本；缺少时保留not_connected，不接受客户端金额。 */
  costs?: { readIn(context: OptimizationContext, waybill: Waybill, trip: Trip): Promise<DispatchCandidate["cost"]> };
}
export function optimizationAuditProjection(value: StoredOptimizationReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId,
    targetType: "multimodal-optimization", targetId: value.runId, revision: value.revision, state: value.state, action: value.action, fingerprint: value.fingerprint };
}
