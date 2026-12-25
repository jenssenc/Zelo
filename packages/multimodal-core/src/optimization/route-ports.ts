/** 路径来源读取原领域；成本只能由原费用参加者在同事务提供，不能接受客户端金额。 */
import type { Order } from "../orders/contracts";
import type { MultimodalOrdersService } from "../orders/service";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { MultimodalWaybillsService } from "../waybills/service";
import type { OptimizationContext, OptimizationStore } from "./ports";
import type { RouteCandidate, RouteLegObservation, RouteSearchObservation, RouteSearchReceipt, RouteSearchQuery } from "./route-contracts";
import type { ExecutionRequest } from "../service";
import type { OptimizationPermission } from "./contracts";
export interface RouteSearchServices {
  orders: Pick<MultimodalOrdersService, "assertReadIn" | "projects">;
  waybills: Pick<MultimodalWaybillsService, "workflow" | "resources" | "assertReadIn">;
  plans?: Pick<MultimodalTransportPlansService, "assertReadIn">;
  costs?: { readIn(context: OptimizationContext, order: Order, legs: readonly RouteLegObservation[]): Promise<RouteCandidate["cost"]> };
}
export type RouteSearchContext = OptimizationContext & { store: OptimizationStore & { routeSearches: RouteSearchRepository } };
export interface RouteSearchExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: OptimizationPermission }, work: (store: RouteSearchContext["store"], access: RouteSearchContext["access"]) => Promise<T>): Promise<T>;
}
export interface StoredRouteSearchReceipt extends RouteSearchReceipt { actorId: string; fingerprint: string }
export interface RouteSearchRepository {
  get(id: string): Promise<RouteSearchObservation | undefined>;
  page(enterpriseId: string, query: RouteSearchQuery): Promise<{ rows: RouteSearchObservation[]; total: number }>;
  save(value: RouteSearchObservation): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredRouteSearchReceipt }>;
  saveReceipt(value: StoredRouteSearchReceipt): Promise<void>;
}
export function routeSearchAuditProjection(value: StoredRouteSearchReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId, targetType: "multimodal-route-search",
    targetId: value.routeSearchId, revision: value.revision, action: value.action, fingerprint: value.fingerprint };
}
