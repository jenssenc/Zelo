/** 九组普通办理只调用原服务；声明、原业务权限与收据规则保持，宿主继续提供当前principal。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { OptimizationModuleRouteName } from "./http-contracts";
import type { OptimizationModuleServices } from "./services";
import { createOptimizationHandlers } from "./http";
import { createCarrierPolicyHandlers } from "./policy-http";
import { createPolicyInterventionHandlers } from "./policy-intervention-http";
import { createRouteSearchHandlers } from "./route-http";
import { createRoutePlanHandlers } from "./route-plan-http";
import { createRoutePreferenceHandlers } from "./route-preference-http";
import { createPlanEtaHandlers } from "./eta-http";
import { createCapacityForecastHandlers } from "./forecast-http";
import { createCapacityObservationHandlers } from "./capacity-http";

export type OptimizationModuleHandler = (principal: CorePrincipal, params: unknown, input?: unknown) => Promise<unknown>;
export type OptimizationModuleHandlers = Readonly<Record<OptimizationModuleRouteName, OptimizationModuleHandler>>;
export function createOptimizationModuleHandlers(services: OptimizationModuleServices): OptimizationModuleHandlers {
  return {
    ...createOptimizationHandlers(services.optimization), ...createCarrierPolicyHandlers(services.carrierPolicies),
    ...createPolicyInterventionHandlers(services.carrierPolicies.interventions), ...createRouteSearchHandlers(services.routeSearches),
    ...createRoutePlanHandlers(services.routePlans), ...createRoutePreferenceHandlers(services.routePreferences),
    ...createPlanEtaHandlers(services.planEtas), ...createCapacityForecastHandlers(services.capacityForecasts),
    ...createCapacityObservationHandlers(services.capacityObservations)
  };
}
