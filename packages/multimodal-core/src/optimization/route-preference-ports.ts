import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { OptimizationContext } from "./ports";
import type { PolicyContext } from "./policy-ports";
import type { RoutePreference, RoutePreferenceReceipt } from "./route-preference-contracts";
export type RoutePreferenceContext = OptimizationContext & PolicyContext & { store: OptimizationContext["store"] & PolicyContext["store"] & { routePreferences: RoutePreferenceRepository } };
export interface RoutePreferenceExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { principal: CorePrincipal; permission: "optimization:read" | "optimization:policy-manage" },
    work: (store: RoutePreferenceContext["store"], access: RoutePreferenceContext["access"]) => Promise<T>): Promise<T>;
}
export interface StoredRoutePreferenceReceipt extends RoutePreferenceReceipt { actorId: string; fingerprint: string }
export interface RoutePreferenceRepository {
  get(enterpriseId: string): Promise<RoutePreference | undefined>;
  version(enterpriseId: string, revision: number): Promise<RoutePreference | undefined>;
  save(value: RoutePreference, expectedRevision: number): Promise<void>;
  operation(id: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredRoutePreferenceReceipt }>;
  saveReceipt(value: StoredRoutePreferenceReceipt): Promise<void>;
}
export function routePreferenceAuditProjection(value: StoredRoutePreferenceReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId, targetType: "multimodal-route-preference",
    targetId: value.routePreferenceId, revision: value.revision, action: value.action, fingerprint: value.fingerprint };
}
