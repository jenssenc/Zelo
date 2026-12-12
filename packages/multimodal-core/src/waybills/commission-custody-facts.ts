/** 只读原逆向委托的交接、场站与保管；取消前的共同项目锁由原委托服务取得，不创建占用或操作账。 */
import { createHash } from "node:crypto";
import { compare, decimal, exact } from "../billing/decimal";
import { PickupHandoverSchema } from "../handovers/contracts";
import { isReverseHandoverExecution } from "../handovers/execution-contracts";
import { HandoverSchema, ReverseHandover, type Handover } from "../handovers/contracts";
import type { HandoversRepository } from "../handovers/ports";
import { StationStaySchema } from "../handovers/station-contracts";
import type { CargoHold, CargoMovement, CargoPosition, CargoReservation, Commission } from "../transport-plans/contracts";
import type { PlansContext } from "../transport-plans/ports";
import type { ProjectHold, ProjectMovement, ProjectPosition, ProjectReservation } from "../transport-plans/project-contracts";
import { acceptedReverseCommissionIn } from "../transport-plans/reverse-commissions";
import { reverseCommissionExecutionReference } from "../transport-plans/reverse-execution-scope";
import type { ReverseExecutionReference, ReverseTransferSnapshot } from "../transport-plans/reverse-execution-contracts";
import { planConflict } from "../transport-plans/rules";
import { reverseHoldEnterprise, reversePositionCustody, reverseReservationEnterprise } from "../transport-plans/contract-reverse-custody";

export type CommissionCustodyRepository = Pick<HandoversRepository, "records" | "version" | "operation">;
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const positive = (amount: string) => compare(decimal(amount), exact(0n)) > 0;

export async function reverseCommissionCustodyIn(context: PlansContext, commission: Commission,
  repository: CommissionCustodyRepository | undefined, reservations: readonly (CargoReservation | ProjectReservation)[]) {
  if (!repository?.records || !repository.version || !repository.operation)
    return { status: "not_connected" as const, hasExecution: false, hasReservations: false };
  const { flow } = await acceptedReverseCommissionIn(context, commission, false), reference = reverseCommissionExecutionReference(commission),
    handovers = await repository.records(commission.orderId, "handover"), stays = await repository.records(commission.orderId, "stay"),
    projectId = reference.projectId, plans = context.store.transportPlans,
    positions = projectId ? await plans.projects.records(projectId, "position") : await plans.records(commission.orderId, "position"),
    holds = projectId ? await plans.projects.records(projectId, "hold") : await plans.records(commission.orderId, "hold"),
    movements: readonly (CargoMovement | ProjectMovement)[] = projectId ? await plans.projects.records(projectId, "movement")
      : await plans.records(commission.orderId, "movement");
  let hasExecution = false, hasReservations = false;
  const original = (value: ReverseExecutionReference) => value.orderId === reference.orderId && value.projectId === projectId
    && value.planId === reference.planId && value.planVersion === reference.planVersion && value.confirmedRevision === reference.confirmedRevision
    && value.confirmationOperationId === reference.confirmationOperationId && value.pickupId === reference.pickupId && value.sourceHash === reference.sourceHash;
  const transfer = (value: { tenantId: string; enterpriseId: string; orderId: string; node: { id: string; version: number };
    receiverCommissionId: string | null; reverseTransfer?: ReverseTransferSnapshot; projectTransfer?: unknown }) => {
    const route = value.reverseTransfer;
    if (!route || value.projectTransfer || value.tenantId !== commission.tenantId || value.enterpriseId !== commission.enterpriseId
      || value.orderId !== commission.orderId || value.receiverCommissionId !== commission.id || !same(route.receiver, reference)
      || route.receiverEnterpriseId !== commission.supplierEnterpriseId || !original(route.source)
      || !flow.sources.some(source => source.flowId === route.source.flowId)
      || value.node.id !== commission.segment.from.id || value.node.version !== commission.segment.from.version)
      planConflict("原逆向接收观察与同次接回、确认计划或本份接受委托不符");
    return route!;
  };
  const belongs = (value: CargoMovement | ProjectMovement | CargoPosition | ProjectPosition | CargoHold | ProjectHold) => value.tenantId === commission.tenantId && (projectId
    ? "projectId" in value && value.projectId === projectId && value.contractId === commission.orderId
    : "orderId" in value && value.orderId === commission.orderId && value.enterpriseId === commission.enterpriseId);
  const reversedIn = async (handover: Handover) => {
    const movement = movements.find(value => value.id === handover.movementId), reverse = movements.find(value => value.id === handover.reversedMovementId);
    if (!movement || !reverse || !belongs(movement) || !belongs(reverse) || movement.movementType !== "handover" || movement.reversedMovementId
      || movement.source.kind !== "handover" || movement.source.id !== handover.id || reverse.movementType !== "handover"
      || reverse.reversedMovementId !== movement.id || reverse.source.kind !== "handover" || reverse.source.id !== handover.id
      || reverse.source.revision !== handover.revision || !same(reverse.from, movement.to) || !same(reverse.to, movement.from)
      || movements.filter(value => value.reversedMovementId === movement.id).length !== 1
      || handover.reversalDecision !== "reversed" || !handover.reversalEvidence)
      planConflict("原逆向交接未有同次完整反向结果，不能推定保管已经解除");
    const receipt = await repository.operation(reverse.operationId), saved = await repository.version("handover", handover.id, handover.revision),
      command = ReverseHandover.parse({ operationId: reverse.operationId, expectedRevision: handover.revision - 1,
        evidence: handover.reversalEvidence, externalSignature: handover.reversalSignature }),
      fingerprint = createHash("sha256").update(JSON.stringify([handover.tenantId, handover.updatedBy, "operator", handover.receiverEnterpriseId,
        "handovers:confirm", "reverse_handover", handover.id, command])).digest("hex");
    if (!saved || !same(HandoverSchema.parse(saved), handover) || receipt.status !== "recorded" || receipt.receipt.action !== "reverse_handover"
      || receipt.receipt.tenantId !== commission.tenantId || receipt.receipt.orderId !== commission.orderId
      || receipt.receipt.enterpriseId !== commission.supplierEnterpriseId || receipt.receipt.actorId !== handover.updatedBy
      || receipt.receipt.fingerprint !== fingerprint || !receipt.receipt.records.some(value => value.kind === "handover" && value.id === handover.id
        && value.revision === handover.revision && value.state === "reversed")
      || !receipt.receipt.records.some(value => value.kind === "stay" && value.id === handover.stationStayId && value.state === "released"))
      planConflict("原逆向交接更正缺少准确历史及唯一收据，不能按状态字段放行取消");
  };
  for (const raw of handovers) {
    if (raw.receiverCommissionId !== commission.id && raw.reverseTransfer?.receiver.commission?.id !== commission.id) continue;
    const value = HandoverSchema.parse(raw), route = transfer(value);
    if (value.operatorEnterpriseId !== route.sourceEnterpriseId || value.receiverEnterpriseId !== commission.supplierEnterpriseId)
      planConflict("原逆向交出、接收企业与本份委托不符");
    if (value.state === "submitted") hasReservations = true;
    if (["confirmed", "correction_requested"].includes(value.state) && value.accepted.some(line => positive(line.acceptedQuantity))) hasExecution = true;
    if (value.state === "reversed") await reversedIn(value);
  }
  for (const raw of stays) {
    if (raw.receiverCommissionId !== commission.id && raw.reverseTransfer?.receiver.commission?.id !== commission.id) continue;
    const value = StationStaySchema.parse(raw); transfer(value);
    if (value.operatorEnterpriseId !== commission.supplierEnterpriseId) planConflict("原逆向场站占用不属于实际受托接收企业");
    // 到期不是释放依据；撤回交接也不会自动解除原场站承诺。
    if (["reserved", "received"].includes(value.state)) hasReservations = true;
    if (value.state === "received") hasExecution = true;
  }
  const custodyIds = new Set<string>();
  for (const value of positions) {
    const custody = reversePositionCustody(value);
    if (custody.receivingCommissionId !== commission.id) continue;
    if (!belongs(value) || custody.receivingFlowId && custody.receivingFlowId !== flow.id
      || custody.enterpriseId !== commission.supplierEnterpriseId) planConflict("原逆向位置的合同、批次或实际保管企业不符");
    custodyIds.add(value.id); if (positive(value.quantity)) hasExecution = true;
  }
  for (const value of holds) {
    if (!custodyIds.has(value.positionId) || value.state !== "frozen") continue;
    if (!belongs(value) || reverseHoldEnterprise(value) !== commission.supplierEnterpriseId) planConflict("原逆向隔离责任与本份保管不符");
    hasReservations = true;
  }
  for (const value of reservations) {
    if (value.reverseExecution?.commission?.id !== commission.id) continue;
    if (value.tenantId !== commission.tenantId || !same(value.reverseExecution, reference) || value.planId !== commission.planId
      || value.segmentId !== commission.segmentId || (projectId ? !("projectId" in value) || value.projectId !== projectId
        || value.contractId !== commission.orderId || value.executorEnterpriseId !== commission.supplierEnterpriseId
        : !("orderId" in value) || value.orderId !== commission.orderId || value.enterpriseId !== commission.enterpriseId
          || reverseReservationEnterprise(value) !== commission.supplierEnterpriseId || value.reverseAllocation && (value.reverseAllocation.flowId !== flow.id
            || value.reverseAllocation.commissionId !== commission.id)))
      planConflict("原逆向预留与本份接受、批次或实际执行企业不符");
    if (value.state === "reserved") hasReservations = true;
    if (value.state === "consumed") hasExecution = true;
  }
  return { status: "known" as const, hasExecution, hasReservations };
}

/** 正向节点实收也是委托执行；尚未建运单不能据此把已有保管事实当成未执行。 */
export async function projectPickupCommissionCustodyIn(context: PlansContext, commission: Commission, repository: CommissionCustodyRepository | undefined) {
  if (!repository?.records || !repository.version || !repository.operation || !commission.projectScope)
    return { status: "not_connected" as const, hasExecution: false, hasReservations: false };
  let hasExecution = false, hasReservations = false;
  for (const raw of await repository.records(commission.orderId, "pickup_handover")) {
    const value = PickupHandoverSchema.parse(raw), ref = value.receiverExecution;
    if (isReverseHandoverExecution(ref) || ref.basis.kind !== "commission" || ref.basis.id !== commission.id) continue;
    if (value.tenantId !== commission.tenantId || value.orderId !== commission.orderId || value.enterpriseId !== commission.enterpriseId
      || value.operatorEnterpriseId !== commission.enterpriseId || value.receiverEnterpriseId !== commission.supplierEnterpriseId
      || ref.projectId !== commission.projectScope.projectId || ref.orderId !== commission.orderId || ref.planId !== commission.planId || ref.basis.version !== commission.version)
      planConflict("原节点交接与采购委托的合同、双方企业或版本不符");
    if (!["submitted", "confirmed"].includes(value.state)) continue;
    const submitted = value.state === "submitted", operationId = submitted ? value.submissionOperationId : value.decisionOperationId,
      actorId = submitted ? value.submittedBy : value.decidedBy, enterpriseId = submitted ? value.operatorEnterpriseId : value.receiverEnterpriseId,
      original = operationId ? await repository.operation(operationId) : null, version = await repository.version("pickup_handover", value.id, value.revision);
    if (!version || !same(version, value) || !actorId || original?.status !== "recorded" || original.receipt.actorId !== actorId
      || original.receipt.enterpriseId !== enterpriseId || original.receipt.tenantId !== commission.tenantId || original.receipt.orderId !== commission.orderId
      || original.receipt.action !== (submitted ? "submit_pickup_handover" : "confirm_pickup_handover")
      || !original.receipt.records.some(row => row.kind === "pickup_handover" && row.id === value.id && row.revision === value.revision && row.state === value.state))
      return { status: "not_connected" as const, hasExecution: false, hasReservations: false };
    if (submitted) hasReservations = true;
    else hasExecution ||= value.accepted.some(row => positive(row.acceptedQuantity));
  }
  return { status: "known" as const, hasExecution, hasReservations };
}
