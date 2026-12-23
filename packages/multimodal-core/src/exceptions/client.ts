/** 签收异常客户适配沿宿主HTTP、当前寿命与本人原收据；纯浏览器入口不导入事务、Node或另建身份与缓存。 */
import { z } from "zod";
import { ConfirmReverseReturn, ReverseReturnCustomerPreparation } from "./reverse-return-contracts";
import { ConfirmOriginReturn } from "./origin-return-contracts";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult,
  type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { FileAssetSummary } from "@rental-os/platform-contracts/files";
import { Id } from "../enterprise-contracts";
import type { OrdersClientRequest } from "../orders/client";
import { CustomerOrderDocument, CustomerOrdersPage } from "../orders/projections";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import { PROJECT_CLIENT_ROUTES } from "../orders/project-client";
import { ConfirmDelivery, DecideDisposition, DELIVERY_NON_COLLECTION_LABELS, DeliveryPreparationSchema, DeliveryProxyVerificationPreview, DispositionPreparationSchema, ExceptionAction, ExceptionRecordKind, ExceptionRecordSchema, ExceptionsPage,
  ExceptionsReceiptLookup, ExceptionsReceiptSchema, FulfillmentStatusSchema, GrantReceiptAuthority, IncidentDraftPreview, IncidentDraftSource,
  PICKUP_CREDENTIAL_LABELS, PickupIdentification, ReportIncident, SaveIncidentDraft, SubmitIncidentDraft, VerifyDeliveryProxy, type ExceptionRecord, type DeliveryPreparation } from "./contracts";
import { clientOriginReturnLines, clientActualLines, clientSealedDelivery, ExceptionClientBasis, exceptionClientBasis, exceptionClientTime, selectedAuthorityLines } from "./client-input";
import { DecideTransportChangeAgreement, SaveTransportChange, SubmitTransportChange, TransportChangeCommissionsStatus, TRANSPORT_CHANGE_LABELS, transportChangeLabel } from "./change-contracts";
import { reversePlanProposalViewItems } from "./reverse-plan-proposal-view";
import { InsuranceCoverageSchema, InsuranceOptionsSchema, SaveInsurancePolicy } from "./insurance-contracts";
import { ClaimFinanceStatusSchema, ClaimPreparationSchema, DecideTransportClaim, SubmitTransportClaim } from "./claim-contracts";
import { DecideEmergency, EMERGENCY_MEASURES, EMERGENCY_SCENARIOS } from "./emergency-contracts";

export const EXCEPTIONS_CLIENT_ROUTES = { home: "transport-exception-orders", workspace: "transport-exceptions", record: "transport-exception",
  fulfillment: "transport-fulfillment", report: "transport-exception-report", authority: "transport-receipt-authority", revoke: "transport-receipt-revoke",
  reverseReturn: "transport-reverse-return-confirm", originReturn: "transport-origin-return-confirm", confirm: "transport-delivery-confirm", proxyVerify: "transport-delivery-proxy-verify", decide: "transport-disposition-decide", changeDraft: "transport-change-draft", changeSubmit: "transport-change-submit", changeWithdraw: "transport-change-withdraw",
  changeAgreement: "transport-change-agreement",
  insuranceDraft: "transport-insurance-draft", insuranceCoverage: "transport-insurance-coverage", insuranceWithdraw: "transport-insurance-withdraw",
  claimSubmit: "transport-claim-submit", claimDecide: "transport-claim-decide", claimWithdraw: "transport-claim-withdraw", emergencyDecide: "transport-emergency-decide",
  incidentDraft: "transport-incident-draft", incidentEdit: "transport-incident-draft-edit", incidentSubmit: "transport-incident-draft-submit", incidentWithdraw: "transport-incident-draft-withdraw" } as const;
export interface ExceptionsClientPort {
  home: ClientRoute["load"]; workspace: ClientRoute["load"]; record: ClientRoute["load"]; fulfillment: ClientRoute["load"];
  report: ClientRoute["load"]; authority: ClientRoute["load"]; revoke: ClientRoute["load"]; confirm: ClientRoute["load"]; decide: ClientRoute["load"];
  prepareReport: ClientAction["prepare"]; prepareAuthority: ClientAction["prepare"]; prepareRevoke: ClientAction["prepare"];
  prepareConfirm: ClientAction["prepare"]; prepareAccept: ClientAction["prepare"]; prepareReject: ClientAction["prepare"]; readReceipt: ClientAction["readReceipt"];
  originReturn: ClientRoute["load"]; prepareOriginReturn: ClientAction["prepare"];
  reverseReturn: ClientRoute["load"]; prepareReverseReturn: ClientAction["prepare"];
  proxyVerify: ClientRoute["load"]; prepareProxyVerify: ClientAction["prepare"]; prepareProxyDispute: ClientAction["prepare"];
  changeDraft: ClientRoute["load"]; changeSubmit: ClientRoute["load"]; changeWithdraw: ClientRoute["load"];
  prepareChangeSave: ClientAction["prepare"]; prepareChangeSubmit: ClientAction["prepare"]; prepareChangeRefresh: ClientAction["prepare"]; prepareChangeWithdraw: ClientAction["prepare"];
  changeAgreement: ClientRoute["load"]; prepareChangeAgreementAccept: ClientAction["prepare"]; prepareChangeAgreementReject: ClientAction["prepare"];
  insuranceDraft: ClientRoute["load"]; insuranceCoverage: ClientRoute["load"]; insuranceWithdraw: ClientRoute["load"];
  prepareInsuranceSave: ClientAction["prepare"]; prepareInsuranceWithdraw: ClientAction["prepare"];
  claimSubmit: ClientRoute["load"]; claimDecide: ClientRoute["load"]; claimWithdraw: ClientRoute["load"];
  prepareClaimSubmit: ClientAction["prepare"]; prepareClaimAccept: ClientAction["prepare"]; prepareClaimReject: ClientAction["prepare"]; prepareClaimWithdraw: ClientAction["prepare"];
  emergencyDecide: ClientRoute["load"]; prepareEmergencyConfirm: ClientAction["prepare"]; prepareEmergencyDispute: ClientAction["prepare"];
  incidentDraft: ClientRoute["load"]; incidentEdit: ClientRoute["load"]; incidentSubmit: ClientRoute["load"]; incidentWithdraw: ClientRoute["load"];
  prepareIncidentSave: ClientAction["prepare"]; prepareIncidentEdit: ClientAction["prepare"]; prepareIncidentSubmit: ClientAction["prepare"]; prepareIncidentWithdraw: ClientAction["prepare"];
}
const routes = EXCEPTIONS_CLIENT_ROUTES, kinds = { authority: "收货授权", delivery: "分批签收", incident: "异常事项", incident_draft: "异常待核材料", disposition: "数量处置", change_request: "变更申请", policy: "保单原件", claim: "客户赔付", emergency: "紧急保全", emergency_plan: "企业内部预案" },
  states: Record<string, string> = { active: "有效", revoked: "已撤销", offered: "待签收", confirmed: "已签收", cancelled: "已撤回", open: "待处理", resolved: "已办结",
    proxy_pending_verify: "纸签代录待您核验", proxy_disputed: "纸签有争议，待补证或核验",
    agreement_offered: "变更方案待您确认", agreement_accepted: "方案已确认，待原合同实施",
    proposed: "待您确认", accepted: "已同意，待企业实际处置", rejected: "已拒绝", executed: "已实际处置", superseded: "已由您确认的新方案接续", draft: "草稿", submitted: "已提交待处理", reviewing: "企业正在核定", withdrawn: "已撤回", documented: "原保单已核验" },
  categories = { refusal: "拒收", shortage: "短少", damage: "破损", delay: "延误", loss: "损失待核", return: "退回", other: "其他" },
  dispositions = { release: "解除原异常冻结", confirmed_loss: "确认灭失", reverse_delivery: "已交付货物实际重收", confirmed_return: "逆向运输实际退回", origin_return: "起点未发货物交还货主", reverse_uncollected: "未交付货物原站卸货退运" };
const actions = {
  "save-transport-incident-draft": { route: routes.incidentDraft, action: "save_incident_draft", orderTarget: true },
  "edit-transport-incident-draft": { route: routes.incidentEdit, action: "save_incident_draft", orderTarget: false },
  "submit-transport-incident-draft": { route: routes.incidentSubmit, action: "submit_incident_draft", orderTarget: false },
  "withdraw-transport-incident-draft": { route: routes.incidentWithdraw, action: "withdraw_incident_draft", orderTarget: false },
  "confirm-transport-emergency": { route: routes.emergencyDecide, action: "decide_emergency", orderTarget: false },
  "dispute-transport-emergency": { route: routes.emergencyDecide, action: "decide_emergency", orderTarget: false },
  "submit-transport-claim": { route: routes.claimSubmit, action: "submit_claim", orderTarget: false },
  "accept-transport-claim": { route: routes.claimDecide, action: "decide_claim", orderTarget: false },
  "reject-transport-claim": { route: routes.claimDecide, action: "decide_claim", orderTarget: false },
  "withdraw-transport-claim": { route: routes.claimWithdraw, action: "withdraw_claim", orderTarget: false },
  "save-transport-insurance": { route: routes.insuranceDraft, action: "save_policy", orderTarget: true },
  "withdraw-transport-insurance": { route: routes.insuranceWithdraw, action: "withdraw_policy", orderTarget: false },
  "save-transport-change": { route: routes.changeDraft, action: "save_change_request", orderTarget: true },
  "submit-transport-change": { route: routes.changeSubmit, action: "submit_change_request", orderTarget: false },
  "refresh-transport-change": { route: routes.changeSubmit, action: "save_change_request", orderTarget: false },
  "withdraw-transport-change": { route: routes.changeWithdraw, action: "withdraw_change_request", orderTarget: false },
  "accept-transport-change-agreement": { route: routes.changeAgreement, action: "decide_change_agreement", orderTarget: false },
  "reject-transport-change-agreement": { route: routes.changeAgreement, action: "decide_change_agreement", orderTarget: false },
  "report-transport-incident": { route: routes.report, action: "report_incident", orderTarget: true },
  "grant-receipt-authority": { route: routes.authority, action: "grant_authority", orderTarget: true },
  "revoke-receipt-authority": { route: routes.revoke, action: "revoke_authority", orderTarget: false },
  "confirm-reverse-return": { route: routes.reverseReturn, action: "confirm_reverse_return", orderTarget: false },
  "confirm-origin-return": { route: routes.originReturn, action: "confirm_origin_return", orderTarget: false },
  "confirm-transport-delivery": { route: routes.confirm, action: "confirm_delivery", orderTarget: false },
  "verify-transport-delivery-proxy": { route: routes.proxyVerify, action: "verify_delivery_proxy", orderTarget: false },
  "dispute-transport-delivery-proxy": { route: routes.proxyVerify, action: "verify_delivery_proxy", orderTarget: false },
  "accept-transport-disposition": { route: routes.decide, action: "decide_disposition", orderTarget: false },
  "reject-transport-disposition": { route: routes.decide, action: "decide_disposition", orderTarget: false }
} as const;
type ActionId = keyof typeof actions;
function current(scope: ClientScope, lifetime: ClientLifetime) { lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); }
function verifyRecord(record: ExceptionRecord, scope: ClientScope) {
  if (record.kind === "emergency_plan" || record.kind === "change_request" && record.value.operatorEnterpriseId !== record.value.enterpriseId
    || record.kind === "incident_draft" && (record.value.createdBy !== scope.principal.subjectId || record.value.requesterEnterpriseId !== null)
    || record.value.tenantId !== scope.principal.tenantId || record.value.customerUserId !== scope.principal.subjectId) throw new ClientError("unavailable"); return record;
}
function recordBasis(record: ExceptionRecord) {
  return JSON.stringify(ExceptionClientBasis.parse({ id: record.value.id, orderId: record.value.orderId, revision: record.value.revision, state: record.value.state, kind: record.kind,
    ...(record.kind === "change_request" ? { impactHash: record.value.impact.basisHash, ...(record.value.agreement ? { agreementHash: record.value.agreement.previewHash } : {}) } : {}) }));
}
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
function recordState(record: ExceptionRecord) {
  if (record.kind === "disposition" && record.value.kind === "confirmed_return" && record.value.state === "accepted")
    return record.value.reverseReturnHandover ? "企业已交出，待您核实收回" : "待实际保管企业交出";
  if (record.kind === "disposition" && record.value.kind === "origin_return" && record.value.state === "accepted") return "待货主确认实际收回";
  return record.kind === "claim" && record.value.state === "confirmed" ? "赔付方案已双方确认" : record.kind === "claim" && record.value.state === "offered" ? "金额方案待您确认"
    : record.kind === "emergency" ? ({ pending_confirmation: "待您后补确认", confirmed: "已确认，待企业核结", disputed: "已登记争议，待核实", closed: "保全已核结" }[record.value.state])
    : record.kind === "policy" && record.value.state === "cancelled" ? "已登记撤保生效" : states[record.value.state];
}
function recordItems(record: ExceptionRecord, lines?: DeliveryPreparation["lines"]): ClientItem[] {
  const items: ClientItem[] = [{ id: "state", title: kinds[record.kind], status: recordState(record), detail: `原修订 ${record.value.revision} · ${record.value.updatedAt}` }];
  if (record.kind === "emergency") {
    const value = record.value;
    items.push({ id: "scenario", title: EMERGENCY_SCENARIOS[value.scenario], detail: `${value.reason}；负责人员 ${value.responsibleName}` },
      ...value.cargoSnapshot.map(line => ({ id: `cargo-${line.lineId}`, title: line.title, detail: `本次保全范围 ${line.quantity} ${line.unit}` })),
      ...value.measures.map((measure, index) => ({ id: `measure-${index}`, title: `${EMERGENCY_MEASURES[measure.kind]} · ${measure.occurredAt}`,
        detail: `${measure.description}；实际处置人 ${measure.performedBy}；${measure.evidence}` })),
      { id: "next", title: "下一安排", detail: value.nextArrangement }, { id: "due", title: "后补确认期限", detail: `${value.confirmationDueAt}；${value.confirmationDeadlineEvidence}` },
      { id: "decision", title: "原后补确认", detail: value.decision?.evidence ?? "尚未确认。确认保全事实不会自动批准改约、费用或数量处置。" },
      { id: "close", title: "实际完成依据", detail: value.closeEvidence ?? "尚未核结" });
  }
  if (record.kind === "claim") {
    const value = record.value;
    items.push({ id: "responsible", title: "本合同责任企业", detail: value.responsible.legalName },
      { id: "amount", title: "原申请金额", detail: `${value.requestedAmount} ${value.currency}；${value.reason}` },
      { id: "evidence", title: "原索赔材料", detail: value.evidence }, { id: "deadline", title: "登记时限", detail: `${value.deadlineAt ?? "未核定"}；${value.deadlineEvidence}` },
      { id: "offer", title: "本版本赔付方案", detail: value.offer ? `${value.offer.amount} ${value.offer.currency}；拟结算期限 ${value.offer.dueAt}；${value.offer.evidence}` : "尚未提出" },
      { id: "liability", title: "责任与交接依据", detail: value.offer ? `${value.offer.liabilityEvidence}；${value.offer.handoverEvidence}` : "待原调查，不自动裁定" },
      { id: "decision", title: "原确认", detail: value.decision?.evidence ?? "尚未确认；业务确认不代表已赔付" });
  }
  if (record.kind === "policy") {
    const value = record.value;
    items.push({ id: "policy", title: `${value.insurer.legalName} · ${value.policyNumber}`, detail: `${value.insuranceType}；${value.insuredValue} ${value.currency}` },
      { id: "parties", title: "投保人及被保险人", detail: `${value.policyholder.legalName}；${value.insured.legalName}` },
      { id: "period", title: "保险期间", detail: `${value.validFrom} → ${value.validUntil}` },
      { id: "coverage", title: value.scope === "project" ? "项目统一保单" : "本合同保单", detail: value.plan.segments.map(segment => segment.title).join("、") },
      { id: "terms", title: "免赔与除外", detail: `${value.deductible}；${value.exclusions}` },
      { id: "claims", title: "理赔资料与时效", detail: value.claimInstructions }, { id: "evidence", title: "保单原件", detail: value.policyEvidence },
      { id: "verification", title: "原件核验", detail: value.verification?.evidence ?? "尚未核验，不代表承保成功" },
      { id: "cancel", title: "撤保", detail: value.cancellation ? `${value.cancellation.effectiveAt} · ${value.cancellation.evidence}` : "未登记撤保；保险人接口未连接" });
  }
  if (record.kind === "change_request") {
    const value = record.value;
    items.push({ id: "request", title: transportChangeLabel(value.proposal.kind), detail: value.proposal.description },
      { id: "response", title: "责任企业处理", detail: value.response?.evidence ?? "尚未受理；申请不表示变更已执行" },
      ...value.impact.cargo.map(line => ({ id: `cargo-${line.lineId}`, title: line.title, detail: `合同 ${line.contracted}；尚未实收 ${line.unreceived}；净交付 ${line.delivered}；在库 ${line.atNodes}；运单保管 ${line.inCustody}（${line.unit}）。` })),
      { id: "costs", title: "费用与外部占用", detail: "原改约和取消费用待核；外部占用尚未解除，不表示退款已发生。" },
      ...value.impact.warnings.map((detail, index) => ({ id: `warning-${index}`, title: "办理影响", detail })));
    if (value.proposal.reversePlan) items.push(...reversePlanProposalViewItems(value.proposal.reversePlan, value.agreement?.impact.reversePlan ?? value.impact.reversePlan));
    const returned = value.agreement?.impact.uncollectedReturn ?? value.impact.uncollectedReturn;
    if (returned) items.push({ id: "return-closeout", title: value.agreement?.contractExecution?.returnedDelivery ? "本批未履行交付已终止" : "本批已经核实退回；交付义务另行实施",
      detail: `原实收时间 ${returned.receivedAt}。本批退回与交付终止分别记录，已发生运输和费用依据保留。` },
      ...returned.cargo.map(line => ({ id: `return-closeout-${line.lineId}`, title: value.impact.cargo.find(item => item.lineId === line.lineId)?.title ?? "原合同货物",
        detail: `本批实际退回 ${line.quantity} ${line.unit}` })));
    if (value.agreement) {
      const agreement = value.agreement;
      items.push({ id: "agreement-basis", title: "企业提出的本版本方案", detail: `${agreement.offeredAt}；${agreement.evidence}` },
        ...agreement.obligations.map(line => ({ id: `obligation-${line.lineId}`, title: line.title,
          detail: `原合同 ${line.currentContracted}；已实收 ${line.alreadyReceived}；拟变更后约定量 ${line.remainingContracted} ${line.unit}。本次确认仍不修改合同量。` })),
        { id: "agreement-costs", title: "所示费用依据", detail: agreement.costBasis },
        { id: "agreement-plan", title: "后续实施与货物安排", detail: agreement.implementationBasis },
        ...(agreement.noExternalCommitmentsEvidence ? [{ id: "agreement-external", title: "本合同外部订约核查依据", detail: agreement.noExternalCommitmentsEvidence }] : []),
        { id: "agreement-decision", title: "本方案的原确认", detail: agreement.customerDecision?.evidence ?? "请核对本版本后同意或拒绝；无应答不视为同意。" },
        { id: "agreement-execution", title: "原合同与后续实施", detail: agreement.contractExecution
          ? agreement.contractExecution.returnedDelivery ? `原合同修订 ${agreement.contractExecution.orderRevision} 已终止本批未履行交付；不会改变已实收、已完成运输及费用结果。`
            : `未履行量已形成原合同修订 ${agreement.contractExecution.orderRevision} 的调整；已实收责任和原签约量保留，运输取消/重排、实物、费用与退款仍须分别办理。`
          : "原合同调整尚未形成；运输取消/重排、费用与退款分别核对，货物量未因方案确认改变。" },
        { id: "agreement-commissions", title: "委托取消办理", detail: agreement.commissionExecutions?.length
          ? `已记录 ${agreement.commissionExecutions.length} 份原委托取消办理；待承接方确认的原结果不表示取消已生效，外部占用及资金仍分别核对。`
          : "尚无本方案的原委托取消结果。" });
      if (agreement.contractExecution?.releasedShare) items.push({ id: "released-project-share", title: "查看原项目并继续重询价",
        detail: "已解除的未执行份额保留原合同关联；重新询价和成交沿此份额办理，共同计划须逐方确认后继，货物不重新首接。",
        destination: { routeId: PROJECT_CLIENT_ROUTES.project, params: { id: agreement.contractExecution.releasedShare.shareId } } });
    }
  }
  if (record.kind === "authority") items.push({ id: "authority", title: `收货人：${record.value.signerName}`, detail: `${record.value.validFrom} → ${record.value.validUntil}` },
    { id: "basis", title: "授权依据", detail: record.value.authorityEvidence }, { id: "signed", title: "客户签署", detail: `${record.value.customerSignedBy} · ${record.value.customerSignedAt}` });
  if (record.kind === "authority" && record.value.pickup) items.push({ id: "pickup-vehicle", title: "指定提货车辆", detail: record.value.pickup.vehiclePlate });
  if (record.kind === "delivery") {
    items.push({ id: "offered", title: "本批交付", detail: `${record.value.occurredAt} · ${record.value.evidence}` });
    if (record.value.customerPickup && record.value.pickupCheck) items.push({ id: "pickup-checked", title: "已现场核对提货人车", detail: `${record.value.pickupCheck.checkedAt} · ${record.value.pickupCheck.vehiclePlate}。实际收货另行确认。` });
    if (record.value.nonCollectionIncidentId) items.push({ id: "non-collection", title: "本批未提货", detail: "本次待签已结束；后续安排请查看原异常。",
      destination: { routeId: routes.record, params: { id: record.value.nonCollectionIncidentId, kind: "incident" } } });
    record.value.lines.forEach((line, index) => {
      const actual = (record.value.actual.length ? record.value.actual : record.value.proxy?.lines ?? []).find(value => value.positionId === line.positionId);
      const source = lines?.find(value => value.positionId === line.positionId);
      items.push({ id: `line-${index}`, title: `货物 ${index + 1}：${source?.title ?? "货名待读取"} · 本批 ${line.quantity} ${source?.unit ?? "单位待核"}`, detail: actual ? `${record.value.state === "confirmed" ? "" : "纸签代录待核："}实收 ${actual.delivered}；拒收 ${actual.refused}；短少 ${actual.shortage}；实收中破损 ${actual.damagedDelivered}（同本行单位）。${actual.evidence}` : "待获权收货人逐行确认" });
    });
    if (record.value.proxy) {
      const proxy = record.value.proxy;
      items.push({ id: "proxy-signature", title: `纸签实际收货人：${proxy.signedBy}`, detail: `${proxy.signedAt} · ${proxy.signatureEvidence}` },
      { id: "proxy-file", title: "纸签原文件", detail: proxy.receiptFileId ?? "原历史无明确文件引用，文件不可用" },
        { id: "proxy-identity", title: "纸签身份及授权依据", detail: `${proxy.identityEvidence}；${proxy.authorityEvidence}` },
        { id: "proxy-reason", title: "代录事由", detail: proxy.reason },
        { id: "proxy-verification", title: "原纸签核验", detail: proxy.verification ? `${proxy.verification.decision === "verify" ? "核验通过" : "有争议，已要求原录入人补证"} · ${proxy.verification.evidence}` : "尚未核验，不计入最终净交付。" });
    }
    if (record.value.signature) items.push({ id: "signature", title: `签收人：${record.value.signature.signerName}`, detail: `${record.value.signature.signedAt} · ${record.value.signature.signatureEvidence}` });
    for (const box of record.value.wholeBoxTransfer?.boxes ?? []) items.push({ id: `sealed-${box.container.id}`, title: `${box.sent.registry} ${box.sent.identifier} · ${box.containerType}`,
      detail: box.received ? `已核箱封及外观，箱内按原清单签收 · ${box.received.evidence}` : "待独立核对原箱封志和外观，箱内未逐件核验" });
  }
  if (record.kind === "incident") {
    const facts = record.value.nonCollection, labels = DELIVERY_NON_COLLECTION_LABELS;
    items.push({ id: "category", title: facts ? labels.reason[facts.reason] : categories[record.value.category], detail: `${record.value.occurredAt} · ${record.value.description}` },
      { id: "evidence", title: "原证据", detail: record.value.evidence }, { id: "resolution", title: "处理结果", detail: record.value.resolutionEvidence ?? "尚未办结；责任待原调查认定" });
    if (facts) items.push({ id: "non-collection-facts", title: "本批到达、等待与联系",
      detail: `到达 ${facts.arrivedAt}，开始等待 ${facts.waitingSince}；${labels.contactOutcome[facts.contactOutcome]}，${labels.cargoCondition[facts.cargoCondition]}。登记时货物仍由原承运方保管。` });
  }
  if (record.kind === "incident_draft") items.push({ id: "category", title: categories[record.value.category], detail: `${record.value.occurredAt} · ${record.value.description}` },
    { id: "evidence", title: "待核原材料", detail: record.value.evidence },
    { id: "source", title: "保存时原来源", detail: `合同修订 ${record.value.source.orderRevision}；${record.value.source.waybillRevision === null ? "未关联运单" : `原运单修订 ${record.value.source.waybillRevision}`}` },
    { id: "submission", title: "原确认", detail: record.value.submissionEvidence ?? record.value.withdrawalEvidence ?? "尚未提交；材料不冻结货物或裁定责任。" });
  if (record.kind === "disposition") {
    if (record.value.reverseReturnHandover) items.push({ id: "reverse-handover", title: "实际保管企业交出依据",
      detail: `${record.value.reverseReturnHandover.actual.handedOverBy} · ${record.value.reverseReturnHandover.actual.occurredAt}；${record.value.reverseReturnHandover.actual.evidence}` });
    items.push({ id: "proposal", title: dispositions[record.value.kind], detail: `${record.value.reason}；${record.value.evidence}` });
    if (record.value.withdrawal) items.push({ id: "withdrawal", title: "责任企业已撤回本项未确认提案",
      detail: `${record.value.withdrawal.at}；${record.value.withdrawal.evidence}。原异常继续保留待处理。` });
    if (record.value.supersedes) items.push({ id: "previous-proposal", title: "本项沿原已确认同批方案重新协商",
      detail: `原方案修订 ${record.value.supersedes.revision}；接受本项后才接续旧方案，拒绝本项时保留旧方案。`,
      destination: { routeId: routes.record, params: { kind: "disposition", id: record.value.supersedes.id } } });
    if (record.value.supersededBy) items.push({ id: "successor-proposal", title: "您已确认同批新方案",
      detail: `${record.value.supersededBy.at}；${record.value.supersededBy.evidence}。本项保留原确认，实际办理沿新方案继续。`,
      destination: { routeId: routes.record, params: { kind: "disposition", id: record.value.supersededBy.id } } });
    record.value.lines.forEach((line, index) => { const source = lines?.find(value => value.positionId === line.positionId);
      items.push({ id: `amount-${index}`, title: `处置货物 ${index + 1}：${source?.title ?? "货名待读取"}`, detail: `本次量 ${line.quantity} ${source?.unit ?? "单位待核"}` }); });
    const arrangement = record.value.reverseArrangement;
    if (arrangement) {
      const node = (reference: { id: string; version: number }) => {
        const value = arrangement.nodes.find(node => node.reference.id === reference.id && node.reference.version === reference.version);
        if (!value) throw new ClientError("unavailable"); return `${value.title} · ${value.address}`;
      };
      items.push({ id: "reverse-carrier", title: `逆向承运企业：${arrangement.carrier.legalName}`, detail: "由本合同责任企业自营接回。方案确认不表示货物已实际收回。" },
        { id: "reverse-pickup", title: `接回地点：${node(arrangement.source.pickupNode)}`, detail: `交货人 ${arrangement.pickupSignerName}；${arrangement.pickupAuthorityEvidence}` },
        { id: "reverse-receiver", title: `最终接收人：${arrangement.receiver.name}`, detail: `${node(arrangement.receiver.node)}；${arrangement.receiver.authorityEvidence}` },
        { id: "reverse-fees", title: `退运费用承担：${arrangement.fees.payer === "customer" ? "本合同客户" : "本合同责任企业"}`, detail: arrangement.fees.basis });
      arrangement.segments.forEach((segment, index) => items.push({ id: `reverse-segment-${index}`, title: `${segment.title} · ${node(segment.from)} → ${node(segment.to)}`,
        detail: `起运窗口 ${segment.departureFrom} → ${segment.departureUntil}；到达截止 ${segment.arrivalUntil}。${segment.handlingEvidence}` }));
      arrangement.flows.forEach((flow, index) => items.push({ id: `reverse-flow-${index}`, title: `逆向批次：${flow.title}`,
        detail: `${arrangement.segments.find(segment => segment.id === flow.segmentId)?.title ?? "原运输段待核"}；${flow.cargo.map(line => `${line.quantity} ${line.unit}`).join("、")}；${flow.sources.length
          ? `前序 ${flow.sources.map(source => arrangement.flows.find(flow => flow.id === source.flowId)?.title ?? "原来源待核").join("、")}` : "来自本次原签收接回量"}` }));
    }
    items.push({ id: "decision", title: "您的原决定", detail: record.value.customerDecision ? `${record.value.customerDecision.decision === "accept" ? "同意" : "拒绝"} · ${record.value.customerDecision.evidence}` : "尚未确认" },
      { id: "execution", title: "实际处置", detail: record.value.executionEvidence ?? "尚未实际执行" });
  }
  return items;
}
/** 只链接宿主已登记的办理页；入口来自原签收投影，目标页再核当前权限和版本。 */
export interface ExceptionsClientNavigation {
  evaluationHistory?(input: { kind: "transport"; orderId: string; deliveryId: string }): NonNullable<ClientItem["destination"]>;
  unpacking?(deliveryId: string): NonNullable<ClientItem["destination"]>;
  deliveryReceiptFileDestination?(input: Readonly<{ receiptFileId: FileAssetSummary["id"]; deliveryId: string; enterpriseId: string }>): ClientItem["destination"];
}
export function createExceptionsClientPort(http: OrdersClientRequest, navigation: ExceptionsClientNavigation = {}): ExceptionsClientPort {
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) => {
    current(scope, lifetime); const value = await http.request(path, { method: "get", query }, lifetime); current(scope, lifetime); return value;
  };
  const order = async (id: string, scope: ClientScope, lifetime: ClientLifetime) => {
    const document = CustomerOrderDocument.parse(await read(`/my/transport/records/order/${Id.parse(id)}`, scope, lifetime));
    if (document.kind !== "order" || document.value.id !== id || document.value.tenantId !== scope.principal.tenantId || document.value.customerUserId !== scope.principal.subjectId
      || document.value.kind !== "transport" || document.value.payload.kind !== "transport") throw new ClientError("unavailable"); return document.value;
  };
  const get = async (request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime, kind = ExceptionRecordKind.parse(request.params.kind)) => {
    const id = Id.parse(request.params.id), record = verifyRecord(ExceptionRecordSchema.parse(await read(`/my/transport/exceptions/${kind}/${id}`, scope, lifetime)), scope);
    if (record.kind !== kind || record.value.id !== id) throw new ClientError("unavailable"); return record;
  };
  const deliveryData = async (record: ExceptionRecord, scope: ClientScope, lifetime: ClientLifetime) => {
    const result = DeliveryPreparationSchema.parse(await read(`/my/transport/deliveries/${record.value.id}/preparation`, scope, lifetime));
    verifyRecord({ kind: "delivery", value: result.delivery }, scope);
    if (record.kind !== "delivery" || result.delivery.id !== record.value.id || result.delivery.revision !== record.value.revision) throw new ClientError("unavailable"); return result;
  };
  const dispositionData = async (record: ExceptionRecord, scope: ClientScope, lifetime: ClientLifetime) => {
    const result = DispositionPreparationSchema.parse(await read(`/my/transport/dispositions/${record.value.id}/preparation`, scope, lifetime));
    verifyRecord({ kind: "disposition", value: result.disposition }, scope);
    if (record.kind !== "disposition" || result.disposition.id !== record.value.id || result.disposition.revision !== record.value.revision) throw new ClientError("unavailable"); return result;
  };
  const receiptResult = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const receipt = ExceptionsReceiptSchema.parse(input), action = actions[reference.actionId as ActionId];
    if (!action || action.route !== reference.routeId || reference.coreId !== "multimodal" || receipt.operationId !== reference.operationKey || receipt.tenantId !== scope.principal.tenantId
      || receipt.requesterUserId !== scope.principal.subjectId || receipt.actorEnterpriseId !== null || receipt.action !== action.action
      || (reference.actionId === "submit-transport-claim" ? receipt.incidentId !== reference.targetId : action.orderTarget ? receipt.orderId !== reference.targetId : !receipt.records.some(record => record.id === reference.targetId))) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "本次原办理已记录，请回到签收与异常查看当前结果。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime); const action = actions[reference.actionId as ActionId];
    if (reference.coreId !== "multimodal" || !action || action.route !== reference.routeId) throw new ClientError("denied");
    const lookup = ExceptionsReceiptLookup.parse(await read(`/my/transport/exception-operations/${Id.parse(reference.operationKey)}`, scope, lifetime));
    return lookup.status === "recorded" ? receiptResult(lookup.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare = (actionId: ActionId, build: (request: ClientPageRequest, fields: Readonly<Record<string, string>>, operationId: string) => { path: string; body: unknown }): ClientAction["prepare"] => async (request, fields, scope, lifetime) => {
    current(scope, lifetime); const operationId = crypto.randomUUID(), command = build(request, fields, operationId), body = JSON.parse(JSON.stringify(command.body));
    const reference: ClientOperationReference = Object.freeze({ coreId: "multimodal", routeId: actions[actionId].route, actionId, operationKey: operationId, targetId: Id.parse(request.params.id) });
    let dispatched = false;
    return { reference, execute: async executionLifetime => {
      current(scope, executionLifetime);
      // 同一准备只派发一次；失应答或重复点击只按原号核对，不能重发POST。
      if (dispatched) return readReceipt(reference, scope, executionLifetime);
      dispatched = true;
      try { const result = await http.request(command.path, { method: "post", body, retryAuthentication: false }, executionLifetime); current(scope, executionLifetime); return receiptResult(result, reference, scope); }
      catch (error) { current(scope, executionLifetime); return rejected(error) ? { status: "rejected", reference, message: "当前版本或办理条件已变化，请重新读取原记录后办理。" } : { status: "unknown", reference }; }
    } };
  };
  const home: ClientRoute["load"] = async (request, scope, lifetime) => {
    const offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0)), page = CustomerOrdersPage.parse(await read("/my/transport/records", scope, lifetime, { kind: "order", offset, limit: 20 }));
    const items: ClientItem[] = [];
    for (const record of page.rows) if (record.kind === "order" && record.value.kind === "transport") {
      if (record.value.tenantId !== scope.principal.tenantId || record.value.customerUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
      items.push({ id: record.value.id, title: record.value.internalNumber, detail: record.value.acceptedQuote?.seller.legalName ?? "原销售方快照未提供", destination: { routeId: routes.workspace, params: { id: record.value.id } } });
    }
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: routes.home, params: { offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId: routes.home, params: { offset: String(offset + 20) } } });
    return { title: "我的签收与异常", items, emptyText: "当前没有运输合同。" };
  };
  const workspace: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = Id.parse(request.params.id), kind = request.params.kind ? ExceptionRecordKind.parse(request.params.kind) : undefined,
      offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0)), page = ExceptionsPage.parse(await read("/my/transport/exceptions", scope, lifetime, { orderId: id, kind, offset, limit: 20 }));
    const items: ClientItem[] = [
      { id: "insurance", title: "查看逐段保险覆盖", destination: { routeId: routes.insuranceCoverage, params: { id } } },
      { id: "insurance-register", title: "登记本合同已有保单", destination: { routeId: routes.insuranceDraft, params: { id, scope: "contract" } } },
      { id: "change", title: "申请变更、取消或退回", destination: { routeId: routes.changeDraft, params: { id } } },
      { id: "report", title: "报告本合同运输异常", destination: { routeId: routes.report, params: { id } } },
      { id: "incident-draft", title: "先准备异常材料", destination: { routeId: routes.incidentDraft, params: { id } } },
      { id: "authority", title: "确认本合同收货授权", destination: { routeId: routes.authority, params: { id } } },
      { id: "fulfillment", title: "查看货物数量与未决事项", destination: { routeId: routes.fulfillment, params: { id } } },
      ...Object.entries(kinds).filter(([key]) => key !== "emergency_plan").map(([key, title]) => ({ id: `kind-${key}`, title: `查看${title}`, destination: { routeId: routes.workspace, params: { id, kind: key } } }))
    ];
    for (const record of page.rows) {
      verifyRecord(record, scope); if (record.value.orderId !== id) throw new ClientError("unavailable");
      items.push({ id: record.value.id, title: kinds[record.kind], status: recordState(record), detail: record.value.updatedAt,
        destination: { routeId: routes.record, params: { id: record.value.id, kind: record.kind } } });
    }
    const params = { id, ...(kind ? { kind } : {}) };
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: routes.workspace, params: { ...params, offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId: routes.workspace, params: { ...params, offset: String(offset + 20) } } });
    return { title: "合同签收与异常", items, emptyText: "当前没有签收与异常记录。" };
  };
  const record: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await get(request, scope, lifetime), delivery = value.kind === "delivery" ? await deliveryData(value, scope, lifetime) : undefined,
      disposition = value.kind === "disposition" ? await dispositionData(value, scope, lifetime) : undefined, items = recordItems(value, delivery?.lines ?? disposition?.lines);
    if (value.kind === "change_request" && value.value.agreement?.commissionExecutions?.length) {
      const references = value.value.agreement.commissionExecutions,
        status = TransportChangeCommissionsStatus.parse(await read(`/my/transport/change-requests/${value.value.id}/commissions-status`, scope, lifetime));
      if (status.requestId !== value.value.id || status.orderId !== value.value.orderId || status.projectId !== (value.value.projectId ?? null)
        || status.requestRevision !== value.value.revision || status.rows.length !== references.length
        || new Set(status.rows.map(row => row.commissionId)).size !== references.length) throw new ClientError("unavailable");
      for (const [index, row] of status.rows.entries()) {
        const reference = references.find(original => original.commissionId === row.commissionId);
        if (!reference || row.originalOperationId !== reference.operationId || row.originalResultRevision !== reference.resultRevision
          || row.originalState !== reference.state) throw new ClientError("unavailable");
        if (row.availability === "unavailable" ? row.currentRevision !== null || row.currentState !== null
          : row.currentRevision === null || row.currentState === null || row.currentRevision < row.originalResultRevision)
          throw new ClientError("unavailable");
        items.push({ id: `commission-status-${row.commissionId}`, title: `原委托取消 ${index + 1}`,
          status: row.availability === "unavailable" ? "当前结果待核" : row.currentState === "cancelled" ? "当前已取消"
            : row.currentState === "cancel_pending" ? "待对方确认" : "对方未同意取消",
          detail: `原办理：${row.originalState === "cancel_pending" ? "待对方确认" : "已取消"}。${row.note}` });
      }
    }
    if (value.kind === "incident") items.push({ id: "submit-claim", title: "向本合同责任企业提出索赔", destination: { routeId: routes.claimSubmit, params: { id: value.value.id } } });
    if (value.kind === "incident_draft") {
      if (value.value.state === "draft") items.push(
        { id: "edit-draft", title: "编辑材料并刷新当前来源", destination: { routeId: routes.incidentEdit, params: { id: value.value.id } } },
        { id: "submit-draft", title: "核对材料并确认报告", destination: { routeId: routes.incidentSubmit, params: { id: value.value.id } } },
        { id: "withdraw-draft", title: "撤回未提交材料", destination: { routeId: routes.incidentWithdraw, params: { id: value.value.id } } });
      if (value.value.submittedIncidentId) items.push({ id: "original-incident", title: "查看原已报告异常", destination: { routeId: routes.record, params: { kind: "incident", id: value.value.submittedIncidentId } } });
    }
    if (value.kind === "emergency" && ["pending_confirmation", "disputed"].includes(value.value.state)) items.push({ id: "emergency-decide", title: "核对措施并后补确认或提出争议", destination: { routeId: routes.emergencyDecide, params: { id: value.value.id } } });
    if (value.kind === "claim") {
      if (value.value.direction !== "customer_compensation") throw new ClientError("unavailable");
      const finance = ClaimFinanceStatusSchema.parse(await read(`/my/transport/claims/${value.value.id}/finance`, scope, lifetime));
      if (finance.claimId !== value.value.id || finance.claimRevision !== value.value.revision) throw new ClientError("unavailable");
      items.push({ id: "finance", title: "原赔付费用状态", detail: finance.evidence });
      if (value.value.state === "offered") items.push({ id: "decide-claim", title: "核对本版本金额并决定", destination: { routeId: routes.claimDecide, params: { id: value.value.id } } });
      if (["submitted", "offered"].includes(value.value.state) && value.value.createdBy === scope.principal.subjectId && value.value.requesterEnterpriseId === null)
        items.push({ id: "withdraw-claim", title: "撤回本人尚未确认索赔", destination: { routeId: routes.claimWithdraw, params: { id: value.value.id } } });
    }
    if (value.kind === "policy" && value.value.state === "draft" && value.value.createdBy === scope.principal.subjectId && value.value.sourceEnterpriseId === null)
      items.push({ id: "withdraw-insurance", title: "撤回本人保单草稿", destination: { routeId: routes.insuranceWithdraw, params: { id: value.value.id } } });
    if (value.kind === "change_request" && value.value.createdBy === scope.principal.subjectId && value.value.requesterEnterpriseId === null) {
      if (value.value.state === "draft") items.push({ id: "submit-change", title: "核对影响并提交此申请", destination: { routeId: routes.changeSubmit, params: { id: value.value.id } } });
      if (["draft", "submitted", "reviewing", "agreement_offered"].includes(value.value.state)) items.push({ id: "withdraw-change", title: "撤回此申请", destination: { routeId: routes.changeWithdraw, params: { id: value.value.id } } });
    }
    if (value.kind === "change_request" && value.value.state === "agreement_offered" && value.value.agreement)
      items.push({ id: "decide-change-agreement", title: "核对并决定企业变更方案", destination: { routeId: routes.changeAgreement, params: { id: value.value.id } } });
    if (value.kind === "authority" && value.value.state === "active") items.push({ id: "revoke", title: "撤销本项收货授权", destination: { routeId: routes.revoke, params: { id: value.value.id } } });
    if (value.kind === "disposition" && value.value.kind === "confirmed_return" && value.value.state === "accepted" && value.value.reverseReturnHandover)
      items.push({ id: "reverse-return", title: "核实最终接收人已收回本批货物", destination: { routeId: routes.reverseReturn, params: { id: value.value.id } } });
    if (value.kind === "disposition" && value.value.kind === "origin_return" && value.value.state === "accepted")
      items.push({ id: "origin-return", title: "逐行确认本批已实际收回", destination: { routeId: routes.originReturn, params: { id: value.value.id } } });
    if (value.kind === "disposition" && value.value.state === "proposed") items.push({ id: "decide", title: "核对并决定本项处置", destination: { routeId: routes.decide, params: { id: value.value.id } } });
    if (value.kind === "delivery" && value.value.state === "offered") {
      const preparation = delivery!;
      const release = value.value.release, authorities = release ? preparation.authorities.filter(value => value.id === release.authorityId && value.revision === release.authorityRevision) : preparation.authorities;
      const paymentBlocked = preparation.paymentCheck && preparation.paymentCheck !== "cleared";
      const pickupPending = value.value.customerPickup && !value.value.pickupCheck;
      if (release === null) items.push({ id: "delivery-release-pending", title: "本批待签发放货指令", detail: "货物仍由原方保管，请联系本合同责任企业。" });
      else if (release) items.push({ id: "delivery-release", title: "本批正式放货指令已签发", detail: `${release.issuedAt} · 指令号 ${release.operationId}` });
      if (pickupPending) items.push({ id: "pickup-pending", title: "自提待现场核对人车", detail: "请凭本批指定授权到约定交付地点。人车核对后，实际收货才能确认签收。" });
      if (paymentBlocked) items.push({ id: "delivery-payment-pending", title: "本批待核交付前付款条件", detail: "请联系本合同责任企业核对原收款。" });
      else if (!pickupPending && release !== null) for (const authority of authorities) items.push({ id: `sign-${authority.id}`, title: `以 ${authority.signerName} 的原授权签收本批`,
        detail: `授权有效至 ${authority.validUntil}`, destination: { routeId: routes.confirm, params: { id: value.value.id, authorityId: authority.id } } });
      if (!authorities.length) items.push({ id: "no-authority", title: "当前没有覆盖本批的本人收货授权", detail: "请先核对原合同收货约定；他人签收须由企业登记真实外部原件。" });
    }
    if (value.kind === "delivery" && value.value.state === "confirmed" && value.value.signature && value.value.movementId) {
      const batch = value.value;
      if (navigation.evaluationHistory && batch.actual.some(line => /[1-9]/u.test(line.delivered))) {
        items.push({ id: "evaluate-delivery", title: "评价本次交付或查看原评价",
          destination: navigation.evaluationHistory({ kind: "transport", orderId: batch.orderId, deliveryId: batch.id }) });
      }
      if (navigation.unpacking && !batch.projectId && batch.wholeBoxTransfer?.boxes.length
        && batch.signature?.method === "customer_platform" && batch.signature.signerUserId === scope.principal.subjectId) {
        items.push({ id: "unpack-delivery", title: "办理签收后开箱", destination: navigation.unpacking(batch.id) });
      }
    }
    if (value.kind === "delivery" && ["proxy_pending_verify", "proxy_disputed"].includes(value.value.state) && value.value.proxy) {
      if (value.value.proxy.recordedBy !== scope.principal.subjectId) items.push({ id: "verify-proxy", title: "核对纸签并确认或提出争议", destination: { routeId: routes.proxyVerify, params: { id: value.value.id } } });
      else items.push({ id: "proxy-no-self-review", title: "原录入人不能自行核验纸签", detail: "请由获权货主或原上游异体核验，原量仍待核。" });
    }
    items.push({ id: "back", title: "返回本合同签收与异常", destination: { routeId: routes.workspace, params: { id: value.value.orderId } } });
    return { title: kinds[value.kind], items, emptyText: "暂无原记录。" };
  };
  const fulfillment: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = Id.parse(request.params.id), data = FulfillmentStatusSchema.parse(await read("/my/transport/fulfillment", scope, lifetime, { orderId: id }));
    if (data.orderId !== id) throw new ClientError("unavailable");
    const contractStatus = (contract: Pick<typeof data, "projectReleaseStatus" | "fulfillmentComplete" | "deliveryTerminationStatus">) => contract.projectReleaseStatus === "cleared" ? "原合同已解除，运输事项已核清"
      : contract.projectReleaseStatus === "pending_transport" ? "原合同已解除，仍有运输事项待处理"
      : contract.deliveryTerminationStatus === "transport_cleared" ? "本批未履行交付已终止，运输事项已核清"
      : contract.deliveryTerminationStatus ? "本批未履行交付已终止，其他运输事项待处理"
      : contract.fulfillmentComplete ? "本合同货物履约已核齐" : "本合同仍有未完事项";
    return { title: "本合同货物数量与未决事项", description: `${contractStatus(data)}。项目最终交付、账款、票据分别核收。`,
      items: [...(data.project ? [{ id: "project", title: data.project.fulfillmentComplete ? "项目货物履约已核齐" : "项目货物仍有未完事项", detail: "以下项目首接与最终交付各计算一次，逐合同承运量不相加为项目货量。" },
        ...data.project.balances.map((line, index) => ({ id: `project-${line.lineId}`, title: `项目货物 ${index + 1} · ${line.unit}`,
          detail: `项目 ${line.contracted}；首接 ${line.received}；未接 ${line.unreceived}；净交付 ${line.delivered}；运单保管 ${line.inCustody}；在库 ${line.atNodes}；退回 ${line.returned}；确认损失 ${line.lost}。` })),
        ...data.project.contracts.map(contract => ({ id: `contract-${contract.orderId}`, title: contract.number, detail: contractStatus(contract),
          destination: { routeId: routes.fulfillment, params: { id: contract.orderId } } }))] : []),
        ...((data.pendingUncollectedReturnDispositionIds?.length ?? 0) > 0 ? [{ id: "uncollected-return-contract", title: "末段未交付货物已退回，合同处置待核",
          detail: "实际退回已记录；原合同的履约与费用仍待按原手续处理。" }] : []),
        ...((data.pendingOriginReturnDispositionIds?.length ?? 0) > 0 ? [{ id: "origin-return-contract", title: "起点货物已退回，合同处置待核",
          detail: "原实收与退回记录已保留；解除、减量、费用及退款仍须按原合同办理。" }] : []),
        { id: "pending", title: "本合同当前待办", detail: `待签收 ${data.pendingDeliveryIds.length} 批，异常 ${data.openIncidentIds.length} 项，待处置 ${data.pendingDispositionIds.length} 项，待定变更 ${data.pendingChangeRequestIds.length} 项。` },
        ...data.balances.map((line, index) => ({ id: line.lineId, title: `货物 ${index + 1} · ${line.unit}`, detail: `合同 ${line.contracted}；${data.projectId ? "尚未本合同实收" : "尚未首接"} ${line.unreceived}；${line.handedOver !== undefined ? `后继实收 ${line.handedOver}；` : ""}净交付 ${line.delivered}；运单保管 ${line.inCustody}；在库 ${line.atNodes}；退回 ${line.returned}；确认损失 ${line.lost}。${line.terminatedDelivery === undefined ? "" : `已终止交付 ${line.terminatedDelivery}；有效交付量 ${line.requiredDelivery}。`}` }))], emptyText: "没有可核的货物数量。" };
  };
  const orderForm = (authority: boolean): ClientRoute["load"] => async (request, scope, lifetime) => {
    const value = await order(request.params.id, scope, lifetime), cargo = value.payload.kind === "transport" ? value.payload.cargo.filter(line => value.allocations.some(allocation => allocation.lineId === line.lineId)) : [];
    const effective = effectiveOrderAllocations(value), customerPickup = authority && value.acceptedQuote?.terms.deliveryMethod === "customer_pickup";
    const items: ClientItem[] = [{ id: "contract", title: value.internalNumber, detail: value.acceptedQuote?.seller.legalName ?? "原销售方快照未提供" }, ...cargo.map((line, index) => ({ id: line.lineId,
      title: `货物 ${index + 1}：${line.title}`, detail: `原签约 ${value.allocations.find(allocation => allocation.lineId === line.lineId)!.quantity}；当前有效义务 ${effective.find(allocation => allocation.lineId === line.lineId)!.quantity} ${line.unit}` }))];
    if (value.payload.kind === "transport") items.push({ id: "receiver", title: "合同约定收货人", detail: value.payload.destination.contactName });
    if (customerPickup) items.push({ id: "pickup", title: "本合同约定客户自提", detail: "请填写指定提货人姓名、证件类型、证件末四位及提货车辆号牌。不要填写完整证件号码。" });
    return { title: authority ? "确认收货授权" : "报告运输异常", items, emptyText: "没有运输货物。",
      actionBasis: JSON.stringify(ExceptionClientBasis.parse({ id: value.id, orderId: value.id, revision: value.revision, state: value.state, kind: "order", customerUserId: value.customerUserId, lineIds: cargo.map(line => line.lineId), ...(customerPickup ? { customerPickup: true } : {}) })) };
  };
  const recordForm = (kind: "authority" | "disposition" | "change_request" | "policy" | "claim" | "emergency", state?: string): ClientRoute["load"] => async (request, scope, lifetime) => {
    const value = await get(request, scope, lifetime, kind); if (state && value.value.state !== state) throw new ClientError("unavailable");
    if (kind === "emergency" && !["pending_confirmation", "disputed"].includes(value.value.state)) throw new ClientError("unavailable");
    const details = value.kind === "disposition" ? await dispositionData(value, scope, lifetime) : undefined;
    return { title: kind === "emergency" ? "核对应急措施并后补确认" : kind === "authority" ? "撤销收货授权" : kind === "change_request" ? "核对原变更申请与影响" : kind === "policy" ? "撤回未核验保单登记" : kind === "claim" ? "核对本合同索赔方案" : "确认数量处置", items: recordItems(value, details?.lines), emptyText: "没有可办理记录。", actionBasis: recordBasis(value) };
  };
  const confirm: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = Id.parse(request.params.id), authorityId = Id.parse(request.params.authorityId), data = DeliveryPreparationSchema.parse(await read(`/my/transport/deliveries/${id}/preparation`, scope, lifetime));
    verifyRecord({ kind: "delivery", value: data.delivery }, scope); const authority = data.authorities.find(value => value.id === authorityId);
    if (data.delivery.id !== id || data.delivery.state !== "offered" || !authority || authority.signerUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
    if (data.delivery.release === null || (data.delivery.release && (data.delivery.release.authorityId !== authority.id || data.delivery.release.authorityRevision !== authority.revision))) throw new ClientError("unavailable");
    if (data.delivery.customerPickup && !data.delivery.pickupCheck) throw new ClientError("unavailable");
    if (data.paymentCheck && data.paymentCheck !== "cleared") throw new ClientError("unavailable");
    const wholeBoxTransfer = data.delivery.wholeBoxTransfer;
    return { title: wholeBoxTransfer ? "确认本批未开箱实收" : "逐行确认本批实际签收", description: wholeBoxTransfer
      ? "只有实际收到完整原箱后才确认。请独立填写每只箱所见封志和外观；货物按原清单量签收，箱内不填逐件实测。有异议先联系责任企业登记。"
      : "填写本批每一行的真实实收、拒收和差异；实收＋拒收＋短少须等于本批量。",
      items: [{ id: "signer", title: `本人签收：${authority.signerName}`, detail: authority.authorityEvidence },
        ...(wholeBoxTransfer?.boxes ?? []).map((box, index) => ({ id: `box-${box.container.id}`, title: `整箱 ${index + 1}：${box.sent.registry} ${box.sent.identifier}（${box.containerType}）`,
          detail: `原交出封志：${box.sent.seal ?? "无"}；${box.positionIds.length} 条箱内原清单` })), ...data.lines.map((line, index) => ({ id: line.positionId,
        title: `货物 ${index + 1}：${line.title}`, detail: `本批 ${line.quantity} ${line.unit}` }))], emptyText: "没有本批货物。",
      actionBasis: JSON.stringify(ExceptionClientBasis.parse({ id, orderId: data.delivery.orderId, revision: data.delivery.revision, state: data.delivery.state, kind: "delivery",
        authorityId, authorityRevision: authority.revision, lines: data.lines, ...(wholeBoxTransfer ? { wholeBoxTransfer } : {}) })) };
  };
  const originReturn: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await get(request, scope, lifetime, "disposition");
    if (value.kind !== "disposition" || value.value.kind !== "origin_return" || value.value.state !== "accepted") throw new ClientError("unavailable");
    const details = await dispositionData(value, scope, lifetime);
    return { title: "确认起点退还实际收回", description: "仅在已经实际取回本批货物后确认；数量有差异请先联系企业重新确认方案。合同解除与退款单独办理。",
      items: details.lines.map((line, index) => ({ id: line.positionId, title: `货物 ${index + 1}：${line.title}`, detail: `本批拟退还 ${line.quantity} ${line.unit}` })),
      emptyText: "没有本批可退还货物。", actionBasis: JSON.stringify(ExceptionClientBasis.parse({ id: value.value.id, orderId: value.value.orderId,
        revision: value.value.revision, kind: "disposition", state: "accepted", lines: details.lines, originReturn: true })) };
  };
  const reverseReturn: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await get(request, scope, lifetime, "disposition");
    if (value.kind !== "disposition" || value.value.kind !== "confirmed_return" || value.value.state !== "accepted" || !value.value.reverseReturnHandover)
      throw new ClientError("unavailable");
    const details = ReverseReturnCustomerPreparation.parse(await read("/my/transport/dispositions/" + value.value.id + "/reverse-return-preparation", scope, lifetime));
    if (details.id !== value.value.id || details.orderId !== value.value.orderId || details.revision !== value.value.revision || !details.handover) throw new ClientError("unavailable");
    return { title: "核实逆向货物实际收回", description: "核对指定接收人已实际收回本批货物后确认；有差异先联系责任企业处理，费用与退款分别核定。",
      items: [{ id: "receiver", title: "指定接收人：" + details.receiver, detail: details.authorityEvidence }, ...recordItems(value, details.lines)], emptyText: "没有本批可确认货物。", actionBasis: JSON.stringify(ExceptionClientBasis.parse({
        id: value.value.id, orderId: value.value.orderId, revision: value.value.revision, kind: "disposition", state: "accepted", lines: details.lines, reverseReturn: true })) };
  };
  const proxyVerify: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = Id.parse(request.params.id), preview = DeliveryProxyVerificationPreview.parse(await read(`/my/transport/deliveries/${id}/proxy-verification`, scope, lifetime));
    verifyRecord({ kind: "delivery", value: preview.delivery }, scope);
    if (preview.delivery.id !== id || preview.source.orderId !== preview.delivery.orderId || !preview.delivery.proxy
      || !["proxy_pending_verify", "proxy_disputed"].includes(preview.delivery.state)) throw new ClientError("unavailable");
    let destination: ClientItem["destination"];
    if (preview.document.status === "available" && preview.delivery.proxy.receiptFileId && navigation.deliveryReceiptFileDestination) {
      const target = Object.freeze({ receiptFileId: preview.delivery.proxy.receiptFileId, deliveryId: preview.delivery.id,
        enterpriseId: preview.delivery.proxy.recordedEnterpriseId });
      if (preview.document.tenantId !== scope.principal.tenantId || preview.document.orderId !== preview.delivery.orderId
        || preview.document.deliveryId !== target.deliveryId || preview.document.proof?.fileId !== target.receiptFileId) throw new ClientError("unavailable");
      current(scope, lifetime); destination = navigation.deliveryReceiptFileDestination(target); current(scope, lifetime);
      verifyRecord({ kind: "delivery", value: preview.delivery }, scope);
      if (destination && (destination.routeId !== "multimodal.attachment-file" || !destination.params
        || destination.params.attachmentScene !== "delivery_receipt" || destination.params.attachmentTargetId !== target.deliveryId
        || destination.params.enterpriseId !== target.enterpriseId || destination.params.fileId !== target.receiptFileId
        || Object.keys(destination.params).length !== 4)) throw new ClientError("unavailable");
    }
    return { title: "核验原纸质回单", description: "核对原件、签署人、时间和逐行数量；确认通过才登记净交付，有争议则要求原录入人补证。",
      items: [...recordItems({ kind: "delivery", value: preview.delivery }, preview.lines), { id: "proxy-document", title: preview.document.status === "available" ? "原纸签文件证明可用" : "原纸签文件尚未核实", detail: preview.document.evidence },
        ...(destination ? [{ id: "proxy-original", title: "查看原件", detail: "打开原纸签文件后，请核对签署人、时间和逐行数量；文件证明可用不代表已阅或已确认签收。", destination }] : []),
        ...preview.authorities.map((authority, index) => ({ id: `authority-${authority.id}`,
        title: `授权 ${index + 1}：${authority.signerName}`, detail: `原有效期 ${authority.validFrom} → ${authority.validUntil}；${authority.authorityEvidence}` })),
        ...(!preview.authorities.length ? [{ id: "authority-missing", title: "缺少覆盖纸签的收货授权", detail: "可提出争议并要求补证，暂不能确认计入交付。" }] : [])],
      emptyText: "没有可核验的原纸签。", actionBasis: JSON.stringify(ExceptionClientBasis.parse({ id, orderId: preview.delivery.orderId, revision: preview.delivery.revision,
        kind: "delivery", state: preview.delivery.state, proxyPreviewHash: preview.previewHash, proxyAuthorities: preview.authorities.map(({ id, revision }) => ({ id, revision })) })) };
  };
  const proxyDecision = (decision: "verify" | "dispute") => prepare(decision === "verify" ? "verify-transport-delivery-proxy" : "dispute-transport-delivery-proxy", (request, fields, operationId) => {
    const basis = exceptionClientBasis(request, "delivery");
    if (!["proxy_pending_verify", "proxy_disputed"].includes(basis.state) || !basis.proxyPreviewHash) throw new ClientError("unavailable");
    const authority = decision === "verify" ? basis.proxyAuthorities?.[z.number().int().min(1).parse(Number(fields.authorityNumber)) - 1] : null;
    if (decision === "verify" && !authority) throw new Error("请选择页面列出的原授权序号");
    return { path: `/my/transport/deliveries/${basis.id}/proxy-verification/decide`, body: VerifyDeliveryProxy.parse({ operationId, expectedRevision: basis.revision,
      decision, previewHash: basis.proxyPreviewHash, authorityId: authority?.id ?? null, expectedAuthorityRevision: authority?.revision ?? null, evidence: fields.evidence }) };
  });
  const decide = (decision: "accept" | "reject") => prepare(decision === "accept" ? "accept-transport-disposition" : "reject-transport-disposition", (request, fields, operationId) => {
    const basis = exceptionClientBasis(request, "disposition", "proposed");
    return { path: `/my/transport/dispositions/${basis.id}/decide`, body: DecideDisposition.parse({ operationId, expectedRevision: basis.revision, decision, evidence: fields.evidence }) };
  });
  const incidentDraftForm = (mode: "new" | "edit" | "submit" | "withdraw"): ClientRoute["load"] => async (request, scope, lifetime) => {
    const record = mode !== "new" ? await get(request, scope, lifetime, "incident_draft") : undefined;
    if (record && (record.kind !== "incident_draft" || record.value.state !== "draft")) throw new ClientError("unavailable");
    const draft = record?.kind === "incident_draft" ? record.value : undefined;
    const original = draft ? undefined : await order(request.params.id, scope, lifetime), orderId = draft?.orderId ?? original!.id;
    const source = mode === "edit" || mode === "new" ? IncidentDraftSource.parse(await read("/my/transport/incident-drafts/source", scope, lifetime,
      { orderId, ...(draft?.waybillId ? { waybillId: draft.waybillId } : {}) })) : undefined;
    if (source && (source.orderId !== orderId || source.waybillId !== (draft?.waybillId ?? null)
      || original && source.orderRevision !== original.revision)) throw new ClientError("unavailable");
    const preview = mode === "submit" ? IncidentDraftPreview.parse(await read(`/my/transport/incident-drafts/${draft!.id}/preview`, scope, lifetime)) : undefined;
    if (preview && (preview.draft.id !== draft!.id || preview.draft.revision !== draft!.revision)) throw new ClientError("unavailable");
    if (preview) verifyRecord({ kind: "incident_draft", value: preview.draft }, scope);
    return { title: mode === "submit" ? "核对并确认报告异常" : mode === "withdraw" ? "撤回异常准备材料" : "异常准备材料",
      description: mode === "edit" ? "下方展示原内容；不修改的字段留空。保存会重新核对当前合同和运单版本。" : "准备材料仅本人可读；正式确认后才报告异常，责任仍待核定。",
      items: record ? recordItems(record) : [{ id: orderId, title: original!.internalNumber, detail: original!.acceptedQuote?.seller.legalName ?? "原销售方快照未提供" }],
      emptyText: "没有原材料。", actionBasis: JSON.stringify(ExceptionClientBasis.parse({ id: draft?.id ?? orderId, orderId,
        revision: draft?.revision ?? original!.revision, state: draft?.state ?? original!.state, kind: draft ? "incident_draft" : "order",
        ...(draft ? { incidentDraft: draft } : {}), ...(source ? { incidentSource: source } : {}), ...(preview ? { incidentPreviewHash: preview.previewHash } : {}) })) };
  };
  const incidentSave = (edit: boolean) => prepare(edit ? "edit-transport-incident-draft" : "save-transport-incident-draft", (request, fields, operationId) => {
    const basis = exceptionClientBasis(request, edit ? "incident_draft" : "order", edit ? "draft" : undefined), source = basis.incidentSource, previous = basis.incidentDraft;
    if (!source || edit && (!previous || previous.id !== basis.id)) throw new ClientError("unavailable");
    const category = fields.category?.trim() ? Object.entries(categories).find(([key, label]) => key === fields.category || label === fields.category)?.[0] : previous?.category;
    return { path: "/my/transport/incident-drafts", body: SaveIncidentDraft.parse({ operationId, ...(edit ? { id: basis.id } : {}),
      expectedRevision: edit ? basis.revision : 0, orderId: basis.orderId, waybillId: source.waybillId, expectedOrderRevision: source.orderRevision,
      expectedWaybillRevision: source.waybillRevision, category, occurredAt: fields.occurredAt?.trim() ? exceptionClientTime(fields.occurredAt) : previous?.occurredAt,
      description: fields.description?.trim() ? fields.description : previous?.description, evidence: fields.evidence?.trim() ? fields.evidence : previous?.evidence }) };
  });
  return { home, workspace, record, fulfillment, originReturn, reverseReturn,
    prepareReverseReturn: prepare("confirm-reverse-return", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "disposition", "accepted");
      if (!basis.reverseReturn) throw new ClientError("unavailable");
      return { path: `/my/transport/dispositions/${basis.id}/confirm-reverse-return`, body: ConfirmReverseReturn.parse({ operationId, expectedRevision: basis.revision,
        occurredAt: exceptionClientTime(fields.occurredAt), receivedBy: fields.receivedBy, identityEvidence: fields.identityEvidence, evidence: fields.evidence,
        lines: clientOriginReturnLines(basis, fields) }) };
    }),
    prepareOriginReturn: prepare("confirm-origin-return", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "disposition", "accepted");
      if (!basis.originReturn) throw new ClientError("unavailable");
      return { path: `/my/transport/dispositions/${basis.id}/confirm-origin-return`, body: ConfirmOriginReturn.parse({ operationId, expectedRevision: basis.revision,
        occurredAt: exceptionClientTime(fields.occurredAt), receivedBy: fields.receivedBy, identityEvidence: fields.identityEvidence, evidence: fields.evidence,
        lines: clientOriginReturnLines(basis, fields) }) };
    }), report: orderForm(false), authority: orderForm(true), revoke: recordForm("authority", "active"), confirm, decide: recordForm("disposition", "proposed"), readReceipt,
    proxyVerify, prepareProxyVerify: proxyDecision("verify"), prepareProxyDispute: proxyDecision("dispute"),
    incidentDraft: incidentDraftForm("new"), incidentEdit: incidentDraftForm("edit"), incidentSubmit: incidentDraftForm("submit"), incidentWithdraw: incidentDraftForm("withdraw"),
    prepareIncidentSave: incidentSave(false), prepareIncidentEdit: incidentSave(true),
    prepareIncidentSubmit: prepare("submit-transport-incident-draft", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "incident_draft", "draft");
      return { path: `/my/transport/incident-drafts/${basis.id}/submit`, body: SubmitIncidentDraft.parse({ operationId, expectedRevision: basis.revision,
        previewHash: basis.incidentPreviewHash, evidence: fields.evidence }) };
    }),
    prepareIncidentWithdraw: prepare("withdraw-transport-incident-draft", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "incident_draft", "draft");
      return { path: `/my/transport/incident-drafts/${basis.id}/withdraw`, body: ExceptionAction.parse({ operationId, expectedRevision: basis.revision, evidence: fields.evidence }) };
    }),
    emergencyDecide: recordForm("emergency"),
    prepareEmergencyConfirm: prepare("confirm-transport-emergency", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "emergency"); if (!["pending_confirmation", "disputed"].includes(basis.state)) throw new ClientError("unavailable");
      return { path: `/my/transport/emergencies/${basis.id}/decide`, body: DecideEmergency.parse({ operationId, expectedRevision: basis.revision, decision: "confirm", evidence: fields.evidence }) };
    }),
    prepareEmergencyDispute: prepare("dispute-transport-emergency", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "emergency"); if (!["pending_confirmation", "disputed"].includes(basis.state)) throw new ClientError("unavailable");
      return { path: `/my/transport/emergencies/${basis.id}/decide`, body: DecideEmergency.parse({ operationId, expectedRevision: basis.revision, decision: "dispute", evidence: fields.evidence }) };
    }),
    claimSubmit: async (request, scope, lifetime) => {
      const value = await get(request, scope, lifetime, "incident"), data = ClaimPreparationSchema.parse(await read(`/my/transport/incidents/${value.value.id}/claim-preparation`, scope, lifetime));
      if (data.incidentId !== value.value.id || data.incidentRevision !== value.value.revision || data.orderId !== value.value.orderId) throw new ClientError("unavailable");
      return { title: "向本合同责任企业提出索赔", description: "按原异常和实际受损货物申请，责任待调查；申请金额不表示企业已确认赔付。", items: [
        ...recordItems(value), ...data.cargo.map((line, index) => ({ id: line.lineId, title: `货物 ${index + 1}：${line.title}`, detail: `${line.quantity} ${line.unit}` })),
        ...data.policies.map((policy, index) => ({ id: policy.id, title: `保单 ${index + 1}：${policy.policyNumber}`, detail: `修订 ${policy.revision}` }))], emptyText: "尚无原异常资料。",
        actionBasis: JSON.stringify(ExceptionClientBasis.parse({ id: value.value.id, orderId: value.value.orderId, revision: value.value.revision, state: value.value.state, kind: "incident", claimPreparation: data })) };
    },
    claimDecide: recordForm("claim", "offered"), claimWithdraw: recordForm("claim"),
    prepareClaimSubmit: prepare("submit-transport-claim", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "incident"), data = basis.claimPreparation;
      if (!data) throw new ClientError("unavailable");
      const cargo = fields.cargoLines.trim().split(/\r?\n/).filter(Boolean).map(row => { const cells = row.split(/[|｜]/).map(value => value.trim());
        if (cells.length !== 2) throw new Error("索赔货物每行按序号｜数量填写");
        const ids = selectedAuthorityLines(cells[0], data.cargo.map(line => line.lineId)); if (ids.length !== 1) throw new Error("每行只能选一个原货物序号");
        const line = data.cargo.find(value => value.lineId === ids[0])!; return { lineId: line.lineId, unit: line.unit, quantity: cells[1] };
      });
      const policy = fields.policyNumber ? data.policies[Number(fields.policyNumber) - 1] : null;
      if (fields.policyNumber && (!/^[1-9]\d*$/.test(fields.policyNumber) || !policy)) throw new Error("请选择本页实际保单序号或留空");
      return { path: "/my/transport/claims", body: SubmitTransportClaim.parse({ operationId, incidentId: basis.id, expectedIncidentRevision: basis.revision, cargo,
        requestedAmount: fields.requestedAmount, currency: "CNY", reason: fields.reason, evidence: fields.evidence, originEvidence: fields.originEvidence,
        deadlineAt: fields.deadlineAt ? exceptionClientTime(fields.deadlineAt) : null, deadlineEvidence: fields.deadlineEvidence, policy: policy ? { id: policy.id, revision: policy.revision } : null }) };
    }),
    prepareClaimAccept: prepare("accept-transport-claim", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "claim", "offered");
      return { path: `/my/transport/claims/${basis.id}/decide`, body: DecideTransportClaim.parse({ operationId, expectedRevision: basis.revision, decision: "accept", evidence: fields.evidence }) }; }),
    prepareClaimReject: prepare("reject-transport-claim", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "claim", "offered");
      return { path: `/my/transport/claims/${basis.id}/decide`, body: DecideTransportClaim.parse({ operationId, expectedRevision: basis.revision, decision: "reject", evidence: fields.evidence }) }; }),
    prepareClaimWithdraw: prepare("withdraw-transport-claim", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "claim");
      return { path: `/my/transport/claims/${basis.id}/withdraw`, body: ExceptionAction.parse({ operationId, expectedRevision: basis.revision, evidence: fields.evidence }) }; }),
    insuranceWithdraw: recordForm("policy", "draft"),
    insuranceDraft: async (request, scope, lifetime) => {
      const id = Id.parse(request.params.id), insuranceScope = z.enum(["contract", "project"]).parse(request.params.scope ?? "contract"), original = await order(id, scope, lifetime),
        data = InsuranceOptionsSchema.parse(await read("/my/transport/insurance/options", scope, lifetime, { orderId: id, scope: insuranceScope }));
      if (data.orderId !== id || data.orderRevision !== original.revision) throw new ClientError("unavailable");
      return { title: "登记已有保单", description: "按真实原件填写；保存后由责任企业核验，保险人接口未连接。项目保单须明确同意共享覆盖摘要。",
        items: [...data.plans.flatMap((plan, index) => [{ id: plan.id, title: `计划 ${index + 1}：版本 ${plan.version}`, detail: `修订 ${plan.revision}` },
          ...plan.segments.map((segment, number) => ({ id: `${plan.id}-${segment.id}`, title: `计划 ${index + 1} 的段 ${number + 1}：${segment.title}`, detail: `${segment.departureFrom} → ${segment.arrivalUntil}` }))]),
          ...data.cargo.map((line, index) => ({ id: line.lineId, title: `货物 ${index + 1}：${line.title}`, detail: `${line.quantity} ${line.unit}` })),
          ...(insuranceScope === "contract" && data.scopes.includes("project") ? [{ id: "project", title: "改为登记全项目统一保单", destination: { routeId: routes.insuranceDraft, params: { id, scope: "project" } } }] : [])],
        emptyText: "尚无已确认计划。", actionBasis: JSON.stringify(ExceptionClientBasis.parse({ id, orderId: id, revision: original.revision, state: original.state, kind: "order", insurance: data, insuranceScope })) };
    },
    insuranceCoverage: async (request, scope, lifetime) => {
      const id = Id.parse(request.params.id), data = InsuranceCoverageSchema.parse(await read("/my/transport/insurance/coverage", scope, lifetime, { orderId: id }));
      if (data.orderId !== id) throw new ClientError("unavailable");
      const labels = { documented_scope: "原件已核覆盖范围", pending_verification: "待核验原件", uncovered: "未覆盖" };
      return { title: "逐段保险覆盖", items: [...data.segments.flatMap(segment => segment.cargo.map(line => ({ id: `${segment.segmentId}-${line.lineId}`,
        title: `${segment.title} · ${line.title}`, status: labels[line.status], detail: `${line.quantity} ${line.unit}；${line.policies.map(value => `${value.insurer} ${value.policyNumber}；免赔：${value.deductible}；除外：${value.exclusions}`).join("；") || "尚无相符保单"}` }))),
        ...data.warnings.map((detail, index) => ({ id: `warning-${index}`, title: "覆盖说明", detail })),
        { id: "back", title: "返回合同签收与异常", destination: { routeId: routes.workspace, params: { id } } }], emptyText: "尚无可核对运输段。" };
    },
    prepareInsuranceSave: prepare("save-transport-insurance", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "order"), data = basis.insurance, insuranceScope = basis.insuranceScope;
      if (!data || !insuranceScope || !/^[1-9]\d*$/.test(fields.planNumber)) throw new ClientError("unavailable");
      const plan = data.plans[Number(fields.planNumber) - 1]; if (!plan) throw new Error("请选择本页实际计划序号");
      if (insuranceScope === "project" && fields.shareCoverage !== "同意") throw new Error("项目统一保单须明确同意向各合同方共享最小覆盖摘要");
      const cargo = fields.cargoLines.trim().split(/\r?\n/).filter(Boolean).map(row => {
        const cells = row.split(/[|｜]/).map(value => value.trim()); if (cells.length !== 2) throw new Error("覆盖货物每行按序号｜数量填写");
        const ids = selectedAuthorityLines(cells[0], data.cargo.map(line => line.lineId)); if (ids.length !== 1) throw new Error("每行只填一个货物序号");
        const line = data.cargo.find(value => value.lineId === ids[0])!; return { lineId: line.lineId, unit: line.unit, quantity: cells[1] };
      });
      return { path: "/my/transport/insurance", body: SaveInsurancePolicy.parse({ operationId, expectedRevision: 0, orderId: basis.id, expectedOrderRevision: basis.revision,
        scope: insuranceScope, shareCoverageWithProject: insuranceScope === "project", planId: plan.id, expectedPlanRevision: plan.revision,
        segmentIds: selectedAuthorityLines(fields.segmentNumbers, plan.segments.map(value => value.id)), cargo,
        policyNumber: fields.policyNumber, insuranceType: fields.insuranceType, insurer: { legalName: fields.insurer, identityEvidence: fields.insurerEvidence },
        policyholder: { legalName: fields.policyholder, identityEvidence: fields.policyholderEvidence }, insured: { legalName: fields.insured, identityEvidence: fields.insuredEvidence },
        currency: "CNY", insuredValue: fields.insuredValue, validFrom: exceptionClientTime(fields.validFrom), validUntil: exceptionClientTime(fields.validUntil), issuedAt: exceptionClientTime(fields.issuedAt),
        deductible: fields.deductible, exclusions: fields.exclusions, claimInstructions: fields.claimInstructions, policyEvidence: fields.policyEvidence }) };
    }),
    prepareInsuranceWithdraw: prepare("withdraw-transport-insurance", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "policy", "draft");
      return { path: `/my/transport/insurance/${basis.id}/withdraw`, body: ExceptionAction.parse({ operationId, expectedRevision: basis.revision, evidence: fields.evidence }) }; }),
    changeDraft: async (request, scope, lifetime) => ({ ...await orderForm(false)(request, scope, lifetime), title: "准备原合同变更申请", description: "保存后先核对原货物与计划影响，再单独提交。" }),
    changeSubmit: recordForm("change_request", "draft"), changeWithdraw: recordForm("change_request"),
    changeAgreement: recordForm("change_request", "agreement_offered"),
    prepareChangeAgreementAccept: prepare("accept-transport-change-agreement", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "change_request", "agreement_offered"); if (!basis.agreementHash) throw new ClientError("unavailable");
      return { path: `/my/transport/change-requests/${basis.id}/agreement-decision`, body: DecideTransportChangeAgreement.parse({ operationId,
        expectedRevision: basis.revision, expectedPreviewHash: basis.agreementHash, decision: "accept", evidence: fields.evidence }) };
    }),
    prepareChangeAgreementReject: prepare("reject-transport-change-agreement", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "change_request", "agreement_offered"); if (!basis.agreementHash) throw new ClientError("unavailable");
      return { path: `/my/transport/change-requests/${basis.id}/agreement-decision`, body: DecideTransportChangeAgreement.parse({ operationId,
        expectedRevision: basis.revision, expectedPreviewHash: basis.agreementHash, decision: "reject", evidence: fields.evidence }) };
    }),
    prepareChangeSave: prepare("save-transport-change", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "order"), lineIds = selectedAuthorityLines(fields.lineNumbers, basis.lineIds ?? []),
        kind = Object.entries(TRANSPORT_CHANGE_LABELS).find(([key, label]) => key === fields.kind || label === fields.kind)?.[0];
      const requestedCargo = kind === "cargo" ? (fields.cargoChanges ?? "").trim().split(/\r?\n/).filter(Boolean).map(row => {
        const columns = row.split(/[|｜]/).map(value => value.trim()); if (columns.length !== 3) throw new Error("货物变更每行按序号、拟改合同量、具体内容填写");
        const selected = selectedAuthorityLines(columns[0], basis.lineIds ?? []); if (selected.length !== 1) throw new Error("每行货物变更只能对应一个原货物序号");
        return { lineId: selected[0], quantity: columns[1], description: columns[2] };
      }) : [];
      return { path: "/my/transport/change-requests", body: SaveTransportChange.parse({ operationId, expectedRevision: 0, orderId: basis.id, expectedOrderRevision: basis.revision,
        proposal: { kind, lineIds, waybillId: null, targetNode: null, proposedCarrierEnterpriseId: null, requestedArrivalAt: fields.requestedArrivalAt ? exceptionClientTime(fields.requestedArrivalAt) : null,
          requestedCargo, description: fields.description, evidence: fields.evidence } }) };
    }),
    prepareChangeSubmit: prepare("submit-transport-change", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "change_request", "draft");
      return { path: `/my/transport/change-requests/${basis.id}/submit`, body: SubmitTransportChange.parse({ operationId, expectedRevision: basis.revision, expectedBasisHash: basis.impactHash, evidence: fields.evidence }) }; }),
    prepareChangeRefresh: prepare("refresh-transport-change", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "change_request", "draft");
      return { path: `/my/transport/change-requests/${basis.id}/refresh`, body: ExceptionAction.parse({ operationId, expectedRevision: basis.revision, evidence: fields.evidence }) }; }),
    prepareChangeWithdraw: prepare("withdraw-transport-change", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "change_request");
      return { path: `/my/transport/change-requests/${basis.id}/withdraw`, body: ExceptionAction.parse({ operationId, expectedRevision: basis.revision, evidence: fields.evidence }) }; }),
    prepareReport: prepare("report-transport-incident", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "order"), category = Object.entries(categories).find(([key, label]) => key === fields.category || label === fields.category)?.[0];
      return { path: "/my/transport/incidents", body: ReportIncident.parse({ operationId, orderId: basis.id, waybillId: null, category, occurredAt: exceptionClientTime(fields.occurredAt), description: fields.description, evidence: fields.evidence }) };
    }),
    prepareAuthority: prepare("grant-receipt-authority", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "order"), self = fields.signerMode === "本人", external = fields.signerMode === "线下";
      if (!self && !external || !basis.lineIds || !basis.customerUserId) throw new Error("请选择本人或线下收货入口，并核对原合同货物");
      const type = fields.pickupCredentialType?.trim(), suffix = fields.pickupCredentialSuffix?.trim(), plate = fields.pickupVehiclePlate?.trim();
      if (basis.customerPickup ? !type || !suffix || !plate : type || suffix || plate)
        throw new Error(basis.customerPickup ? "客户自提须填写证件类型、末四位及提货车辆" : "仅客户自提需要填写提货人车资料");
      const pickup = basis.customerPickup ? PickupIdentification.parse({ credentialType: Object.entries(PICKUP_CREDENTIAL_LABELS).find(([key, label]) => key === type || label === type)?.[0], credentialSuffix: suffix, vehiclePlate: plate }) : undefined;
      return { path: "/my/transport/receipt-authorities", body: GrantReceiptAuthority.parse({ operationId, orderId: basis.id, expectedOrderRevision: basis.revision,
        signerName: fields.signerName, signerUserId: self ? basis.customerUserId : null, lineIds: selectedAuthorityLines(fields.lineNumbers, basis.lineIds),
        validFrom: exceptionClientTime(fields.validFrom), validUntil: exceptionClientTime(fields.validUntil), basis: fields.basis === "合同收货人" ? "contract_receiver" : fields.basis === "客户代签" ? "customer_delegation" : fields.basis,
        authorityEvidence: fields.authorityEvidence, customerSignedBy: fields.customerSignedBy, customerSignedAt: exceptionClientTime(fields.customerSignedAt), identityEvidence: fields.identityEvidence, ...(pickup ? { pickup } : {}) }) };
    }),
    prepareRevoke: prepare("revoke-receipt-authority", (request, fields, operationId) => { const basis = exceptionClientBasis(request, "authority", "active");
      return { path: `/my/transport/receipt-authorities/${basis.id}/revoke`, body: ExceptionAction.parse({ operationId, expectedRevision: basis.revision, evidence: fields.evidence }) }; }),
    prepareConfirm: prepare("confirm-transport-delivery", (request, fields, operationId) => {
      const basis = exceptionClientBasis(request, "delivery", "offered"); if (basis.authorityId !== request.params.authorityId) throw new ClientError("unavailable");
      return { path: `/my/transport/deliveries/${basis.id}/confirm-receipt`, body: ConfirmDelivery.parse({ operationId, expectedRevision: basis.revision,
        authorityId: basis.authorityId, expectedAuthorityRevision: basis.authorityRevision, signedAt: exceptionClientTime(fields.signedAt), signatureEvidence: fields.signatureEvidence,
        identityEvidence: fields.identityEvidence, evidence: fields.evidence, ...(basis.wholeBoxTransfer ? clientSealedDelivery(basis, fields) : { lines: clientActualLines(basis, fields) }) }) };
    }), prepareAccept: decide("accept"), prepareReject: decide("reject") };
}
