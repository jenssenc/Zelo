/** 指标只消费原事实；金额与百分比使用BigInt有理数，零分母、未知来源和争议责任保留缺项。 */
import { add, compare, decimal, divide, exact, fixed, multiply, subtract, type Exact } from "../billing/decimal";
import { settlementConflict, signedMoney } from "../settlements/ledger";
import type { BusinessReference } from "../settlements/contracts";
import { PeriodCategory, ReportCapacitySummary, ReportPerformanceSummary, type CoreFinancialSummary, type PeriodData, type ReportMetric, type ReportOutput,
  type PerformancePolicy, type ReportQuery, type ReportReference, type ReportRow, type ReportWindow } from "./contracts";
import { uniqueFirstReceipts, uniqueOperationalEvents } from "./granularity";
import type { ReportingBusinessFact, ReportingDataset } from "./sources";
export { businessWeekWindow } from "./time-window";
export const reportingConflict = settlementConflict;
export const signedCents = (value: string) => { if (!/^-?(0|[1-9]\d{0,23})\.\d{2}$/.test(value)) reportingConflict("财务金额精度无效"); return BigInt(value.replace(".", "")); };
export const inside = (at: string | null, window: ReportWindow) => at !== null && Date.parse(at) >= Date.parse(window.from) && Date.parse(at) < Date.parse(window.until);
export const knownBy = (at: string, cutoff: string) => Date.parse(at) <= Date.parse(cutoff);
export const businessKey = (enterpriseId: string, business: BusinessReference) => `${enterpriseId}:${business.kind}:${business.id}`;
export const signedFixed = (value: Exact, scale = 2) => `${value.numerator < 0n ? "-" : ""}${fixed(exact(value.numerator < 0n ? -value.numerator : value.numerator, value.denominator), scale, "half_up")}`;
export const percent = (numerator: bigint, denominator: bigint) => denominator <= 0n ? null : signedFixed(exact(numerator * 100n, denominator));
export function transportDurationMs(start: string | null, end: string | null): bigint | null {
  if (start === null || end === null) return null;
  const elapsed = Date.parse(end) - Date.parse(start);
  return Number.isSafeInteger(elapsed) && elapsed >= 0 ? BigInt(elapsed) : null;
}
export function validateWindow(window: ReportWindow) {
  if (Date.parse(window.from) >= Date.parse(window.until)) reportingConflict("统计起止时间须为非空半开区间");
  try { new Intl.DateTimeFormat("en-US", { timeZone: window.timeZone }).format(new Date(window.from)); } catch { reportingConflict("业务时区无效"); }
}
export function validateQuery(query: ReportQuery, now: Date) {
  validateWindow(query);
  if (Date.parse(query.cutoff) > now.getTime() || Date.parse(query.until) > Date.parse(query.cutoff)) reportingConflict("数据截止时间不能晚于当前时间，统计期间不能超过数据截止");
  if (query.comparison) { validateWindow(query.comparison); if (query.comparison.timeZone !== query.timeZone || Date.parse(query.comparison.until) > Date.parse(query.cutoff)) reportingConflict("同比期间须采用同一业务时区且已到截止时间"); }
}
export function matchesBusiness(value: ReportingBusinessFact | undefined, query: ReportQuery) {
  const filter = query.filter;
  if (!Object.keys(filter).length) return true;
  return Boolean(value && (!filter.customerId || value.customerId === filter.customerId) && (!filter.routeId || value.routeId === filter.routeId)
    && (!filter.mode || value.actualModes.includes(filter.mode)) && (!filter.region || [value.originRegion, value.destinationRegion].includes(filter.region)));
}
export function activePeriods(values: PeriodData[], cutoff?: string) {
  const confirmed = values.filter(value => value.state === "confirmed" && value.confirmedAt !== null && (!cutoff || knownBy(value.confirmedAt, cutoff)));
  const replaced = new Set(confirmed.map(value => value.replacesId));
  return confirmed.filter(value => !replaced.has(value.id));
}
// 期间列表和利润共用逐类排重口径。任一行不明确时不能把其余已知行相加冒充该类合计。
function periodTotals(period: PeriodData) {
  const totals = new Map<PeriodData["items"][number]["category"], bigint>();
  for (const category of PeriodCategory.options) {
    const items = period.items.filter(item => item.category === category);
    if (items.length && items.every(item => item.amount !== null && item.coreExclusionConfirmed))
      totals.set(category, items.reduce((sum, item) => sum + signedCents(item.amount!), 0n));
  }
  return totals;
}
export function confirmedPeriodAmounts(period: PeriodData) {
  if (period.state !== "confirmed" || !period.confirmedAt) return;
  const totals = periodTotals(period);
  const amount = (category: PeriodData["items"][number]["category"], covered: boolean) => {
    const value = totals.get(category);
    return covered && value !== undefined ? signedMoney(value) : null;
  };
  const gain = totals.get("other_gain"), loss = totals.get("other_loss");
  return {
    externalRevenue: amount("external_revenue", period.coverage.revenue),
    externalCost: amount("external_cost", period.coverage.cost),
    expenses: amount("period_expense", period.coverage.expenses),
    taxesPaid: amount("tax_paid", period.coverage.taxes),
    otherPnl: period.coverage.otherPnl && gain !== undefined && loss !== undefined ? signedMoney(gain - loss) : null
  };
}
export function periodProfit(period: PeriodData | undefined, core: CoreFinancialSummary, query: ReportQuery) {
  const missing: string[] = [];
  if (!period || period.from !== query.from || period.until !== query.until || period.timeZone !== query.timeZone || Object.keys(query.filter).length)
    return { value: null, taxes: null, missing: ["缺少同期间、同口径的完整企业确认资料；筛选部分业务不代表企业整体净利润"] };
  const reconciled = period.state === "confirmed" && period.confirmedAt !== null && knownBy(period.confirmedAt, query.cutoff)
    && period.reconciliation !== null && period.reconciliation.fingerprint === core.fingerprint;
  if (!reconciled) missing.push("期间资料在截止时尚未确认或核对后业务来源已变化，须保留原版并追加更正确认");
  if (!Object.values(period.coverage).every(Boolean)) missing.push("收入、成本、期间费用、税费及其他损益尚未全部确认完整");
  if (core.revenueNet === null || core.cost === null || core.missing.length) missing.push("Core业务收入与成本存在待齐资料");
  const totals = periodTotals(period);
  for (const category of PeriodCategory.options) if (!totals.has(category)) missing.push(`补充期间项目${category}尚未明确金额或排除Core重复`);
  const taxes = reconciled && period.coverage.taxes && totals.has("tax_paid") ? signedMoney(totals.get("tax_paid")!) : null;
  if (missing.length) return { value: null, taxes, missing };
  return { value: signedMoney(signedCents(core.revenueNet!) - signedCents(core.cost!) + totals.get("external_revenue")! - totals.get("external_cost")!
    - totals.get("period_expense")! - totals.get("tax_paid")! + totals.get("other_gain")! - totals.get("other_loss")!), taxes, missing };
}
export const reportReference = (enterpriseId: string, kind: ReportReference["kind"], id: string, version: string | number): ReportReference => ({ enterpriseId, kind, id, version: String(version) });
export const reportRow = (key: string, label: string, value: string | null, unit: string, reference: ReportReference, at: string | null = null, region: string | null = null,
  facts: ReportRow["facts"] = []): ReportRow => ({ key, label, value, unit, references: [reference], at, region, facts });
const count = (rows: ReportRow[]) => String(rows.length);
const sumDecimal = (rows: ReportRow[], scale = 6) => rows.some(row => row.value === null) ? null : fixed(rows.reduce((total, row) => add(total, decimal(row.value!)), exact(0n)), scale, "half_up");
type CoverageKey = keyof ReportingDataset["coverage"];
const coverageLabels: Record<CoverageKey, string> = { businesses: "业务订单", contracts: "合同生效时间", completions: "履约完成时间",
  firstReceipts: "首接货量", publications: "货源发布", freight: "发布及采用事件", segments: "实际运输段", capacities: "资源容量", transfers: "中转作业", performance: "绩效", trips: "共享趟次" };
export function coverageMissing(dataset: ReportingDataset, key: CoverageKey) {
  const status = dataset.coverage[key];
  return status === "complete" ? [] : [coverageLabels[key] + (status === "unavailable" ? "原事实尚未接入" : "原事实不完整")];
}
export const contractCoverage = (dataset: ReportingDataset): CoverageKey =>
  dataset.coverage.contracts && dataset.coverage.businesses === "complete" ? "contracts" : "businesses";
export function operationalMetrics(dataset: ReportingDataset, query: ReportQuery): ReportMetric[] {
  const businesses = dataset.businesses.filter(value => value.customerMaster && value.business.kind === "transport" && matchesBusiness(value, query));
  const rowFor = (value: ReportingBusinessFact, amount = "1", at: string | null = value.createdAt) => reportRow(businessKey(value.enterpriseId, value.business), value.business.id, amount, "单",
    reportReference(value.enterpriseId, "order", value.business.id, value.sourceVersion), at, value.originRegion,
    [{ label: "起点区域", value: value.originRegion }, { label: "终点区域", value: value.destinationRegion }, { label: "实际运输方式", value: value.actualModes.join("、") }, { label: "订单状态", value: value.state }]);
  const created = businesses.filter(value => inside(value.createdAt, query)).map(value => rowFor(value));
  const completedBusinesses = businesses.filter(value => inside(value.completedAt, query));
  const completed = completedBusinesses.map(value => rowFor(value, "1", value.completedAt));
  const elapsed = completedBusinesses.map(value => transportDurationMs(value.departedAt, value.completedAt));
  const durations = completedBusinesses.map((value, index) => ({ ...rowFor(value, "1", value.completedAt), unit: "小时",
    value: elapsed[index] !== null ? signedFixed(exact(elapsed[index]!, 3600000n)) : null,
    facts: [...rowFor(value).facts, { label: "原出发时间", value: value.departedAt }] }));
  const createdMetric = (id: ReportMetric["id"], label: string, unit: string, rows: ReportRow[], value: string | null, coverage: keyof ReportingDataset["coverage"], timeBasis: string, extra: string[] = []): ReportMetric => {
    const requiresBusinesses = coverage !== "businesses" && Object.keys(query.filter).length > 0;
    const missing = [...coverageMissing(dataset, coverage), ...(requiresBusinesses ? coverageMissing(dataset, "businesses") : []), ...extra,
      ...(rows.some(row => row.value === null) ? ["组成记录含未知值"] : [])];
    // 已知组成行不证明全量；业务筛选本身依赖的订单范围不完整时，也不能报精确总数或零。
    const total = dataset.coverage[coverage] === "complete" && (!requiresBusinesses || dataset.coverage.businesses === "complete") ? value : null;
    return { id, label, unit, value: total, timeBasis,
      status: dataset.coverage[coverage] === "unavailable" ? "unavailable" : missing.length || total === null ? "incomplete" : "ready", missing, rows };
  };
  const accepted = dataset.businesses.filter(value => value.customerMaster && matchesBusiness(value, query) && value.onlineAccepted
    && value.effectiveAt && inside(value.effectiveAt, query) && !["cancelled", "terminated"].includes(value.state));
  const deals = accepted.map(value => ({ ...rowFor(value, value.transactionGross ?? "0.00", value.effectiveAt), value: value.transactionGross, unit: "CNY",
    facts: [...rowFor(value).facts, { label: "在线成交订单数", value: "1" }] }));
  const candidates = new Map(dataset.businesses.map(value => [businessKey(value.enterpriseId, value.business), value]));
  const matchedDemands = new Set(businesses.filter(value => value.demandId).map(value => JSON.stringify([value.enterpriseId, value.demandId])));
  const freight = dataset.freight.filter(value => {
    if (!inside(value.at, query)) return false;
    if (value.business) return matchesBusiness(candidates.get(businessKey(value.reference.enterpriseId, value.business)), query);
    const { customerId, mode, region, routeId } = query.filter;
    if (customerId || mode) return matchedDemands.has(JSON.stringify([value.reference.enterpriseId, value.publication.demandId]));
    return (!region || region === value.region || region === value.publication.destinationRegion) && (!routeId || routeId === value.publication.routeId);
  });
  const firstReceipts = uniqueFirstReceipts(freight), weights = firstReceipts.rows,
    publications = uniqueOperationalEvents(freight, "published"), adoptions = uniqueOperationalEvents(freight, "route_adopted");
  const publicationCoverage = dataset.coverage.publications ? "publications" : "freight";
  const completeFreight = dataset.coverage.freight === "complete";
  const weightCoverage = dataset.coverage.firstReceipts ? "firstReceipts" : "freight";
  const completionCoverage = dataset.coverage.completions && dataset.coverage.businesses === "complete" ? "completions" : "businesses";
  const firstWeight = dataset.coverage[weightCoverage] === "complete" && !firstReceipts.missing.length ? sumDecimal(weights) : null;
  const current = (state: "hasInTransit" | "hasWaiting") => businesses.filter(value => value[state]).map(value => rowFor(value));
  return [
    createdMetric("orders_created", "期间创建订单", "单", created, count(created), "businesses", "订单创建时间；主订单去重"),
    createdMetric("orders_completed", "期间履约完成订单", "单", completed, count(completed), completionCoverage, "实际履约完成时间"),
    createdMetric("orders_in_transit", "截止时在途订单", "单", current("hasInTransit"), businesses.some(value => value.hasInTransit === null) ? null : count(current("hasInTransit")), "businesses", "数据截止时实际货物在途状态", businesses.some(value => value.hasInTransit === null) ? ["部分订单货物状态待核"] : []),
    createdMetric("orders_waiting", "截止时待运订单", "单", current("hasWaiting"), businesses.some(value => value.hasWaiting === null) ? null : count(current("hasWaiting")), "businesses", "数据截止时未开始运输的实际剩余货物", businesses.some(value => value.hasWaiting === null) ? ["部分订单待运数量待核"] : []),
    createdMetric("duration_trend", "运输时长趋势", "小时", durations, elapsed.length && !elapsed.includes(null)
      ? signedFixed(exact(elapsed.reduce<bigint>((sum, value) => sum + value!, 0n), BigInt(elapsed.length) * 3600000n)) : null, completionCoverage, "完成时间分组；实际首发至最终完成"),
    createdMetric("region_ranking", "省市订单排行", "单", created, count(created), "businesses", "期间创建；按授权起点区域汇总", created.some(row => row.region === null) ? ["部分起点区域缺失"] : []),
    createdMetric("order_map", "授权订单区域地图", "单", created, count(created), "businesses", "期间创建；原起讫区域，无虚构定位", businesses.some(value => value.originRegion === null || value.destinationRegion === null) ? ["部分起讫区域待核"] : []),
    createdMetric("orders_trend", "近期订单趋势", "单", created, count(created), "businesses", "创建时间按业务时区分组"),
    createdMetric("latest_orders", "期间最新订单", "单", [...created].sort((left, right) => (right.at ?? "").localeCompare(left.at ?? "")).slice(0, 20), count(created), "businesses", "创建时间倒序，明细显示前20条"),
    createdMetric("first_received_weight", "去重首接重量", "吨", weights, firstWeight, weightCoverage, "实际首接时间；项目货物及原首接键去重，不跨合同或段重复", firstReceipts.missing),
    createdMetric("freight_publications", "货源发布次数", "次", publications.rows, !publications.missing.length ? count(publications.rows) : null, publicationCoverage, "截止时获邀企业范围，按原需求提交时间去重；客户和实际方式筛选按关联合同", publications.missing),
    createdMetric("route_adoptions", "实际采用优化次数", "次", adoptions.rows, completeFreight && !adoptions.missing.length ? count(adoptions.rows) : null, "freight", "实际采用方案事件时间", adoptions.missing),
    createdMetric("online_deals", "在线对客合同及金额", "CNY", deals, dataset.coverage.businesses !== "complete" || deals.some(row => row.value === null) ? null : signedMoney(deals.reduce((sum, row) => sum + signedCents(row.value!), 0n)), contractCoverage(dataset), "逐对客合同生效时间；取消和终止另列，付款总单不计成交"),
    createdMetric("regional_weight", "区域首接重量", "吨", weights, firstWeight, weightCoverage, "唯一首接时间与实际首接区域",
      [...firstReceipts.missing, ...(weights.some(row => !row.region) ? ["部分首接位置缺少原区域，已单列待核"] : [])])
  ];
}
function stationGroups(activities: NonNullable<ReportingDataset["stationActivities"]>) {
  const groups = new Map<string, { result: NonNullable<ReportOutput["stationGroups"]>[number]; elapsed: bigint; amount: Exact | null }>();
  for (const { row, task } of activities) {
    if (!task) continue;
    const key = JSON.stringify([row.references[0].enterpriseId, row.station.id, row.station.revision, task.process, row.unit]);
    let group = groups.get(key);
    if (!group) {
      group = { elapsed: 0n, amount: null, result: { station: row.station, process: task.process, perHour: task.perHour, unreported: 0,
        unit: row.unit, planned: 0, finished: 0, pending: 0, cancelled: 0, overruns: 0, workingHours: "", handled: null, references: [] } };
      groups.set(key, group);
    }
    const { result } = group;
    if (result.perHour !== task.perHour || result.station.title !== row.station.title) reportingConflict("同一场站修订的名称或处理能力不一致");
    if (task.planned) result.planned++;
    if (task.finished) result.finished++;
    if (task.pending) result.pending++;
    if (task.cancelled) result.cancelled++;
    if (task.overrun) result.overruns++;
    group.elapsed += BigInt(task.workingMs);
    if (row.value === null) result.unreported++;
    else group.amount = add(group.amount ?? exact(0n), decimal(row.value));
    result.references.push(...row.references);
  }
  return Array.from(groups.values(), ({ result, amount, elapsed }) => ({ ...result,
    workingHours: fixed(exact(elapsed, 3600000n), 2, "half_up"), handled: amount && fixed(amount, 6, "half_up") }));
}

export function resourceReports(dataset: ReportingDataset, query: ReportQuery, policies?: ReadonlyMap<string, PerformancePolicy>): Pick<ReportOutput, "capacities" | "modeRows" | "transferRows" | "stationGroups" | "performance"> {
  const candidates = new Map(dataset.businesses.map(value => [businessKey(value.enterpriseId, value.business), value]));
  const capacities = dataset.capacities.filter(value => (!query.filter.mode || value.mode === query.filter.mode)
    && Date.parse(value.window.from) < Date.parse(query.until) && Date.parse(value.window.until) > Date.parse(query.from)).map(value => {
    const missing = coverageMissing(dataset, "capacities");
    const supply = value.confirmedSupply !== null && value.unavailable !== null ? subtract(decimal(value.confirmedSupply), decimal(value.unavailable)) : null;
    if (!supply || supply.numerator === 0n) missing.push("额定或采购能力、停用能力未知或有效分母为零");
    if (value.confirmedOccupied === null) missing.push("该单位的原装载占用待核");
    if (supply && supply.numerator < 0n) reportingConflict("停用能力超过原确认能力");
    if (Object.keys(query.filter).some(key => key !== "mode")) missing.push("资源容量未按客户、线路或区域筛选分摊，保留原资源窗口");
    return ReportCapacitySummary.parse({ mode: value.mode, resourceId: value.resourceId, unit: value.unit, window: value.window,
      supply: supply ? fixed(supply, 6, "half_up") : null, occupied: value.confirmedOccupied,
      utilization: supply && supply.numerator > 0n && value.confirmedOccupied !== null ? fixed(multiply(divide(decimal(value.confirmedOccupied), supply), exact(100n)), 2, "half_up") : null,
      missing, references: [value.reference] });
  });
  const modeRows = dataset.segments.filter(value => inside(value.departedAt, query) && (!query.filter.mode || value.mode === query.filter.mode)
    && matchesBusiness(candidates.get(businessKey(value.reference.enterpriseId, value.business)), query)).map(value => reportRow(`${value.reference.enterpriseId}:${value.reference.id}`, `${value.mode}分段实际运输`, value.actualTonnes, "吨", value.reference, value.departedAt, null,
      [{ label: "实际里程公里", value: value.actualDistanceKm }, { label: "吨公里", value: value.actualDistanceKm !== null && value.actualTonnes !== null ? fixed(multiply(decimal(value.actualDistanceKm), decimal(value.actualTonnes)), 6, "half_up") : null },
        { label: "实际空载", value: value.empty === null ? null : value.empty ? "是" : "否" }, { label: `实际消耗 ${value.fuelUnit ?? "单位待核"}`, value: value.fuelQuantity }]));
  const duration = (start: string | null, end: string | null) => start && end && Date.parse(end) >= Date.parse(start) ? signedFixed(exact(BigInt(Date.parse(end) - Date.parse(start)), 3600000n)) : null;
  const { mode, ...businessFilter } = query.filter;
  const showTransfers = !mode || mode === "transfer";
  const activities = showTransfers ? dataset.stationActivities ?? [] : [];
  const transferRows = dataset.transfers.filter(value => showTransfers && (inside(value.enteredAt, query) || inside(value.exitedAt, query))
    && matchesBusiness(candidates.get(businessKey(value.reference.enterpriseId, value.business)), { ...query, filter: businessFilter })).map(value => reportRow(`${value.reference.enterpriseId}:${value.reference.id}`, value.nodeId, value.handledTonnes, "吨", value.reference, value.exitedAt ?? value.enteredAt, null,
      [{ label: "停留小时", value: duration(value.enteredAt, value.exitedAt) }, { label: "实际处理小时", value: duration(value.processingStartedAt, value.processingEndedAt) },
        { label: `容量占用 ${value.occupancyUnit ?? "单位待核"}`, value: value.occupancy }, { label: "已核异常", value: value.confirmedException ? "有" : "无" }]));
  const performance: ReportOutput["performance"] = [];
  for (const item of activities) transferRows.push(item.row);
  const performanceFacts = dataset.performance.filter(value => {
    if (!inside(value.at, query)) return false;
    if (!value.mode) return matchesBusiness(value.business ? candidates.get(businessKey(value.reference.enterpriseId, value.business)) : undefined, query);
    if (mode && value.mode !== mode) return false;
    if (!Object.keys(businessFilter).length) return true;
    // 同趟某份合同命中即可，一车多单只计一个任务，空车也可按运输方式查询。
    const linked = value.businesses ?? (value.business ? [value.business] : []);
    return linked.some(business => matchesBusiness(candidates.get(businessKey(value.reference.enterpriseId, business)), { ...query, filter: businessFilter }));
  });
  const groups = new Set(performanceFacts.map(value => `${value.reference.enterpriseId}:${value.subjectKind}:${value.subjectId}`));
  for (const group of groups) {
    const values = performanceFacts.filter(value => `${value.reference.enterpriseId}:${value.subjectKind}:${value.subjectId}` === group),
      missing = [...coverageMissing(dataset, "performance"), ...(Object.keys(query.filter).length ? coverageMissing(dataset, "businesses") : [])], samples = BigInt(values.length);
    const knownTime = values.filter(value => value.onTime !== null), ratings = values.filter(value => value.rating !== null);
    const confirmedSafetyEvents = values.filter(value => value.safety === "confirmed").length, confirmedDamageEvents = values.filter(value => value.damage === "confirmed").length;
    const onTimeRate = percent(BigInt(knownTime.filter(value => value.onTime).length), BigInt(knownTime.length)), completionRate = percent(BigInt(values.filter(value => value.completed).length), samples);
    const averageRating = ratings.length ? signedFixed(exact(BigInt(ratings.reduce((sum, value) => sum + value.rating!, 0)), BigInt(ratings.length))) : null;
    if (values.some(value => ["disputed", "unknown"].includes(value.safety) || ["disputed", "unknown"].includes(value.damage))) missing.push("争议或未核事件不扣分，综合分待确认");
    if (knownTime.length !== values.length) missing.push("准时率只计入已有实际到达时间的任务");
    if (ratings.length !== values.length) missing.push("缺少可归属该对象的评价");
    const policy = policies?.get(values[0].reference.enterpriseId), weights = policies ? policy?.weights ?? null : dataset.weights;
    if (!weights) missing.push("企业绩效权重尚未配置");
    else if (compare(Object.values(weights).map(decimal).reduce(add, exact(0n)), exact(1n)) !== 0) reportingConflict("绩效权重合计须为1");
    let score: string | null = null;
    if (!missing.length && weights) {
      // 分项百分比只是显示值；加权继续使用原样本比例，避免平均评价和分项各舍入一次改变总分。
      const components = { onTime: exact(BigInt(knownTime.filter(value => value.onTime).length) * 100n, samples),
        completion: exact(BigInt(values.filter(value => value.completed).length) * 100n, samples),
        safety: exact((samples - BigInt(confirmedSafetyEvents)) * 100n, samples), damage: exact((samples - BigInt(confirmedDamageEvents)) * 100n, samples),
        rating: exact(BigInt(ratings.reduce((sum, value) => sum + value.rating!, 0)) * 20n, samples) };
      score = fixed(Object.entries(components).reduce((sum, [key, amount]) => add(sum, multiply(amount, decimal(weights[key as keyof typeof weights]))), exact(0n)), 2, "half_up");
    }
    performance.push(ReportPerformanceSummary.parse({ enterpriseId: values[0].reference.enterpriseId, policyId: policy?.id ?? null, subjectId: values[0].subjectId, subjectKind: values[0].subjectKind, sampleCount: values.length, onTimeRate, completionRate,
      confirmedSafetyEvents, confirmedDamageEvents, averageRating, weightedScore: score, weights, missing, references: values.map(value => value.reference) }));
  }
  return { capacities, modeRows, transferRows, stationGroups: stationGroups(activities), performance };
}
