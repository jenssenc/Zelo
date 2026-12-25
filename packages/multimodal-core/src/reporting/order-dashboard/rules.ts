/** 项目与合同使用同一九项规则；只按原履约事实完成，不将单合同、最后运单或财务结清推成全项目完成。 */
import { MultimodalError } from "../../contracts";
import { exact, fixed } from "../../billing/decimal";
import { validateQuery } from "../rules";
import { OrderDashboardDataset, OrderDashboardOutput, OrderDashboardQuery, type OrderDashboardAggregate, type OrderDashboardFact,
  type OrderDashboardMetric, type OrderDashboardReference, type OrderDashboardRow } from "./contracts";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const keyOf = (fact: Pick<OrderDashboardFact, "kind" | "id">) => `${fact.kind}:${fact.id}`;
const unique = <T>(values: T[]) => [...new Set(values)];
const references = (values: OrderDashboardReference[]) => [...new Map(values.map(value => [JSON.stringify(value), value])).values()];
const hours = (milliseconds: bigint, samples = 1) => fixed(exact(milliseconds, BigInt(samples) * 3600000n), 2, "half_up");
function duration(fact: OrderDashboardFact): bigint | null {
  return fact.completion.state === "complete" && fact.firstDepartedAt && fact.completion.completedAt
    ? BigInt(Date.parse(fact.completion.completedAt)) - BigInt(Date.parse(fact.firstDepartedAt)) : null;
}
function normalized(fact: OrderDashboardFact) {
  const { enterpriseIds: _scope, references: _references, ...content } = fact;
  return JSON.stringify({ ...content, customerIds: content.customerIds && [...content.customerIds].sort(), routeIds: content.routeIds && [...content.routeIds].sort(),
    plannedModes: content.plannedModes && [...content.plannedModes].sort(), actualModes: content.actualModes && [...content.actualModes].sort(), missing: [...content.missing].sort() });
}
function deduplicate(dataset: OrderDashboardDataset) {
  const byId = new Map<string, OrderDashboardFact>();
  const enterprises = new Set(dataset.enterpriseIds), cutoff = Date.parse(dataset.cutoff);
  if (enterprises.size !== dataset.enterpriseIds.length) conflict("订单大屏授权企业重复");
  for (const record of dataset.records) {
    if (record.enterpriseIds.some(id => !enterprises.has(id)) || record.references.some(ref => !record.enterpriseIds.includes(ref.enterpriseId)))
      throw new MultimodalError("denied", "订单大屏原记录或下钻引用越出当前企业范围");
    if (!record.references.some(ref => ref.kind === (record.kind === "project" ? "project" : "order") && ref.id === record.id && ref.version === record.sourceVersion))
      conflict("项目或合同须引用自己的准确原版本，不能借其他合同作为统计来源");
    const actualTimes = [record.createdAt, record.sourceUpdatedAt, record.firstDepartedAt, record.completion.completedAt].filter((at): at is string => at !== null);
    if (actualTimes.some(at => Date.parse(at) > cutoff)) conflict("订单大屏混入晚于截止的当前事实");
    if (record.firstDepartedAt && (record.departure !== "departed" || Date.parse(record.firstDepartedAt) < Date.parse(record.createdAt))) conflict("首次发运时间与原创建或发运状态不符");
    if (record.departure !== "departed" && record.hasInTransit === true) conflict("原货物仍在途须同时有实际发运事实");
    if (record.completion.state === "complete") {
      if (!record.completion.completedAt || record.kind === "project" && record.completion.unexecutedScopeResolved !== true
        || record.hasInTransit === true || record.completion.completedAt && Date.parse(record.completion.completedAt) < Date.parse(record.createdAt))
        conflict("项目完成须全程货物及未执行范围已处置，不能用单合同或财务状态替代");
    } else if (record.completion.completedAt !== null) conflict("未确认完成不能提供确定完成时间");
    const elapsed = duration(record); if (elapsed !== null && elapsed < 0n) conflict("实际履约完成早于首次发运");
    const key = keyOf(record), previous = byId.get(key);
    if (previous && normalized(previous) !== normalized(record)) conflict("同一项目或合同在不同企业的原版本、状态或范围矛盾");
    byId.set(key, previous ? { ...previous, enterpriseIds: unique([...previous.enterpriseIds, ...record.enterpriseIds]).sort(),
      references: references([...previous.references, ...record.references]) } : { ...record, enterpriseIds: unique(record.enterpriseIds).sort() });
  }
  return [...byId.values()];
}
function matches(fact: OrderDashboardFact, query: OrderDashboardQuery): boolean | null {
  let unknown = false;
  for (const [selected, candidates] of [[query.filter.customerId, fact.customerIds], [query.filter.routeId, fact.routeIds]] as const) {
    if (!selected) continue; if (candidates === null) unknown = true; else if (!candidates.includes(selected)) return false;
  }
  if (query.filter.mode) {
    if (fact.actualModes === null) unknown = true;
    else if (!fact.actualModes.includes(query.filter.mode)) return false;
  }
  if (query.filter.region) {
    const regions = [fact.origin.label, fact.origin.province, fact.origin.city, fact.destination.label, fact.destination.province, fact.destination.city];
    if (!regions.includes(query.filter.region)) { if (regions.some(value => value === null)) unknown = true; else return false; }
  }
  return unknown ? null : true;
}
function row(fact: OrderDashboardFact, value = "1", at: string | null = fact.createdAt, unit = "单"): OrderDashboardRow {
  return { key: keyOf(fact), label: fact.number, value, unit, at, region: fact.origin.label,
    references: fact.references, sourceUpdatedAt: fact.sourceUpdatedAt,
    target: { kind: fact.kind, id: fact.id, enterpriseId: fact.references.filter(ref => ref.kind === (fact.kind === "project" ? "project" : "order")
      && ref.id === fact.id && ref.version === fact.sourceVersion).map(ref => ref.enterpriseId).sort()[0], sourceVersion: fact.sourceVersion },
    facts: [{ label: "统计粒度", value: fact.kind === "project" ? "联运项目" : "合同订单" }, { label: "起运省份", value: fact.origin.province },
      { label: "起运城市", value: fact.origin.city }, { label: "起点区域", value: fact.origin.label }, { label: "终点区域", value: fact.destination.label },
      { label: "计划运输方式", value: fact.plannedModes?.join("、") ?? null }, { label: "实际运输方式", value: fact.actualModes?.join("、") ?? null },
      { label: "原状态", value: fact.state }, { label: "来源版本", value: fact.sourceVersion }, ...fact.missing.map(value => ({ label: "来源缺项", value }))] };
}
function bucket(at: string, formatter: Intl.DateTimeFormat, interval: OrderDashboardQuery["orders"]["interval"]) {
  const parts = formatter.formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find(value => value.type === type)!.value), date = new Date(Date.UTC(part("year"), part("month") - 1, part("day")));
  if (interval === "week") date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
/** 调用方先按原Auth/当前范围读取事实；本计算不读取数据库、不生成金额或授权。 */
export function buildOrderDashboard(input: unknown, selection: unknown, now: Date): OrderDashboardOutput {
  const dataset = OrderDashboardDataset.parse(input), query = OrderDashboardQuery.parse(selection); validateQuery(query, now);
  if (Date.parse(dataset.cutoff) !== Date.parse(query.cutoff)) conflict("订单大屏来源截止与查询不符");
  const candidates = deduplicate(dataset).filter(record => record.kind === query.orders.granularity && record.eligible);
  const scoped = candidates.map(record => ({ record, match: matches(record, query) })), records = scoped.filter(value => value.match === true).map(value => value.record);
  const coverage = dataset.coverage[query.orders.granularity], baseMissing = [...dataset.missing,
    ...(coverage === "complete" ? [] : ["所选粒度原事实范围不完整"]), ...(scoped.some(value => value.match === null) ? ["部分原记录筛选维度未齐，不能把未核范围排除后当作总量"] : [])];
  const complete = coverage === "complete" && !baseMissing.length, label = query.orders.granularity === "project" ? "项目" : "合同";
  const from = Date.parse(query.from), until = Date.parse(query.until);
  const inWindow = (time: string) => {
    const at = Date.parse(time);
    return at >= from && at < until;
  };
  const created = records.filter(value => inWindow(value.createdAt));
  const createdRows = created.map(value => row(value));
  const completed = records.filter(value => value.completion.state === "complete" && inWindow(value.completion.completedAt!));
  const moving = records.filter(value => value.hasInTransit === true), waiting = records.filter(value => value.state === "active"
    && value.completion.state === "incomplete" && value.departure === "not_departed" && value.readiness === "ready");
  const unknownCompletion = records.some(value => value.completion.state === "unknown");
  // 汇总与分组都用去重后的原毫秒数，不能拿行上已舍入的小时数求平均。
  const elapsed = new Map<string, bigint>();
  const durationRows = completed.map(value => {
    const item = row(value, "1", value.completion.completedAt, "小时"), milliseconds = duration(value);
    if (milliseconds !== null) elapsed.set(item.key, milliseconds);
    item.value = milliseconds === null ? null : hours(milliseconds);
    return item;
  });
  const durationExclusions = records.filter(value => value.completion.state !== "complete" || !value.firstDepartedAt).map(value => {
    const item = row(value, "1", value.completion.completedAt, "小时");
    item.value = null;
    item.facts.push({ label: "未纳入时长样本", value: value.completion.state === "complete" ? "缺首次实际发运时间" : "尚无已确认履约完成事实" });
    return item;
  });
  const metrics: OrderDashboardMetric[] = [];
  const recordMissing = unique(records.flatMap(value => value.missing));
  const add = (id: OrderDashboardMetric["id"], title: string, rows: OrderDashboardRow[], value: string | null, basis: string, missing: string[] = [], unit = "单") => {
    const gaps = unique([...baseMissing, ...missing, ...recordMissing]);
    metrics.push({ id, label: `${title}${label}`, unit, rows, value: complete ? value : null, timeBasis: `${label}粒度；${basis}`,
      status: coverage === "unavailable" ? "unavailable" : gaps.length || value === null ? "incomplete" : "ready", missing: gaps });
  };
  add("orders_created", "期间创建", createdRows, String(created.length), "原创建时间，半开期间");
  add("orders_completed", "期间履约完成", completed.map(value => row(value, "1", value.completion.completedAt)), unknownCompletion ? null : String(completed.length), "实际履约完成时间；可含以前期间创建对象",
    unknownCompletion ? ["部分原对象完成事实待核"] : []);
  const unknownTransit = records.some(value => value.hasInTransit === null);
  add("orders_in_transit", "截止时在途", moving.map(value => row(value, "1", query.cutoff)), unknownTransit ? null : String(moving.length), "截止时实际仍在途货物，项目跨合同只计一次", unknownTransit ? ["部分原货物在途状态待核"] : []);
  const unknownWaiting = records.some(value => value.state === "active" && value.completion.state !== "complete" && value.departure !== "departed"
    && (value.departure === "unknown" || value.readiness === "unknown" || value.completion.state === "unknown"));
  add("orders_waiting", "截止时待运", waiting.map(value => row(value, "1", query.cutoff)), unknownWaiting ? null : String(waiting.length), "已具备执行条件且尚未实际发运；部分已发运对象不计", unknownWaiting ? ["部分原执行条件或是否首发待核"] : []);
  const durationMissing = unknownCompletion || elapsed.size !== completed.length;
  const average = (items: OrderDashboardRow[]) => unknownCompletion || !items.length || items.some(item => !elapsed.has(item.key))
    ? null : hours(items.reduce((sum, item) => sum + elapsed.get(item.key)!, 0n), items.length);
  add("duration_trend", "运输时长", durationRows, average(durationRows),
    "按完成日或周分组；首次实际发运至本范围实际完成", durationMissing ? ["完成状态或实际起止时间待核，未完成及缺时对象另列"] : [], "小时");
  add("region_ranking", "省市排行", createdRows, String(created.length), "期间创建；起运省份和城市分别分组，未知地区单列", created.some(value => !value.origin.province || !value.origin.city) ? ["部分起运省市缺失"] : []);
  add("order_map", "授权区域", createdRows, String(created.length), "同一所选粒度原起讫区域；无地图定位时使用等价地区列表", created.some(value => !value.origin.label || !value.destination.label) ? ["部分原起讫区域缺失"] : []);
  add("orders_trend", "近期创建趋势", createdRows, String(created.length), "创建时间按原业务时区日或周分组");
  add("latest_orders", "期间最新", [...created].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.number.localeCompare(b.number, "zh-CN") || a.id.localeCompare(b.id)).slice(0, 20).map(value => row(value)), String(created.length), "创建时间倒序，同时间按原单号稳定排序；明细前20条");
  const aggregates: OrderDashboardAggregate[] = [];
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: query.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  for (const metric of metrics.filter(value => ["duration_trend", "orders_trend", "region_ranking"].includes(value.id))) {
    const dimensions = metric.id === "region_ranking" ? ["province", "city"] as const : ["time"] as const;
    for (const dimension of dimensions) {
      const groups = new Map<string, OrderDashboardRow[]>();
      for (const item of metric.rows) {
        const group = dimension === "time" ? bucket(item.at!, date, query.orders.interval) : item.facts.find(value => value.label === (dimension === "province" ? "起运省份" : "起运城市"))?.value ?? "区域待核";
        const items = groups.get(group);
        if (items) items.push(item);
        else groups.set(group, [item]);
      }
      for (const [group, items] of groups) {
        const value = metric.id === "duration_trend" ? average(items) : String(items.length);
        aggregates.push({ metricId: metric.id, dimension, key: JSON.stringify([dimension, group]), label: group, unit: metric.unit,
          value: complete ? value : null, samples: items.length, recordKeys: items.map(item => item.key), references: references(items.flatMap(item => item.references)), missing: metric.missing });
      }
    }
  }
  aggregates.sort((a, b) => a.metricId.localeCompare(b.metricId) || a.dimension.localeCompare(b.dimension)
    || (a.metricId === "region_ranking" ? b.samples - a.samples : 0) || a.label.localeCompare(b.label, "zh-CN"));
  return OrderDashboardOutput.parse({ tenantId: dataset.tenantId, enterpriseIds: [...dataset.enterpriseIds].sort(), query,
    definitionVersion: "multimodal-v0.2", generatedAt: now.toISOString(), metrics, aggregates, durationExclusions,
    missing: unique(metrics.flatMap(metric => metric.missing)) });
}
