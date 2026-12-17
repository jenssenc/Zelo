/** 原计划领域负责保存/确认，优化只关联真实结果；采用事件参加同一原事务。 */
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { RouteSearchContext, RouteSearchExecution } from "./route-ports";
import type { RoutePlanLink, RoutePlanReceipt } from "./route-plan-contracts";
export type RoutePlanContext = RouteSearchContext & { store: RouteSearchContext["store"] & { routePlans: RoutePlanRepository } };
export interface RoutePlanExecution {
  run<T>(request: Parameters<RouteSearchExecution["run"]>[0], work: (store: RoutePlanContext["store"], access: RoutePlanContext["access"]) => Promise<T>): Promise<T>;
}
export interface StoredRoutePlanReceipt extends RoutePlanReceipt { actorId: string; fingerprint: string }
export interface RoutePlanRepository {
  get(id: string): Promise<RoutePlanLink | undefined>;
  version(id: string, revision: number): Promise<RoutePlanLink | undefined>;
  forSearch(enterpriseId: string, routeSearchId: string): Promise<RoutePlanLink[]>;
  findDraftOperation(enterpriseId: string, actorId: string, kind: "contract" | "project", planId: string): Promise<string | undefined>;
  save(value: RoutePlanLink, expectedRevision: number): Promise<void>;
  operation(id: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredRoutePlanReceipt }>;
  saveReceipt(value: StoredRoutePlanReceipt): Promise<void>;
}
export interface RoutePlanServices {
  plans: Pick<MultimodalTransportPlansService, "workflow" | "assertReadIn" | "projects">;
  events?: { appendIn(context: RoutePlanContext, event: { type: "route_plan_adopted"; tenantId: string; enterpriseId: string;
    operationId: string; link: RoutePlanLink; occurredAt: string }): Promise<void> };
}
export function routePlanAuditProjection(value: StoredRoutePlanReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId, targetType: "multimodal-route-plan",
    targetId: value.routePlanId, revision: value.revision, action: value.action, fingerprint: value.fingerprint };
}
