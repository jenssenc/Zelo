/** 需求是原已确认计划中的本企业任务量，按段去重；它不是项目首接量或新增货源。 */
import { add, compare, decimal, divide, exact, multiply, subtract } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { CargoLine, PlanFlow, PlanSegment } from "../transport-plans/contracts";
import { planConflict, quantity, sumQuantity } from "../transport-plans/rules";
import type { ForecastContext } from "./forecast-ports";
import { ForecastDemandFact, type ForecastReference, type ForecastScope } from "./forecast-contracts";
import { assertForecastReferences, forecastRef, type ForecastOriginalServices } from "./forecast-source-access";
import { optimizationHash } from "./observe";
import { forecastRouteMatches } from "./forecast-scope";
export async function forecastNode(context: ForecastContext, reference: { id: string; version: number }) {
  const node = await context.store.transportResources.version(reference);
  if (!node || node.tenantId !== context.access.tenantId || node.enterpriseId !== null || node.data.kind !== "node" || node.state !== "published") planConflict("预测缺少原公共节点版本");
  return node as typeof node & { data: Extract<typeof node.data, { kind: "node" }> };
}
export function forecastQuantity(value: string, from: string, to: string) {
  if (from === to) return value;
  const converted = from === "tonne" && to === "kg" ? multiply(decimal(value), exact(1000n)) : from === "kg" && to === "tonne" ? divide(decimal(value), exact(1000n)) : null;
  if (converted) {
    // 换算超出原六位精度时保留未知并提示改用原单位，不能向下舍去真实任务量。
    if (converted.numerator * 1000000n % converted.denominator !== 0n || compare(converted, decimal("999999999999.999999")) > 0) return null;
    return quantity(converted);
  }
  return null;
}
export async function observeForecastDemand(context: ForecastContext, enterpriseId: string, scope: ForecastScope, asOf: Date, original: ForecastOriginalServices) {
  const snapshot = await context.store.forecastOriginals.snapshot(enterpriseId, asOf), enterprise = await context.store.find(enterpriseId);
  if (snapshot.tenantId !== context.access.tenantId || snapshot.enterpriseId !== enterpriseId || snapshot.asOf !== asOf.toISOString()
    || !enterprise || enterprise.tenantId !== context.access.tenantId) planConflict("预测来源的原租户、企业或截止版本不符");
  // 只声明本Core从企业登记起保存的原任务范围；登记前的历史不因无行而成为零需求。
  let complete = snapshot.complete && Date.parse(enterprise.createdAt) <= Date.parse(scope.window.from);
  const missing: string[] = complete ? [] : ["原登记前的历史或超出单次完整读取范围的任务不可作为完整周期"];
  const result: ForecastDemandFact[] = [], active = snapshot.commissions.filter(value => ["accepted", "cancel_pending"].includes(value.state));
  const inWindow = (segment: PlanSegment) => segment.mode === scope.mode && Date.parse(segment.departureFrom) >= Date.parse(scope.window.from)
    && Date.parse(segment.departureFrom) < Date.parse(scope.window.until);
  async function emit(orderId: string, projectId: string | null, segment: PlanSegment, line: CargoLine, task: ForecastDemandFact["task"], reference: ForecastReference,
    references: ForecastReference[], evidence: string) {
    if (!inWindow(segment)) return;
    const from = await forecastNode(context, segment.from), to = await forecastNode(context, segment.to), route = { from: segment.from, to: segment.to };
    if (scope.region !== null && scope.region !== from.data.region || !forecastRouteMatches(scope.route, route)
      || scope.task !== "all" && scope.task !== task) return;
    const measured = forecastQuantity(line.quantity, line.unit, scope.unit);
    if (measured === null) missing.push("原任务缺少所选单位的准确计量，未按货名、体积系数或箱数猜算");
    const dispatched = snapshot.waybills.filter(bill => bill.operatorEnterpriseId === enterpriseId && bill.orderId === orderId && bill.segmentId === segment.id
      && bill.departedAt !== null && Date.parse(bill.departedAt) <= asOf.getTime() && (task !== "commission" || bill.commissionId === reference.id)),
      dispatchedOriginal = sumQuantity(dispatched.flatMap(bill => bill.cargo).filter(cargo => cargo.lineId === line.lineId && cargo.unit === line.unit), cargo => cargo.quantity);
    // 预测仍比较同桶总需求与总供给；待执行单列，不能先减已发运又与全桶能力比较。
    const dispatchedQuantity = forecastQuantity(quantity(dispatchedOriginal), line.unit, scope.unit), remaining = subtract(decimal(line.quantity), dispatchedOriginal),
      pendingQuantity = compare(remaining, exact(0n)) < 0 ? null : forecastQuantity(quantity(remaining), line.unit, scope.unit);
    if (pendingQuantity === null) missing.push("原已发运量与当前计划量或所选计量待核，待执行量不能按零处理");
    const basis = [reference, ...references, forecastRef("transport", from), forecastRef("transport", to), ...dispatched.map(bill => forecastRef("waybill", bill))];
    await assertForecastReferences(context, enterpriseId, basis, original);
    result.push(ForecastDemandFact.parse({ key: optimizationHash([reference.kind, reference.id, orderId, segment.id, line.lineId, task]), title: segment.title, task, reference,
      projectId, orderId, segmentId: segment.id, flowId: null, lineId: line.lineId, at: segment.departureFrom, mode: scope.mode, unit: scope.unit,
      quantity: measured, dispatchedQuantity, pendingQuantity, region: from.data.region, route, evidence, references: basis }));
  }
  async function own(order: Order, plan: { id: string; revision: number; segments: PlanSegment[]; flows: PlanFlow[] }, ids?: readonly string[]) {
    const ref = forecastRef(order.projectScope ? "project_plan" : "plan", plan);
    for (const segment of plan.segments.filter(inWindow)) {
      const groups = new Map<string, CargoLine>();
      for (const flow of plan.flows.filter(value => value.segmentId === segment.id && (!ids || ids.includes(value.id)))) for (const line of flow.cargo) {
        const key = `${line.lineId}:${line.unit}`, previous = groups.get(key);
        groups.set(key, { ...line, quantity: previous ? quantity(add(decimal(previous.quantity), decimal(line.quantity))) : line.quantity });
      }
      for (const line of groups.values()) {
        const delegated = active.filter(value => value.enterpriseId === enterpriseId && value.orderId === order.id && value.segmentId === segment.id && value.arrangement === "delegated"),
          outsourced = sumQuantity(delegated.flatMap(value => value.cargo).filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity),
          remainder = subtract(decimal(line.quantity), outsourced);
        if (compare(remainder, exact(0n)) < 0) planConflict("原已接受外委量超过本合同段计划，预测不能截为零");
        if (compare(remainder, exact(0n)) === 0) continue;
        await emit(order.id, order.projectScope?.projectId ?? null, segment, { ...line, quantity: quantity(remainder) },
          order.projectScope?.mode === "MULTI_DIRECT" ? "direct_contract" : "self", ref,
          [forecastRef("order", order), ...delegated.map(value => forecastRef("commission", value))], "原已确认计划段任务量扣除已接受外委；取消待确认的委托继续占原责任");
      }
    }
  }
  for (const order of snapshot.orders.filter(value => value.state === "customer_confirmed" && value.payload.kind === "transport")) {
    await assertForecastReferences(context, enterpriseId, [forecastRef("order", order)], original);
    const plan = order.projectScope ? snapshot.projectPlans.find(value => value.projectId === order.projectScope!.projectId && value.state === "confirmed")
      : snapshot.plans.find(value => value.orderId === order.id && value.state === "confirmed");
    const binding = plan && "bindings" in plan ? plan.bindings.find(value => value.orderId === order.id) : undefined;
    if (!plan || "bindings" in plan && !binding) {
      if (order.payload.kind === "transport" && Date.parse(order.payload.readyFrom) < Date.parse(scope.window.until)
        && Date.parse(order.payload.requestedArrivalAt) >= Date.parse(scope.window.from)) {
        complete = false; missing.push("本窗口存在尚无已确认计划或本方计划绑定的原合同，已知需求不能汇总为完整值");
      }
      continue;
    }
    await own(order, plan, binding?.flowIds);
  }
  for (const commission of active.filter(value => value.arrangement === "delegated" && value.enterpriseId !== enterpriseId && value.supplierEnterpriseId === enterpriseId)) {
    for (const line of commission.cargo) await emit(commission.orderId, commission.projectScope?.projectId ?? null, commission.segment, line, "commission",
      forecastRef("commission", commission), [], "本企业已接受的原采购委托任务；不再叠加委托方同一份额");
  }
  if (result.length > 20000) planConflict("原任务明细超过本次预测读取上限，请缩小时间或线路范围");
  return { demand: result.sort((a, b) => a.key.localeCompare(b.key)), coverage: complete ? "complete" as const : "incomplete" as const, missing: [...new Set(missing)] };
}
