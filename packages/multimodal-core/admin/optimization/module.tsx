/** 原优化业务页面的单一装配入口；保留各页面的导航、权限、公共UI和原操作恢复。 */
import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { optimizationPages, carrierPolicyPages, capacityForecastPages, planEtaPages, routeSearchPages, capacityObservationPages } from "./index";

export function optimizationModulePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [...optimizationPages(), ...carrierPolicyPages(), ...capacityForecastPages(), ...planEtaPages(),
    ...routeSearchPages(), ...capacityObservationPages()];
}
