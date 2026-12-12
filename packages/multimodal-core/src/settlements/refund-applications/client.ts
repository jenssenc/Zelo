/** 原客户请求/缓存/操作寿命消费者；只提交所见草稿的待审申请，失应答回读同一原号。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientOperationReference, type ClientOperationResult, type ClientRoute } from "@rental-os/platform-client-contracts";
import { ClientRecordId, customerPath, financeScope, financeTarget, observedFinance, prepareFinance, readFinance, sameFinanceScope, type FinanceClientRequest } from "../client-shared";
import { RefundApplicationLookup, RefundApplicationReceiptView, RefundApplicationView, RefundDraftMaterial, SubmitRefundApplication, WithdrawRefundApplication } from "./contracts";
export const REFUND_APPLICATION_CLIENT_ROUTE = "finance-refund-applications";
export const REFUND_APPLICATION_DETAIL_ROUTE = "finance-refund-application";
const path = (target: { enterpriseId: string; customerId: string }) => `${customerPath(target)}/finance/refund-applications`;
export function createRefundApplicationsClientPort(http: FinanceClientRequest) {
  const targetFor = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    if (reference.routeId !== REFUND_APPLICATION_CLIENT_ROUTE || reference.actionId !== "submit-refund-application" || target.kind !== "movement" || !target.relatedId) throw new ClientError("denied"); return target;
  };
  const project = (raw: unknown, reference: ClientOperationReference): ClientOperationResult => {
    const target = targetFor(reference), result = RefundApplicationReceiptView.parse(raw);
    if (result.operationId !== reference.operationKey || result.application.enterpriseId !== target.enterpriseId || result.application.customerId !== target.customerId
      || result.application.refundId !== target.relatedId || result.application.movementId !== target.id || result.application.state !== "submitted") throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "退款申请已提交企业审核；尚未占用退款额度或执行资金。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = targetFor(reference), result = RefundApplicationLookup.parse(await readFinance(http, `${path(target)}/operations/${reference.operationKey}`, scope, lifetime));
    return result.status === "recorded" ? project(result.receipt, reference) : { status: "unknown", reference };
  };
  const withdrawalTarget = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    if (reference.routeId !== REFUND_APPLICATION_DETAIL_ROUTE || reference.actionId !== "withdraw-refund-application" || target.kind !== "movement" || !target.relatedId)
      throw new ClientError("denied"); return target;
  };
  const projectWithdrawal = (raw: unknown, reference: ClientOperationReference): ClientOperationResult => {
    const target = withdrawalTarget(reference), result = RefundApplicationReceiptView.parse(raw), application = result.application;
    if (result.operationId !== reference.operationKey || application.enterpriseId !== target.enterpriseId || application.customerId !== target.customerId
      || application.id !== target.relatedId || application.movementId !== target.id || application.state !== "withdrawn") throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "原申请已撤回；原退款草稿和资金仍按原流程核实，未因此取消资金操作。" };
  };
  const readWithdrawalReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = withdrawalTarget(reference), result = RefundApplicationLookup.parse(await readFinance(http, `${path(target)}/operations/${reference.operationKey}`, scope, lifetime));
    return result.status === "recorded" ? projectWithdrawal(result.receipt, reference) : { status: "unknown", reference };
  };
  const loadApplication: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), applicationId = ClientRecordId.parse(request.params.id);
    const value = RefundApplicationView.parse(await readFinance(http, `${path(target)}/${applicationId}`, scope, lifetime));
    if (value.id !== applicationId || value.enterpriseId !== target.enterpriseId || value.customerId !== target.customerId) throw new ClientError("unavailable");
    return { title: "原退款申请", description: "仅在原退款尚为草稿时撤回本人待审或退回申请；撤回不取消资金办理。", emptyText: "",
      actionBasis: JSON.stringify(value), items: [{ id: value.id, title: `申请 ${value.requestedAmount} 元`,
        status: { submitted: "待企业审核", returned: "已退回", withdrawn: "已撤回", handled: "已关联原办理" }[value.state], detail: `${value.reason}；申请版本 ${value.revision} · ${value.updatedAt}` },
      { id: "evidence", title: "申请依据与说明", detail: value.evidence },
      ...(value.reviewEvidence === null ? [] : [{ id: "review", title: value.state === "returned" ? "企业退回说明" : value.state === "withdrawn" ? "本人撤回说明" : "办理说明", detail: value.reviewEvidence }]),
      ...(value.handling ? [{ id: "handling", title: "申请当次关联的退款状态", detail: `${value.handling.state}；退款版本 ${value.handling.refundRevision} · ${value.handling.sourceUpdatedAt}，当前结果请核原款项。` }] : []),
      { id: "movement", title: "读取原款项及当前退款结果", destination: { routeId: "finance-movement", params: { ...target, id: value.movementId } } },
      { id: "applications", title: "返回原退款申请记录", destination: { routeId: REFUND_APPLICATION_CLIENT_ROUTE, params: { ...target, refundId: value.refundId } } }] };
  };
  const load: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), refundId = ClientRecordId.parse(request.params.refundId), mode = z.enum(["history", "submit"]).parse(request.params.mode ?? "history"),
      offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0)),
      page = z.object({ rows: z.array(RefundApplicationView), total: z.number().int().min(0) }).strict().parse(await readFinance(http, path(target), scope, lifetime, { refundId, offset, limit: 20 }));
    for (const row of page.rows) if (row.enterpriseId !== target.enterpriseId || row.customerId !== target.customerId || row.refundId !== refundId) throw new ClientError("unavailable");
    if (page.total && mode !== "submit") return { title: "原退款申请", description: "申请处理与实际退款分别核实。企业修订原草稿后，可重新核对该版申请。", emptyText: "当前页没有申请。", items: [...page.rows.map(row => ({ id: row.id,
      title: `申请 ${row.requestedAmount} 元`, status: { submitted: "待企业审核", returned: "已退回", withdrawn: "已撤回", handled: "已关联原办理" }[row.state],
      detail: `版本 ${row.revision}；更新 ${row.updatedAt}；${row.handling ? `当次关联退款状态 ${row.handling.state} · ${row.handling.sourceUpdatedAt}` : row.meaning}`,
      destination: { routeId: REFUND_APPLICATION_DETAIL_ROUTE, params: { ...target, id: row.id } } })),
      { id: "current-draft", title: "核对修订后的原退款草稿", destination: { routeId: REFUND_APPLICATION_CLIENT_ROUTE, params: { ...target, refundId, mode: "submit" } } },
      ...(offset ? [{ id: "previous", title: "上一页", destination: { routeId: REFUND_APPLICATION_CLIENT_ROUTE, params: { ...target, refundId, offset: String(Math.max(0, offset - 20)) } } }] : []),
      ...(offset + page.rows.length < page.total ? [{ id: "next", title: "下一页", destination: { routeId: REFUND_APPLICATION_CLIENT_ROUTE, params: { ...target, refundId, offset: String(offset + 20) } } }] : [])] };
    const basis = RefundDraftMaterial.parse(await readFinance(http, `${path(target)}/drafts/${refundId}`, scope, lifetime));
    if (basis.enterpriseId !== target.enterpriseId || basis.customerId !== target.customerId || basis.refundId !== refundId) throw new ClientError("unavailable");
    return { title: "提交退款申请", description: "核对原退款草稿后提交企业审核；可退终值由企业按原款项和变更依据核实。", emptyText: "", actionBasis: JSON.stringify(basis),
      items: [{ id: refundId, title: `申请金额 ${basis.requestedAmount} 元`, detail: `${basis.reason}；原草稿版本 ${basis.expectedRevision}；来源 ${basis.sourceUpdatedAt}` },
        { id: "movement", title: "核对原款项", detail: `款项版本 ${basis.movementRevision} · ${basis.movementState}`, destination: { routeId: "finance-movement", params: { ...target, id: basis.movementId } } },
        ...(page.total ? [{ id: "history", title: "读取原申请及处理说明", destination: { routeId: REFUND_APPLICATION_CLIENT_ROUTE, params: { ...target, refundId } } }] : [])] };
  };
  return { load, readReceipt, loadApplication, readWithdrawalReceipt,
    prepareWithdrawal: prepareFinance(http, REFUND_APPLICATION_DETAIL_ROUTE, "withdraw-refund-application", (request, values, operationId) => {
      const target = financeScope(request), basis = observedFinance(request, RefundApplicationView);
      if (basis.customerId === null) throw new ClientError("denied"); sameFinanceScope({ ...basis, customerId: basis.customerId }, target);
      if (basis.id !== request.params.id || !["submitted", "returned"].includes(basis.state)) throw new ClientError("unavailable");
      return { target: { ...target, kind: "movement", id: basis.movementId, relatedId: basis.id }, path: `${path(target)}/${basis.id}/withdraw`,
        body: WithdrawRefundApplication.parse({ operationId, expectedRevision: basis.revision, evidence: values.evidence }) };
    }, projectWithdrawal, readWithdrawalReceipt),
    prepare: prepareFinance(http, REFUND_APPLICATION_CLIENT_ROUTE, "submit-refund-application", (request, values, operationId) => {
    const target = financeScope(request), basis = observedFinance(request, RefundDraftMaterial);
    if (basis.customerId === null) throw new ClientError("denied"); sameFinanceScope({ ...basis, customerId: basis.customerId }, target);
    if (basis.refundId !== request.params.refundId) throw new ClientError("unavailable");
    return { target: { ...target, kind: "movement", id: basis.movementId, relatedId: basis.refundId }, path: path(target), body: SubmitRefundApplication.parse({ operationId, ...target,
      refundId: basis.refundId, expectedRevision: basis.expectedRevision, draftHash: basis.draftHash, evidence: values.evidence }) };
  }, project, readReceipt) };
}
