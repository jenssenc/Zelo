/** 浏览器与原Guard聚合九组既有HTTP/schema声明；不加载优化服务、仓储、Nest或另建请求协议。 */
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { MULTIMODAL_OPTIMIZATION_HTTP } from "./http";
import { MULTIMODAL_CARRIER_POLICY_HTTP } from "./policy-http";
import { MULTIMODAL_POLICY_INTERVENTION_HTTP } from "./policy-intervention-http";
import { MULTIMODAL_ROUTE_SEARCH_HTTP } from "./route-http";
import { MULTIMODAL_ROUTE_PLAN_HTTP } from "./route-plan-http";
import { MULTIMODAL_ROUTE_PREFERENCE_HTTP } from "./route-preference-http";
import { MULTIMODAL_PLAN_ETA_HTTP } from "./eta-http";
import { MULTIMODAL_CAPACITY_FORECAST_HTTP } from "./forecast-http";
import { MULTIMODAL_CAPACITY_OBSERVATION_HTTP } from "./capacity-http";

export type OptimizationModuleRouteName = "optimizationPage" |
  "optimizationGet" |
  "optimizationPreview" |
  "optimizationSave" |
  "optimizationSelect" |
  "optimizationDiscard" |
  "optimizationAssignment" |
  "optimizationResult" |
  "carrierPolicyPage" |
  "carrierPolicyGet" |
  "carrierPolicySave" |
  "carrierPolicyPreview" |
  "carrierPolicySimulate" |
  "carrierPolicySubmit" |
  "carrierPolicyEnable" |
  "carrierPolicyResume" |
  "carrierPolicyPause" |
  "carrierPolicyRevoke" |
  "carrierPolicyReconcileUsage" |
  "carrierPolicyAcknowledgeUsage" |
  "policyInterventionPage" |
  "policyInterventionGet" |
  "policyInterventionAcknowledge" |
  "routeSearchGet" |
  "routeSearchPage" |
  "routeSearchSave" |
  "routeSearchPreview" |
  "routePlanPrepare" |
  "routePlanLink" |
  "routePlanLinks" |
  "routePlanGet" |
  "routePlanAdopt" |
  "routePreferenceGet" |
  "routePreferenceSave" |
  "planEtaPrepare" |
  "planEtaPage" |
  "planEtaGet" |
  "planEtaPreview" |
  "planEtaSave" |
  "capacityForecastPage" |
  "capacityForecastGet" |
  "capacityForecastPreview" |
  "capacityForecastSave" |
  "capacityForecastHandle" |
  "capacityForecastResolve" |
  "capacityForecastClosurePreview" |
  "capacityForecastClose" |
  "capacityObserve";
export const MULTIMODAL_OPTIMIZATION_MODULE_HTTP: Readonly<Record<OptimizationModuleRouteName, SubdomainHttpRoute>> = {
  ...MULTIMODAL_OPTIMIZATION_HTTP, ...MULTIMODAL_CARRIER_POLICY_HTTP, ...MULTIMODAL_POLICY_INTERVENTION_HTTP,
  ...MULTIMODAL_ROUTE_SEARCH_HTTP, ...MULTIMODAL_ROUTE_PLAN_HTTP, ...MULTIMODAL_ROUTE_PREFERENCE_HTTP,
  ...MULTIMODAL_PLAN_ETA_HTTP, ...MULTIMODAL_CAPACITY_FORECAST_HTTP, ...MULTIMODAL_CAPACITY_OBSERVATION_HTTP
};
