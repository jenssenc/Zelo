/** 项目质检只沿本合同实际保管位置和原接收事实；不授协调权、不读取他企可用量或重建首接。 */
import type { Order } from "../../orders/contracts";
import type { PlanSegment } from "../../transport-plans/contracts";
import type { ProjectHold, ProjectMovement, ProjectPosition, ProjectReservation } from "../../transport-plans/project-contracts";
import { projectCargoBalances } from "../../transport-plans/project-rules";
import { planConflict } from "../../transport-plans/rules";
import type { HandoversWorkflow } from "../context";
import { handoverDenied } from "../context";
import type { HandoversContext } from "../ports";

export interface ProjectInspectionFacts {
  positions: ProjectPosition[]; movements: ProjectMovement[]; reservations: ProjectReservation[]; holds: ProjectHold[];
}
const sameNode = (a: { id: string; version: number }, b: { id: string; version: number }) => a.id === b.id && a.version === b.version;
export async function projectInspectionFactsIn(workflow: HandoversWorkflow, context: HandoversContext, order: Order) {
  workflow.context(context.principal, context);
  if (!order.projectScope) planConflict("本检验没有原项目合同依据");
  const project = await workflow.projects().workflow.project(context, order.projectScope.projectId), repository = context.store.transportPlans.projects;
  if (project.tenantId !== context.access.tenantId || !project.contractIds.includes(order.id)) handoverDenied("原检验合同不属于该项目");
  const facts: ProjectInspectionFacts = { positions: await repository.records(project.id, "position"), movements: await repository.records(project.id, "movement"),
    reservations: await repository.records(project.id, "reservation"), holds: await repository.records(project.id, "hold") };
  projectCargoBalances(project, facts.positions, facts.movements, facts.reservations, facts.holds); return { project, facts };
}
export async function projectInspectionSourceIn(workflow: HandoversWorkflow, context: HandoversContext, enterpriseId: string, order: Order, positionId: string) {
  const { project, facts } = await projectInspectionFactsIn(workflow, context, order), position = facts.positions.find(value => value.id === positionId);
  if (!position || position.tenantId !== context.access.tenantId || position.projectId !== project.id || position.contractId !== order.id
    || position.custodianEnterpriseId !== enterpriseId || position.location.kind !== "node") handoverDenied("项目检验须沿本合同、本企业实际保管的节点货物");
  const incoming = facts.movements.filter(value => value.to.some(line => line.positionId === position.id));
  if (!incoming.length || incoming.some(value => !Number.isFinite(Date.parse(value.occurredAt)))) planConflict("项目检验位置缺少原实际接收时间及货物移动");
  const receivedAt = new Date(Math.max(...incoming.map(value => Date.parse(value.occurredAt)))).toISOString(), modes = new Set<PlanSegment["mode"]>(),
    handovers = await context.store.handovers.projectRecords(project.id, "handover");
  const received = handovers.find(value => ["confirmed", "correction_requested"].includes(value.state) && value.receiverEnterpriseId === enterpriseId
    && value.destinationPositionIds.includes(position.id) && sameNode(value.node, position.location.kind === "node" ? position.location.node : value.node)
    && (value.reverseTransfer?.receiver.orderId ?? value.projectTransfer?.receiver.orderId) === order.id);
  if (received) {
    const movement = incoming.find(value => value.movementType === "handover" && value.source.kind === "handover" && value.source.id === received.id),
      historical = movement ? await context.store.handovers.version("handover", received.id, movement.source.revision) : undefined,
      operation = movement ? await context.store.handovers.operation(movement.operationId) : undefined;
    if (!movement || !historical || historical.state !== "confirmed" || !historical.receivedAt || historical.tenantId !== project.tenantId
      || historical.receiverEnterpriseId !== enterpriseId || !historical.destinationPositionIds.includes(position.id) || !sameNode(historical.node, position.location.node)
      || (historical.reverseTransfer?.receiver.orderId ?? historical.projectTransfer?.receiver.orderId) !== order.id
      || Date.parse(movement.occurredAt) !== Date.parse(historical.receivedAt) || operation?.status !== "recorded"
      || operation.receipt.action !== "confirm_handover" || operation.receipt.enterpriseId !== enterpriseId || operation.receipt.actorId !== historical.decidedBy
      || !operation.receipt.records.some(value => value.kind === "handover" && value.id === historical.id && value.revision === historical.revision && value.state === "confirmed"))
      planConflict("项目检验缺少本次原双边实收、不可变版本及唯一交接收据");
    // 检验已有保管事实只需原入站历史，不重新取得已结束承运方的新执行资格。
    const waybill = await context.store.waybills.version("waybill", historical.waybillId, historical.waybillRevision);
    if (!waybill || waybill.tenantId !== project.tenantId || waybill.id !== historical.waybillId || waybill.revision !== historical.waybillRevision
      || waybill.orderId !== historical.orderId || waybill.operatorEnterpriseId !== historical.operatorEnterpriseId
      || JSON.stringify(waybill.projectExecution) !== JSON.stringify(historical.projectTransfer?.source)
      || JSON.stringify(waybill.reverseExecution) !== JSON.stringify(historical.reverseTransfer?.source)) planConflict("项目检验原入站运单准确历史与真实交接不符");
    modes.add(waybill.mode);
  } else {
    if (position.receivingFlowId || position.receivingCommissionId) planConflict("项目已接收位置缺少本份原交接依据，不能按普通首接检验");
    for (const movement of incoming.filter(value => value.movementType === "unload" && value.source.kind === "waybill")) {
      const waybill = await context.store.waybills.version("waybill", movement.source.id, movement.source.revision);
      if (!waybill || waybill.tenantId !== project.tenantId || waybill.orderId !== order.id || waybill.operatorEnterpriseId !== enterpriseId)
        planConflict("项目卸回检验缺少原运单版本或本企业实际保管依据");
      modes.add(waybill.mode);
    }
    if (!modes.size) {
      for (const plan of await context.store.transportPlans.projects.records(project.id, "plan")) {
        if (!["confirmed", "superseded"].includes(plan.state) || !plan.confirmedAt) continue;
        const own = new Set(plan.bindings.filter(value => value.orderId === order.id).flatMap(value => value.flowIds));
        for (const flow of plan.flows.filter(value => own.has(value.id) && !value.sources.length && value.cargo.some(line => line.lineId === position.lineId && line.unit === position.unit))) {
          const segment = plan.segments.find(value => value.id === flow.segmentId);
          if (segment && sameNode(segment.from, position.location.node)) modes.add(segment.mode);
        }
      }
      for (const plan of await context.store.transportPlans.records(order.id, "reverse_plan")) {
        if (plan.state !== "confirmed" || plan.source.projectId !== project.id || plan.source.carrier.enterpriseId !== enterpriseId
          || !plan.source.origins.some(value => value.positionId === position.id)) continue;
        for (const flow of plan.flows.filter(value => !value.sources.length && value.cargo.some(line => line.lineId === position.lineId && line.unit === position.unit))) {
          const segment = plan.segments.find(value => value.id === flow.segmentId); if (segment && sameNode(segment.from, position.location.node)) modes.add(segment.mode);
        }
      }
    }
  }
  if (!modes.size) planConflict("原项目接收或确认路径未提供本位置适用的运输方式");
  return { project, facts, position, modes: [...modes], receivedAt };
}
