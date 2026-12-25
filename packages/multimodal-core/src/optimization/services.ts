/** 只组合原优化服务；原运输实例、权限、仓储、Native及真实费用／政策参加者由宿主供给。 */
import type { MultimodalOrdersService } from "../orders/service";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { MultimodalWaybillsService } from "../waybills/service";
import type { OptimizationDependencies, OptimizationExecution } from "./ports";
import type { CarrierPolicyDependencies, PolicyExecution } from "./policy-ports";
import type { RouteSearchExecution, RouteSearchServices } from "./route-ports";
import type { RoutePlanExecution, RoutePlanServices } from "./route-plan-ports";
import type { RoutePreferenceExecution } from "./route-preference-ports";
import type { EtaExecution } from "./eta-ports";
import type { ForecastExecution } from "./forecast-ports";
import { MultimodalOptimizationService } from "./service";
import { MultimodalCarrierPolicyService } from "./policy-service";
import { MultimodalRouteSearchService } from "./route-service";
import { MultimodalRoutePlanService } from "./route-plan-service";
import { MultimodalRoutePreferenceService } from "./route-preference-service";
import { MultimodalPlanEtaService } from "./eta-service";
import { MultimodalCapacityForecastService } from "./forecast-service";
import { MultimodalCapacityObservationService } from "./capacity-service";
import { createCapacityForecastSources } from "./forecast-sources";

export type OptimizationModuleExecution = OptimizationExecution & PolicyExecution & RouteSearchExecution & RoutePlanExecution
  & RoutePreferenceExecution & EtaExecution & ForecastExecution;
export interface OptimizationModuleContext {
  execution: OptimizationModuleExecution;
  /** 先完成原运输服务初始化；此工厂不从尚未装配的全局对象提前取得实例。 */
  original: { orders: MultimodalOrdersService; plans: MultimodalTransportPlansService; waybills: MultimodalWaybillsService };
  dispatchCosts?: OptimizationDependencies["costs"];
  routeCosts?: RouteSearchServices["costs"];
  policyDependencies?: CarrierPolicyDependencies;
  events?: RoutePlanServices["events"];
  clock?: () => Date;
}
export interface OptimizationModuleServices {
  optimization: MultimodalOptimizationService;
  carrierPolicies: MultimodalCarrierPolicyService;
  routeSearches: MultimodalRouteSearchService;
  routePlans: MultimodalRoutePlanService;
  routePreferences: MultimodalRoutePreferenceService;
  planEtas: MultimodalPlanEtaService;
  capacityForecasts: MultimodalCapacityForecastService;
  capacityObservations: MultimodalCapacityObservationService;
}

export function createOptimizationModuleServices(context: OptimizationModuleContext): OptimizationModuleServices {
  const { execution, original, clock } = context;
  if (typeof execution?.run !== "function" || !original?.orders?.projects || !original.plans?.projects
    || !original.waybills?.workflow || typeof original.waybills.assertReadIn !== "function")
    throw new Error("原优化子域缺少已初始化的运输服务或同Native执行器");
  const optimization = new MultimodalOptimizationService(execution, { waybills: original.waybills, costs: context.dispatchCosts }, clock);
  const carrierPolicies = new MultimodalCarrierPolicyService(execution, context.policyDependencies ?? {}, clock);
  const routeSearches = new MultimodalRouteSearchService(execution, optimization,
    { orders: original.orders, waybills: original.waybills, plans: original.plans, costs: context.routeCosts }, clock);
  return {
    optimization, carrierPolicies, routeSearches,
    routePlans: new MultimodalRoutePlanService(execution, routeSearches, { plans: original.plans, events: context.events }, clock),
    routePreferences: new MultimodalRoutePreferenceService(execution, optimization, carrierPolicies, clock),
    planEtas: new MultimodalPlanEtaService(execution, optimization, original, clock),
    capacityForecasts: new MultimodalCapacityForecastService(execution, optimization, createCapacityForecastSources(original), clock),
    capacityObservations: new MultimodalCapacityObservationService(execution, optimization, clock)
  };
}
