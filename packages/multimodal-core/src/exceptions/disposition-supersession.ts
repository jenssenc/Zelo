/** 已接受、未实际处置的同批方案由客户确认后接续；保留原确认/历史，准备和接续不移动原货物或产生第二操作账。 */
import { compare, decimal } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { DispositionSchema, type Disposition, type ExceptionsReceipt } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";

function sameScope(previous: Disposition, next: Pick<Disposition, "incidentId" | "kind" | "lines">) {
  if (previous.incidentId !== next.incidentId || previous.kind !== next.kind || previous.lines.length !== next.lines.length
    || new Set(previous.lines.map(line => line.positionId)).size !== previous.lines.length
    || new Set(next.lines.map(line => line.positionId)).size !== next.lines.length
    || next.lines.some(line => !previous.lines.some(original => original.positionId === line.positionId
      && compare(decimal(original.quantity), decimal(line.quantity)) === 0)))
    planConflict("替换方案须沿同一异常、同类处置及原同批数量；其他数量应另行核定");
}
function unexecuted(previous: Disposition) {
  if (previous.state !== "accepted" || previous.customerDecision?.decision !== "accept" || previous.movementId || previous.occurredAt
    || previous.targetPositionIds.length || previous.executionEvidence || previous.counterpartyReceipt || previous.reverseReturnHandover
    || previous.reverseReturnConfirmation || previous.withdrawal || previous.supersededBy)
    planConflict("仅原客户已接受、尚无实际处置结果且未被接续的方案可准备替换");
}
export async function dispositionReplacementIn(workflow: ExceptionsWorkflow, context: ExceptionsContext, order: Order,
  next: Pick<Disposition, "incidentId" | "kind" | "lines">, reference: NonNullable<Disposition["supersedes"]>) {
  const previous = await workflow.get(context, "disposition", reference.id); expectPlanRevision(previous, reference.revision);
  await workflow.assertReadIn(context, { kind: "disposition", value: previous }, context.principal.audience === "client" ? undefined : order.enterpriseId);
  if (previous.orderId !== order.id || previous.enterpriseId !== order.enterpriseId || previous.customerUserId !== order.customerUserId
    || previous.projectId !== order.projectScope?.projectId) planConflict("替换方案必须属于原同一合同与客户范围");
  unexecuted(previous); sameScope(previous, next);
  const history = await context.store.exceptions.version("disposition", previous.id, previous.revision), decision = previous.customerDecision!;
  if (!history || JSON.stringify(DispositionSchema.parse(history)) !== JSON.stringify(DispositionSchema.parse(previous)) || !decision.operationId)
    planConflict("原接受方案缺少准确历史或确认操作关联，须先核原结果");
  const original = await context.store.exceptions.operation(decision.operationId!);
  if (original.status !== "recorded" || original.receipt.action !== "decide_disposition" || original.receipt.operationId !== decision.operationId
    || original.receipt.tenantId !== order.tenantId || original.receipt.enterpriseId !== order.enterpriseId || original.receipt.orderId !== order.id
    || original.receipt.actorEnterpriseId !== null || original.receipt.actorId !== order.customerUserId || decision.userId !== order.customerUserId
    || !original.receipt.records.some(value => value.kind === "disposition" && value.id === previous.id && value.revision === previous.revision && value.state === "accepted"))
    planConflict("原接受方案缺少同次客户确认唯一收据，不能凭状态准备替换");
  if (original.status !== "recorded") throw new Error("原处置确认收据未收窄");
  await workflow.assertReceipt(context, original.receipt); return previous;
}

function immutable(value: Disposition) {
  const { revision: _revision, state: _state, updatedBy: _by, updatedAt: _at, supersededBy: _successor, ...original } = DispositionSchema.parse(value);
  return JSON.stringify(original);
}
/** 原决定收据中的两个版本必须互相回链；这里只读历史，不重做客户确认或把旧确认当新授权。 */
export async function assertDispositionDecisionReceiptIn(context: ExceptionsContext, receipt: ExceptionsReceipt) {
  if (receipt.action !== "decide_disposition") return;
  const references = receipt.records.filter(reference => reference.kind === "disposition" && reference.state !== "superseded");
  if (references.length !== 1 || receipt.actorEnterpriseId !== null) planConflict("原处置决定须有唯一客户决定版本");
  const reference = references[0], current = await context.store.exceptions.version("disposition", reference.id, reference.revision);
  if (!current || current.id !== reference.id || current.revision !== reference.revision || !current.customerDecision
    || !["accepted", "rejected"].includes(current.state) || current.customerDecision.userId !== receipt.requesterUserId
    || current.updatedBy !== current.customerDecision.userId || Date.parse(current.updatedAt) !== Date.parse(current.customerDecision.decidedAt)
    || current.state !== (current.customerDecision.decision === "accept" ? "accepted" : "rejected")
    || current.customerDecision.operationId && current.customerDecision.operationId !== receipt.operationId)
    planConflict("原处置决定缺少同次客户及历史结果");
  if (!current.supersedes || current.state !== "accepted") {
    if (receipt.records.length !== 1) planConflict("非接受替换方案不能夹带原方案接续");
    return;
  }
  const source = current.supersedes, oldReference = receipt.records.find(value => value.kind === "disposition" && value.id === source.id
    && value.revision === source.revision + 1 && value.state === "superseded"), previous = await context.store.exceptions.version("disposition", source.id, source.revision),
    replaced = oldReference ? await context.store.exceptions.version("disposition", source.id, oldReference.revision) : undefined;
  if (receipt.records.length !== 2 || current.customerDecision.operationId !== receipt.operationId || !previous || !replaced
    || previous.id !== source.id || previous.revision !== source.revision || replaced.id !== source.id || replaced.revision !== source.revision + 1
    || current.orderId !== previous.orderId || current.enterpriseId !== previous.enterpriseId
    || current.projectId !== previous.projectId || previous.customerUserId !== current.customerUserId || !replaced.supersededBy
    || replaced.supersededBy.id !== current.id || replaced.supersededBy.revision !== current.revision || replaced.supersededBy.operationId !== receipt.operationId
    || replaced.supersededBy.by !== current.customerDecision.userId || Date.parse(replaced.supersededBy.at) !== Date.parse(current.customerDecision.decidedAt)
    || replaced.supersededBy.evidence !== current.customerDecision.evidence || immutable(previous) !== immutable(replaced))
    planConflict("原替换确认缺少同事务双向历史回链，不能改写旧已确认方案");
  unexecuted(previous!); sameScope(previous!, current);
}
