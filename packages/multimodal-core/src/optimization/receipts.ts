/** 中心按原optimization_result列分派此闭合联合，再回各服务作当前复权。 */
import { z } from "zod";
import { OptimizationReceiptSchema } from "./contracts";
import { PolicyReceiptSchema } from "./policy-contracts";
import { decodeOptimizationReceipt, type OptimizationOperationRow } from "./postgres";
import { decodePolicyReceipt, isPolicyReceipt } from "./policy-postgres";
import { PolicyInterventionReceipt } from "./policy-intervention-contracts";
import { decodePolicyInterventionReceipt, isPolicyInterventionReceipt } from "./policy-intervention-postgres";
import { CapacityForecastReceipt } from "./forecast-contracts";
import { decodeCapacityForecastReceipt, isCapacityForecastReceipt } from "./forecast-postgres";
import { PlanEtaReceipt } from "./eta-contracts";
import { decodePlanEtaReceipt, isPlanEtaReceipt } from "./eta-postgres";
import { RouteSearchReceipt } from "./route-contracts";
import { decodeRouteSearchReceipt, isRouteSearchReceipt } from "./route-postgres";
import { RoutePlanReceipt } from "./route-plan-contracts";
import { decodeRoutePlanReceipt, isRoutePlanReceipt } from "./route-plan-postgres";
import { RoutePreferenceReceipt } from "./route-preference-contracts";
import { decodeRoutePreferenceReceipt, isRoutePreferenceReceipt } from "./route-preference-postgres";
export const OptimizationOperationReceiptSchema = z.union([OptimizationReceiptSchema, PolicyReceiptSchema, PolicyInterventionReceipt, CapacityForecastReceipt, PlanEtaReceipt, RouteSearchReceipt, RoutePlanReceipt, RoutePreferenceReceipt]);
export function decodeOptimizationOperationReceipt(tenantId: string, operationId: string, row: OptimizationOperationRow) {
  if (isRoutePreferenceReceipt(row.optimizationResult)) return decodeRoutePreferenceReceipt(tenantId, operationId, row);
  if (isRoutePlanReceipt(row.optimizationResult)) return decodeRoutePlanReceipt(tenantId, operationId, row);
  if (isRouteSearchReceipt(row.optimizationResult)) return decodeRouteSearchReceipt(tenantId, operationId, row);
  if (isPlanEtaReceipt(row.optimizationResult)) return decodePlanEtaReceipt(tenantId, operationId, row);
  if (isCapacityForecastReceipt(row.optimizationResult)) return decodeCapacityForecastReceipt(tenantId, operationId, row);
  if (isPolicyInterventionReceipt(row.optimizationResult)) return decodePolicyInterventionReceipt(tenantId, operationId, row);
  return isPolicyReceipt(row.optimizationResult) ? decodePolicyReceipt(tenantId, operationId, row) : decodeOptimizationReceipt(tenantId, operationId, row);
}
