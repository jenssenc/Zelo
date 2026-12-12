/** 后继运输只消费节点交接的原双签版本和唯一收据，不以接受委托或当前位置推定已实收。 */
import { compare, decimal, exact } from "../billing/decimal";
import type { ReverseCargoContext, ReverseMovement } from "../transport-plans/reverse-cargo";
import { planConflict } from "../transport-plans/rules";
import { isReverseHandoverExecution } from "./execution-contracts";
import { PickupHandoverSchema } from "./contracts";
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
export async function assertPickupHandoverMovementIn(context: ReverseCargoContext, movement: ReverseMovement) {
  const repository = context.store.handovers;
  if (!repository || movement.source.kind !== "handover" || movement.movementType !== "handover" || movement.reversedMovementId)
    planConflict("节点交接缺少原双签仓储或准确移动来源");
  const saved = await repository.version("pickup_handover", movement.source.id, movement.source.revision), value = PickupHandoverSchema.parse(saved),
    previous = await repository.version("pickup_handover", value.id, value.revision - 1), original = await repository.operation(movement.operationId),
    submitted = value.submissionOperationId ? await repository.operation(value.submissionOperationId) : null;
  if (!isReverseHandoverExecution(value.receiverExecution)) planConflict("逆向保管来源不能引用正向节点交接");
  if (value.state !== "confirmed" || value.tenantId !== context.access.tenantId || value.movementId !== movement.id || value.decisionOperationId !== movement.operationId
    || !value.receivedAt || value.receivedAt !== movement.occurredAt || !value.submittedBy || !value.decidedBy || value.submittedBy === value.decidedBy || value.updatedBy !== value.decidedBy
    || !previous || previous.state !== "submitted" || previous.tenantId !== value.tenantId || previous.orderId !== value.orderId
    || previous.operatorEnterpriseId !== value.operatorEnterpriseId || previous.receiverEnterpriseId !== value.receiverEnterpriseId
    || previous.submittedBy !== value.submittedBy || previous.submissionOperationId !== value.submissionOperationId
    || !same(previous.receiverExecution, value.receiverExecution) || !same(previous.lines, value.lines) || !same(previous.node, value.node)
    || previous.occurredAt !== value.occurredAt || Date.parse(value.receivedAt) < Date.parse(value.occurredAt)
    || original.status !== "recorded" || original.receipt.action !== "confirm_pickup_handover" || original.receipt.enterpriseId !== value.receiverEnterpriseId
    || original.receipt.actorId !== value.decidedBy || original.receipt.tenantId !== value.tenantId || original.receipt.orderId !== value.orderId
    || !original.receipt.records.some(ref => ref.kind === "pickup_handover" && ref.id === value.id && ref.revision === value.revision && ref.state === "confirmed")
    || submitted?.status !== "recorded" || submitted.receipt.action !== "submit_pickup_handover" || submitted.receipt.enterpriseId !== value.operatorEnterpriseId
    || submitted.receipt.actorId !== value.submittedBy || submitted.receipt.tenantId !== value.tenantId || submitted.receipt.orderId !== value.orderId
    || !submitted.receipt.records.some(ref => ref.kind === "pickup_handover" && ref.id === value.id && ref.revision === previous.revision && ref.state === "submitted"))
    planConflict("节点保管接续缺少原交出、异人实收及两份准确收据");
  const accepted = value.accepted.filter(line => compare(decimal(line.acceptedQuantity), exact(0n)) > 0);
  if (new Set(value.accepted.map(line => line.positionId)).size !== value.lines.length || value.accepted.length !== value.lines.length
    || value.accepted.some(line => !value.lines.some(source => source.positionId === line.positionId && compare(decimal(source.quantity), decimal(line.acceptedQuantity)) >= 0))
    || movement.from.length !== accepted.length || movement.to.length !== accepted.length || value.destinationPositionIds.length !== accepted.length
    || new Set(movement.from.map(line => line.positionId)).size !== accepted.length || new Set(movement.to.map(line => line.positionId)).size !== accepted.length
    || movement.from.some((line, index) => !accepted.some(actual => actual.positionId === line.positionId && compare(decimal(actual.acceptedQuantity), decimal(line.quantity)) === 0)
      || !value.destinationPositionIds.includes(movement.to[index].positionId) || line.batchId !== movement.to[index].batchId || line.lineId !== movement.to[index].lineId
      || line.unit !== movement.to[index].unit || compare(decimal(line.quantity), decimal(movement.to[index].quantity)) !== 0))
    planConflict("节点交接实收与原逐行数量移动不一致");
  return { ...value, receiverExecution: value.receiverExecution };
}

/** 更正申请引用原实收，旧双签字段不随申请、拒绝或撤回覆盖。 */
export async function assertPickupHandoverConfirmationIn(context: ReverseCargoContext, value: import("./contracts").PickupHandover, movements: readonly ReverseMovement[]) {
  const movement = movements.find(row => row.id === value.movementId);
  if (!movement) planConflict("节点更正缺少原实收移动");
  const confirmed = await assertPickupHandoverMovementIn(context, movement);
  for (const key of ["id", "tenantId", "enterpriseId", "operatorEnterpriseId", "orderId", "receiverEnterpriseId", "receiverExecution", "node",
    "lines", "accepted", "occurredAt", "receivedAt", "submittedBy", "submissionOperationId", "decidedBy", "decisionOperationId",
    "movementId", "destinationPositionIds", "holdIds"] as const)
    if (!same(confirmed[key], value[key])) planConflict("节点更正不能覆盖原实收与双签依据");
  return movement;
}
export async function assertPickupHandoverCorrectionRequestIn(context: ReverseCargoContext, value: import("./contracts").PickupHandover) {
  const repository = context.store.handovers, correction = value.correction;
  if (!repository || !correction) planConflict("节点更正缺少原申请依据");
  const saved = await repository.version("pickup_handover", value.id, correction.requestedRevision), original = await repository.operation(correction.requestOperationId);
  if (!saved || saved.state !== "correction_requested" || saved.updatedBy !== correction.requestedBy || saved.correction?.decision !== "requested"
    || saved.tenantId !== value.tenantId || saved.orderId !== value.orderId || saved.operatorEnterpriseId !== value.operatorEnterpriseId
    || saved.receiverEnterpriseId !== value.receiverEnterpriseId || saved.movementId !== value.movementId || !same(saved.receiverExecution, value.receiverExecution)
    || !same(saved.accepted, value.accepted) || !same(saved.lines, value.lines) || !same(saved.destinationPositionIds, value.destinationPositionIds)
    || original.status !== "recorded" || original.receipt.operationId !== correction.requestOperationId
    || original.receipt.action !== "request_pickup_handover_reversal" || original.receipt.actorId !== correction.requestedBy
    || original.receipt.tenantId !== value.tenantId || original.receipt.enterpriseId !== value.operatorEnterpriseId || original.receipt.orderId !== value.orderId
    || original.receipt.records.length !== 1 || !original.receipt.records.some(ref => ref.kind === "pickup_handover" && ref.id === value.id
      && ref.revision === correction.requestedRevision && ref.state === "correction_requested"))
    planConflict("节点更正缺少原交出方准确申请版本及收据");
  for (const key of ["requestedRevision", "requestedBy", "requestedAt", "requestOperationId", "requestEvidence"] as const)
    if (correction[key] !== saved.correction[key]) planConflict("节点更正申请依据已变化");
  return correction;
}
/** 历史领用核更正双签与逐行反向移动；没有申请/确认原收据不能借当前数量解除原接收来源。 */
export async function assertPickupHandoverReversalMovementIn(context: ReverseCargoContext, movement: ReverseMovement, originalMovement: ReverseMovement | undefined) {
  const repository = context.store.handovers;
  if (!repository || !originalMovement || movement.source.kind !== "handover" || movement.movementType !== "handover"
    || movement.reversedMovementId !== originalMovement.id || originalMovement.reversedMovementId
    || !same(movement.from, originalMovement.to) || !same(movement.to, originalMovement.from))
    planConflict("节点反向更正不对应原逐行实收移动");
  const value = PickupHandoverSchema.parse(await repository.version("pickup_handover", movement.source.id, movement.source.revision)),
    original = await repository.operation(movement.operationId), previous = await repository.version("pickup_handover", value.id, value.revision - 1),
    correction = await assertPickupHandoverCorrectionRequestIn(context, value);
  await assertPickupHandoverConfirmationIn(context, value, [originalMovement]);
  if (!isReverseHandoverExecution(value.receiverExecution)) planConflict("逆向更正不能引用正向节点交接");
  if (value.state !== "reversed" || correction.decision !== "reversed" || correction.movementId !== movement.id
    || correction.decisionOperationId !== movement.operationId || !correction.decidedBy || correction.decidedBy === correction.requestedBy
    || correction.decidedBy !== value.updatedBy || correction.decidedAt !== movement.occurredAt
    || Date.parse(movement.occurredAt) < Date.parse(correction.requestedAt) || Date.parse(correction.requestedAt) < Date.parse(value.receivedAt!)
    || previous?.state !== "correction_requested" || previous.revision !== correction.requestedRevision
    || original.status !== "recorded" || original.receipt.action !== "reverse_pickup_handover" || original.receipt.actorId !== correction.decidedBy
    || original.receipt.enterpriseId !== value.receiverEnterpriseId || original.receipt.tenantId !== value.tenantId || original.receipt.orderId !== value.orderId
    || original.receipt.records.length !== 1 || !original.receipt.records.some(ref => ref.kind === "pickup_handover" && ref.id === value.id
      && ref.revision === value.revision && ref.state === "reversed"))
    planConflict("节点反向更正缺少原双方申请、异人确认及唯一收据");
  return { ...value, receiverExecution: value.receiverExecution };
}
