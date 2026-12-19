/** 按原时间口径汇总组成行与共享趟次；企业间客户成交去重，混合单位分别列示，缺失值不补零。 */
import { add, decimal, divide, exact, fixed } from "../billing/decimal";
import { positiveMoney } from "../settlements/ledger";
import { ReportAggregate, ReportOrderComposition, ReportTripSummary, type ReportMetric, type ReportOutput, type ReportQuery, type ReportReference, type ReportRow } from "./contracts";
import type { ReportingDataset } from "./sources";
import { projectContractCounts } from "./granularity";
import { businessKey, coverageMissing, inside, matchesBusiness, percent, reportReference, reportingConflict, signedCents, signedFixed } from "./rules";
const references = (values: ReportReference[]) => [...new Map(values.map(value => [`${value.enterpriseId}:${value.kind}:${value.id}:${value.version}`, value])).values()];
const sum = (values: Array<string | null>, scale: number) => values.some(value => value === null) ? null
  : signedFixed(values.reduce((total, value) => add(total, value!.startsWith("-") ? exact(-decimal(value!.slice(1)).numerator, decimal(value!.slice(1)).denominator) : decimal(value!)), exact(0n)), scale);
export function reportAggregates(metrics: ReportMetric[], query: ReportQuery): ReportOutput["aggregates"] {
  const output: ReportOutput["aggregates"] = [], date = new Intl.DateTimeFormat("en-CA", { timeZone: query.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  for (const metric of metrics) {
    const trend = ["duration_trend", "orders_trend", "revenue_trend"].includes(metric.id), regional = ["region_ranking", "regional_weight", "regional_revenue"].includes(metric.id);
    if (!trend && !regional && metric.id !== "revenue_share") continue;
    const grouped = new Map<string, ReportRow[]>();
    const sourceRows = metric.id === "revenue_share" ? metrics.find(value => value.id === "revenue")?.rows ?? [] : metric.rows;
    for (const row of sourceRows) {
      const key = trend ? row.at ? date.format(new Date(row.at)) : "时间待核" : regional ? row.region ?? "区域待核" : row.facts.find(fact => fact.label === "客户")?.value ?? "客户待核";
      grouped.set(key, [...(grouped.get(key) ?? []), row]);
    }
    for (const [key, rows] of grouped) {
      const values = rows.map(row => row.value), scale = metric.unit === "吨" ? 6 : 2, total = sum(values, scale);
      const revenue = metrics.find(value => value.id === "revenue")?.value;
      const amount = metric.id === "duration_trend" && total !== null ? fixed(divide(decimal(total), exact(BigInt(rows.length))), 2, "half_up")
        : metric.id === "revenue_share" ? total !== null && revenue !== null && revenue !== undefined ? percent(signedCents(total), signedCents(revenue)) : null
          : metric.unit === "单" ? String(rows.length) : total;
      output.push(ReportAggregate.parse({ metricId: metric.id, key, label: key, unit: metric.unit, value: amount, samples: rows.length,
        references: references(rows.flatMap(row => row.references)), missing: [...metric.missing, ...(key.endsWith("待核") ? [key] : []), ...(values.includes(null) ? ["组成金额或数量尚有未知值"] : [])] }));
    }
  }
  return output.sort((left, right) => left.metricId.localeCompare(right.metricId) || (left.metricId === "region_ranking" ? right.samples - left.samples : left.key.localeCompare(right.key)));
}
export function orderComposition(dataset: ReportingDataset, query: ReportQuery): ReportOutput["orderComposition"] {
  const values = dataset.businesses.filter(value => value.customerMaster && value.business.kind === "transport" && matchesBusiness(value, query));
  const effective = values.filter(value => inside(value.effectiveAt, query)), current = effective.filter(value => !["cancelled", "terminated"].includes(value.state));
  const modes = (value: typeof values[number], field: "actualModes" | "plannedModes") => new Set(value[field].filter(mode => mode !== "transfer")).size;
  const unknown = dataset.coverage.businesses === "unavailable", amountMissing = current.some(value => value.transactionGross === null), missing = coverageMissing(dataset, "businesses");
  if (amountMissing) missing.push("部分客户主合同成交额未知；成交额不代替实收");
  const customerContracts = dataset.businesses.filter(value => value.customerMaster && matchesBusiness(value, query)
    && inside(value.effectiveAt, query) && !["cancelled", "terminated"].includes(value.state));
  const granular = projectContractCounts(customerContracts, dataset.coverage.businesses === "complete");
  return ReportOrderComposition.parse({ ...granular, effective: unknown ? null : current.length,
    effectiveGross: dataset.coverage.businesses !== "complete" || customerContracts.some(value => value.transactionGross === null) ? null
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
    if (values.some(value => !value.consumption.length)) missing.push("部分趟次尚无实际车次、车皮、箱位或计费重量消耗依据");
    return ReportTripSummary.parse({ mode, finishedTrips: values.length, verifiedLoadingTrips: known.length, emptyTrips: empty.length,
      emptyTripRate: percent(BigInt(empty.length), BigInt(known.length)), unknownLoadingTrips: values.length - known.length,
      knownEmptyDistanceKm: values.some(value => value.emptyDistanceKm === null) ? null : sum(values.map(value => value.emptyDistanceKm), 6),
      consumption: units.map(unit => { const selected = values.filter(value => value.consumption.some(item => item.unit === unit));
        return { unit, quantity: sum(selected.map(value => value.consumption.find(item => item.unit === unit)!.quantity), 6), references: selected.map(value => value.reference) }; }),
      references: values.map(value => value.reference), missing });
  });
}
