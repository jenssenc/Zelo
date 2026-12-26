/** 按原时间口径汇总组成行与共享趟次；企业间客户成交去重，混合单位分别列示，缺失值不补零。 */
import { add, decimal, exact } from "../billing/decimal";
import { positiveMoney } from "../settlements/ledger";
import { ReportAggregate, ReportOrderComposition, ReportTripSummary, type ReportMetric, type ReportOutput, type ReportQuery, type ReportReference, type ReportRow } from "./contracts";
import type { ReportingDataset } from "./sources";
import { projectContractCounts } from "./granularity";
import { businessKey, contractCoverage, coverageMissing, inside, matchesBusiness, percent, reportReference, reportingConflict, signedCents, signedFixed, transportDurationMs } from "./rules";
const references = (values: ReportReference[]) => [...new Map(values.map(value => [JSON.stringify([value.enterpriseId, value.kind, value.id, value.version]), value])).values()];
function sum(values: Array<string | null>, scale: number, monetary = false) {
  if (!values.every(value => value !== null)) return null;
  // 账务金额支持24位整数，不能用12位计量值的解析器缩小原金额范围。
  if (monetary) return signedFixed(exact(values.reduce((total, value) => total + signedCents(value), 0n), 100n), scale);
  let total = exact(0n);
  for (const value of values) {
    const negative = value.startsWith("-");
    const amount = decimal(negative ? value.slice(1) : value);
    total = add(total, negative ? exact(-amount.numerator, amount.denominator) : amount);
  }
  return signedFixed(total, scale);
}
export function reportAggregates(metrics: ReportMetric[], query: ReportQuery): ReportOutput["aggregates"] {
  const output: ReportOutput["aggregates"] = [], date = new Intl.DateTimeFormat("en-CA", { timeZone: query.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const revenue = metrics.find(value => value.id === "revenue");
  const regionalRevenue = metrics.find(value => value.id === "regional_revenue");
  for (const metric of metrics) {
    const trend = ["duration_trend", "orders_trend", "revenue_trend"].includes(metric.id), regional = ["region_ranking", "regional_weight", "regional_revenue"].includes(metric.id);
    if (!trend && !regional && metric.id !== "revenue_share") continue;
    const share = metric.id === "revenue_share", byRegion = share && query.revenueShareBy === "region";
    const field = query.revenueShareBy === "route" ? "线路" : "客户";
    const grouped = new Map<string | null, ReportRow[]>();
    const sourceRows = share ? (byRegion ? regionalRevenue : revenue)?.rows ?? [] : metric.rows;
    for (const row of sourceRows) {
      let key: string | null;
      if (trend) {
        key = row.at ? date.format(new Date(row.at)) : null;
        if (key && metric.id === "revenue_trend" && query.revenueInterval === "month") key = key.slice(0, 7);
      } else if (regional || byRegion) key = row.region;
      else key = row.facts.find(fact => fact.label === field)?.value ?? null;
      const group = grouped.get(key);
      if (group) group.push(row);
      else grouped.set(key, [row]);
    }
    for (const [group, rows] of grouped) {
      const unassigned = metric.id === "regional_revenue" || byRegion;
      const label = group ?? (unassigned ? "未归属" : trend ? "时间待核" : regional ? "区域待核" : field + "待核");
      // 自由填写的地区名与未归属分组不能共用键。
      const key = unassigned ? (group === null ? "unassigned" : "region:" + group) : label;
      const values = rows.map(row => row.value), scale = metric.unit === "吨" ? 6 : 2,
        total = metric.id === "duration_trend" ? null : sum(values, scale, metric.unit === "CNY" || metric.id === "revenue_share");
      const durations = metric.id === "duration_trend" ? rows.map(row => transportDurationMs(row.facts.find(fact => fact.label === "原出发时间")?.value ?? null, row.at)) : [];
      const durationMissing = durations.includes(null);
      const amount = metric.id === "duration_trend" ? durationMissing ? null
        : signedFixed(exact(durations.reduce<bigint>((elapsed, value) => elapsed + value!, 0n), BigInt(rows.length) * 3600000n))
        : metric.id === "revenue_share" ? total !== null && revenue?.value != null ? percent(signedCents(total), signedCents(revenue.value)) : null
          : metric.unit === "单" ? String(rows.length) : total;
      output.push(ReportAggregate.parse({ metricId: metric.id, key, label, unit: metric.unit, value: amount, samples: rows.length,
        ...(share ? { revenueNet: total } : {}),
        references: references(rows.flatMap(row => row.references)), missing: [...metric.missing, ...(group === null ? [label] : []),
          ...(values.includes(null) ? ["组成金额或数量尚有未知值"] : []), ...(durationMissing ? ["原出发或完成时间缺失，不能平均已舍入时长"] : [])] }));
    }
  }
  return output.sort((left, right) => left.metricId.localeCompare(right.metricId) || (left.metricId === "region_ranking" ? right.samples - left.samples : left.key.localeCompare(right.key)));
}
export function orderComposition(dataset: ReportingDataset, query: ReportQuery): ReportOutput["orderComposition"] {
  const values = dataset.businesses.filter(value => value.customerMaster && value.business.kind === "transport" && matchesBusiness(value, query));
  const effective = values.filter(value => inside(value.effectiveAt, query)), current = effective.filter(value => !["cancelled", "terminated"].includes(value.state));
  const modes = (value: typeof values[number], field: "actualModes" | "plannedModes") => new Set(value[field].filter(mode => mode !== "transfer")).size;
  const missing = coverageMissing(dataset, contractCoverage(dataset));
  const unknown = missing.length > 0, amountMissing = current.some(value => value.transactionGross === null);
  if (amountMissing) missing.push("部分客户主合同成交额未知；成交额不代替实收");
  const customerContracts = dataset.businesses.filter(value => value.customerMaster && matchesBusiness(value, query)
    && inside(value.effectiveAt, query) && !["cancelled", "terminated"].includes(value.state));
  const granular = projectContractCounts(customerContracts, !unknown);
  return ReportOrderComposition.parse({ ...granular, effective: unknown ? null : current.length,
    effectiveGross: unknown || customerContracts.some(value => value.transactionGross === null) ? null
      : positiveMoney(customerContracts.reduce((total, value) => total + signedCents(value.transactionGross!), 0n)),
    actualMultimodal: unknown ? null : current.filter(value => modes(value, "actualModes") >= 2).length,
    plannedMultimodalOnly: unknown ? null : current.filter(value => modes(value, "plannedModes") >= 2 && modes(value, "actualModes") < 2).length,
    singleMode: unknown ? null : current.filter(value => modes(value, "actualModes") === 1).length,
    actualModeUnknown: unknown ? null : current.filter(value => modes(value, "actualModes") === 0).length,
    cancelled: unknown ? null : effective.filter(value => value.state === "cancelled").length, terminated: unknown ? null : effective.filter(value => value.state === "terminated").length,
    references: references([...effective, ...customerContracts].map(value => reportReference(value.enterpriseId, "order", value.business.id, value.sourceVersion))), missing: [...missing, ...granular.missing] });
}
export function tripReports(dataset: ReportingDataset, query: ReportQuery): ReportOutput["trips"] {
  if (new Set(dataset.trips.map(value => value.reference.id)).size !== dataset.trips.length || dataset.trips.some(value => value.reference.kind !== "trip"))
    reportingConflict("共享趟次须用唯一原趟次引用，不能按运单或企业视图重复计次");
  const businesses = new Map(dataset.businesses.map(value => [businessKey(value.enterpriseId, value.business), value]));
  const all = dataset.trips.filter(value => inside(value.completedAt, query) && (!query.filter.mode || value.mode === query.filter.mode)
    && (!Object.keys(query.filter).some(key => key !== "mode") || value.businesses.some(business => matchesBusiness(businesses.get(businessKey(value.reference.enterpriseId, business)), { ...query, filter: { ...query.filter, mode: undefined } }))));
  return [...new Set(all.map(value => value.mode))].map(mode => {
    const values = all.filter(value => value.mode === mode), known = values.filter(value => value.loadingVerified && value.emptyThroughout !== null), empty = known.filter(value => value.emptyThroughout);
    const missing = coverageMissing(dataset, "trips"); if (known.length !== values.length) missing.push("部分已结束趟次装载尚未核明，未纳入空载率分母");
    if (!known.length) missing.push("可核趟次数为零，无可比空载率");
    if (Object.keys(query.filter).some(key => key !== "mode")) missing.push("所选业务关联共享趟次按原整趟去重列示，未按客户或线路虚构分摊");
    for (const value of values) if (new Set(value.consumption.map(item => item.unit)).size !== value.consumption.length) reportingConflict("同一趟次的同单位消耗不能重复上报");
    const units = [...new Set(values.flatMap(value => value.consumption.map(item => item.unit)))];
    const unreported = values.filter(value => !value.consumption.length);
    if (unreported.length || values.some(value => value.consumption.some(item => item.quantity === null)))
      missing.push("部分趟次尚无实际车次、车皮、箱位或计费重量消耗依据，消耗合计待核");
    return ReportTripSummary.parse({ mode, finishedTrips: values.length, verifiedLoadingTrips: known.length, emptyTrips: empty.length,
      emptyTripRate: percent(BigInt(empty.length), BigInt(known.length)), unknownLoadingTrips: values.length - known.length,
      knownEmptyDistanceKm: values.some(value => value.emptyDistanceKm === null) ? null : sum(values.map(value => value.emptyDistanceKm), 6),
      consumption: units.map(unit => { const selected = values.filter(value => value.consumption.some(item => item.unit === unit));
        // 空消耗记录不证明该趟次消耗为零；缺项也保留原趟次引用供下钻核实。
        return { unit, quantity: dataset.coverage.trips === "complete" && !unreported.length
          ? sum(selected.map(value => value.consumption.find(item => item.unit === unit)!.quantity), 6) : null,
          references: [...selected, ...unreported].map(value => value.reference) }; }),
      references: values.map(value => value.reference), missing });
  });
}
