/** 原号只核准确历史和同次货物移动，不把当前在库/退回状态推断成原动作结果。 */
import { createHash } from "node:crypto";
import { compare, decimal, subtract } from "../billing/decimal";
import { planConflict } from "../transport-plans/rules";
import { DecideDisposition, DispositionSchema, type Disposition, type ExceptionsReceipt } from "./contracts";
import type { ExceptionsContext } from "./ports";
import { assertDispositionDecisionReceiptIn } from "./disposition-supersession";

export async function assertOriginReturnDecisionIn(context: ExceptionsContext, value: Disposition) {
  const decision = value.customerDecision;
  if (value.state !== "accepted" || decision?.decision !== "accept" || !decision.operationId || decision.userId !== value.customerUserId)
    return planConflict("原退还方案缺少货主接受操作关联");
  const command = DecideDisposition.parse({ operationId: decision.operationId, expectedRevision: value.revision - 1, decision: "accept", evidence: decision.evidence }),
    fingerprint = createHash("sha256").update(JSON.stringify([value.tenantId, decision.userId, "client", null, "orders:self", "decide_disposition", value.id, command])).digest("hex"),
    original = await context.store.exceptions.operation(decision.operationId);
  if (original.status !== "recorded" || original.receipt.action !== "decide_disposition" || original.receipt.fingerprint !== fingerprint
    || original.receipt.actorId !== decision.userId || original.receipt.actorEnterpriseId !== null || original.receipt.orderId !== value.orderId
    || original.receipt.enterpriseId !== value.enterpriseId || original.receipt.tenantId !== value.tenantId
    || !original.receipt.records.some(item => item.kind === "disposition" && item.id === value.id && item.revision === value.revision && item.state === "accepted"))
    return planConflict("原退还方案缺少同次货主接受收据，须先核原操作，不能直接结转实物");
  await assertDispositionDecisionReceiptIn(context, original.receipt);
}

function proposal(value: Disposition) {
  const { state: _state, revision: _revision, updatedBy: _by, updatedAt: _at, occurredAt: _occurred, movementId: _movement,
    targetPositionIds: _targets, executionEvidence: _evidence, counterpartyReceipt: _receipt, originReturnConfirmation: _confirmation, ...fields } = value;
  return JSON.stringify(fields);
}
export async function assertOriginReturnReceiptIn(context: ExceptionsContext, receipt: ExceptionsReceipt) {
  if (receipt.action !== "confirm_origin_return") return;
  const reference = receipt.records[0];
  if (receipt.actorEnterpriseId !== null || receipt.records.length !== 1 || reference.kind !== "disposition" || reference.state !== "executed")
    return planConflict("原起点退还须有唯一货主实际收回结果");
  const stored = await context.store.exceptions.version("disposition", reference.id, reference.revision),
    before = await context.store.exceptions.version("disposition", reference.id, reference.revision - 1);
  if (!stored || !before) return planConflict("原起点退还缺少准确前后版本");
  const value = DispositionSchema.parse(stored), previous = DispositionSchema.parse(before), confirmation = value.originReturnConfirmation;
  await assertOriginReturnDecisionIn(context, previous);
  if (value.kind !== "origin_return" || value.state !== "executed" || value.id !== reference.id || value.revision !== reference.revision
    || value.orderId !== receipt.orderId || value.enterpriseId !== receipt.enterpriseId || value.tenantId !== receipt.tenantId
    || value.customerUserId !== receipt.requesterUserId || !value.projectId || !value.movementId || !value.occurredAt
    || previous.state !== "accepted" || previous.originReturnConfirmation || previous.movementId || previous.counterpartyReceipt
    || !confirmation || confirmation.operationId !== receipt.operationId || confirmation.actual.operationId !== receipt.operationId
    || confirmation.actual.expectedRevision !== previous.revision || confirmation.userId !== receipt.requesterUserId
    || confirmation.userId !== value.updatedBy || confirmation.userId === previous.createdBy
    || previous.customerDecision?.decision !== "accept" || previous.customerDecision.userId !== confirmation.userId
    || confirmation.confirmedAt !== value.updatedAt || confirmation.actual.occurredAt !== value.occurredAt
    || confirmation.actual.evidence !== value.executionEvidence || proposal(previous) !== proposal(value)
    || JSON.stringify(value.counterpartyReceipt) !== JSON.stringify({ signedBy: confirmation.actual.receivedBy, signedAt: value.occurredAt,
      identityEvidence: confirmation.actual.identityEvidence, evidence: confirmation.actual.evidence }))
    return planConflict("原起点退还缺少同次本人、原方案或实际签署回链");
  const repository = context.store.transportPlans.projects, movement = await repository.version("movement", value.movementId, 1);
  if (!movement || movement.tenantId !== receipt.tenantId || movement.projectId !== value.projectId || movement.contractId !== receipt.orderId
    || movement.actorEnterpriseId !== null || movement.updatedBy !== confirmation.userId || movement.operationId !== receipt.operationId
    || movement.movementType !== "return" || movement.source.kind !== "exception" || movement.source.id !== value.id || movement.source.revision !== value.revision
    || movement.occurredAt !== value.occurredAt || movement.from.length !== value.lines.length || movement.to.length !== value.lines.length
    || value.targetPositionIds.length !== value.lines.length || new Set(value.targetPositionIds).size !== value.targetPositionIds.length)
    return planConflict("原起点退还缺少同Native唯一货物移动");
  for (const line of value.lines) {
    const source = await repository.version("position", line.positionId, line.expectedRevision),
      remaining = await repository.version("position", line.positionId, line.expectedRevision + 1),
      from = movement.from.find(item => item.positionId === line.positionId),
      target = movement.to.find(item => source && item.batchId === source.batchId && item.lineId === source.lineId && item.unit === source.unit);
    const returned = target ? await repository.version("position", target.positionId, 1) : undefined,
      actual = confirmation.actual.lines.find(item => item.positionId === line.positionId);
    if (!source || !remaining || !from || !target || !returned || !actual || source.projectId !== value.projectId || source.contractId !== receipt.orderId
      || source.custodianEnterpriseId !== receipt.enterpriseId || source.location.kind !== "node" || !value.node
      || source.location.node.id !== value.node.id || source.location.node.version !== value.node.version
      || remaining.contractId !== source.contractId || remaining.batchId !== source.batchId || JSON.stringify(remaining.location) !== JSON.stringify(source.location)
      || remaining.updatedBy !== confirmation.userId || compare(decimal(remaining.quantity), subtract(decimal(source.quantity), decimal(line.quantity))) !== 0
      || from.batchId !== source.batchId || from.lineId !== source.lineId || from.unit !== source.unit || compare(decimal(from.quantity), decimal(line.quantity)) !== 0
      || compare(decimal(target.quantity), decimal(line.quantity)) !== 0 || compare(decimal(actual.quantity), decimal(line.quantity)) !== 0
      || returned.projectId !== value.projectId || returned.contractId !== receipt.orderId || returned.batchId !== source.batchId
      || returned.location.kind !== "returned" || returned.location.evidenceId !== value.id || returned.updatedBy !== confirmation.userId
      || compare(decimal(returned.quantity), decimal(line.quantity)) !== 0 || !value.targetPositionIds.includes(returned.id))
      return planConflict("原退还数量未从准确原位置单次转到同批已退回位置");
  }
}
