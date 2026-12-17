/** MM17真实读源装配：同事务原合同/计划、资源安全、占用和历史观察；不接受客户端总额。 */
import { MultimodalError } from "../contracts";
import { planConflict } from "../transport-plans/rules";
import { CapacityForecastSource } from "./forecast-contracts";
import type { ForecastSources } from "./forecast-ports";
import { forecastNode, observeForecastDemand } from "./forecast-demand-source";
import { observeForecastCapacity } from "./forecast-capacity-source";
import { assertForecastReferences, forecastRef, type ForecastOriginalServices } from "./forecast-source-access";
import { forecastHistoryWindows } from "./forecast-rules";
import { observeForecastOutcome } from "./forecast-outcome";
export function createCapacityForecastSources(original: ForecastOriginalServices): ForecastSources {
  return {
    assertReadIn: (context, enterpriseId, references) => assertForecastReferences(context, enterpriseId, references, original),
    outcomeIn: (context, forecast, now) => observeForecastOutcome(context, forecast, now, original),
    async observeIn(context, enterpriseId, scope, now) {
      await original.waybills.workflow.enterprise(context, enterpriseId, "waybills:read");
      const scopeReferences = [];
      if (scope.route) {
        const from = await forecastNode(context, scope.route.from), to = await forecastNode(context, scope.route.to);
        if (scope.region !== null && scope.region !== from.data.region) planConflict("预测起点区域与原线路节点不符");
        scopeReferences.push(forecastRef("transport", from), forecastRef("transport", to));
        await assertForecastReferences(context, enterpriseId, scopeReferences, original);
      }
      const windows = forecastHistoryWindows(scope, now), current = await observeForecastDemand(context, enterpriseId, scope, now, original),
        capacity = await observeForecastCapacity(context, enterpriseId, scope, now, original), periods: CapacityForecastSource["periods"] = [];
      const missing = [...current.missing, ...capacity.missing];
      // 同一个原事务顺序读取各截止版本，不跨事务拼接四个活动HEAD。
      for (const window of windows) {
        const history = await observeForecastDemand(context, enterpriseId, { ...scope, window }, new Date(window.until), original);
        periods.push({ window, coverage: history.coverage, demand: history.demand, evidence: "该完整周期结束时原合同、计划与已接受委托的准确版本；按本企业段任务量统计" });
        missing.push(...history.missing);
      }
      const histories = await context.store.capacityForecasts.history(enterpriseId, scope), historicalForecasts: CapacityForecastSource["historicalForecasts"] = [];
      for (const value of histories) {
        if (value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId) planConflict("原历史预测不属于当前企业");
        if (value.preview.expectedDemand === null || Date.parse(value.createdAt) > Date.parse(value.preview.scope.window.from)) continue;
        try { await assertForecastReferences(context, enterpriseId, value.preview.references, original); }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
        historicalForecasts.push({ reference: forecastRef("forecast", value), scope: value.preview.scope, predicted: value.preview.expectedDemand, madeAt: value.createdAt });
      }
      const uniqueMissing = [...new Set(missing)].sort();
      return CapacityForecastSource.parse({ tenantId: context.access.tenantId, enterpriseId, scope, observedAt: now.toISOString(),
        sourceVersion: "original-plan-capacity-v1", scopeReferences, unmappedCapacityReferences: capacity.references,
        demandCoverage: current.coverage, capacityCoverage: capacity.coverage,
        demand: current.demand, capacities: capacity.capacities, periods, historicalForecasts: historicalForecasts.sort((a, b) => a.reference.id.localeCompare(b.reference.id)),
        missing: uniqueMissing.length > 99 ? [...uniqueMissing.slice(0, 99), `另有${uniqueMissing.length - 99}项来源限制，请逐项查看原资源及任务`] : uniqueMissing });
    }
  };
}
