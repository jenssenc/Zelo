/** 原对象详情集中办理签收、撤回与处置；客户决定不在企业入口代办，实际处置另留时间及凭据。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout } from "@rental-os/platform-admin/ui";
import { DELIVERY_NON_COLLECTION_LABELS, DeliveryPreparationSchema, DispositionOptionsSchema, DispositionPreparationSchema, ExceptionAction, ExceptionRecordSchema, ExecuteDisposition, FulfillmentStatusSchema, isReversePickupKind, ProposeDisposition, RecordDeliveryProxy, ReportOperatorIncident } from "../../src/exceptions/contracts";
import { ActualLineFields, actualLines, PickupIdentificationFields, UncollectedUnloadFields, uncollectedUnloadMeasurements } from "./fields";
import { NonCollectionSupervisionPreparation, RequestNonCollectionSupervision, TakeNonCollectionSupervision } from "../../src/exceptions/contracts";
import { DeliveryReceiptFileProof, IssueDeliveryRelease, VerifyDeliveryPickup } from "../../src/exceptions/contracts";
import type { AttachmentActivity } from "../attachments";
import { DeliveryReceiptFileField } from "./delivery-receipt-file";
import { RespondTransportChange, SubmitTransportChange } from "../../src/exceptions/change-contracts";
import { CancelInsurancePolicy, VerifyInsurancePolicy } from "../../src/exceptions/insurance-contracts";
import { InsuranceEditor } from "./insurance";
import { OfferTransportClaim, RegisterClaimDecision } from "../../src/exceptions/claim-contracts";
import { ClaimEditor, ClaimFinancePanel } from "./claims";
import { deliveredUnpackingAdminActions } from "../handovers/delivered-unpacking";
import { claimAccountingAction } from "../settlements/claim-accounting";
import { CloseEmergency, RegisterEmergencyDecision } from "../../src/exceptions/emergency-contracts";
import { EmergencyEditor } from "./emergency";
import { IncidentDraftDetailPage } from "./incident-drafts";
import { ReverseArrangementFields } from "./reverse-arrangement";
import { supportsDispositionReplacement } from "./disposition-replacement";
import { dateField, destination, dispositionKinds, ExceptionFacts, ExceptionsFeedback, exceptionState, noteField, options, permit, quantityField, ReferenceSelect,
  textField, useExceptionAccess, useExceptionOperation, useExceptionsNavigation } from "./shared";
type Values = Record<string, unknown>;
export function ExceptionDetailPage() { const { params } = useExceptionsNavigation(); return params.kind === "incident_draft" ? <IncidentDraftDetailPage /> : <Detail key={`${params.enterpriseId}:${params.kind}:${params.recordId}`} />; }
function Detail() {
  const { params, can: permitted, navigate } = useExceptionsNavigation(), { enterpriseId, kind, recordId } = params, { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>();
  const can = useExceptionAccess(enterpriseId, permitted);
  const [attachmentActivity, setAttachmentActivity] = useState<AttachmentActivity>({ dirty: false, busy: false });
  const [action, setAction] = useState<string>(), operation = useExceptionOperation(recordId, enterpriseId), dispositionKind = Form.useWatch("dispositionKind", form) as string | undefined;
  const query = useQuery({ queryKey: [...queryKey, "exception-detail", enterpriseId, kind, recordId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = ExceptionRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-exceptions/${kind}/${recordId}`, { signal }));
    if (record.kind !== kind || record.value.id !== recordId) throw new Error("原签收异常对象不符"); return record;
  } });
  const record = query.data, value = record?.value, owner = value?.enterpriseId === enterpriseId;
  const preparation = useQuery({ queryKey: [...queryKey, "exception-signing", enterpriseId, recordId, value?.revision], enabled: record?.kind === "delivery", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = DeliveryPreparationSchema.parse(await request(`/enterprises/${enterpriseId}/transport-deliveries/${recordId}/preparation`, { signal }));
    if (result.delivery.id !== recordId || result.delivery.enterpriseId !== value?.enterpriseId || result.delivery.revision !== value?.revision) throw new Error("签收批次已变化，请重新读取原详情"); return result;
  } });
  const disposition = useQuery({ queryKey: [...queryKey, "exception-disposition-details", enterpriseId, recordId, value?.revision], enabled: record?.kind === "disposition", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = DispositionPreparationSchema.parse(await request(`/enterprises/${enterpriseId}/transport-dispositions/${recordId}/preparation`, { signal }));
    if (result.disposition.id !== recordId || result.disposition.enterpriseId !== enterpriseId || result.disposition.revision !== value?.revision) throw new Error("处置方案已变化，请重新读取原详情"); return result;
  } });
  const returnOrderId = owner && record?.kind === "disposition" && record.value.kind === "confirmed_return"
    && record.value.state === "executed" && record.value.reverseReturnConfirmation ? record.value.orderId : undefined;
  const returnWork = useQuery({ queryKey: [...queryKey, "exception-return-work", enterpriseId, returnOrderId ?? null],
    enabled: !!returnOrderId && can("exceptions:manage") && can("orders:read"), queryFn: async ({ signal }) => {
      const work = FulfillmentStatusSchema.parse(await request(`/enterprises/${enterpriseId}/transport-fulfillment`, { signal, params: { orderId: returnOrderId } }));
      if (work.orderId !== returnOrderId) throw new Error("退回待办不属于本合同");
      return work;
    } });
  const ledger = useQuery({ queryKey: [...queryKey, "exception-disposition-cargo", enterpriseId, recordId, value?.revision], enabled: action === "propose" && record?.kind === "incident", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = DispositionOptionsSchema.parse(await request(`/enterprises/${enterpriseId}/transport-incidents/${recordId}/disposition-options`, { signal }));
    if (result.orderId !== value!.orderId || result.incidentId !== recordId || result.incidentRevision !== value!.revision) throw new Error("原异常版本或合同数量范围已变化"); return result;
  } });
  const available: Record<string, string> = {};
  const supervisionPath = "/enterprises/" + encodeURIComponent(enterpriseId) + "/transport-incidents/" + encodeURIComponent(recordId) + "/supervision",
    supervisionEnabled = owner && record?.kind === "incident" && record.value.state === "open" && Boolean(record.value.nonCollection);
  const supervision = useQuery({ queryKey: [...queryKey, "non-collection-supervision", enterpriseId, recordId, value?.revision],
    enabled: supervisionEnabled, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = NonCollectionSupervisionPreparation.parse(await request(supervisionPath, { signal }));
      if (result.incidentId !== recordId || result.incidentRevision !== value?.revision || result.enterpriseId !== enterpriseId)
        throw new Error("原未提货异常版本或企业已变化，请重新读取");
      return result;
    } });
  if (record?.kind === "incident" && record.value.state === "open" && can("exceptions:manage")) available.emergencyRecord = "登记实际紧急保全";
  if (record?.kind === "emergency_plan" && record.value.operatorEnterpriseId === enterpriseId) {
    if (record.value.state === "draft" && can("exceptions:manage")) available.emergencyPlanEdit = "编辑本企业预案草稿";
    if (can("exceptions:confirm")) {
      if (record.value.state === "draft") available.emergencyPlanActivate = "人工核定启用预案";
      if (record.value.state !== "retired") available.emergencyPlanRetire = "停用本预案";
    }
  }
  if (record?.kind === "emergency" && can("exceptions:confirm")) {
    if (owner && ["pending_confirmation", "disputed"].includes(record.value.state)) available.emergencyDecision = "登记客户真实后补确认或争议";
    if (record.value.state === "confirmed") available.emergencyClose = "核实完成保全措施";
  }
  if (owner && record?.kind === "incident" && can("exceptions:manage")) { available.claimSubmit = "登记原客户赔付申请"; available.claimRecovery = "沿已确认赔付发起供应商追偿"; }
  if (owner && record?.kind === "claim") {
    if (can("exceptions:confirm")) {
      if (record.value.state === "submitted") available.claimOffer = "提出责任及金额方案";
      if (record.value.state === "offered") available.claimDecision = "登记对方本版本签署凭据";
      if (["submitted", "offered"].includes(record.value.state)) available.claimReject = "说明依据拒绝申请";
    }
    if (["submitted", "offered"].includes(record.value.state) && record.value.requesterEnterpriseId === enterpriseId && can("exceptions:manage")) available.claimWithdraw = "原申请人撤回";
  }
  if (owner && record?.kind === "policy") {
    if (record.value.state === "draft") {
      if (can("exceptions:confirm")) available.policyVerify = "核验保险人原件";
      if (record.value.sourceEnterpriseId === enterpriseId && can("exceptions:manage")) { available.policyEdit = "编辑本人保单草稿"; available.policyWithdraw = "撤回本人保单草稿"; }
    }
    if (record.value.state === "documented" && can("exceptions:confirm")) available.policyCancel = "登记保险人已生效撤保凭据";
  }
  if (record?.kind === "change_request") {
    if (record.value.requesterEnterpriseId === enterpriseId && can("exceptions:manage")) {
      if (record.value.state === "draft") { available.changeSubmit = "核对影响并提交本申请"; available.changeRefresh = "重新核对当前影响，保留草稿"; }
      if (["draft", "submitted", "reviewing", "agreement_offered"].includes(record.value.state)) available.changeWithdraw = "撤回本人的原申请";
    }
    if (owner && can("exceptions:confirm")) {
      if (record.value.state === "submitted") available.changeReview = "受理申请进入核定";
      if (["submitted", "reviewing"].includes(record.value.state)) available.changeReject = "说明理由拒绝本申请";
    }
  }
  if (record?.kind === "delivery" && record.value.state === "offered") {
    if (can("exceptions:manage")) available.cancel = "撤回待签收批次";
    if (owner && can("exceptions:confirm") && record.value.release === null) available.issueRelease = "签发本批放货指令";
    if (can("exceptions:manage") && record.value.operatorEnterpriseId === enterpriseId && record.value.customerPickup && record.value.release && !record.value.pickupCheck)
      available.verifyPickup = "现场核对提货人车";
    if (can("exceptions:manage") && (owner || record.value.operatorEnterpriseId === enterpriseId)) available.nonCollection = "登记本批未提货";
    if (can("exceptions:manage") && !record.value.wholeBoxTransfer && (!record.value.customerPickup || record.value.pickupCheck)) available.proxyRecord = "代录纸质回单待核";
  }
  if (record?.kind === "delivery" && record.value.state === "proxy_disputed" && record.value.proxy?.recordedEnterpriseId === enterpriseId && can("exceptions:manage")) available.proxyRecord = "原录入人补证重新提交代录";
  if (owner && can("exceptions:confirm")) {
    if (record?.kind === "authority" && record.value.state === "active") available.revoke = "撤销收货授权";
    if (record?.kind === "incident" && record.value.state === "open") Object.assign(available, { propose: "提出数量处置待客户确认", resolve: "核实办结异常" });
    if (record?.kind === "disposition" && record.value.state === "proposed") available.dispositionWithdraw = "撤回未确认处置提案";
    if (record?.kind === "disposition" && record.value.state === "accepted" && !["origin_return", "confirmed_return"].includes(record.value.kind)
      && !record.value.reverseArrangement?.source.lines[0]?.uncollectedOrigin?.custodianEnterpriseId) available.execute = "登记实际处置";
  }
  if (supervisionEnabled && supervision.data?.canRequest && can("exceptions:manage")) available.supervisionRequest = "转主管接续";
  if (supervisionEnabled && supervision.data?.canTakeOver && can("exceptions:confirm")) available.supervisionTake = "接手或记录主管跟进";
  const permission = ["supervisionRequest", "cancel", "nonCollection", "proxyRecord", "verifyPickup", "changeSubmit", "changeWithdraw", "changeRefresh", "policyEdit", "policyWithdraw", "claimSubmit", "claimRecovery", "claimWithdraw", "emergencyRecord", "emergencyPlanEdit"].includes(action ?? "") ? "exceptions:manage" : "exceptions:confirm", source = action === "supervisionRequest" || action === "supervisionTake" ? supervision : action === "proxyRecord" || action === "issueRelease" || action === "verifyPickup" ? preparation : action === "propose" ? ledger : action === "execute" ? disposition : null;
  const releasePayment = action === "issueRelease" || action === "verifyPickup" ? preparation.data?.paymentCheck : undefined;
  const unavailable = !value || Boolean(query.error) || query.isFetching || query.isPlaceholderData || operation.unknown || !operation.ready || operation.busy || Boolean(operation.receipt)
    || Boolean(action && !can(permission))
    || Boolean(releasePayment && releasePayment !== "cleared")
    || Boolean(source && (!source.data || source.error || source.isFetching));
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: unavailable || !action || attachmentActivity.busy, onSave: async values => {
    if (unavailable || attachmentActivity.busy || !record || !value || !action || !available[action]) throw new Error("当前原对象不可办理");
    const base = { operationId: crypto.randomUUID(), expectedRevision: value.revision, evidence: values.evidence }, prefix = `/enterprises/${enterpriseId}`;
    if (record.kind === "emergency_plan" && ["emergencyPlanActivate", "emergencyPlanRetire"].includes(action))
      return operation.execute(`${prefix}/transport-emergency-plans/${recordId}/${action === "emergencyPlanActivate" ? "activate" : "retire"}`, ExceptionAction.parse(base));
    if (record.kind === "emergency") {
      if (action === "emergencyDecision") return operation.execute(`${prefix}/transport-emergencies/${recordId}/decision-external`, RegisterEmergencyDecision.parse({ ...base,
        decision: values.decision, signedBy: values.signedBy, signedAt: values.signedAt, identityEvidence: values.identityEvidence }));
      if (action === "emergencyClose") return operation.execute(`${prefix}/transport-emergencies/${recordId}/close`, CloseEmergency.parse({ ...base, completedAt: values.completedAt }));
    }
    if (record.kind === "claim") {
      const path = `${prefix}/transport-claims/${recordId}`;
      if (action === "claimOffer") return operation.execute(`${path}/offer`, OfferTransportClaim.parse({ ...base, amount: values.amount, currency: "CNY", dueAt: values.dueAt,
        liabilityEvidence: values.liabilityEvidence, handoverEvidence: values.handoverEvidence }));
      if (action === "claimDecision") return operation.execute(`${path}/decision-external`, RegisterClaimDecision.parse({ ...base, decision: values.decision,
        signedBy: values.signedBy, signedAt: values.signedAt, identityEvidence: values.identityEvidence }));
      if (action === "claimReject" || action === "claimWithdraw") return operation.execute(`${path}/${action === "claimReject" ? "reject" : "withdraw"}`, ExceptionAction.parse(base));
    }
    if (record.kind === "policy") {
      const path = `${prefix}/transport-insurance/${recordId}`;
      if (action === "policyVerify") return operation.execute(`${path}/verify`, VerifyInsurancePolicy.parse({ ...base, issuerConfirmedAt: values.issuerConfirmedAt, documentReference: values.documentReference }));
      if (action === "policyCancel") return operation.execute(`${path}/cancel`, CancelInsurancePolicy.parse({ ...base, effectiveAt: values.effectiveAt, documentReference: values.documentReference }));
      if (action === "policyWithdraw") return operation.execute(`${path}/withdraw`, ExceptionAction.parse(base));
    }
    if (record.kind === "change_request") {
      const path = `${prefix}/transport-change-requests/${recordId}`;
      if (action === "changeSubmit") return operation.execute(`${path}/submit`, SubmitTransportChange.parse({ ...base, expectedBasisHash: record.value.impact.basisHash }));
      if (action === "changeWithdraw") return operation.execute(`${path}/withdraw`, ExceptionAction.parse(base));
      if (action === "changeRefresh") return operation.execute(`${path}/refresh`, ExceptionAction.parse(base));
      return operation.execute(`${path}/respond`, RespondTransportChange.parse({ ...base, decision: action === "changeReview" ? "review" : "reject" }));
    }
    if (action === "revoke") return operation.execute(`${prefix}/receipt-authorities/${recordId}/revoke`, ExceptionAction.parse(base));
    if (action === "cancel") return operation.execute(`${prefix}/transport-deliveries/${recordId}/cancel`, ExceptionAction.parse(base));
    if (action === "issueRelease") {
      const authority = preparation.data?.authorities.find(value => value.id === values.releaseAuthorityId);
      if (!authority) throw new Error("须选择本合同当前有效的收货授权");
      return operation.execute(`${prefix}/transport-deliveries/${recordId}/release`, IssueDeliveryRelease.parse({ ...base,
        authorityId: authority.id, expectedAuthorityRevision: authority.revision }));
    }
    if (action === "verifyPickup") return operation.execute(`${prefix}/transport-deliveries/${recordId}/pickup-check`,
      VerifyDeliveryPickup.parse({ ...base, signerName: values.signerName, pickup: values.pickup }));
    if (action === "nonCollection" && record.kind === "delivery") return operation.execute(`${prefix}/transport-incidents`, ReportOperatorIncident.parse({
      operationId: base.operationId, orderId: record.value.orderId, waybillId: record.value.waybillId, category: "delay", occurredAt: values.occurredAt,
      description: values.description, evidence: base.evidence, nonCollection: { deliveryId: recordId, expectedDeliveryRevision: base.expectedRevision,
        reason: values.nonCollectionReason, waitingSince: values.waitingSince, contactOutcome: values.contactOutcome, cargoCondition: values.cargoCondition }
    }));
    if (action === "supervisionRequest") {
      const proposal = supervision.data?.proposals.find(row => row.id === values.supervisionProposalId);
      if (!proposal) throw new Error("请选择仍待货主答复的原处置方案");
      return operation.execute(supervisionPath + "/request", RequestNonCollectionSupervision.parse({ ...base,
        proposalId: proposal.id, expectedProposalRevision: proposal.revision, nextFollowUpAt: values.supervisionNextFollowUpAt ?? null }));
    }
    if (action === "supervisionTake") return operation.execute(supervisionPath + "/take", TakeNonCollectionSupervision.parse({ ...base,
      nextFollowUpAt: values.supervisionNextFollowUpAt ?? null }));
    if (action === "resolve") return operation.execute(`${prefix}/transport-incidents/${recordId}/resolve`, ExceptionAction.parse(base));
    if (action === "dispositionWithdraw" && record.kind === "disposition") return operation.execute(`${prefix}/transport-dispositions/${recordId}/withdraw`, ExceptionAction.parse(base));
    if (action === "proxyRecord") {
      return operation.execute(`${prefix}/transport-deliveries/${recordId}/proxy`, RecordDeliveryProxy.parse({ ...base,
        receiptFileId: values.receiptFileId, signedBy: values.signedBy, signedAt: values.signedAt, signatureEvidence: values.signatureEvidence, identityEvidence: values.identityEvidence,
        authorityEvidence: values.authorityEvidence, reason: values.reason, lines: actualLines(preparation.data!, values.actual) }));
    }
    if (action === "propose") {
      const rows = (values.lines ?? []) as Array<{ positionId: string; quantity: string; holdId?: string | null }>,
        origin = ledger.data!.positions.find(item => item.id === rows[0]?.positionId);
      return operation.execute(`${prefix}/transport-dispositions`, ProposeDisposition.parse({ operationId: base.operationId, incidentId: value.id, expectedIncidentRevision: value.revision,
        kind: values.dispositionKind, lines: rows.map(line => ({ ...line, holdId: line.holdId ?? null, expectedRevision: ledger.data!.positions.find(item => item.id === line.positionId)?.revision })),
        reason: values.reason, evidence: values.evidence, node: values.dispositionKind === "reverse_delivery" ? values.node
          : values.dispositionKind === "reverse_uncollected" && record.kind === "incident" ? record.value.nonCollection?.node
          : values.dispositionKind === "origin_return" && origin?.location.kind === "node" ? origin.location.node : null, reversePlanId: null, reverseWaybillId: null,
        ...(isReversePickupKind(values.dispositionKind) ? { reverseArrangement: { ...(values.reverseArrangement as Record<string, unknown>), carrierEnterpriseId: enterpriseId } } : {}) }));
    }
    if (action === "execute" && record.kind === "disposition") return operation.execute(`${prefix}/transport-dispositions/${recordId}/execute`, ExecuteDisposition.parse({ ...base,
      occurredAt: values.occurredAt, counterpartyReceipt: isReversePickupKind(record.value.kind) ? { signedBy: values.signedBy,
        signedAt: values.signedAt, identityEvidence: values.identityEvidence, evidence: values.counterpartyEvidence } : null,
      ...(record.value.kind === "reverse_uncollected" ? { uncollectedUnloadMeasurements: uncollectedUnloadMeasurements(disposition.data!.lines, values.uncollectedUnload) } : {}) }));
    throw new Error("本次动作与原对象不符");
  } });
  const disabled = unavailable || editor.busy, back = value ? destination("exceptions-order", { enterpriseId, orderId: value.orderId, side: owner ? "owner" : "supplier" }) : destination("exceptions-enterprise", { enterpriseId });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "签收与异常", slot: "navigation", to: back }];
  if (record?.kind === "delivery" && can("handovers:read") && !query.error && !query.isPlaceholderData) {
    for (const item of deliveredUnpackingAdminActions(enterpriseId, record.value)) {
      if (item.kind === "navigate") actions.push({ ...item, disabled: disabled || editor.dirty || attachmentActivity.busy || attachmentActivity.dirty });
    }
  }
  if (returnOrderId && returnWork.data?.pendingUncollectedReturnDispositionIds?.includes(recordId)
    && !returnWork.error && !returnWork.isFetching && can("exceptions:manage") && can("orders:read"))
    actions.push({ id: "return-closeout", kind: "navigate", label: "准备终止本批未履行交付", permissions: [...permit("exceptions:manage"), ...permit("orders:read")],
      disabled: operation.unknown || operation.busy || editor.busy || editor.dirty || query.isFetching || Boolean(query.error),
      to: destination("exceptions-uncollected-return-closeout", { enterpriseId, orderId: returnOrderId, side: "owner", recordId }) });
  if (owner && record?.kind === "incident" && record.value.supervision) actions.push({ id: "supervision-proposal", kind: "navigate",
    label: "查看转办所涉原方案", permissions: permit("exceptions:read"),
    to: destination("exceptions-detail", { enterpriseId, recordId: record.value.supervision.request.proposalId, kind: "disposition" }) });
  if (!owner && record?.kind === "delivery" && record.value.operatorEnterpriseId === enterpriseId && record.value.nonCollectionIncidentId && can("exceptions:read"))
    actions.push({ id: "uncollected-custody", kind: "navigate", label: "本方退运卸货与交出", permissions: permit("exceptions:read"),
      to: destination("exceptions-uncollected-custody", { enterpriseId, deliveryId: recordId }) });
  if (record?.kind === "delivery" && (owner || record.value.operatorEnterpriseId === enterpriseId) && can("waybills:read")
    && !query.error && !query.isPlaceholderData) actions.push({ id: "delivery-waybill", kind: "navigate", label: "原交付运单", permissions: permit("waybills:read"),
      disabled: unavailable || editor.busy || editor.dirty || attachmentActivity.busy || attachmentActivity.dirty,
      to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: record.value.waybillId }) });
  if (owner && record?.kind === "claim" && record.value.state === "confirmed" && record.value.offer && record.value.decision?.decision === "accept"
    && !query.error && !query.isPlaceholderData && can("settlements:read")) {
    const accounting = claimAccountingAction(enterpriseId, record.value.id);
    if (accounting.kind === "navigate") actions.push({ ...accounting,
      disabled: query.isFetching || operation.unknown || operation.busy || editor.busy || editor.dirty });
  }
  if (owner && record?.kind === "disposition") {
    if (isReversePickupKind(record.value.kind) && record.value.state === "executed" && record.value.movementId && record.value.reverseArrangement)
      actions.push({ id: "reverse-plan", kind: "navigate", label: "原同批逆向运输", permissions: permit("plans:read"),
        disabled: operation.unknown || operation.busy || editor.busy || editor.dirty,
        to: destination("transport-reverse-plans", { enterpriseId, orderId: record.value.orderId }) });
    if (isReversePickupKind(record.value.kind) && record.value.state === "executed" && record.value.movementId && record.value.reverseArrangement)
      actions.push({ id: "reverse-return", kind: "navigate", label: "准备最终退回", permissions: permit("exceptions:confirm"),
        disabled: operation.unknown || operation.busy || editor.busy || editor.dirty,
        to: destination("exceptions-reverse-return", { enterpriseId, pickupId: recordId }) });
    if (can("exceptions:confirm") && supportsDispositionReplacement(record.value)) actions.push({ id: "disposition-replacement", kind: "navigate", label: "重新协商同批方案",
      permissions: permit("exceptions:confirm"), disabled: operation.unknown || operation.busy || editor.busy || editor.dirty || query.isFetching,
      to: destination("exceptions-disposition-replacement", { enterpriseId, recordId }) });
    if (record.value.supersedes) actions.push({ id: "disposition-previous", kind: "navigate", label: "接续前方案",
      to: destination("exceptions-detail", { enterpriseId, kind: "disposition", recordId: record.value.supersedes.id }) });
    if (record.value.supersededBy) actions.push({ id: "disposition-successor", kind: "navigate", label: "查看接续方案",
      to: destination("exceptions-detail", { enterpriseId, kind: "disposition", recordId: record.value.supersededBy.id }) });
  }
  if (owner && record?.kind === "delivery" && ["proxy_pending_verify", "proxy_disputed"].includes(record.value.state)
    && record.value.proxy?.recordedEnterpriseId !== enterpriseId && can("exceptions:confirm")) actions.push({ id: "proxy-verification", kind: "navigate", label: "异体核验纸签",
      permissions: permit("exceptions:confirm"), disabled: operation.unknown || operation.busy || editor.busy || editor.dirty,
      to: destination("exceptions-delivery-proxy-verification", { enterpriseId, recordId }) });
  if (owner && record?.kind === "change_request" && record.value.state === "draft" && record.value.proposal.reversePlan
    && record.value.requesterEnterpriseId === enterpriseId && record.value.createdBy === session.data?.subjectId
    && can("plans:read") && can("exceptions:manage")) actions.push({ id: "reverse-proposal-edit", kind: "navigate", label: "编辑完整逆向草稿",
      permissions: [...permit("plans:read"), ...permit("exceptions:manage")], disabled: operation.unknown || operation.busy || editor.busy || editor.dirty
        || query.isFetching || Boolean(query.error) || query.isPlaceholderData,
      to: destination("transport-reverse-plan-proposal", { enterpriseId, reversePlanId: record.value.proposal.reversePlan.sourcePlan.planId, recordId, mode: "edit" }) });
  if (owner && record?.kind === "change_request" && ["reviewing", "agreement_offered"].includes(record.value.state)
    && record.value.operatorEnterpriseId === enterpriseId && can("exceptions:confirm")) actions.push({ id: "change-agreement", kind: "navigate", label: "核对并提出变更方案",
      permissions: permit("exceptions:confirm"), disabled: operation.unknown || operation.busy || editor.busy || editor.dirty,
      to: destination("exceptions-change-agreement", { enterpriseId, recordId }) });
  if (owner && record?.kind === "change_request" && record.value.state === "agreement_accepted" && record.value.operatorEnterpriseId === enterpriseId
    && record.value.proposal.reversePlan && record.value.agreement?.customerDecision?.decision === "accept" && can("plans:read") && can("plans:manage"))
    actions.push({ id: "reverse-change-plan", kind: "navigate", label: "准备已确认逆向后继", permissions: [...permit("plans:read"), ...permit("plans:manage")],
      disabled: operation.unknown || operation.busy || editor.busy || editor.dirty || query.isFetching || Boolean(query.error) || query.isPlaceholderData,
      to: destination("transport-reverse-plan-change-edit", { enterpriseId, orderId: record.value.orderId,
        pickupId: record.value.proposal.reversePlan.sourcePlan.pickupId, changeRequestId: recordId, recordId: "new", mode: "new" }) });
  if (owner && record?.kind === "change_request" && record.value.state === "agreement_accepted" && record.value.operatorEnterpriseId === enterpriseId
    && can("exceptions:confirm")) actions.push({ id: "change-contract", kind: "navigate",
      label: record.value.proposal.kind === "terminate_returned_delivery" ? record.value.agreement?.contractExecution ? "查看本批交付终止结果" : "核对并实施本批交付终止" : "核对原合同减量实施",
      permissions: permit("exceptions:confirm"), disabled: operation.unknown || operation.busy || editor.busy || editor.dirty,
      to: destination("exceptions-change-contract", { enterpriseId, recordId }) });
  if (owner && record?.kind === "change_request" && record.value.state === "agreement_accepted" && record.value.operatorEnterpriseId === enterpriseId
    && record.value.proposal.kind !== "terminate_returned_delivery" && can("plans:read")) actions.push({ id: "change-commissions", kind: "navigate", label: "核对未执行委托取消",
      permissions: permit("exceptions:read"), disabled: operation.unknown || operation.busy || editor.busy || editor.dirty,
      to: destination("exceptions-change-commissions", { enterpriseId, recordId }) });
  if (owner && record?.kind === "change_request" && record.value.agreement?.contractExecution?.releasedShare) actions.push({ id: "released-project", kind: "navigate",
    label: "查看原项目后继安排", permissions: permit("plans:read"), disabled: operation.unknown || operation.busy || editor.busy || editor.dirty,
    to: destination("transport-project-plans", { enterpriseId, projectId: record.value.agreement.contractExecution.releasedShare.projectId }) });
  const reported = record?.kind === "delivery" && operation.receipt?.action === "report_incident"
    && operation.receipt.records.some(value => value.kind === "delivery" && value.id === recordId && value.state === "cancelled")
    ? operation.receipt.records.find(value => value.kind === "incident")?.id : undefined;
  const nonCollectionIncidentId = reported ?? (record?.kind === "delivery" ? record.value.nonCollectionIncidentId : undefined);
  if (nonCollectionIncidentId) actions.push({ id: "non-collection-incident", kind: "navigate", label: "查看未提货异常", permissions: permit("exceptions:read"),
    to: destination("exceptions-detail", { enterpriseId, recordId: nonCollectionIncidentId, kind: "incident" }) });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本继续办理", execute: async () => {
    await query.refetch({ throwOnError: true }); operation.prepareNext(); setAction(undefined); form.resetFields(); editor.markClean();
  } });
  else if (action && available[action]) actions.push({ id: "save", kind: "command", label: available[action], permissions: permit(permission), disabled: disabled || attachmentActivity.busy, pending: editor.busy, emphasis: "primary",
    confirmation: action === "dispositionWithdraw" ? "撤回本版本未确认提案，保留原材料和异常待办；不撤销客户已确认方案或移动货物。"
      : action === "supervisionRequest" || action === "supervisionTake" ? "只记录联系情况和后续负责人，原货物保管与冻结保持，仍须原客户确认和实际处置。"
      : action === "nonCollection" ? "结束本批待签并登记异常，货物仍由原方保管，数量继续冻结，待有权方确认下一步。"
      : "按本次显示的原版本及实际证据记录办理。客户确认、实际处置与资金处理分别保留结果。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  const positions = ledger.data?.positions.filter(position => !/^0(?:\.0+)?$/.test(position.quantity)
    && (record?.kind !== "incident" || !record.value.affected.length || record.value.affected.some(line => line.positionId === position.id))) ?? [];
  const holds = ledger.data?.holds.filter(hold => hold.sourceId === recordId && hold.state === "frozen") ?? [];
  if ((action === "claimSubmit" || action === "claimRecovery") && record?.kind === "incident" && available[action]) return <ClaimEditor incidentId={recordId} recovery={action === "claimRecovery"} onBack={() => setAction(undefined)} />;
  if (action === "policyEdit" && record?.kind === "policy" && available.policyEdit) return <InsuranceEditor policy={record.value} onBack={() => setAction(undefined)} />;
  if (action === "emergencyRecord" && record?.kind === "incident" && available.emergencyRecord) return <EmergencyEditor incidentId={recordId} onBack={() => setAction(undefined)} />;
  if (action === "emergencyPlanEdit" && record?.kind === "emergency_plan" && available.emergencyPlanEdit) return <EmergencyEditor plan={record.value} onBack={() => setAction(undefined)} />;
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown || attachmentActivity.dirty} busy={editor.busy || operation.busy || attachmentActivity.busy} />
    <RecordDetailLayout title="签收与异常办理" status={record ? exceptionState(record) : undefined}
      onBack={() => value ? navigate("exceptions-order", { enterpriseId, orderId: value.orderId, side: owner ? "owner" : "supplier" }) : navigate("exceptions-enterprise", { enterpriseId })}
      header={<CorePage<Values> title="签收与异常办理" actions={actions}>{null}</CorePage>}>
      <ExceptionsFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{record && <ExceptionFacts record={record} lines={record.kind === "delivery" ? preparation.data?.lines : disposition.data?.lines} />}</QueryState>
      {record?.kind === "delivery" && record.value.wholeBoxTransfer && <ListSection title="未开箱整箱签收">
        {record.value.wholeBoxTransfer.boxes.map(box => <p key={box.container.id}>{box.sent.registry} {box.sent.identifier} · {box.containerType} · {box.positionIds.length} 条原在箱清单 · {box.received
          ? `已核封志及外观：${box.received.evidence}` : "待获权收货人验封"}</p>)}
        <Alert type="info" title="按原清单签收" description="箱内未逐件实测；用箱归还按独立实物凭据办理。" />
      </ListSection>}
      {record?.kind === "claim" && <ClaimFinancePanel enterpriseId={enterpriseId} claimId={recordId} revision={record.value.revision} />}
      {record?.kind === "delivery" && <QueryState loading={preparation.isPending} error={preparation.error} onRetry={() => preparation.refetch({ throwOnError: true })}>{null}</QueryState>}
      {record?.kind === "disposition" && <QueryState loading={disposition.isPending} error={disposition.error} onRetry={() => disposition.refetch({ throwOnError: true })}>{null}</QueryState>}
      {supervisionEnabled && !source && <QueryState loading={supervision.isPending} error={supervision.error} onRetry={() => supervision.refetch({ throwOnError: true })}>{null}</QueryState>}
      {!operation.receipt && Object.keys(available).length > 0 && <ListSection title="本次办理">
        <Select aria-label="签收异常办理动作" value={action} options={options(available)} disabled={operation.busy || operation.unknown || editor.busy || editor.dirty || attachmentActivity.busy || attachmentActivity.dirty || query.isFetching}
          onChange={next => { setAction(next); form.resetFields(); editor.markClean(); }} />
        {source && <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>}
        {action === "emergencyClose" && dateField(["completedAt"], "保全措施实际完成时间", disabled)}
        {action === "emergencyDecision" && <><Form.Item name="decision" label="原客户决定" rules={[{ required: true }]}><Select disabled={disabled} options={options({ confirm: "确认原保全事实", dispute: "对保全事实有争议" })} /></Form.Item>
          {textField(["signedBy"], "原客户签署人", 160, disabled)}{dateField(["signedAt"], "实际签署时间", disabled)}{noteField(["identityEvidence"], "客户签署身份依据", disabled)}</>}
        {action === "claimOffer" && <>{quantityField(["amount"], "本次方案金额（CNY，两位小数）", disabled)}{dateField(["dueAt"], "拟结算期限", disabled)}
          {noteField(["liabilityEvidence"], "实际责任核定依据", disabled)}{noteField(["handoverEvidence"], "原货物与交接证据", disabled)}</>}
        {action === "claimDecision" && <><Form.Item name="decision" label="原对方决定" rules={[{ required: true }]}><Select disabled={disabled} options={options({ accept: "接受此版本方案", reject: "拒绝此版本方案" })} /></Form.Item>
          {textField(["signedBy"], "原对方签署人", 160, disabled)}{dateField(["signedAt"], "实际签署时间", disabled)}{noteField(["identityEvidence"], "原对方签署身份依据", disabled)}</>}
        {action === "policyVerify" && <>{dateField(["issuerConfirmedAt"], "保险人实际确认时间", disabled)}{textField(["documentReference"], "原核验凭证号", 160, disabled)}</>}
        {action === "policyCancel" && <>{dateField(["effectiveAt"], "保险人撤保实际生效时间", disabled)}{textField(["documentReference"], "原撤保凭证号", 160, disabled)}</>}
        {(action === "supervisionRequest" || action === "supervisionTake") && <>
          {action === "supervisionRequest" && <Form.Item name="supervisionProposalId" label="待货主答复的原方案" rules={[{ required: true }]}>
            <Select disabled={disabled} options={supervision.data?.proposals.map(row => ({ value: row.id,
              label: [dispositionKinds[row.kind], row.createdAt, row.id, "修订 " + row.revision].join(" · ") })) ?? []} />
          </Form.Item>}
          {dateField(["supervisionNextFollowUpAt"], action === "supervisionRequest" ? "已约定跟进时间（未约定留空）" : "新的约定跟进时间（未改变留空）", disabled, false)}
        </>}
        {action === "nonCollection" && <>
          <Form.Item name="nonCollectionReason" label="未提货原因" rules={[{ required: true }]}><Select disabled={disabled} options={options(DELIVERY_NON_COLLECTION_LABELS.reason)} /></Form.Item>
          {dateField(["waitingSince"], "实际开始等待时间", disabled)}{dateField(["occurredAt"], "实际确认未提货时间", disabled)}
          <Form.Item name="contactOutcome" label="联系结果" rules={[{ required: true }]}><Select disabled={disabled} options={options(DELIVERY_NON_COLLECTION_LABELS.contactOutcome)} /></Form.Item>
          <Form.Item name="cargoCondition" label="现场货况" rules={[{ required: true }]}><Select disabled={disabled} options={options(DELIVERY_NON_COLLECTION_LABELS.cargoCondition)} /></Form.Item>
          {noteField(["description"], "联系经过和下一安排", disabled)}
        </>}
        {action === "issueRelease" && <>
          {releasePayment && releasePayment !== "cleared" && <Alert type="warning" title="原交付前付款条件待核" description="请先由本合同责任企业财务核对原收款，再刷新本批。" />}
          <Form.Item name="releaseAuthorityId" label="本批指定收货授权" rules={[{ required: true }]}>
            <Select disabled={disabled} options={preparation.data?.authorities.map(value => ({ value: value.id, label: `${value.signerName} · 有效至 ${value.validUntil}` }))} />
          </Form.Item>
          {preparation.data?.authorities.length === 0 && <Alert type="warning" title="缺少覆盖本批的收货授权" description="请先补原合同收货授权，再签发放货指令。" />}
          <p>签发仅授权本批放货；须实际交接后再由指定收货人确认。</p>
        </>}
        {action === "verifyPickup" && <>
          {releasePayment && releasePayment !== "cleared" && <Alert type="warning" title="暂不能办理自提核验" description="请先由合同责任企业核清本批交付前付款条件。" />}
          <p>填写现场所见的提货人和车辆。人车核对通过后，仍须实际交接并办理签收。</p>
          {textField(["signerName"], "到场提货人姓名", 160, disabled)}<PickupIdentificationFields disabled={disabled} />
        </>}
        {action === "proxyRecord" && preparation.data && <>
          <Alert type="info" title="纸签代录仅为待核，暂不计入净交付" description="货主或真实上游异体核验通过后才登记实收；同一企业和同一录入人不能自审。" />
          {textField(["signedBy"], "纸签实际收货人", 160, disabled)}{noteField(["authorityEvidence"], "原签署人的收货授权依据", disabled)}{noteField(["reason"], "采用纸签代录的实际事由", disabled)}
          {dateField(["signedAt"], "原件实际签收时间", disabled)}{noteField(["signatureEvidence"], "纸签内容及来源说明", disabled)}{noteField(["identityEvidence"], "收货人身份凭据", disabled)}
          <Form.Item name="receiptFileId" label="已选纸签原文件" rules={[{ required: true, message: "请从本批附件中上传或核对后选入原文件" }]}><Input readOnly disabled={disabled} /></Form.Item>
          <DeliveryReceiptFileField deliveryId={recordId} enterpriseId={enterpriseId} disabled={disabled} onActivityChange={setAttachmentActivity}
            onSelect={async (input, life) => {
              life.assertCurrent(); if (disabled || action !== "proxyRecord") throw new Error("本批代录表单已失效");
              const proof = DeliveryReceiptFileProof.parse(input);
              if (!["image/jpeg", "image/png", "application/pdf"].includes(proof.mimeType)) throw new Error("纸签原件须为清晰图片或PDF");
              form.setFieldValue("receiptFileId", proof.fileId);
              editor.formProps.onValuesChange?.({ receiptFileId: proof.fileId }, form.getFieldsValue());
            }} />
          <ActualLineFields preparation={preparation.data} disabled={disabled} />
        </>}
        {action === "propose" && <>
          <Form.Item name="dispositionKind" label="处置方案" rules={[{ required: true }]}><Select disabled={disabled} options={options(dispositionKinds).filter(item => item.value !== "confirmed_return" && (item.value !== "reverse_uncollected"
            || (record?.kind === "incident" && record.value.enterpriseId === record.value.operatorEnterpriseId && record.value.nonCollection?.reportOperationId)))} /></Form.Item>
          <Form.List name="lines">{(fields, controls) => <>{fields.map(field => <FormSection key={field.key} title={`处置货物 ${field.name + 1}`}>
            <Form.Item name={[field.name, "positionId"]} label="原货物位置" rules={[{ required: true }]}><Select disabled={disabled} options={positions.filter(position => dispositionKind === "origin_return" ? position.location.kind === "node" : dispositionKind === "reverse_uncollected" ? position.location.kind === "waybill" && position.location.phase === "arrived" && holds.some(hold => hold.positionId === position.id)
              : dispositionKind !== "reverse_delivery" || position.location.kind === "delivered").map(position => ({ value: position.id,
              label: `${position.title} · ${position.quantity} ${position.unit} · ${position.location.kind === "delivered" ? "已交付" : position.location.kind === "waybill" ? "运单保管" : position.location.kind === "node" ? "节点在库" : "已处置"}` }))} /></Form.Item>
            <Form.Item name={[field.name, "holdId"]} label="本异常原冻结"><Select disabled={disabled} allowClear options={holds.map(hold => ({ value: hold.id, label: `${hold.lineId} · ${hold.quantity} ${hold.unit} · ${hold.reason}` }))} /></Form.Item>
            {quantityField([field.name, "quantity"], "本次处置量", disabled)}<Button disabled={disabled} onClick={() => controls.remove(field.name)}>移除本行</Button>
          </FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => controls.add({ holdId: null })}>添加原位置处置</Button></>}</Form.List>
          {dispositionKind === "reverse_delivery" && <Form.Item name="node" label="实际重收节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="重收节点" disabled={disabled} /></Form.Item>}
          {isReversePickupKind(dispositionKind) && <ReverseArrangementFields form={form} positions={positions} disabled={disabled} retained={dispositionKind === "reverse_uncollected"} />}
          {noteField(["reason"], "调查与处置理由", disabled)}
        </>}
        {action === "execute" && <>{dateField(["occurredAt"], "实际处置时间", disabled)}
          {record?.kind === "disposition" && isReversePickupKind(record.value.kind) && <>
            {textField(["signedBy"], "对方签署人", 160, disabled)}{dateField(["signedAt"], "对方实际签署时间", disabled)}
            {noteField(["identityEvidence"], "对方身份依据", disabled)}{noteField(["counterpartyEvidence"], "对方重收或退回凭据", disabled)}
          </>}
        </>}
        {action === "execute" && record?.kind === "disposition" && record.value.kind === "reverse_uncollected" && disposition.data
          && <UncollectedUnloadFields lines={disposition.data.lines} disabled={disabled} />}
        {action && noteField(["evidence"], "本次办理依据", disabled)}
      </ListSection>}
    </RecordDetailLayout>
  </Form>;
}
