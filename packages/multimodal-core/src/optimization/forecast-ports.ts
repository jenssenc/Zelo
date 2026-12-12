/** 预测读取原计划/能力事实，持久化仅保存观察与预警办理；不产生货物或运力占用。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { OptimizationAccess, OptimizationStore } from "./ports";
import type { OptimizationPermission } from "./contracts";
import type { CapacityForecast, CapacityForecastQuery, CapacityForecastReceipt, CapacityForecastSource, ForecastOutcome, ForecastReference, ForecastScope } from "./forecast-contracts";
import type { ForecastOriginalRepository } from "./forecast-source-ports";
export type ForecastStore = OptimizationStore & { capacityForecasts: CapacityForecastRepository; forecastOriginals: ForecastOriginalRepository };
export interface ForecastContext { principal: CorePrincipal; store: ForecastStore; access: OptimizationAccess }
export interface ForecastExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: OptimizationPermission }, work: (store: ForecastStore, access: OptimizationAccess) => Promise<Result>): Promise<Result>;
}
export interface ForecastSources {
  /** 来源须完整枚举原对象/准确版本并按当前scope复权；complete不能由查询成功或无行推断。 */
  observeIn(context: ForecastContext, enterpriseId: string, scope: ForecastScope, at: Date): Promise<CapacityForecastSource>;
  /** 历史观察仍核当前业务读取范围，不能只凭保存过的JSON释放旧对象。 */
  assertReadIn(context: ForecastContext, enterpriseId: string, references: readonly ForecastReference[]): Promise<void>;
  /** 过窗后只核真实完成/取消和原占用解除；时间流逝不成为完成证据。 */
  outcomeIn(context: ForecastContext, forecast: CapacityForecast, at: Date): Promise<ForecastOutcome>;
}
export interface StoredCapacityForecastReceipt extends CapacityForecastReceipt { actorId: string; fingerprint: string }
export interface CapacityForecastRepository {
  get(id: string): Promise<CapacityForecast | undefined>;
  version(id: string, revision: number): Promise<CapacityForecast | undefined>;
  page(enterpriseId: string, query: CapacityForecastQuery): Promise<{ rows: CapacityForecast[]; total: number }>;
  history(enterpriseId: string, scope: ForecastScope): Promise<CapacityForecast[]>;
  save(value: CapacityForecast, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredCapacityForecastReceipt }>;
  saveReceipt(value: StoredCapacityForecastReceipt): Promise<void>;
}
export function forecastAuditProjection(value: StoredCapacityForecastReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId, targetType: "multimodal-capacity-forecast",
    targetId: value.forecastId, revision: value.revision, state: value.state, action: value.action, fingerprint: value.fingerprint };
}
