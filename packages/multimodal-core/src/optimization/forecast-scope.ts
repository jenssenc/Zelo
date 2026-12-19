/** 路线按原节点身份分组；版本仍保留在依据中，不能因节点换版把同一路线历史误计为零。 */
import type { ForecastScope } from "./forecast-contracts";
import { optimizationHash } from "./observe";
export function forecastRouteMatches(left: ForecastScope["route"], right: ForecastScope["route"]) {
  return left === null || right !== null && left.from.id === right.from.id && left.to.id === right.to.id;
}
export function forecastScopeKey(scope: ForecastScope, withWindow = false) {
  return optimizationHash({ mode: scope.mode, unit: scope.unit, region: scope.region, task: scope.task,
    route: scope.route ? { from: scope.route.from.id, to: scope.route.to.id } : null, window: withWindow ? scope.window : null });
}
