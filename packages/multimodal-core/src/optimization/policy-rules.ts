/** 有限政策确定性匹配与原累计占额。不同动作分表观测，同源业务总量取已承诺最大量，未知不释放。 */
import { compare, decimal, exact, fixed, fromMoney, money, multiply, subtract } from "../billing/decimal";
import { planConflict, quantity } from "../transport-plans/rules";
import { PolicyDefinition, PolicyEvaluation, PolicyFacts, type CarrierPolicy, type PolicyIssue, type PolicyLimit, type PolicyUsage } from "./policy-contracts";

const sameRef = (a: { id: string; version: number }, b: { id: string; version: number }) => a.id === b.id && a.version === b.version;
const unique = <T>(values: T[], key: (value: T) => string) => new Set(values.map(key)).size === values.length;
export function validatePolicyDefinition(input: PolicyDefinition): PolicyDefinition {
  const value = PolicyDefinition.parse(input);
  if (Date.parse(value.validUntil) <= Date.parse(value.validFrom) || Date.parse(value.serviceUntil) <= Date.parse(value.serviceFrom)
    || Date.parse(value.serviceFrom) < Date.parse(value.validFrom) || Date.parse(value.serviceUntil) > Date.parse(value.validUntil)) planConflict("政策有效期和业务时窗须明确且相互覆盖");
  try { new Intl.DateTimeFormat("en", { timeZone: value.timeZone }).format(new Date()); } catch { planConflict("政策业务时区无效"); }
  if (compare(decimal(value.minimumQuantity), decimal(value.maximumQuantity)) > 0 || compare(decimal(value.maximumQuantity), exact(0n)) <= 0
    || compare(fromMoney(value.pricing.minimumAmount), fromMoney(value.pricing.maximumAmount)) > 0) planConflict("政策数量或金额上下限无效");
  if (!unique(value.actions, String) || !unique(value.perAction, item => item.action) || value.perAction.length !== value.actions.length
    || value.perAction.some(item => !value.actions.includes(item.action))) planConflict("每项允许动作须且仅有一套单笔和累计额度");
  if (!unique(value.counterparties, item => `${item.kind}:${item.id}`) || !unique(value.routes, item => item.id) || !unique(value.nodes, item => item.id)
    || !unique(value.modes, String) || !unique(value.cargoClasses, String) || !unique(value.triggerTypes, String)) planConflict("政策白名单有重复或冲突版本");
  for (const [index, period] of value.periods.entries()) {
    if (Date.parse(period.until) <= Date.parse(period.from) || index > 0 && Date.parse(period.from) !== Date.parse(value.periods[index - 1].until)) planConflict("累计周期须连续、无重叠且有限");
  }
  if (Date.parse(value.periods[0].from) !== Date.parse(value.validFrom) || Date.parse(value.periods[value.periods.length - 1].until) !== Date.parse(value.validUntil)) planConflict("累计周期须完整覆盖政策有效期");
  const limits = [value.businessPerOrder, value.businessPerPeriod, ...value.perAction.flatMap(item => [item.perOrder, item.perPeriod])];
  if (limits.some(item => compare(decimal(item.quantity), exact(0n)) <= 0)) planConflict("每项货量限额须明确为正值");
  for (const item of value.perAction) if (!within(item.perOrder, item.perPeriod)) planConflict("动作单笔限额不能高于累计限额");
  if (!within(value.businessPerOrder, value.businessPerPeriod)) planConflict("业务单笔限额不能高于累计限额");
  if (value.actions.includes("quote.issue") && (value.pricing.rules.status !== "required" || !["price", "tax"].every(kind => value.pricing.rules.status === "required" && value.pricing.rules.rules.some(rule => rule.kind === kind)))) planConflict("自动正式报价必须限定已批准价格和税规则版本");
  if (value.pricing.rules.status === "required" && !unique(value.pricing.rules.rules, item => `${item.kind}:${item.id}`)) planConflict("价格、税或优惠规则存在重复或冲突版本");
  if (value.actions.some(action => ["plan.confirm", "waybill.create", "waybill.assign"].includes(action)) && value.resources.status !== "required") planConflict("自动计划和派单必须限定资源池及人员范围");
  if (value.resources.status === "required" && [value.resources.resources, value.resources.personnel, value.resources.schedules].some(list => !unique(list, item => item.id))) planConflict("资源、人员或班期范围存在重复或冲突版本");
  if (!unique(value.escalation.on, String) || !unique(value.escalation.pauseOn, String) || value.escalation.pauseOn.some(item => !value.escalation.on.includes(item))
    || !["unknown", "authority_revoked"].every(item => value.escalation.on.includes(item as "unknown" | "authority_revoked"))) planConflict("未决结果与撤权必须有接管安排，暂停条件必须同时分派责任人");
  return value;
}
export function effectivePolicyState(policy: CarrierPolicy, now: Date): CarrierPolicy["state"] {
  return ["enabled", "paused"].includes(policy.state) && Date.parse(policy.definition.validUntil) <= now.getTime() ? "expired" : policy.state;
}
export const emptyPolicyUsage = (): PolicyLimit => ({ amount: "0.00", quantity: "0", count: 0 });
function within(value: PolicyLimit, limit: PolicyLimit) {
  return value.count <= limit.count && compare(fromMoney(value.amount), fromMoney(limit.amount)) <= 0 && compare(decimal(value.quantity), decimal(limit.quantity)) <= 0;
}
function remaining(used: PolicyLimit, limit: PolicyLimit): PolicyLimit {
  const floor = (value: ReturnType<typeof exact>) => compare(value, exact(0n)) < 0 ? exact(0n) : value;
  return { amount: money(floor(subtract(fromMoney(limit.amount), fromMoney(used.amount))), "down"),
    quantity: quantity(floor(subtract(decimal(limit.quantity), decimal(used.quantity)))), count: Math.max(0, limit.count - used.count) };
}
type Entry = Pick<PolicyUsage, "action" | "businessKey" | "intentKey" | "quantity" | "amount">;
/** 同一合同从报价到接单使用原来源键转换；每动作仍分别核次数及额度，资源账不在这里复制。 */
function aggregate(entries: Entry[], business: boolean): PolicyLimit {
  const groups = new Map<string, Entry>();
  for (const item of entries) {
    const key = business ? item.businessKey : item.intentKey, old = groups.get(key);
    groups.set(key, !old ? item : { ...item, amount: compare(fromMoney(old.amount), fromMoney(item.amount)) > 0 ? old.amount : item.amount,
      quantity: compare(decimal(old.quantity), decimal(item.quantity)) > 0 ? old.quantity : item.quantity });
  }
  // 同一量纲固定到原金额分/货量六位精度后相加，避免长期累计使有理数分母按笔数膨胀。
  let cents = 0n, micros = 0n;
  for (const item of groups.values()) { cents += fromMoney(item.amount).numerator; micros += BigInt(fixed(decimal(item.quantity), 6, "down").replace(".", "")); }
  return { amount: money(exact(cents, 100n), "down"), quantity: quantity(exact(micros, 1000000n)), count: groups.size };
}
export function evaluatePolicy(definition: PolicyDefinition, factsInput: PolicyFacts, usage: PolicyUsage[], now: Date): PolicyEvaluation {
  const facts = PolicyFacts.parse(factsInput), value = validatePolicyDefinition(definition), issues: PolicyIssue[] = [];
  const issue = (code: string, message: string) => issues.push({ code, message });
  const period = value.periods.find(item => Date.parse(item.from) <= now.getTime() && now.getTime() < Date.parse(item.until)) ?? null;
  if (!period) issue("outside_validity", "当前时间不在政策明确有效周期内");
  if (Date.parse(facts.observedAt) > now.getTime() || Date.parse(facts.event.occurredAt) > now.getTime()
    || now.getTime() - Date.parse(facts.event.occurredAt) > value.maximumEventAgeMinutes * 60000) issue("event_time", "原事件来自未来或超过政策延迟阈值");
  if (!value.actions.includes(facts.locator.action) || !value.triggerTypes.includes(facts.event.type)) issue("action_scope", "原动作或真实触发事件未获政策授权");
  if (!value.counterparties.some(item => item.kind === facts.counterpart.kind && item.id === facts.counterpart.id)) issue("counterparty", "当前客户或合作方不在白名单");
  if (!value.routes.some(item => sameRef(item, facts.route)) || facts.nodes.some(node => !value.nodes.some(item => sameRef(item, node))) || !value.modes.includes(facts.mode)) issue("route_scope", "原线路、节点版本或方式不在政策范围");
  if (facts.cargoClasses.some(item => !value.cargoClasses.includes(item)) || facts.quantityUnit !== value.quantityUnit
    || compare(decimal(facts.quantity), decimal(value.minimumQuantity)) < 0 || compare(decimal(facts.quantity), decimal(value.maximumQuantity)) > 0) issue("cargo_scope", "原货类、单位或货量不符合政策");
  if (Date.parse(facts.from) < Date.parse(value.serviceFrom) || Date.parse(facts.until) > Date.parse(value.serviceUntil)
    || Date.parse(facts.until) <= Date.parse(facts.from) || Date.parse(facts.until) - Date.parse(facts.from) > value.maximumTransitMinutes * 60000) issue("service_window", "原履约时窗或时效不符合政策");
  if (compare(fromMoney(facts.amount), fromMoney(value.pricing.minimumAmount)) < 0 || compare(fromMoney(facts.amount), fromMoney(value.pricing.maximumAmount)) > 0) issue("price_range", "原Core金额超出批准区间");
  if (value.pricing.rules.status === "required") {
    const rules = value.pricing.rules.rules;
    if (facts.rules.some(rule => !rules.some(item => item.kind === rule.kind && sameRef(item, rule)))
      || facts.locator.action === "quote.issue" && !["price", "tax"].every(kind => facts.rules.some(rule => rule.kind === kind))) issue("price_rule_version", "实际价格、税或优惠未使用获准版本");
  } else if (facts.rules.length) issue("price_rule_applicability", "实际原动作具有计费规则，不能按不适用办理");
  if (value.pricing.margin.status === "required") {
    if (facts.cost === null) issue("cost_unknown", "最低毛利门槛缺少真实成本");
    else if (compare(fromMoney(facts.amount), exact(0n)) <= 0 || compare(multiply(subtract(fromMoney(facts.amount), fromMoney(facts.cost)), exact(10000n)),
      multiply(fromMoney(facts.amount), exact(BigInt(value.pricing.margin.minimumGrossMarginBps)))) < 0) issue("margin", "原成本下的毛利未达到批准门槛");
  }
  if (value.resources.status === "required") {
    const resource = value.resources;
    if (!facts.resources.length || facts.resources.some(ref => !resource.resources.some(item => sameRef(item, ref)))
      || facts.personnel.some(ref => !resource.personnel.some(item => sameRef(item, ref))) || facts.schedules.some(ref => !resource.schedules.some(item => sameRef(item, ref)))) issue("resource_scope", "原资源、人员或班期不在批准版本范围");
  } else if (facts.resources.length || facts.personnel.length || facts.schedules.length) issue("resource_applicability", "原动作需要资源，不能按不适用放行");
  if (facts.hosting.system !== value.hosting.system || facts.hosting.system === "tms" && (value.hosting.system !== "tms"
    || facts.hosting.interfaceId !== value.hosting.interfaceId || facts.hosting.version !== value.hosting.version)) issue("hosting", "当前领域主办系统或接口版本与政策不符");
  for (const [key, valid] of Object.entries(facts.gates)) if (!valid) issue(`original_${key}`, "原业务的当前对象、合同、权利、货物、资源或安全前置未满足");
  const live = usage.filter(item => item.state !== "not_submitted");
  if (live.some(item => item.businessKey === facts.businessKey && item.intentKey !== facts.intentKey && ["pending", "unknown"].includes(item.state))) issue("original_pending", "同一业务来源仍有未决动作，必须先核原结果");
  if (live.some(item => item.quantityUnit !== value.quantityUnit)) issue("unit_changed", "原累计占额存在不同单位，不能换单位重置政策");
  const counted = live.filter(item => item.state === "pending" || item.state === "unknown" || period && item.period.from === period.from && item.period.until === period.until);
  const before = { business: aggregate(counted, true), action: aggregate(counted.filter(item => item.action === facts.locator.action), false) };
  const entry: Entry = { action: facts.locator.action, businessKey: facts.businessKey, intentKey: facts.intentKey, amount: facts.amount, quantity: facts.quantity };
  const setting = value.perAction.find(item => item.action === facts.locator.action);
  if (setting) {
    const prospective = [...counted, entry], single = [...live.filter(item => item.businessKey === facts.businessKey), entry];
    if (!within(aggregate(prospective, true), value.businessPerPeriod) || !within(aggregate(single, true), value.businessPerOrder)
      || !within(aggregate(prospective.filter(item => item.action === entry.action), false), setting.perPeriod)
      || !within(aggregate(single.filter(item => item.action === entry.action), false), setting.perOrder)) issue("quota_exceeded", "单笔或累计额度不足，旧周期未决占用仍计入");
  }
  return PolicyEvaluation.parse({ locator: facts.locator, facts, issues, eligible: !issues.length, evaluatedAt: now.toISOString(), inputHash: facts.inputHash, period,
    usage: before, remaining: setting ? { business: remaining(before.business, value.businessPerPeriod), action: remaining(before.action, setting.perPeriod) } : null });
}
export function selectUniquePolicy(candidates: Array<{ policy: CarrierPolicy; evaluation: PolicyEvaluation }>) {
  const matched = candidates.filter(item => item.evaluation.eligible).sort((a, b) => b.policy.definition.priority - a.policy.definition.priority);
  if (!matched.length) return { status: "no_match" as const };
  if (matched.length > 1 && matched[0].policy.definition.priority === matched[1].policy.definition.priority) return { status: "ambiguous" as const };
  return { status: "selected" as const, ...matched[0] };
}
