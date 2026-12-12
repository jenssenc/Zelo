/** 请车预留调用原数量参加者；配车分派只承接同一原预留，不二次扣量或建立铁路库存。 */
import { add, compare, decimal, exact } from "../../billing/decimal";
import { expectPlanRevision } from "../../transport-plans/context";
import { cargoBalances, planConflict, positionAvailability, quantity, sumQuantity } from "../../transport-plans/rules";
import type { CargoHold, CargoPosition, CargoReservation } from "../../transport-plans/contracts";
import type { ProjectHold, ProjectPosition, ProjectReservation } from "../../transport-plans/project-contracts";
import { projectCargoBalances } from "../../transport-plans/project-rules";
import type { WaybillBasis, WaybillExecutionScope, WaybillsWorkflow } from "../context";
import type { Booking } from "../booking-contracts";
import { railwayBookingBasis } from "./source";
import type { CargoLine } from "../../transport-plans/contracts";
import type { WaybillLifecycle } from "../lifecycle";
import type { WaybillsContext } from "../ports";

export type RailwayCargoSubject = WaybillBasis & { cargo: readonly CargoLine[] };
export type RailwayPosition = CargoPosition | ProjectPosition;
export type RailwayReservation = CargoReservation | ProjectReservation;
const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;
export async function railwayCargoFactsIn(workflow: WaybillsWorkflow, context: WaybillsContext, scope: WaybillExecutionScope) {
  if (scope.reverse) return workflow.reverses().reverseExecution.factsIn(context, scope.reverse);
  const store = context.store.transportPlans;
  if (scope.project) {
    const id = scope.project.project.id, [positions, reservations, holds, movements] = await Promise.all([
      store.projects.records(id, "position"), store.projects.records(id, "reservation"), store.projects.records(id, "hold"), store.projects.records(id, "movement")]);
    projectCargoBalances(scope.project.project, positions, movements, reservations, holds);
    return { positions, reservations, holds, movements };
  }
  const [positions, reservations, holds, movements] = await Promise.all([store.records(scope.order.id, "position"), store.records(scope.order.id, "reservation"),
    store.records(scope.order.id, "hold"), store.records(scope.order.id, "movement")]);
  cargoBalances(scope.order, positions, movements, reservations, holds); return { positions, reservations, holds, movements };
}

/** 历史单合同受托保管沿真实双签及其拆合后继识别；同节点或委托接受本身不能证明接收。 */
async function legacyRailwayCustodyIn(context: WaybillsContext, bill: RailwayCargoSubject, scope: WaybillExecutionScope,
  facts: Awaited<ReturnType<typeof railwayCargoFactsIn>>) {
  const flow = scope.plan.flows.find(value => value.id === bill.flowId);
  if (!flow) planConflict("铁路批次缺少原确认路径");
  const related = new Set<string>();
  if (bill.operatorEnterpriseId === bill.enterpriseId && !flow.sources.length) {
    for (const movement of facts.movements.filter(value => value.movementType === "receive"))
      for (const line of movement.to) related.add(line.positionId);
  }
  const repository = context.store.handovers;
  if (!repository && (flow.sources.length || bill.operatorEnterpriseId !== bill.enterpriseId)) planConflict("原铁路到场保管的双签仓储尚未接入");
  for (const handover of repository ? await repository.records(bill.orderId, "handover") : []) {
    if (!handover.movementId || !["confirmed", "correction_requested"].includes(handover.state) || handover.reverseTransfer || handover.projectTransfer
      || handover.receiverEnterpriseId !== bill.operatorEnterpriseId || !sameNode(handover.node, scope.segment.from)
      || handover.receiverCommissionId !== bill.commissionId && !(bill.operatorEnterpriseId === bill.enterpriseId && handover.receiverCommissionId === null)) continue;
    const movement = facts.movements.find(value => value.id === handover.movementId), source = await context.store.waybills.get("waybill", handover.waybillId);
    if (!movement || !source || source.orderId !== bill.orderId || !flow.sources.some(value => value.flowId === source.flowId)
      || movement.source.kind !== "handover" || movement.source.id !== handover.id || movement.movementType !== "handover" || movement.reversedMovementId
      || facts.movements.some(value => value.reversedMovementId === movement.id)) continue;
    const saved = await repository!.version("handover", handover.id, movement.source.revision), receipt = await repository!.operation(movement.operationId);
    if (!saved || saved.state !== "confirmed" || saved.movementId !== movement.id || saved.receiverEnterpriseId !== bill.operatorEnterpriseId
      || receipt.status !== "recorded" || receipt.receipt.action !== "confirm_handover" || receipt.receipt.tenantId !== bill.tenantId
      || receipt.receipt.orderId !== bill.orderId || receipt.receipt.enterpriseId !== bill.operatorEnterpriseId
      || receipt.receipt.actorId !== saved.updatedBy || !receipt.receipt.records.some(value => value.kind === "handover" && value.id === saved.id
        && value.revision === saved.revision && value.state === "confirmed") || movement.to.length !== saved.destinationPositionIds.length
      || movement.to.some(value => !saved.destinationPositionIds.includes(value.positionId))) planConflict("铁路到场缺少同次真实接收及唯一交接收据");
    for (const line of movement.to) related.add(line.positionId);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const movement of facts.movements) {
      if (movement.movementType !== "restructure" || !movement.from.length || !movement.from.every(value => related.has(value.positionId))) continue;
      for (const line of movement.to) if (!related.has(line.positionId)) { related.add(line.positionId); changed = true; }
    }
  }
  return related;
}
export async function railwayNodeOptionsIn(workflow: WaybillsWorkflow, context: WaybillsContext, scope: WaybillExecutionScope, bill: RailwayCargoSubject) {
  const facts = await railwayCargoFactsIn(workflow, context, scope);
  let positions: RailwayPosition[];
  if (scope.reverse) positions = (await workflow.reverses().reverseExecution.nodeOptionsIn(context, scope.reverse)).positions;
  else if (scope.project) positions = facts.positions.filter(value => "projectId" in value && value.contractId === scope.order.id
    && value.custodianEnterpriseId === bill.operatorEnterpriseId && value.location.kind === "node" && sameNode(value.location.node, scope.segment.from)
    && (!value.receivingFlowId || value.receivingFlowId === scope.project!.flow.id) && (scope.project!.flow.sources.length
      ? scope.project!.flow.sources.some(source => source.flowId === value.sourceFlowId) : value.sourceFlowId === null));
  else {
    const related = await legacyRailwayCustodyIn(context, bill, scope, facts);
    positions = facts.positions.filter(value => !("projectId" in value) && !value.reverseCustody && related.has(value.id)
      && value.location.kind === "node" && sameNode(value.location.node, scope.segment.from));
  }
  return { ...facts, positions: positions.filter(value => bill.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit)) };
}
export async function assertRailwayGoodsIn(workflow: WaybillsWorkflow, context: WaybillsContext, bill: RailwayCargoSubject, scope: WaybillExecutionScope,
  command: { occurredAt: string; lines: readonly { positionId: string; expectedRevision: number; quantity: string }[] }) {
  if (scope.project) await context.store.orders.lockProject(scope.project.project.id);
  if (scope.reverse?.project) await context.store.orders.lockProject(scope.reverse.project.id);
  if (scope.project || scope.reverse?.project) await context.store.transportPlans.projects.lockPositions(command.lines.map(value => value.positionId));
  else await context.store.transportPlans.lockPositions(command.lines.map(value => value.positionId));
  const facts = await railwayNodeOptionsIn(workflow, context, scope, bill);
  if (new Set(command.lines.map(value => value.positionId)).size !== command.lines.length) planConflict("到场货物位置不能重复");
  const lines = command.lines.map(line => {
    const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
    if (!position || position.location.kind !== "node" || !sameNode(position.location.node, scope.segment.from)
      || compare(decimal(line.quantity), exact(0n)) <= 0 || compare(decimal(line.quantity), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
      planConflict("到场量须为原铁路起点真实可用货物，不能借同节点其他保管或冻结量");
    const movements = facts.movements.filter(value => value.to.some(destination => destination.positionId === position!.id));
    if (!movements.length || movements.some(value => Date.parse(value.occurredAt) > Date.parse(command.occurredAt)))
      planConflict("实货到场缺少原数量移动依据或早于实际到场");
    return { positionId: position!.id, positionRevision: position!.revision, batchId: position!.batchId, lineId: position!.lineId,
      unit: position!.unit, quantity: line.quantity };
  });
  for (const id of new Set(lines.map(line => line.lineId))) {
    const line = bill.cargo.find(value => value.lineId === id);
    if (!line || compare(sumQuantity(lines.filter(value => value.lineId === id && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) > 0)
      planConflict("本次到场核对超过原铁路执行批次货物范围");
  }
  return lines;
}
export function railwayAvailable(position: RailwayPosition, facts: { reservations: readonly RailwayReservation[]; holds: ReadonlyArray<CargoHold | ProjectHold> }, bookingId?: string) {
  const free = positionAvailability(position, facts.reservations, facts.holds).free, own = sumQuantity(facts.reservations.filter(value => value.positionId === position.id
    && bookingId && value.bookingId === bookingId && value.waybillId === null && value.state === "reserved"), value => value.quantity);
  return quantity(add(free, own));
}
export function railwayCargoSubject(booking: Booking): RailwayCargoSubject {
  const request = booking.railwayRequest;
  if (!request) planConflict("原订舱没有铁路请车来源");
  return { ...railwayBookingBasis(booking), cargo: request!.goods.lines };
}
export async function reserveRailwayGoodsIn(lifecycle: WaybillLifecycle, context: WaybillsContext, scope: WaybillExecutionScope, booking: Booking, evidence: string) {
  const request = booking.railwayRequest;
  if (!request || request.reservationIds.length) planConflict("请车只能占用本次原到场货物，已有预留须核原申请");
  const facts = await railwayNodeOptionsIn(lifecycle.workflow, context, scope, railwayCargoSubject(booking));
  const lines = request!.goods.lines.map(value => {
    const position = facts.positions.find(position => position.id === value.positionId);
    if (!position || position.batchId !== value.batchId || position.lineId !== value.lineId || position.unit !== value.unit
      || compare(decimal(value.quantity), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
      planConflict("原到场货物已变化、冻结或被其他业务占用，不能沿旧确认提报");
    return { positionId: value.positionId, expectedRevision: position.revision, lineId: value.lineId, quantity: value.quantity };
  });
  return scope.reverse ? lifecycle.workflow.reverses().reverseExecution.reserveIn(context, booking.enterpriseId, scope.reverse.reference, null, lines, evidence, booking.id)
    : scope.project ? lifecycle.workflow.projects().execution.reserveIn(context, booking.enterpriseId, scope.project.reference, null, lines, evidence, booking.id)
    : lifecycle.cargo.reserveIn(lifecycle.cargoContext(context), scope.order, scope.plan, scope.segment.id, null, lines, evidence, booking.id);
}
export async function allocateRailwayGoodsIn(lifecycle: WaybillLifecycle, context: WaybillsContext, scope: WaybillExecutionScope, booking: Booking,
  waybillId: string, lines: readonly { positionId: string; expectedRevision: number; lineId: string; quantity: string }[], evidence: string) {
  const request = booking.railwayRequest, facts = await railwayCargoFactsIn(lifecycle.workflow, context, scope);
  if (!request || lines.some(line => !request.goods.lines.some(value => value.positionId === line.positionId && value.lineId === line.lineId))
    || facts.reservations.some(value => value.bookingId === booking.id && !request.reservationIds.includes(value.id)))
    planConflict("转配包含原请车之外的货物或未登记预留");
  return scope.reverse ? lifecycle.workflow.reverses().reverseExecution.allocateBookingIn(context, booking.enterpriseId, scope.reverse.reference, booking.id, waybillId, lines, evidence)
    : scope.project ? lifecycle.workflow.projects().execution.allocateBookingIn(context, booking.enterpriseId, scope.project.reference, booking.id, waybillId, lines, evidence)
    : lifecycle.cargo.allocateBookingIn(lifecycle.cargoContext(context), scope.order, scope.plan, scope.segment.id, booking.id, waybillId, lines, evidence);
}
export async function restoreRailwayGoodsIn(lifecycle: WaybillLifecycle, context: WaybillsContext, scope: WaybillExecutionScope, booking: Booking,
  waybillId: string, ids: readonly string[], evidence: string) {
  return scope.reverse ? lifecycle.workflow.reverses().reverseExecution.restoreBookingIn(context, booking.enterpriseId, scope.reverse.reference, booking.id, waybillId, ids, evidence)
    : scope.project ? lifecycle.workflow.projects().execution.restoreBookingIn(context, booking.enterpriseId, scope.project.reference, booking.id, waybillId, ids, evidence)
    : lifecycle.cargo.restoreBookingIn(lifecycle.cargoContext(context), scope.order, scope.plan, scope.segment.id, booking.id, waybillId, ids, evidence);
}
export async function releaseRailwayGoodsIn(lifecycle: WaybillLifecycle, context: WaybillsContext, scope: WaybillExecutionScope, booking: Booking, evidence: string) {
  if (!booking.railwayRequest?.reservationIds.length) return;
  return scope.reverse ? lifecycle.workflow.reverses().reverseExecution.releaseBookingIn(context, booking.enterpriseId, scope.reverse.reference, booking.id, evidence)
    : scope.project ? lifecycle.workflow.projects().execution.releaseBookingIn(context, booking.enterpriseId, scope.project.reference, booking.id, evidence)
    : lifecycle.cargo.releaseBookingIn(lifecycle.cargoContext(context), scope.order, scope.plan, scope.segment.id, booking.id, evidence);
}
