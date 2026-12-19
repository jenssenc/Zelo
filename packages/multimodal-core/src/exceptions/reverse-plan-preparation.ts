/** 同Native读取原逆向确认、接回及逐代实物来源，供普通提案准备与原影响校验复用；不写计划、释放占用或转移保管。 */
import type { Order } from "../orders/contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { ReverseTransportPlanSchema, type CargoLine, type ReverseTransportPlan } from "../transport-plans/contracts";
import { reverseExecutionReference } from "../transport-plans/reverse-execution-scope";
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";
import { reversePlanAncestryIn, reversePlanReceiver } from "../transport-plans/reverse-plan-basis";
import { planConflict, positionAvailability, quantity, sumQuantity } from "../transport-plans/rules";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";
import { ReversePlanChangePlanReference, type ReversePlanChangeImpact, type ReversePlanChangePositionFacts } from "./reverse-plan-change-contracts";
import { ReversePlanChangePreparation, type ReversePlanChangePreparationPending } from "./reverse-plan-preparation-contracts";

export interface ReversePlanChangeState {
  plan: ReverseTransportPlan;
  history: Map<string, ReverseTransportPlan>;
  preparation: ReversePlanChangePreparation;
}

export async function reversePlanChangeStateIn(workflow: ExceptionsWorkflow, context: ExceptionsContext, order: Order,
  input: unknown): Promise<ReversePlanChangeState> {
  workflow.context(context.principal, context);
  const sourcePlan = ReversePlanChangePlanReference.parse(input), execution = workflow.dependencies.transportPlans?.reverseExecution;
  if (!execution) planConflict("原逆向后继数量及历史参加者尚未接通，不能准备或确认新计划条款");
  const raw = await context.store.transportPlans.get("reverse_plan", sourcePlan.planId);
  if (!raw) planConflict("后继方案缺少原已确认逆向计划");
  const plan = ReverseTransportPlanSchema.parse(raw);
  if (plan.tenantId !== order.tenantId || plan.orderId !== order.id || plan.enterpriseId !== order.enterpriseId || plan.state !== "confirmed"
    || plan.source.projectId !== (order.projectScope?.projectId ?? null) || !plan.flows.length
    || sourcePlan.planVersion !== plan.version || sourcePlan.confirmedRevision !== plan.revision
    || sourcePlan.confirmationOperationId !== plan.confirmedOperationId || sourcePlan.pickupId !== plan.source.pickupId
    || sourcePlan.sourceHash !== plan.source.sourceHash) planConflict("逆向后继必须沿本合同、同次实际接回的准确父计划确认");
  const reference = reverseExecutionReference(plan, plan.flows[0].id), scope = await execution.readIn(context, order.enterpriseId, reference),
    facts = await execution.factsIn(context, scope), lineage = await execution.lineageIn(context, scope, facts);
  const current = facts.positions.filter(value => lineage.has(value.id) && execution.belongs(scope, value) && compare(decimal(value.quantity), exact(0n)) > 0);
  if (current.some(value => !["node", "waybill", "returned", "lost"].includes(value.location.kind)))
    planConflict("逆向后继存在未核的数量位置，不能从其他交付或库存借量");
  const stocks = current.filter(value => value.location.kind === "node").sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    custody = current.filter(value => value.location.kind === "waybill").sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const remaining: CargoLine[] = [...new Set([...stocks, ...custody].map(value => value.lineId))].sort().map(lineId => {
    const group = [...stocks, ...custody].filter(value => value.lineId === lineId);
    if (new Set(group.map(value => value.unit)).size !== 1) planConflict("逆向后继同一货物行不能混用计量单位");
    return { lineId, unit: group[0].unit, quantity: quantity(sumQuantity(group, value => value.quantity)) };
  });
  if (!remaining.length) planConflict("原同批逆向货物已无未结束数量，不虚造新的运输计划");
  const positions: ReversePlanChangePositionFacts[] = stocks.map(position => {
    if (position.location.kind !== "node") return planConflict("逆向后继节点来源未收窄");
    const available = positionAvailability(position, facts.reservations, facts.holds), owner = reversePositionCustody(position);
    return { id: position.id, revision: position.revision, lineId: position.lineId, unit: position.unit, quantity: position.quantity,
      available: quantity(available.free), reserved: quantity(available.reserved), frozen: quantity(available.frozen), node: position.location.node,
      custodianEnterpriseId: owner.enterpriseId, receivingCommissionId: owner.receivingCommissionId };
  });
  const history = await reversePlanAncestryIn(context, plan), bills = (await context.store.waybills.waybills({ orderId: order.id })).filter(bill => history.has(bill.planId));
  if (bills.some(bill => bill.tenantId !== order.tenantId || bill.orderId !== order.id || bill.enterpriseId !== order.enterpriseId
    || bill.reverseExecution?.planId !== bill.planId || bill.reverseExecution.planVersion !== history.get(bill.planId)!.version
    || bill.reverseExecution.sourceHash !== plan.source.sourceHash || bill.reverseExecution.pickupId !== plan.source.pickupId))
    planConflict("后继方案的原运单不属于本次父计划和接回来源");
  const pending: ReversePlanChangePreparationPending[] = [];
  for (const position of custody) {
    if (position.location.kind !== "waybill") planConflict("逆向在途来源未收窄");
    const waybillId = position.location.waybillId, bill = bills.find(value => value.id === waybillId);
    if (!bill || !["loaded", "departed", "arrived"].includes(bill.state) || !bill.custodyPositionIds.includes(position.id)
      || reversePositionCustody(position).enterpriseId !== bill.operatorEnterpriseId) planConflict("原在途缺少本次运单、保管方及准确位置依据");
    if (bill.state !== "loaded" && bill.state !== "departed" && bill.state !== "arrived") planConflict("原在途运单状态不可用");
    const phase = bill.state === "loaded" ? "loaded" : bill.state === "departed" ? "in_transit" : "arrived",
      originalPlan = history.get(bill.planId)!, flow = originalPlan.flows.find(value => value.id === bill.flowId),
      segment = originalPlan.segments.find(value => value.id === flow?.segmentId), available = positionAvailability(position, facts.reservations, facts.holds);
    if (position.location.phase !== phase || !flow || !segment) planConflict("原运单实际保管阶段或父批次路径不符");
    pending.push({ id: position.id, revision: position.revision, lineId: position.lineId, unit: position.unit, quantity: position.quantity,
      available: quantity(available.free), frozen: quantity(available.frozen), custodianEnterpriseId: bill.operatorEnterpriseId,
      waybillId: bill.id, waybillRevision: bill.revision, flowId: flow.id, state: bill.state, to: segment.to,
      originalTerminalReceiver: originalPlan.flows.some(next => next.sources.some(source => source.flowId === flow.id)) ? null : reversePlanReceiver(originalPlan) });
  }
  const retainedWaybillIds = new Set(pending.map(value => value.waybillId)), releases: ReversePlanChangeImpact["requiredReleases"] = [];
  for (const reservation of facts.reservations.filter(value => value.state === "reserved" && lineage.has(value.positionId)))
    releases.push({ kind: "cargo_reservation", id: reservation.id, revision: reservation.revision });
  for (const bill of bills.filter(value => !retainedWaybillIds.has(value.id))) for (const capacity of await context.store.waybills.capacities({ waybillId: bill.id })) {
    if (capacity.tenantId !== order.tenantId || capacity.waybillId !== bill.id || capacity.enterpriseId !== bill.operatorEnterpriseId) planConflict("原运单容量占用来源不符");
    if (capacity.state !== "released") releases.push({ kind: "capacity", id: capacity.id, revision: capacity.revision });
  }
  const retainedCommissions = new Set([...bills.filter(bill => retainedWaybillIds.has(bill.id)).flatMap(bill => bill.commissionId ? [bill.commissionId] : []),
    ...positions.flatMap(position => position.receivingCommissionId ? [position.receivingCommissionId] : [])]);
  // 已经双签交出的旧委托保留履约历史，即使本批货物后来已离库。这里只消费原谱系核过的交接。
  for (const origin of lineage.values())
    for (const { commission } of origin.nodeHandoverSources?.values() ?? []) retainedCommissions.add(commission.id);
  for (const commission of await context.store.transportPlans.records(order.id, "commission")) if (commission.reverseExecution && history.has(commission.reverseExecution.planId)
    && ["pending", "accepted", "cancel_pending"].includes(commission.state) && !retainedCommissions.has(commission.id))
    releases.push({ kind: "commission", id: commission.id, revision: commission.revision });
  const preparation = ReversePlanChangePreparation.parse({ sourcePlan, orderId: order.id, enterpriseId: order.enterpriseId, orderRevision: order.revision,
    projectId: scope.project?.id ?? null, projectRevision: scope.project?.revision ?? null, evaluatedAt: workflow.clock().toISOString(),
    cargo: remaining.map(line => ({ ...line, title: order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === line.lineId)?.title ?? "原货物名称未提供" : "原货物名称未提供" })),
    positions, pending, segments: plan.segments, flows: plan.flows, receiver: reversePlanReceiver(plan),
    requiredReleases: releases.sort((a, b) => a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    requiredCustodyContinuations: positions.filter(value => value.custodianEnterpriseId !== order.enterpriseId || value.receivingCommissionId !== null).map(value => value.id),
    businessEffect: "prepare_reverse_plan_change_only" });
  return { plan, history, preparation };
}
