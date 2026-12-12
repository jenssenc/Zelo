/** 核最终退回的原客户决定、交出和实收历史；恢复只认同号结果，不用当前状态推定已退回。 */
import { createHash } from "node:crypto";
import { compare, decimal, subtract } from "../billing/decimal";
import { planConflict } from "../transport-plans/rules";
import { DispositionSchema, type Disposition, type ExceptionsReceipt } from "./contracts";
import type { ExceptionsContext } from "./ports";
import { assertOriginReturnDecisionIn } from "./origin-return-receipts";
import { ConfirmReverseReturn, RecordReverseReturnHandover } from "./reverse-return-contracts";

function proposal(input: Disposition) {
  const { state: _state, revision: _revision, updatedBy: _by, updatedAt: _at, occurredAt: _occurred, movementId: _movement,
    targetPositionIds: _targets, executionEvidence: _evidence, counterpartyReceipt: _receipt, resultWaybill: _bill,
    reverseReturnHandover: _handover, reverseReturnConfirmation: _confirmation, ...fields } = DispositionSchema.parse(input);
  return JSON.stringify(fields);
}
export async function assertReverseReturnDecisionIn(context: ExceptionsContext, value: Disposition) {
  const revision = value.reverseReturnHandover?.actual.expectedRevision ?? value.revision,
    accepted = await context.store.exceptions.version("disposition", value.id, revision);
  if (!accepted || accepted.kind !== "confirmed_return" || accepted.state !== "accepted" || accepted.reverseReturnHandover || accepted.reverseReturnConfirmation
    || accepted.movementId || accepted.occurredAt || accepted.targetPositionIds.length || proposal(accepted) !== proposal(value))
    return planConflict("最终退回缺少准确原已接受方案历史");
  await assertOriginReturnDecisionIn(context, accepted); return accepted;
}
export async function assertReverseReturnHandoverIn(context: ExceptionsContext, value: Disposition) {
  const handover = value.reverseReturnHandover;
  if (!handover || handover.operationId !== handover.actual.operationId || !value.reverseWaybillId || handover.waybill.id !== value.reverseWaybillId)
    return planConflict("最终实收须有实际保管企业的同次交出依据");
  const command = RecordReverseReturnHandover.parse(handover.actual), accepted = await assertReverseReturnDecisionIn(context, value),
    saved = await context.store.exceptions.version("disposition", value.id, command.expectedRevision + 1),
    original = await context.store.exceptions.operation(command.operationId), bill = await context.store.waybills.version("waybill", handover.waybill.id, handover.waybill.revision),
    fingerprint = createHash("sha256").update(JSON.stringify([value.tenantId, handover.userId, "operator", handover.enterpriseId, "exceptions:confirm", "handover_reverse_return", value.id, command])).digest("hex");
  if (!saved || saved.state !== "accepted" || saved.kind !== "confirmed_return" || saved.revision !== accepted.revision + 1
    || saved.movementId || saved.occurredAt || saved.targetPositionIds.length || saved.reverseReturnConfirmation || saved.counterpartyReceipt || saved.executionEvidence
    || saved.updatedBy !== handover.userId || saved.updatedAt !== handover.recordedAt || proposal(saved) !== proposal(value)
    || JSON.stringify(saved.reverseReturnHandover) !== JSON.stringify(handover) || handover.userId === value.customerUserId
    || !bill || bill.tenantId !== value.tenantId || bill.enterpriseId !== value.enterpriseId || bill.orderId !== value.orderId
    || bill.id !== value.reverseWaybillId || bill.planId !== value.reversePlanId || bill.operatorEnterpriseId !== handover.enterpriseId
    || !bill.reverseExecution || bill.reverseExecution.pickupId !== value.reversePickupDispositionId || bill.state !== "arrived" || !bill.arrivedAt
    || Date.parse(command.occurredAt) < Date.parse(bill.arrivedAt) || Date.parse(command.occurredAt) < Date.parse(accepted.customerDecision!.decidedAt)
    || Date.parse(command.occurredAt) > Date.parse(handover.recordedAt)
    || original.status !== "recorded" || original.receipt.operationId !== command.operationId || original.receipt.action !== "handover_reverse_return"
    || original.receipt.actorId !== handover.userId || original.receipt.fingerprint !== fingerprint || original.receipt.actorEnterpriseId !== handover.enterpriseId
    || original.receipt.tenantId !== value.tenantId || original.receipt.enterpriseId !== value.enterpriseId || original.receipt.orderId !== value.orderId
    || original.receipt.requesterUserId !== value.customerUserId || original.receipt.records.length !== 1 || original.receipt.records[0].kind !== "disposition"
    || original.receipt.records[0].id !== value.id || original.receipt.records[0].revision !== saved.revision || original.receipt.records[0].state !== "accepted")
    return planConflict("原交出缺少同次保管企业、运单、原命令及唯一收据回链");
  return { value: saved, bill, receipt: original.receipt };
}
export async function assertReverseReturnReceiptIn(context: ExceptionsContext, receipt: ExceptionsReceipt) {
  if (!["handover_reverse_return", "confirm_reverse_return"].includes(receipt.action)) return;
  const reference = receipt.records[0];
  if (receipt.records.length !== 1 || reference.kind !== "disposition") return planConflict("原最终退回必须有唯一处置版本");
  const saved = await context.store.exceptions.version("disposition", reference.id, reference.revision);
  if (!saved || saved.tenantId !== receipt.tenantId || saved.enterpriseId !== receipt.enterpriseId || saved.orderId !== receipt.orderId
    || saved.customerUserId !== receipt.requesterUserId || saved.kind !== "confirmed_return" || saved.state !== reference.state)
    return planConflict("原最终退回收据与原处置范围不符");
  const handover = await assertReverseReturnHandoverIn(context, saved);
  if (receipt.action === "handover_reverse_return") {
    if (receipt.operationId !== handover.receipt.operationId || receipt.actorEnterpriseId !== handover.receipt.actorEnterpriseId
      || reference.revision !== handover.value.revision || reference.state !== "accepted") return planConflict("原交出收据不是本次办理结果");
    return;
  }
  const previous = await context.store.exceptions.version("disposition", saved.id, saved.revision - 1), confirmation = saved.reverseReturnConfirmation;
  if (!previous || previous.revision !== handover.value.revision || !confirmation || receipt.actorEnterpriseId !== null
    || confirmation.operationId !== receipt.operationId || confirmation.actual.operationId !== receipt.operationId
    || confirmation.actual.expectedRevision !== previous.revision || confirmation.userId !== saved.customerUserId || confirmation.userId !== saved.updatedBy
    || confirmation.userId === handover.value.reverseReturnHandover!.userId || confirmation.userId === saved.createdBy
    || saved.state !== "executed" || !saved.movementId || !saved.occurredAt || !saved.resultWaybill
    || saved.updatedAt !== confirmation.confirmedAt || saved.occurredAt !== confirmation.actual.occurredAt || saved.executionEvidence !== confirmation.actual.evidence
    || proposal(previous) !== proposal(saved) || JSON.stringify(saved.reverseReturnHandover) !== JSON.stringify(previous.reverseReturnHandover)
    || JSON.stringify(saved.counterpartyReceipt) !== JSON.stringify({ signedBy: confirmation.actual.receivedBy, signedAt: saved.occurredAt,
      identityEvidence: confirmation.actual.identityEvidence, evidence: confirmation.actual.evidence })) return planConflict("原最终实收缺少货主、原方案及同次确认历史");
  const command = ConfirmReverseReturn.parse(confirmation.actual), original = await context.store.exceptions.operation(receipt.operationId),
    fingerprint = createHash("sha256").update(JSON.stringify([saved.tenantId, confirmation.userId, "client", null, "orders:self", "confirm_reverse_return", saved.id, command])).digest("hex");
  if (original.status !== "recorded" || original.receipt.actorId !== confirmation.userId || original.receipt.fingerprint !== fingerprint)
    return planConflict("原最终实收命令与唯一操作收据不符");
  const positionVersion = (id: string, revision: number) => saved.projectId ? context.store.transportPlans.projects.version("position", id, revision) : context.store.transportPlans.version("position", id, revision),
    movement = saved.projectId ? await context.store.transportPlans.projects.version("movement", saved.movementId, 1) : await context.store.transportPlans.version("movement", saved.movementId, 1);
  if (!movement || movement.tenantId !== saved.tenantId || ("projectId" in movement ? movement.projectId !== saved.projectId || movement.contractId !== saved.orderId || movement.actorEnterpriseId !== null
    : !!saved.projectId || movement.orderId !== saved.orderId || movement.enterpriseId !== saved.enterpriseId)
    || movement.operationId !== receipt.operationId || movement.updatedBy !== confirmation.userId || movement.movementType !== "return"
    || movement.occurredAt !== saved.occurredAt || movement.source.kind !== "exception" || movement.source.id !== saved.id || movement.source.revision !== saved.revision
    || movement.from.length !== saved.lines.length || movement.to.length !== saved.lines.length || command.lines.length !== saved.lines.length
    || new Set(command.lines.map(line => line.positionId)).size !== command.lines.length || saved.targetPositionIds.length !== saved.lines.length
    || new Set(saved.targetPositionIds).size !== saved.targetPositionIds.length) return planConflict("原最终实收缺少同Native唯一原数量移动");
  const targets = new Set<string>();
  for (const line of saved.lines) {
    const source = await positionVersion(line.positionId, line.expectedRevision), remaining = await positionVersion(line.positionId, line.expectedRevision + 1),
      from = movement.from.find(item => item.positionId === line.positionId), actual = command.lines.find(item => item.positionId === line.positionId),
      target = movement.to.find(item => !targets.has(item.positionId) && source && item.batchId === source.batchId && item.lineId === source.lineId
        && item.unit === source.unit && compare(decimal(item.quantity), decimal(line.quantity)) === 0),
      returned = target ? await positionVersion(target.positionId, 1) : undefined;
    if (!source || !remaining || !from || !actual || !target || !returned || source.location.kind !== "waybill"
      || source.location.waybillId !== saved.reverseWaybillId || source.location.phase !== "arrived"
      || "projectId" in source && (source.projectId !== saved.projectId || source.contractId !== saved.orderId
        || source.custodianEnterpriseId !== handover.bill.operatorEnterpriseId || (source.receivingCommissionId ?? null) !== (handover.bill.reverseExecution!.commission?.id ?? null))
      || remaining.batchId !== source.batchId || remaining.lineId !== source.lineId || remaining.unit !== source.unit
      || remaining.updatedBy !== confirmation.userId || JSON.stringify(remaining.location) !== JSON.stringify(source.location)
      || compare(decimal(remaining.quantity), subtract(decimal(source.quantity), decimal(line.quantity))) !== 0
      || from.batchId !== source.batchId || from.lineId !== source.lineId || from.unit !== source.unit || compare(decimal(from.quantity), decimal(line.quantity)) !== 0
      || compare(decimal(actual.quantity), decimal(line.quantity)) !== 0 || returned.batchId !== source.batchId || returned.lineId !== source.lineId || returned.unit !== source.unit
      || "projectId" in returned && (!("projectId" in source) || returned.projectId !== source.projectId || returned.contractId !== source.contractId
        || returned.custodianEnterpriseId !== source.custodianEnterpriseId || returned.receivingCommissionId !== source.receivingCommissionId)
      || returned.location.kind !== "returned" || returned.location.evidenceId !== saved.id || returned.updatedBy !== confirmation.userId
      || compare(decimal(returned.quantity), decimal(line.quantity)) !== 0 || !saved.targetPositionIds.includes(returned.id))
      return planConflict("原最终退回缺少准确同批、同保管方的单次数量结转");
    targets.add(target.positionId);
  }
}
