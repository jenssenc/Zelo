/** 供原MM07装载事务消费的业务前置；只核场站作业，不开事务、不授权、不移动货物或容量。 */
import { add, compare, decimal, exact } from "../billing/decimal";
import type { Waybill } from "../waybills/contracts";
import { planConflict } from "../transport-plans/rules";
import type { HandoversContext } from "./ports";
import { handoverDenied } from "./context";
import type { HandoversWorkflow } from "./context";

export async function assertHandoverDepartureIn(context: HandoversContext, waybill: Waybill, occurredAt: string, workflow: HandoversWorkflow): Promise<void> {
  if (context.principal.audience !== "operator" || context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId
    || waybill.tenantId !== context.access.tenantId) handoverDenied("装载参加者须沿原受权运单事务");
  const original = await context.store.waybills.get("waybill", waybill.id);
  if (!original || original.revision !== waybill.revision || original.state !== "planned" || original.orderId !== waybill.orderId || original.operatorEnterpriseId !== waybill.operatorEnterpriseId) planConflict("原装载运单版本或状态已变化");
  const source = await workflow.waybill(context, waybill.id), { movements, reservations, positions } = await workflow.cargoFacts(context, waybill.orderId),
    handovers = source.project ? await context.store.handovers.projectRecords(source.project.project.id, "handover") : await context.store.handovers.records(waybill.orderId, "handover"),
    tasks = source.project ? await context.store.handovers.projectRecords(source.project.project.id, "task") : await context.store.handovers.records(waybill.orderId, "task");
  for (const id of waybill.cargoReservationIds) {
    const reservation = reservations.find(value => value.id === id), position = positions.find(value => value.id === reservation?.positionId);
    if (!reservation || reservation.state !== "reserved" || reservation.waybillId !== waybill.id || !position || position.location.kind !== "node") planConflict("场站装载须沿原运单的有效节点预留");
    const node = position.location.node;
    const origins = handovers.filter(value => ["confirmed", "correction_requested"].includes(value.state) && value.node.id === node.id && value.node.version === node.version).filter(value => {
      const related = new Set(value.destinationPositionIds); let changed = true;
      while (changed) { changed = false; for (const move of movements) if (move.movementType === "restructure" && move.from.some(row => related.has(row.positionId))) for (const row of move.to) if (!related.has(row.positionId)) { related.add(row.positionId); changed = true; } }
      return related.has(position.id);
    });
    if (!origins.length) {
      if (source.project && "sourceFlowId" in position && position.sourceFlowId !== null) planConflict("项目下段保管缺少原已确认双边交接，不能当作首接跳过场站实绩");
      continue; // 原首接货物仍由MM06/07现有门槛管理；此参加者不虚构场站实收。
    }
    if (origins.some(value => value.receiverEnterpriseId !== waybill.operatorEnterpriseId)) handoverDenied("原交接接收企业与下一段实际领用企业不一致");
    for (const handover of origins) {
      const stay = await context.store.handovers.get("stay", handover.stationStayId);
      if (!stay || stay.state !== "received" || (stay.projectTransfer?.receiver.orderId ?? stay.orderId) !== waybill.orderId || stay.handoverId !== handover.id
        || source.project && (stay.projectTransfer?.receiver.projectId !== source.project.project.id || stay.projectTransfer.receiver.flowId !== source.project.flow.id)) planConflict("原站内存储和已确认实收合同关系不符");
    }
    if (tasks.some(value => !["draft", "completed", "cancelled"].includes(value.state) && value.process !== "load" && value.lines.some(row => row.positionId === position.id))) planConflict("本份货物仍有未完成站内作业，不能先出库再补完成");
    const processed = tasks.filter(value => value.process === "load" && value.outboundWaybillId === waybill.id && value.operatorEnterpriseId === waybill.operatorEnterpriseId && value.state === "completed"
      && Date.parse(value.occurrences.find(row => row.action === "complete")!.occurredAt) <= Date.parse(occurredAt)).flatMap(value => value.completed)
      .filter(value => value.positionId === position.id).reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n));
    const previousLoads = movements.filter(value => value.movementType === "load" && value.source.id === waybill.id).flatMap(value => value.from)
      .filter(value => value.positionId === position.id).reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n));
    if (compare(processed, add(previousLoads, decimal(reservation.quantity))) < 0) planConflict("本运单对应装车实绩不足或已用于原装载，不能重复消费作业完成量");
  }
}
