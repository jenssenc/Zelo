/** 签收与异常沿公共页面、原HTTP及唯一操作恢复；合同方与实际办理企业分别核对。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { DELIVERY_NON_COLLECTION_LABELS, ExceptionsReceiptLookup, ExceptionsReceiptSchema, type ExceptionRecord, type DeliveryPreparation } from "../../src/exceptions/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, useTransportNavigation } from "../transport-resources/shared";
import { columnRole, RowAction, ShortCode } from "../list-ui";
import { transportUnit } from "../waybills/shared";
import type { FulfillmentStatus } from "../../src/exceptions/contracts";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { reversePlanProposalViewItems } from "../../src/exceptions/reverse-plan-proposal-view";
import type { ReversePlanChangeImpact, ReversePlanChangeProposal } from "../../src/exceptions/reverse-plan-change-contracts";
import { transportChangeLabel } from "../../src/exceptions/change-contracts";
import { EMERGENCY_MEASURES, EMERGENCY_SCENARIOS } from "../../src/exceptions/emergency-contracts";
import { ReverseArrangementFacts } from "./reverse-arrangement";
export { at, destination, options, permit, unitLabels, useTransportNavigation as useExceptionsNavigation } from "../transport-resources/shared";
export { dateField, noteField, quantityField, textField, ReferenceSelect } from "../transport-resources/fields";
/** 既有履约的录入由企业经办处理，确认只供管理员和业务岗。查看与原收据恢复独立。 */
export function useExceptionAccess(enterpriseId: string, permitted: (key: string) => boolean) {
  const work = useEnterpriseWorkAccess(enterpriseId, "orders");
  return (key: string) => permitted(key) && (key === "exceptions:confirm" ? work.allowed : key === "exceptions:manage" ? work.canPlan : true);
}

/** 只消费本合同已授权的未决原件；项目承接与客户交付不用一个合计。 */
export function ContractFulfillmentItems({ enterpriseId, status, locked }: { enterpriseId: string; status: FulfillmentStatus; locked: boolean }) {
  const { navigate, can } = useTransportNavigation();
  const groups = [
    ["delivery", "待签收", "收货人 / 单证岗", status.pendingDeliveryIds],
    ["incident", "异常未结", "履约经办", status.openIncidentIds],
    ["disposition", "货物处置", "合同企业 / 货主", status.pendingDispositionIds],
    ["disposition", "首接退回待处置", "合同企业 / 货主", status.pendingOriginReturnDispositionIds ?? []],
    ["disposition", "末段退回待处置", "合同企业 / 货主", status.pendingUncollectedReturnDispositionIds ?? []],
    ["change_request", "合同变更", "合同业务岗", status.pendingChangeRequestIds],
    ["claim", "理赔未结", "理赔经办", status.pendingClaimIds],
    ["emergency", "应急处置", "履约负责人", status.pendingEmergencyIds]
  ] as const;
  const pending = groups.flatMap(([kind, label, role, ids]) => ids.map(recordId => ({ kind, label, role, recordId })));
  return <>
    <Table rowKey="lineId" dataSource={status.balances} pagination={false} columns={[
      { title: "货物行", key: "line", ...columnRole.code(125), render: (_, row) => <ShortCode value={row.lineId} /> },
      { title: "单位", key: "unit", ...columnRole.compact(65), render: (_, row) => transportUnit(row.unit) },
      { title: "合同量", dataIndex: "contracted" }, { title: "本方实收", dataIndex: "received" },
      ...(status.deliveryTerminationStatus ? [
        { title: "终止交付量", dataIndex: "terminatedDelivery" }, { title: "终止后应交量", dataIndex: "requiredDelivery" }
      ] : []),
      { title: status.projectId ? "未承接" : "未首接", dataIndex: "unreceived" },
      ...(status.projectId ? [{ title: "已交下段", dataIndex: "handedOver" }] : []),
      { title: "运单保管", dataIndex: "inCustody" }, { title: "在库", dataIndex: "atNodes" },
      { title: "净交付", dataIndex: "delivered" }, { title: "已退回", dataIndex: "returned" }, { title: "确认损失", dataIndex: "lost" }
    ]} />
    {!!pending.length && <Table rowKey={row => row.label + row.recordId} dataSource={pending} pagination={{ pageSize: 8 }} columns={[
      { title: "影响履约的事项", dataIndex: "label", ...columnRole.primary(180) },
      { title: "原记录", key: "ref", ...columnRole.code(148), render: (_, row) => <ShortCode value={row.recordId} /> },
      { title: "涉及岗位", dataIndex: "role", ...columnRole.text(190) },
      { title: "操作", key: "open", ...columnRole.actions(100), render: (_, row) => can("exceptions:read") &&
        <RowAction disabled={locked} onClick={() => navigate("exceptions-detail", { enterpriseId, kind: row.kind, recordId: row.recordId })}>查看原件</RowAction> }
    ]} />}
  </>;
}
export const exceptionReceiptPath = (enterpriseId: string, operationId: string) =>
  `/enterprises/${encodeURIComponent(enterpriseId)}/transport-exceptions/operations/${encodeURIComponent(operationId)}/receipt`;
export const exceptionKinds = { authority: "收货授权", delivery: "分批签收", incident: "异常事项", incident_draft: "本人异常草稿", disposition: "数量处置", change_request: "变更申请", policy: "保单原件", claim: "赔付与追偿", emergency_plan: "应急预案", emergency: "紧急保全" };
export const exceptionStates: Record<string, string> = { active: "有效", revoked: "已撤销", offered: "待签收", confirmed: "已签收", cancelled: "已撤回",
  proxy_pending_verify: "代录待核", proxy_disputed: "纸签有争议，待补证",
  agreement_offered: "变更方案待货主确认", agreement_accepted: "方案已确认，待原合同实施",
  open: "待处理", resolved: "已办结", proposed: "待客户确认", accepted: "客户已同意，待实际处置", rejected: "已拒绝", executed: "已实际处置", superseded: "已由客户确认新方案接续", draft: "草稿", submitted: "已提交待处理", reviewing: "正在核定", withdrawn: "已撤回", documented: "保单原件已核验" };
export const incidentKinds = { refusal: "拒收", shortage: "短少", damage: "破损", delay: "延误", loss: "损失待核", return: "退回", other: "其他" };
export const dispositionKinds = { release: "解除原异常冻结", confirmed_loss: "确认灭失", reverse_delivery: "已交付货物实际重收", confirmed_return: "逆向运输实际退回", origin_return: "起点未发货物交还货主", reverse_uncollected: "未交付货物原站卸货退运" };
export function exceptionState(record: ExceptionRecord) {
  if (record.kind === "delivery" && record.value.state === "offered" && record.value.release === null) return "待签发放货指令";
  return record.kind === "claim" && record.value.state === "confirmed" ? "方案已双方确认" : record.kind === "claim" && record.value.state === "offered" ? "金额方案待对方确认"
    : record.kind === "incident" && record.value.state === "open" && record.value.supervision
      ? record.value.supervision.handler ? "主管跟进中" : "待主管接续"
    : record.kind === "delivery" && record.value.state === "cancelled" && record.value.nonCollectionIncidentId ? "未提货，原待签已结束"
    : record.kind === "emergency" ? ({ pending_confirmation: "待客户后补确认", confirmed: "客户已确认，待核结", disputed: "客户有争议，待核实", closed: "保全已核结" }[record.value.state])
    : record.kind === "emergency_plan" ? ({ draft: "预案草稿", active: "预案已启用", retired: "预案已停用" }[record.value.state])
    : record.kind === "policy" && record.value.state === "cancelled" ? "已登记撤保生效" : exceptionStates[record.value.state];
}
export function useExceptionOperation(target: string, enterpriseId: string, orderTarget = false) {
  return useMultimodalOriginalOperation({ module: "exceptions", receipt: ExceptionsReceiptSchema.parse, lookup: ExceptionsReceiptLookup.parse,
    identity: receipt => ({ id: orderTarget ? receipt.orderId : receipt.records.find(value => value.id === target)?.id ?? receipt.records[0].id,
      tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
    recovery: { lookup: (request, operationId) => request(exceptionReceiptPath(enterpriseId, operationId)) } }, target, enterpriseId);
}
export function ExceptionsFeedback({ operation, error }: { operation: ReturnType<typeof useExceptionOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="办理结果已记录" description={`原操作 ${operation.receipt.operationId} 已保存。`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核对" description={`请保留原操作号 ${operation.operationId}，核清前不能重新提交。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次办理未保存" description={transportOperationFailure(operation.failure || error)} />}</>;
}
export function ReversePlanProposalFacts({ proposal, impact }: { proposal: ReversePlanChangeProposal; impact?: ReversePlanChangeImpact }) {
  return <ListSection title="本版本完整逆向安排"><RecordFacts items={reversePlanProposalViewItems(proposal, impact).map(item => ({
    key: item.id, label: item.title, value: item.detail, wide: true
  }))} /></ListSection>;
}
export function ExceptionFacts({ record, lines }: { record: ExceptionRecord; lines?: DeliveryPreparation["lines"] }) {
  const value = record.value;
  return <RecordDetailStack><ListSection title="原业务事实"><RecordFacts items={[
    { key: "type", label: "类型", value: exceptionKinds[record.kind] }, { key: "state", label: "状态", value: exceptionState(record) },
    { key: "id", label: "原记录", value: value.id }, { key: "revision", label: "修订", value: value.revision }, { key: "updated", label: "更新时间", value: at(value.updatedAt) }
  ]} /></ListSection>
    {record.kind === "incident_draft" && <ListSection title="待核异常材料"><RecordFacts items={[
      { key: "category", label: "类型", value: incidentKinds[record.value.category] }, { key: "occurred", label: "报告发生时间", value: at(record.value.occurredAt) },
      { key: "description", label: "待核情况", value: record.value.description, wide: true }, { key: "evidence", label: "材料依据", value: record.value.evidence, wide: true },
      { key: "order", label: "原合同修订", value: record.value.source.orderRevision }, { key: "waybill", label: "原运单修订", value: record.value.source.waybillRevision ?? "未指定运单" },
      { key: "submission", label: "提交依据", value: record.value.submissionEvidence ?? "尚未提交" }, { key: "withdrawal", label: "撤回依据", value: record.value.withdrawalEvidence ?? "无" }
    ]} /></ListSection>}
    {record.kind === "emergency_plan" && <ListSection title="原应急预案"><RecordFacts items={[
      { key: "title", label: "预案", value: record.value.title }, { key: "scenarios", label: "场景", value: record.value.scenarios.map(value => EMERGENCY_SCENARIOS[value]).join("、") },
      { key: "period", label: "适用期间", value: `${at(record.value.validFrom)} → ${at(record.value.validUntil)}` },
      { key: "responsible", label: "负责人员", value: record.value.responsibleName }, { key: "triggers", label: "触发依据", value: record.value.triggers, wide: true },
      { key: "measures", label: "预定措施", value: record.value.measures, wide: true }, { key: "escalation", label: "联络上报", value: record.value.escalation, wide: true },
      { key: "customer", label: "客户告知", value: record.value.customerNotice, wide: true }, { key: "evidence", label: "来源", value: record.value.evidence, wide: true }
    ]} /></ListSection>}
    {record.kind === "emergency" && <ListSection title="实际保全及后补确认"><RecordFacts items={[
      { key: "scenario", label: "场景", value: EMERGENCY_SCENARIOS[record.value.scenario] }, { key: "responsible", label: "负责人员", value: record.value.responsibleName },
      { key: "reason", label: "紧急事由", value: record.value.reason, wide: true }, { key: "plan", label: "所据预案", value: record.value.planSnapshot?.title ?? "临场措施，依据见紧急事由" },
      { key: "next", label: "下一安排", value: record.value.nextArrangement, wide: true }, { key: "due", label: "后补确认期限", value: at(record.value.confirmationDueAt) },
      { key: "dueBasis", label: "期限依据", value: record.value.confirmationDeadlineEvidence, wide: true },
      { key: "decision", label: "客户后补确认", value: record.value.decision ? `${record.value.decision.decision === "confirm" ? "确认" : "有争议"} · ${at(record.value.decision.signedAt)} · ${record.value.decision.evidence}` : "尚未确认", wide: true },
      { key: "close", label: "实际完成依据", value: record.value.closeEvidence ?? "尚未核结", wide: true }, { key: "dispatch", label: "救援接口", value: "未连接" }
    ]} /><Table rowKey="lineId" dataSource={record.value.cargoSnapshot} pagination={false} columns={[
      { title: "实际保全货物", dataIndex: "title" }, { title: "范围数量", dataIndex: "quantity" }, { title: "单位", dataIndex: "unit" }
    ]} /><Table rowKey={(_, index) => String(index)} dataSource={record.value.measures} pagination={false} columns={[
      { title: "措施", key: "kind", render: (_, value) => EMERGENCY_MEASURES[value.kind] }, { title: "实际情况", dataIndex: "description" },
      { title: "处置人", dataIndex: "performedBy" }, { title: "实际时间", key: "at", render: (_, value) => at(value.occurredAt) }, { title: "依据", dataIndex: "evidence" }
    ]} /></ListSection>}
    {record.kind === "claim" && <ListSection title="原索赔、责任与金额确认"><RecordFacts items={[
      { key: "direction", label: "事项", value: record.value.direction === "customer_compensation" ? "对客户赔付" : "向原供应商追偿" },
      { key: "responsible", label: "合同责任企业", value: record.value.responsible.legalName }, { key: "party", label: "实际对方", value: record.value.counterparty.legalName },
      { key: "request", label: "申请金额", value: `${record.value.requestedAmount} ${record.value.currency}` },
      { key: "reason", label: "申请理由", value: record.value.reason, wide: true }, { key: "evidence", label: "原材料", value: record.value.evidence, wide: true },
      { key: "deadline", label: "登记时限", value: record.value.deadlineAt ? at(record.value.deadlineAt) : "未核定" }, { key: "deadlineEvidence", label: "时限依据", value: record.value.deadlineEvidence, wide: true },
      { key: "offer", label: "本版本方案金额", value: record.value.offer ? `${record.value.offer.amount} ${record.value.offer.currency}` : "尚未提出" },
      { key: "liability", label: "责任依据", value: record.value.offer?.liabilityEvidence ?? "待核定，不自动裁决", wide: true },
      { key: "handover", label: "交接依据", value: record.value.offer?.handoverEvidence ?? "尚未核定", wide: true },
      { key: "decision", label: "对方确认", value: record.value.decision ? `${record.value.decision.decision === "accept" ? "同意" : "拒绝"} · ${at(record.value.decision.signedAt)} · ${record.value.decision.evidence}` : "未确认", wide: true },
      { key: "closure", label: "终止依据", value: record.value.closeEvidence ?? "尚未终止", wide: true }
    ]} /></ListSection>}
    {record.kind === "policy" && <ListSection title="保险原件及覆盖范围"><RecordFacts items={[
      { key: "number", label: "保单号", value: record.value.policyNumber }, { key: "insurer", label: "保险人", value: record.value.insurer.legalName },
      { key: "holder", label: "投保人", value: record.value.policyholder.legalName }, { key: "insured", label: "被保险人", value: record.value.insured.legalName },
      { key: "type", label: "险种", value: record.value.insuranceType }, { key: "value", label: "保险价值", value: `${record.value.insuredValue} ${record.value.currency}` },
      { key: "period", label: "保险期间", value: `${at(record.value.validFrom)} → ${at(record.value.validUntil)}`, wide: true },
      { key: "scope", label: "覆盖段", value: record.value.plan.segments.map(value => value.title).join("、"), wide: true },
      { key: "deductible", label: "免赔", value: record.value.deductible, wide: true }, { key: "exclusions", label: "除外", value: record.value.exclusions, wide: true },
      { key: "claims", label: "理赔资料与时效", value: record.value.claimInstructions, wide: true }, { key: "evidence", label: "原件", value: record.value.policyEvidence, wide: true },
      { key: "verified", label: "核验来源", value: record.value.verification?.evidence ?? "未核验，不表示承保成功", wide: true },
      { key: "cancel", label: "撤保原件", value: record.value.cancellation ? `${at(record.value.cancellation.effectiveAt)} · ${record.value.cancellation.evidence}` : "未登记撤保" },
      { key: "connection", label: "保险人接口", value: "未连接" }
    ]} /><Table rowKey="lineId" dataSource={record.value.cargo} pagination={false} columns={[
      { title: "原货物行", dataIndex: "lineId" }, { title: "数量", dataIndex: "quantity" }, { title: "单位", dataIndex: "unit" }
    ]} /></ListSection>}
    {record.kind === "change_request" && <ListSection title="原变更申请与影响"><RecordFacts items={[
      { key: "kind", label: "申请类型", value: transportChangeLabel(record.value.proposal.kind) },
      { key: "description", label: "申请内容", value: record.value.proposal.description, wide: true },
      { key: "evidence", label: "来源依据", value: record.value.proposal.evidence, wide: true },
      { key: "impact", label: "影响观察时间", value: at(record.value.impact.evaluatedAt) },
      { key: "commitments", label: "原在用承诺", value: record.value.impact.activeCommitments },
      { key: "cost", label: "改约与取消费用", value: "原费用观察未接，不能按零或全额退款处理" },
      { key: "response", label: "企业处理", value: record.value.response?.evidence ?? "尚未受理", wide: true }
    ]} />{record.value.impact.supplier && <Table rowKey="lineId" dataSource={record.value.impact.supplier.cargo} pagination={false} columns={[
      { title: "本方运单货物", dataIndex: "title" }, { title: "本运单量", dataIndex: "quantity" }, { title: "单位", dataIndex: "unit" }
    ]} />}<Table rowKey="lineId" dataSource={record.value.impact.cargo} pagination={false} columns={[
      { title: "货物", dataIndex: "title" }, { title: "单位", dataIndex: "unit" }, { title: "合同量", dataIndex: "contracted" },
      { title: "尚未本方实收", dataIndex: "unreceived" }, { title: "净交付", dataIndex: "delivered" }, { title: "在库", dataIndex: "atNodes" }, { title: "运单保管", dataIndex: "inCustody" }
    ]} />{record.value.impact.warnings.map((message, index) => <Alert key={index} type="info" title={message} />)}</ListSection>}
    {record.kind === "change_request" && record.value.proposal.reversePlan && <ReversePlanProposalFacts proposal={record.value.proposal.reversePlan}
      impact={record.value.agreement?.impact.reversePlan ?? record.value.impact.reversePlan} />}
    {record.kind === "change_request" && record.value.impact.uncollectedReturn && <ListSection title="本批货物已实际退回">
      <RecordFacts items={[{ key: "received", label: "货主核实实收时间", value: at(record.value.impact.uncollectedReturn.receivedAt) },
        { key: "pending", label: "合同", value: record.value.agreement?.contractExecution?.returnedDelivery
          ? "本批交付义务已终止；已发生运输与费用保留" : "本批交付义务待另行实施；已发生运输与费用保留" }]} />
      <Table rowKey="lineId" dataSource={record.value.impact.uncollectedReturn.cargo.map(line => ({ ...line,
        title: record.value.impact.cargo.find(item => item.lineId === line.lineId)?.title ?? "原合同货物" }))} pagination={false} columns={[
        { title: "货物", dataIndex: "title" }, { title: "原实退量", dataIndex: "quantity" }, { title: "单位", dataIndex: "unit" }
      ]} />
    </ListSection>}
    {record.kind === "authority" && <ListSection title="收货授权"><RecordFacts items={[
      { key: "signer", label: "收货人", value: record.value.signerName }, { key: "period", label: "有效期", value: `${at(record.value.validFrom)} → ${at(record.value.validUntil)}` },
      { key: "basis", label: "依据", value: record.value.basis === "contract_receiver" ? "合同约定收货人" : "客户代签授权" },
      { key: "method", label: "来源", value: record.value.method === "customer_platform" ? "原客户平台确认" : "客户书面原件代录" },
      ...(record.value.pickup ? [{ key: "pickup-vehicle", label: "指定提货车辆", value: record.value.pickup.vehiclePlate }] : []),
      { key: "authority", label: "授权原件", value: record.value.authorityEvidence, wide: true }, { key: "sign", label: "客户签署", value: `${record.value.customerSignedBy} · ${at(record.value.customerSignedAt)}` },
      { key: "revoke", label: "撤销依据", value: record.value.revokeEvidence ?? "未撤销", wide: true }
    ]} /></ListSection>}
    {record.kind === "change_request" && record.value.agreement && <ListSection title="本版本变更方案"><RecordFacts items={[
      { key: "offered", label: "企业提出时间", value: at(record.value.agreement.offeredAt) },
      { key: "cost", label: "费用依据", value: record.value.agreement.costBasis, wide: true },
      { key: "next", label: "后续实施安排", value: record.value.agreement.implementationBasis, wide: true },
      ...(record.value.agreement.noExternalCommitmentsEvidence ? [{ key: "external", label: "外部订约核查依据", value: record.value.agreement.noExternalCommitmentsEvidence, wide: true }] : []),
      { key: "decision", label: "货主原决定", value: record.value.agreement.customerDecision?.evidence ?? "待货主决定，无应答不视为同意", wide: true },
      { key: "execution", label: "原合同实施", value: record.value.agreement.contractExecution
        ? record.value.agreement.contractExecution.returnedDelivery ? `原合同修订 ${record.value.agreement.contractExecution.orderRevision} 已终止本批未履行交付；实际运输、实退和费用依据保留`
          : `已形成原合同修订 ${record.value.agreement.contractExecution.orderRevision} 的未履行量调整；运输、实物、费用及资金仍分别办理`
        : "本次方案确认不改合同、数量、资源或费用；原合同调整尚未形成", wide: true },
      ...(record.value.agreement.contractExecution?.releasedShare ? [{ key: "released", label: "原项目重订份额", value: "已随本次解除形成；重询价引用该原份额，货物不重新首接，共同计划须逐方确认后继。", wide: true }] : []),
      { key: "commissions", label: "原委托取消办理", value: record.value.agreement.commissionExecutions?.length
        ? `已记录 ${record.value.agreement.commissionExecutions.length} 份原取消办理；其中待对方确认的结果不表示取消已生效，当前状态另沿原委托核对`
        : "尚无本方案的原委托取消结果", wide: true }
    ]} />{record.value.agreement.obligations.length > 0 && <Table rowKey="lineId" dataSource={record.value.agreement.obligations} pagination={false} columns={[
      { title: "货物", dataIndex: "title" }, { title: "单位", dataIndex: "unit" }, { title: "原合同量", dataIndex: "currentContracted" },
      { title: "已实收", dataIndex: "alreadyReceived" }, { title: "拟变更后约定", dataIndex: "remainingContracted" }
    ]} />}</ListSection>}
    {record.kind === "delivery" && <><ListSection title="原交付批次"><RecordFacts items={[
      { key: "at", label: "本批准备时间", value: at(record.value.occurredAt) }, { key: "evidence", label: "交付准备依据", value: record.value.evidence, wide: true },
      { key: "release", label: "放货指令", value: record.value.release ? `${at(record.value.release.issuedAt)} · ${record.value.release.operationId}`
        : record.value.release === null ? "待合同责任企业签发" : "原历史无独立放货记录", wide: true },
      ...(record.value.customerPickup ? [{ key: "pickup", label: "自提现场核验", value: record.value.pickupCheck
        ? `${at(record.value.pickupCheck.checkedAt)} · ${record.value.pickupCheck.vehiclePlate} · 原办理 ${record.value.pickupCheck.operationId}` : "未核对到场提货人及车辆", wide: true }] : []),
      { key: "sign", label: "签收人", value: record.value.signature?.signerName ?? "待获权收货人确认" },
      { key: "signed", label: "签收时间", value: record.value.signature ? at(record.value.signature.signedAt) : "未签收" },
      { key: "method", label: "签收来源", value: record.value.signature?.method === "customer_platform" ? "原本人平台签收" : record.value.signature ? "真实外部签署代录" : "尚无签署" },
      { key: "proof", label: "签收凭据", value: record.value.signature?.signatureEvidence ?? "尚无签署", wide: true }
    ]} /></ListSection>{record.value.proxy && <ListSection title="纸签代录及核验"><RecordFacts items={[
      { key: "proxySigner", label: "纸签实际收货人", value: record.value.proxy.signedBy }, { key: "proxyAt", label: "纸签时间", value: at(record.value.proxy.signedAt) },
      { key: "proxyReason", label: "代录事由", value: record.value.proxy.reason, wide: true }, { key: "proxyProof", label: "纸签来源说明", value: record.value.proxy.signatureEvidence, wide: true },
      { key: "proxyFile", label: "纸签原文件", value: record.value.proxy.receiptFileId ?? "原历史无明确文件引用，文件不可用", wide: true },
      { key: "proxyIdentity", label: "签署身份依据", value: record.value.proxy.identityEvidence, wide: true }, { key: "proxyAuthority", label: "原授权依据", value: record.value.proxy.authorityEvidence, wide: true },
      { key: "proxyRecorder", label: "原录入人", value: record.value.proxy.recordedBy },
      { key: "proxyVerification", label: "异体核验", value: record.value.proxy.verification ? `${record.value.proxy.verification.decision === "verify" ? "核验通过" : "有争议，原录入人须补证"} · ${record.value.proxy.verification.evidence}` : "待货主或真实上游核验；尚未计入交付", wide: true }
    ]} /></ListSection>}
    <ListSection title={record.value.state === "proxy_pending_verify" || record.value.state === "proxy_disputed" ? "代录数量，尚未计入交付" : "逐行签收结果"}><Table rowKey="positionId" dataSource={record.value.lines} pagination={false} columns={[
      { title: "货物", key: "title", render: (_, line) => lines?.find(value => value.positionId === line.positionId)?.title ?? "货名待读取" },
      { title: "单位", key: "unit", render: (_, line) => lines?.find(value => value.positionId === line.positionId)?.unit ?? "口径待读取" }, { title: "本批量", dataIndex: "quantity" },
      ...(["delivered", "refused", "shortage", "damagedDelivered"] as const).map((key, index) => ({ title: ["实收", "拒收", "短少", "实收中破损"][index], key,
        render: (_: unknown, line: { positionId: string }) => (record.value.actual.length ? record.value.actual : record.value.proxy?.lines ?? []).find(actual => actual.positionId === line.positionId)?.[key] ?? "未确认" }))
    ]} /></ListSection></>}
    {record.kind === "incident" && <ListSection title="异常与调查"><RecordFacts items={[
      { key: "category", label: "异常", value: record.value.nonCollection ? DELIVERY_NON_COLLECTION_LABELS.reason[record.value.nonCollection.reason] : incidentKinds[record.value.category] },
      { key: "at", label: "实际发生", value: at(record.value.occurredAt) },
      ...(record.value.nonCollection ? [
        { key: "held-batch", label: "原待签批次", value: `${record.value.deliveryId} · 修订 ${record.value.nonCollection.offerRevision}` },
        { key: "arrival-wait", label: "实际到达与等待", value: `到达 ${at(record.value.nonCollection.arrivedAt)}，开始等待 ${at(record.value.nonCollection.waitingSince)}` },
        { key: "contact", label: "联系结果", value: DELIVERY_NON_COLLECTION_LABELS.contactOutcome[record.value.nonCollection.contactOutcome] },
        { key: "condition", label: "现场货况", value: DELIVERY_NON_COLLECTION_LABELS.cargoCondition[record.value.nonCollection.cargoCondition] }
      ] : []),
      ...(record.value.supervision ? [
        { key: "supervision-source", label: "转办时待答复的原方案", value: record.value.supervision.request.proposalId + " · 修订 " + record.value.supervision.request.proposalRevision },
        { key: "supervision-owner", label: "主管经办", value: record.value.supervision.handler?.userId ?? "待本企业获权管理员接手" },
        { key: "supervision-next", label: "约定跟进时间", value: at(record.value.supervision.handler?.nextFollowUpAt ?? record.value.supervision.request.nextFollowUpAt) },
        { key: "supervision-next-action", label: "下一步", value: record.value.state === "resolved" ? "已按原异常办理" : record.value.supervision.handler
          ? "核对货主答复后，按原方案办理实际处置" : "由本企业获权管理员接手，原保管继续", wide: true },
        { key: "supervision-recent", label: "最近跟进凭据", value: at((record.value.supervision.handler ?? record.value.supervision.request).recordedAt)
          + " · " + (record.value.supervision.handler ?? record.value.supervision.request).evidence, wide: true }
      ] : []),
      { key: "description", label: "情况", value: record.value.description, wide: true }, { key: "evidence", label: "证据", value: record.value.evidence, wide: true },
      { key: "liability", label: "责任认定", value: "待依原调查认定" }, { key: "resolution", label: "办结依据", value: record.value.resolutionEvidence ?? "尚未办结", wide: true }
    ]} /></ListSection>}
    {record.kind === "disposition" && <ListSection title="客户确认与实际处置"><RecordFacts items={[
      { key: "kind", label: "方案", value: dispositionKinds[record.value.kind] }, { key: "reason", label: "理由", value: record.value.reason, wide: true },
      { key: "evidence", label: "方案依据", value: record.value.evidence, wide: true },
      { key: "decision", label: "客户决定", value: record.value.customerDecision ? `${record.value.customerDecision.decision === "accept" ? "同意" : "拒绝"} · ${at(record.value.customerDecision.decidedAt)} · ${record.value.customerDecision.evidence}`
        : record.value.state === "withdrawn" ? "原未确认提案已撤回" : "尚待客户确认", wide: true },
      ...(record.value.withdrawal ? [{ key: "withdrawal", label: "撤回依据", value: `${at(record.value.withdrawal.at)} · ${record.value.withdrawal.evidence}`, wide: true }] : []),
      ...(record.value.supersedes ? [{ key: "previous", label: "接续前方案", value: `${record.value.supersedes.id} · 修订 ${record.value.supersedes.revision}；须由客户接受本项后接续`, wide: true }] : []),
      ...(record.value.supersededBy ? [{ key: "successor", label: "客户确认的新方案", value: `${record.value.supersededBy.id} · 修订 ${record.value.supersededBy.revision} · ${at(record.value.supersededBy.at)} · ${record.value.supersededBy.evidence}`, wide: true }] : []),
      ...(record.value.state === "accepted" && !record.value.customerDecision?.operationId ? [{ key: "decision-source", label: "原确认核对", value: "原确认缺少操作关联；重新协商前须先核原结果", wide: true }] : []),
      { key: "execution", label: "实际处置", value: record.value.executionEvidence ?? "尚未执行", wide: true }, { key: "time", label: "实际时间", value: record.value.occurredAt ? at(record.value.occurredAt) : "未登记" }
    ]} /><Table rowKey="positionId" dataSource={record.value.lines} pagination={false} columns={[
      { title: "货物", key: "title", render: (_, line) => lines?.find(value => value.positionId === line.positionId)?.title ?? "货名待读取" },
      { title: "单位", key: "unit", render: (_, line) => lines?.find(value => value.positionId === line.positionId)?.unit ?? "口径待读取" }, { title: "本次处置量", dataIndex: "quantity" }
    ]} /></ListSection>}
    {record.kind === "disposition" && record.value.reverseArrangement && <ReverseArrangementFacts arrangement={record.value.reverseArrangement} />}
  </RecordDetailStack>;
}
