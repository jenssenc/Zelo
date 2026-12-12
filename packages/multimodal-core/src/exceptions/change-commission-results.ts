/** 只核原取消指纹、准确历史及父方案回链；客户核本人父收据不取得采购操作入口或内部价格。 */
import { createHash } from "node:crypto";
import { CancelCommission, type Commission } from "../transport-plans/contracts";
import type { StoredPlansReceipt } from "../transport-plans/ports";
import type { Order } from "../orders/contracts";
import { exceptionDenied } from "./context";
import type { ExceptionsContext } from "./ports";
import type { TransportChangeRequest } from "./change-contracts";
import type { TransportChangeCommissionCancellation, TransportChangeCommissionSource } from "./change-commission-contracts";

type Scope = { tenantId: string; enterpriseId: string; orderId: string; projectId?: string };
export function assertChangeCommissionCancellationReceipt(scope: Scope, reference: TransportChangeCommissionCancellation, receipt: StoredPlansReceipt) {
  const command = CancelCommission.parse({ operationId: reference.operationId, expectedRevision: reference.sourceRevision, evidence: reference.evidence }),
    fingerprint = createHash("sha256").update(JSON.stringify([scope.tenantId, reference.appliedBy, "operator", scope.enterpriseId,
      "plans:confirm", "cancel_commission", reference.commissionId, command])).digest("hex"), record = receipt.records[0];
  if (receipt.operationId !== reference.operationId || receipt.tenantId !== scope.tenantId || receipt.enterpriseId !== scope.enterpriseId
    || receipt.orderId !== scope.orderId || receipt.action !== "cancel_commission" || receipt.actorId !== reference.appliedBy || receipt.fingerprint !== fingerprint
    || receipt.records.length !== 1 || record.kind !== "commission" || record.id !== reference.commissionId
    || record.revision !== reference.resultRevision || record.state !== reference.state)
    exceptionDenied("原委托取消收据的主体、命令指纹或结果不符");
}
export function assertChangeCommissionCancellationReference(request: TransportChangeRequest, reference: TransportChangeCommissionCancellation) {
  const approved = request.agreement?.impact.commissions?.find(value => value.id === reference.commissionId);
  if (!approved || !request.agreement?.customerDecision?.operationId || request.agreement.customerDecision.decision !== "accept"
    || reference.requestId !== request.id || reference.requestRevision < request.agreement.sourceRevision + 2
    || reference.requestRevision >= request.revision || reference.agreementHash !== request.agreement.previewHash || approved.revision !== reference.sourceRevision)
    exceptionDenied("原委托取消不对应本申请的准确已确认来源");
  return approved;
}
export function assertChangeCommissionCancellationVersions(scope: Scope, reference: TransportChangeCommissionCancellation, source: Commission, result: Commission,
  approved: TransportChangeCommissionSource) {
  const unchanged = (value: Commission) => {
    const { revision: _revision, state: _state, updatedBy: _by, updatedAt: _at, evidence: _evidence, ...body } = value; return body;
  };
  if (source.tenantId !== scope.tenantId || result.tenantId !== scope.tenantId || source.enterpriseId !== scope.enterpriseId || result.enterpriseId !== scope.enterpriseId
    || source.orderId !== scope.orderId || result.orderId !== scope.orderId || source.projectScope?.projectId !== scope.projectId || result.projectScope?.projectId !== scope.projectId
    || source.id !== reference.commissionId || result.id !== source.id || source.revision !== reference.sourceRevision
    || source.version !== approved.version || source.state !== approved.state || source.planId !== approved.planId || source.segmentId !== approved.segmentId
    || result.revision !== reference.resultRevision || source.revision + 1 !== result.revision || result.state !== reference.state
    || result.updatedBy !== reference.appliedBy || result.updatedAt !== reference.appliedAt || result.evidence !== reference.evidence
    || !["draft", "pending", "accepted", "rejected", "change_requested"].includes(source.state)
    || result.state !== (source.state === "accepted" && source.arrangement === "delegated" ? "cancel_pending" : "cancelled")
    || JSON.stringify(unchanged(source)) !== JSON.stringify(unchanged(result)))
    exceptionDenied("原委托取消缺少准确前后版本，不能覆盖原价格、责任或承接事实");
}
export async function assertChangeCommissionCancellationIn(context: ExceptionsContext, order: Order, request: TransportChangeRequest, reference: TransportChangeCommissionCancellation) {
  const approved = assertChangeCommissionCancellationReference(request, reference),
    scope = { tenantId: order.tenantId, enterpriseId: order.enterpriseId, orderId: order.id, projectId: order.projectScope?.projectId },
    source = await context.store.transportPlans.version("commission", reference.commissionId, reference.sourceRevision),
    result = await context.store.transportPlans.version("commission", reference.commissionId, reference.resultRevision),
    operation = await context.store.transportPlans.operation(reference.operationId);
  if (!source || !result || operation.status !== "recorded") exceptionDenied("原委托取消结果或准确历史缺失，不能补造取消已生效");
  assertChangeCommissionCancellationReceipt(scope, reference, operation.receipt);
  assertChangeCommissionCancellationVersions(scope, reference, source, result, approved);
}
