/** 确定性同口径预测：历史四期均值与已确认任务取大，确认供给减停用，已有占用另列。 */
import { add, compare, decimal, divide, exact, fixed, subtract } from "../billing/decimal";
import { planConflict } from "../transport-plans/rules";
import { optimizationHash } from "./observe";
import { CapacityForecastPreview, CapacityForecastSource, type ForecastDemandFact, type ForecastCapacityFact, type ForecastReference, type ForecastScope } from "./forecast-contracts";
import { forecastDecimal } from "./forecast-numbers";
import { forecastRouteMatches, forecastScopeKey } from "./forecast-scope";
type Value = ReturnType<typeof exact>;
const zero = () => exact(0n), same = (a: unknown, b: unknown) => optimizationHash(a) === optimizationHash(b);
const render = (value: Value) => fixed(value, 8, "half_up");
const signed = (value: Value) => `${value.numerator < 0n ? "-" : ""}${render(exact(value.numerator < 0n ? -value.numerator : value.numerator, value.denominator))}`;
function window(scope: ForecastScope) {
  const from = Date.parse(scope.window.from), until = Date.parse(scope.window.until);
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) planConflict("预测窗口须为明确的正时间桶");
  if (scope.route?.from.id === scope.route?.to.id && scope.route) planConflict("预测线路起讫不能为同一节点");
  return { from, until, duration: until - from };
}
export function forecastHistoryWindows(scope: ForecastScope, now: Date) {
  const target = window(scope);
  if (!Number.isFinite(now.getTime())) planConflict("预测截止时间无效");
  const historyEnd = target.from > now.getTime() ? target.from - Math.ceil((target.from - now.getTime()) / target.duration) * target.duration : target.from;
  return Array.from({ length: 4 }, (_, index) => ({ from: new Date(historyEnd - (4 - index) * target.duration).toISOString(),
    until: new Date(historyEnd - (3 - index) * target.duration).toISOString() }));
}
function matches(scope: ForecastScope, fact: Pick<ForecastDemandFact, "mode" | "unit" | "region"> & { route: ForecastCapacityFact["route"] }) {
  return scope.mode === fact.mode && scope.unit === fact.unit && (scope.region === null || fact.region === scope.region)
    && forecastRouteMatches(scope.route, fact.route);
}
function unique<T extends { key: string }>(values: readonly T[], kind: string) {
  const rows = new Map<string, T>();
  for (const value of values) {
    const previous = rows.get(value.key);
    if (previous && !same(previous, value)) planConflict(`同一${kind}来源出现冲突版本或数量，不能求和`);
    rows.set(value.key, value);
  }
  return [...rows.values()];
}
function demand(scope: ForecastScope, rows: readonly ForecastDemandFact[]) {
  const { from, until } = window(scope), selected = unique(rows, "需求").filter(row => matches(scope, row) && (scope.task === "all" || row.task === scope.task)
    && Date.parse(row.at) >= from && Date.parse(row.at) < until);
  const complete = selected.every(row => row.quantity !== null);
  return { selected, total: complete ? selected.reduce((sum, row) => add(sum, decimal(row.quantity!)), zero()) : null };
}
function refs(values: ForecastReference[]) { return [...new Map(values.map(value => [`${value.kind}:${value.id}:${value.revision}`, value])).values()]
  .sort((a, b) => `${a.kind}:${a.id}:${a.revision}`.localeCompare(`${b.kind}:${b.id}:${b.revision}`)); }
/** 来源参加者已按当前对象复权；这里仍核租户、请求、时间与重复来源，不能相信前端汇总。 */
export function calculateCapacityForecast(input: CapacityForecastSource, expected: { tenantId: string; enterpriseId: string; scope: ForecastScope }, now: Date): CapacityForecastPreview {
  const source = CapacityForecastSource.parse(input), target = window(source.scope);
  if (source.tenantId !== expected.tenantId || source.enterpriseId !== expected.enterpriseId || !same(source.scope, expected.scope)) planConflict("预测来源与当前租户、企业和查询口径不符");
  if (!Number.isFinite(now.getTime()) || Date.parse(source.observedAt) > now.getTime() || target.until <= now.getTime()) planConflict("预测来源不能来自未来，目标窗口须尚未结束");
  const windows = forecastHistoryWindows(source.scope, now);
  const missing = [...source.missing], allReferences: ForecastReference[] = [...source.scopeReferences, ...source.unmappedCapacityReferences];
  const periods = source.periods.map((period, index) => {
    if (period.window.from !== windows[index].from || period.window.until !== windows[index].until
      || Date.parse(period.window.until) > now.getTime()) planConflict("须使用目标时间桶之前最近四个已结束且连续同长周期");
    const result = demand({ ...source.scope, window: period.window }, period.demand), complete = period.coverage === "complete" && result.total !== null;
    const references = refs(result.selected.flatMap(row => [row.reference, ...row.references])); allReferences.push(...references);
    return { window: period.window, coverage: complete ? "complete" as const : period.coverage === "not_connected" ? "not_connected" as const : "incomplete" as const,
      quantity: complete ? render(result.total!) : null, references };
  });
  const current = demand(source.scope, source.demand), confirmed = source.demandCoverage === "complete" ? current.total : null;
  const taskTotal = (key: "dispatchedQuantity" | "pendingQuantity") => source.demandCoverage !== "complete" || current.selected.some(row => row[key] === null)
    ? null : render(current.selected.reduce((total, row) => add(total, decimal(row[key]!)), zero()));
  allReferences.push(...current.selected.flatMap(row => [row.reference, ...row.references]));
  if (confirmed === null) missing.push("当前已确认需求来源不完整，不把未取得的任务量解释为零");
  const samples = periods.filter(period => period.quantity !== null), baseline = samples.length === 4
    ? divide(samples.reduce((sum, period) => add(sum, forecastDecimal(period.quantity!)), zero()), exact(4n)) : null;
  if (samples.length < 4) missing.push("同口径完整历史不足四期，历史基准不可用");
  const estimated = confirmed === null ? null : baseline && compare(baseline, confirmed) > 0 ? baseline : confirmed;
  const capacities = unique(source.capacities, "能力").filter(row => matches(source.scope, row)
    && Date.parse(row.at) >= target.from && Date.parse(row.at) < target.until);
  for (const row of capacities) {
    if (Date.parse(row.window.until) <= Date.parse(row.window.from)) planConflict("原能力窗口无效");
    if (Date.parse(row.at) < Date.parse(row.window.from) || Date.parse(row.at) >= Date.parse(row.window.until)) planConflict("能力所属发运时间须位于原占用窗口内");
    if (row.confirmed !== null && row.unavailable !== null && compare(decimal(row.unavailable), decimal(row.confirmed)) > 0) planConflict("停用能力不能高于原确认能力");
    allReferences.push(row.reference, ...row.references);
  }
  let overlaps = false;
  const ending = new Map<string, number>();
  for (const row of [...capacities].sort((a, b) => Date.parse(a.window.from) - Date.parse(b.window.from))) {
    for (const key of new Set([row.resourceKey, ...row.resourceKeys])) {
      const until = ending.get(key);
      if (until !== undefined && until > Date.parse(row.window.from)) overlaps = true;
      ending.set(key, Math.max(until ?? -Infinity, Date.parse(row.window.until)));
    }
  }
  if (overlaps) missing.push("同一真实资源存在重叠供给来源，不能叠加为独立可售能力");
  // 一份班期/趟次能力按发运时间归桶；跨日运输不按时长拆出另一份供给。
  const sum = (key: "declared" | "confirmed" | "unavailable" | "occupied" | "awaitingConfirmation") => source.capacityCoverage !== "complete" || overlaps || capacities.some(row => row[key] === null)
    ? null : capacities.reduce((total, row) => add(total, decimal(row[key]!)), zero());
  const declared = sum("declared"), capacity = sum("confirmed"), unavailable = sum("unavailable"), occupied = sum("occupied"), awaiting = sum("awaitingConfirmation");
  const total = capacity === null || unavailable === null ? null : subtract(capacity, unavailable), free = total === null || occupied === null ? null : subtract(total, occupied);
  if (free && compare(free, zero()) < 0) missing.push("本窗口已有占用超过当前可供能力，须由原企业处理；保留原占用");
  if (total === null) missing.push("本窗口确认能力或停用事实未完整核定，容量缺口保持未知");
  const gap = estimated === null || total === null ? null : subtract(estimated, total);
  const errors = source.historicalForecasts.filter(history => forecastScopeKey(history.scope) === forecastScopeKey(source.scope)).map(history => {
    if (history.reference.kind !== "forecast" || Date.parse(history.madeAt) > Date.parse(history.scope.window.from)) planConflict("历史预测误差须使用窗口开始前保存的真实预测");
    const period = periods.find(item => same(item.window, history.scope.window)), actual = period?.quantity ?? null;
    allReferences.push(history.reference);
    return { reference: history.reference, window: history.scope.window, predicted: history.predicted, actual, error: actual === null ? null : signed(subtract(forecastDecimal(actual), forecastDecimal(history.predicted))) };
  });
  const { observedAt: _observedAt, ...basis } = source;
  return CapacityForecastPreview.parse({ tenantId: source.tenantId, enterpriseId: source.enterpriseId, scope: source.scope, method: "four-period-mean-v1",
    basisHash: optimizationHash(basis), evaluatedAt: now.toISOString(), sourceVersion: source.sourceVersion,
    status: confirmed === null || total === null ? "incomplete_source" : baseline === null ? "insufficient_samples" : "estimated",
    confirmedDemand: confirmed === null ? null : render(confirmed), dispatchedDemand: taskTotal("dispatchedQuantity"), pendingDemand: taskTotal("pendingQuantity"),
    baseline: baseline === null ? null : render(baseline), expectedDemand: estimated === null ? null : render(estimated),
    sampleCount: samples.length, periods, supply: { declared: declared === null ? null : render(declared), confirmed: capacity === null ? null : render(capacity),
      unavailable: unavailable === null ? null : render(unavailable), totalAvailable: total === null ? null : render(total), occupied: occupied === null ? null : render(occupied),
      remaining: free === null ? null : render(compare(free, zero()) < 0 ? zero() : free), awaitingConfirmation: awaiting === null ? null : render(awaiting) },
    gap: gap === null ? null : signed(gap), alert: gap === null ? "needs_review" : compare(gap, zero()) > 0 ? "shortage" : compare(gap, zero()) < 0 ? "surplus" : "balanced",
    errors, missing: [...new Set(missing)].slice(0, 100), references: refs(allReferences), demandDetails: current.selected, capacityDetails: capacities });
}
