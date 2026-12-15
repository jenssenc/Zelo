/** 原账详情及财务结单读取；退款、收入、款项和票据状态分别显示，不合并为单个已完成标记。 */
import { columnRole, RowAction, RowActions, ShortCode } from "../list-ui";
import { latestChargePriceReview } from "./charge-source";
import { ContractFulfillmentItems, exceptionStates } from "../exceptions/shared";
import { documentTypes, transportUnit, waybillStates } from "../waybills/shared";
import type { Closeout } from "../../src/settlements/contracts";
import { FulfillmentStatusSchema } from "../../src/exceptions/contracts";
import { CloseoutAdditionalFeeReview, CloseoutContractFeeReview, CloseoutLines, CloseoutSettlementReview } from "./closeout-review";
import { additionalChargeFromChargeAction } from "./additional-charge-bases";
import { useFinanceObserver } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { BusinessReference, ChargeDetailSchema, CloseoutViewSchema, MovementDetailSchema, ReconciliationDraftView, RefundSchema, SettlementExportSchema, StatementSchema } from "../../src/settlements/contracts";
import { actionDestination, settlementForms, type SettlementFormKind } from "./form-definition";
import { enterpriseOperationFailure } from "../operations";
import { prepaidCarryoverListAction, prepaidSurplusAction } from "./prepaid-balances";
import { statementDisputeAction } from "./statement-disputes";
import { statementReplacementAction } from "./statement-replacement";
import { statementPaymentAction } from "./statement-payment";
import { SettlementMovementFundingPanel } from "./movement-funding";
import { SettlementChargeBasis } from "./charge-basis";
import { refundChangeApprovalAction } from "./refund-change-approvals";
import { refundFollowupAction } from "./refund-followups";
import { invoiceBasisAction } from "../invoices/charge-flow";
import { invoicePayableRegistrationAction } from "../invoices/payable-registration";
import { revenueStageApprovalAction } from "./revenue-stage-approvals";
import { at, destination, directionLabels, options, permit, settlementPath, SettlementStatus, useSettlementNavigation } from "./shared";
type Detail = { kind: "charges"; data: z.infer<typeof ChargeDetailSchema> } | { kind: "movements"; data: z.infer<typeof MovementDetailSchema> }
  | { kind: "refunds"; data: z.infer<typeof RefundSchema> } | { kind: "statements"; data: z.infer<typeof StatementSchema> }
  | { kind: "reconciliations"; data: z.infer<typeof ReconciliationDraftView> };
const money = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
const confirmedMoney = (value: string, state: z.infer<typeof MovementDetailSchema>["movement"]["state"]) =>
  state === "confirmed" ? money(value) : state === "rejected" ? "凭证未通过核实" : "尚待核实";
export function SettlementDetailPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <SettlementDetail key={JSON.stringify([queryKey, params])} />;
}
function SettlementDetail() {
  const { params, navigate, can } = useSettlementNavigation(), { enterpriseId, recordId, sourceStatementId } = params, kind = sourceStatementId || params.businessId ? "charges" : params.kind, { request, queryKey } = useCoreRequest();
  const session = useCoreSession();
  const query = useQuery<Detail>({ queryKey: [...queryKey, "settlement-detail", enterpriseId, kind, recordId, params.businessKind, params.businessId], queryFn: async ({ signal }) => {
    if (!["charges", "movements", "refunds", "statements", "reconciliations"].includes(kind)) throw new Error("账务详情类型无效");
    const result = await request(settlementPath(enterpriseId, `${kind}/${recordId}`), { signal });
    const detail: Detail = kind === "charges" ? { kind, data: ChargeDetailSchema.parse(result) } : kind === "movements" ? { kind, data: MovementDetailSchema.parse(result) }
      : kind === "refunds" ? { kind, data: RefundSchema.parse(result) } : kind === "reconciliations" ? { kind, data: ReconciliationDraftView.parse(result) }
        : { kind: "statements", data: StatementSchema.parse(result) };
    const original = detail.kind === "charges" ? detail.data.charge : detail.kind === "movements" ? detail.data.movement
      : detail.kind === "reconciliations" ? detail.data.draft : detail.data;
    if (original.enterpriseId !== enterpriseId || original.id !== recordId) throw new Error("账务详情与原企业或记录不一致");
    if (params.businessId && (detail.kind !== "charges" || detail.data.charge.business.id !== params.businessId
      || detail.data.charge.business.kind !== params.businessKind)) throw new Error("费用不属于当前结单业务");
    return detail;
  } });
  const value = query.error ? undefined : query.data, blocked = !value || query.isFetching;
  const back = params.businessId ? destination("settlement-closeout-business", { enterpriseId, businessKind: params.businessKind, businessId: params.businessId })
    : sourceStatementId ? destination("settlement-detail", { enterpriseId, kind: "statements", recordId: sourceStatementId })
    : destination("settlements-enterprise", { enterpriseId });
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: params.businessId ? "返回原结单" : sourceStatementId ? "返回原账单" : "返回财务", slot: "navigation", to: back },
    { id: "refresh", kind: "command", label: "刷新原账", slot: "tools", intent: "refresh", execute: () => query.refetch({ throwOnError: true }) }];
  const action = (id: SettlementFormKind, target = recordId) => actions.push({ id, kind: "navigate", label: settlementForms[id].title, permissions: permit(settlementForms[id].permission), disabled: blocked, to: actionDestination(enterpriseId, id, target) });
  const go = (id: SettlementFormKind, target: string) => navigate("settlement-form", { enterpriseId, action: id, recordId: target });
  if (value?.kind === "charges") {
    const additional = additionalChargeFromChargeAction(enterpriseId, value.data.charge);
    if (additional) actions.push({ ...additional, disabled: blocked, slot: "tools" });
    if (value.data.charge.enterpriseId === enterpriseId && value.data.charge.id === recordId && value.data.charge.direction === "receivable") actions.push({
      ...prepaidCarryoverListAction(value.data.charge.enterpriseId, value.data.charge.counterpartyId, value.data.charge.business), disabled: blocked, slot: "tools" });
    if (value.data.charge.state === "draft") action("decide-charge");
    if (value.data.charge.state !== "confirmed") action("refresh-charge");
    if (value.data.charge.state === "confirmed") {
      if (value.data.charge.source.kind === "claim" && value.data.charge.claim?.claimId === value.data.charge.source.id
        && value.data.charge.enterpriseId === enterpriseId && value.data.charge.id === recordId && can("settlements:read")
        && session.isCurrent("multimodal") && value.data.charge.tenantId === session.data?.tenantId
        && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") actions.push({
        id: "movement-from-claim", kind: "navigate", label: value.data.charge.direction === "payable" ? "登记本笔客户赔付" : "登记本笔供应商追偿收款",
        permissions: permit("settlements:money"), disabled: blocked,
        to: destination("settlement-claim-receipt", { enterpriseId, action: "save-movement", recordId: "new", claimChargeId: value.data.charge.id }) });
      action(value.data.charge.source.kind === "claim" ? "adjust-charge" : "post-charge-adjustment");
      if (value.data.charge.contractPricing?.kind === "fixed_total" && latestChargePriceReview(value.data.quantityChanges)
        && can("settlements:read") && session.isCurrent("multimodal") && value.data.charge.tenantId === session.data?.tenantId
        && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") action("retain-charge-total");
      const basis = invoiceBasisAction(enterpriseId, value.data.charge);
      if (basis) actions.push({ ...basis, disabled: blocked, slot: "tools" });
      const incoming = invoicePayableRegistrationAction(enterpriseId, value.data.charge);
      if (incoming) actions.push({ ...incoming, disabled: blocked, slot: "tools" });
      const stageApproval = revenueStageApprovalAction(enterpriseId, value.data.charge);
      if (stageApproval) actions.push({ ...stageApproval, disabled: blocked, slot: "tools" });
      if (value.data.charge.direction === "receivable") action("recognize-revenue"); else action("deductible-tax");
    }
  } else if (value?.kind === "movements") {
    const original = value.data.movement;
    const refundApproval = refundChangeApprovalAction(enterpriseId, original);
    if (refundApproval) actions.push({ ...refundApproval, disabled: blocked, slot: "tools" });
    if (original.enterpriseId === enterpriseId && original.id === recordId && original.kind === "receipt" && original.business) actions.push(
      { ...prepaidSurplusAction(original.enterpriseId, original.counterpartyId, original.business, original.id), disabled: blocked, slot: "tools" },
      { ...prepaidCarryoverListAction(original.enterpriseId, original.counterpartyId, original.business), disabled: blocked, slot: "tools" });
    if (value.data.movement.state === "pending") action("save-movement");
    if (["pending", "unknown"].includes(value.data.movement.state)) action("verify-movement");
    if (value.data.movement.state === "confirmed") { action("allocate-money"); action("save-refund", "new"); }
  } else if (value?.kind === "refunds") {
    const followup = refundFollowupAction(enterpriseId, value.data);
    if (followup) actions.push({ ...followup, disabled: blocked, slot: "tools" });
    if (value.data.state === "draft") { action("save-refund"); action("submit-refund"); action("cancel-refund"); }
    if (["reserved", "unknown"].includes(value.data.state)) action("refund-result");
  } else if (value?.kind === "statements") {
    actions.push({ ...statementDisputeAction(enterpriseId, recordId), disabled: blocked, slot: "tools" });
    if (value.data.state === "draft") { action("save-statement"); action("submit-statement"); }
    if (value.data.state === "pending") { action("confirm-statement"); action("dispute-statement"); }
    if (can("settlements:read") && session.isCurrent("multimodal") && value.data.tenantId === session.data?.tenantId
      && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") {
      const replacement = statementReplacementAction(enterpriseId, value.data);
      if (replacement) actions.push({ ...replacement, disabled: blocked });
      const payment = statementPaymentAction(enterpriseId, value.data);
      if (payment) actions.push({ ...payment, disabled: blocked });
    }
  } else if (value?.kind === "reconciliations") {
    action("save-reconciliation");
    const { draft, sourceChanged } = value.data;
    if (can("settlements:read") && session.isCurrent("multimodal") && draft.tenantId === session.data?.tenantId
      && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" && !sourceChanged && draft.movementState === "confirmed"
      && draft.candidates.some(line => line.proposedAmount !== "0.00")) actions.push({ id: "allocate-money", kind: "navigate", label: "按建议核对并办理核销",
        permissions: permit(settlementForms["allocate-money"].permission), disabled: blocked,
        to: destination("settlement-suggested-allocation", { enterpriseId, action: "allocate-money", recordId: draft.movementId, reconciliationId: draft.id }) });
  }
  const state = value?.kind === "charges" ? value.data.charge.state : value?.kind === "movements" ? value.data.movement.state
    : value?.kind === "reconciliations" ? value.data.draft.state : value?.data.state;
  return <RecordDetailLayout title={({ charges: "费用详情", movements: "收付凭证", refunds: "退款详情", statements: "对账单详情", reconciliations: "对账建议" } as Record<string, string>)[kind] ?? "账务记录"} onBack={() => navigate(back.pageId, back.params)} header={<CorePage actions={observer ? actions.filter(item => ["back","refresh","source-funds","adjusted-receipt"].includes(item.id)) : actions}>{null}</CorePage>}
    status={state && <SettlementStatus state={state} />} facts={[{ key: "id", label: "原编号", value: recordId }]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {value?.kind === "reconciliations" && <RecordDetailStack>
        <Alert type={value.data.sourceChanged ? "warning" : "info"} title={value.data.sourceChanged ? "原款项或费用已变化，请重新准备对账建议" : "此记录是对账准备稿"}
          description={value.data.sourceChanged ? "旧建议保留当时快照。重新准备将关联保存新稿；核销需到原财务页面重新核对当前余额。" : value.data.humanAction} />
        <ListSection title="原款项与准备依据"><RecordFacts items={[
          { key: "movement", label: "原款项", value: <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "movements", recordId: value.data.draft.movementId })}>{value.data.draft.movementId}</Button> },
          { key: "statement", label: "原账单", value: value.data.draft.statementId ? <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "statements", recordId: value.data.draft.statementId! })}>{value.data.draft.statementId}</Button> : "未指定账单" },
          { key: "time", label: "准备时间", value: at(value.data.draft.createdAt) }, { key: "direction", label: "费用方向", value: directionLabels[value.data.draft.direction] },
          { key: "state", label: "当时款项状态", value: <SettlementStatus state={value.data.draft.movementState} /> },
          { key: "available", label: "当时可分配余额", value: money(value.data.draft.availableAmount) }, { key: "remaining", label: "建议后未匹配额", value: money(value.data.draft.unmatchedAmount) },
          { key: "replaces", label: "关联原准备稿", value: value.data.draft.replacesId ?? "首次准备" }, { key: "evidence", label: "准备依据", value: value.data.draft.evidence, wide: true }
        ]} /></ListSection>
        <ListSection title="逐笔核对建议"><Table rowKey="chargeId" pagination={false} dataSource={value.data.draft.candidates} columns={[
          { title: "原费用", dataIndex: "chargeId", render: id => <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: id })}>{id}</Button> },
          { title: "当时费用未清额", dataIndex: "outstandingAmount", render: money }, { title: "原账单行金额", dataIndex: "statementAmount", render: amount => amount === null ? "未指定账单" : money(amount) },
          { title: "建议核销额", dataIndex: "proposedAmount", render: money }, { title: "核对说明", dataIndex: "reason" }
        ]} /></ListSection>
      </RecordDetailStack>}
      {value?.kind === "charges" && <RecordDetailStack>
        <ListSection title="实际费用及余额"><RecordFacts items={[
          { key: "name", label: "收费项／科目", value: `${value.data.charge.chargeName} · ${value.data.charge.accountCode}` },
          { key: "direction", label: "方向", value: directionLabels[value.data.charge.direction] }, { key: "seller", label: "销售方", value: value.data.charge.seller.legalName },
          { key: "buyer", label: "购买方", value: value.data.charge.buyer.legalName }, { key: "source", label: "来源", value: `${value.data.charge.source.kind} · ${value.data.charge.source.id} · ${value.data.charge.source.lineId}`, wide: true },
          { key: "net", label: "调整后未税额", value: money(value.data.balance.amounts.net) }, { key: "tax", label: "调整后税额", value: money(value.data.balance.amounts.tax) },
          { key: "gross", label: "调整后含税额", value: money(value.data.balance.amounts.gross) }, { key: "revenue", label: "已确认收入净额", value: money(value.data.balance.recognizedNet) },
          { key: "settled", label: "净核销收付", value: money(value.data.balance.settledGross) }, { key: "balance", label: "待收付／负数应退", value: money(value.data.balance.outstandingGross) },
          { key: "due", label: "结算期限", value: at(value.data.charge.dueAt) }, { key: "cost-tax", label: "已核可抵扣税额", value: value.data.charge.deductibleTax === null ? "税务依据待齐" : money(value.data.charge.deductibleTax) },
          { key: "amount-source", label: "金额依据", value: value.data.charge.amountEvidence, wide: true }
        ]} /></ListSection>
        <ListSection title="原计费与核准依据"><SettlementChargeBasis charge={value.data.charge} /></ListSection>
        <ListSection title="追加费用调整"><Table rowKey="id" pagination={false} dataSource={value.data.adjustments} columns={[
          { title: "方向", dataIndex: "kind", render: state => state === "debit" ? "追加" : "冲减" }, { title: "含税额", key: "amount", render: (_, row) => money(row.amounts.gross) },
          { title: "原变更", dataIndex: "sourceId" }, { title: "原因", dataIndex: "reason" }, { title: "依据", dataIndex: "evidence" }
        ]} /></ListSection>
        <ListSection title="履约收入确认"><Table rowKey="id" pagination={false} dataSource={value.data.revenues} columns={[
          { title: "收入记录", dataIndex: "id" }, { title: "方向", dataIndex: "kind", render: state => state === "recognize" ? "确认" : "冲减" },
          { title: "净额", key: "amount", render: (_, row) => money(row.amountNet) }, { title: "确认日期", dataIndex: "recognizedAt", render: at },
          { title: "依据", dataIndex: "evidence" }, { title: "操作", key: "action", render: (_, row) => row.kind === "recognize" ? <Button onClick={() => go("reverse-revenue", row.id)}>冲减原确认</Button> : null }
        ]} /></ListSection>
      </RecordDetailStack>}
      {value?.kind === "movements" && <RecordDetailStack>
        <ListSection title="款项与真实资金状态"><RecordFacts items={[
          { key: "kind", label: "款项方向", value: value.data.movement.kind === "receipt" ? "收款／预收" : "付款／预付" },
          { key: "parties", label: "实际收付人", value: `${value.data.movement.actualPayer} → ${value.data.movement.actualPayee}` },
          { key: "account", label: "原企业账户", value: `${value.data.movement.accountSnapshot.accountName} · 尾号${value.data.movement.accountSnapshot.accountNumber.slice(-4)}` },
          { key: "reference", label: "银行原引用", value: value.data.movement.bankReference ?? "尚未取得核实引用" },
          { key: "confirmed", label: "确认款项", value: confirmedMoney(value.data.balance.confirmedAmount, value.data.movement.state) }, { key: "refund", label: "实际退款", value: confirmedMoney(value.data.balance.refundedAmount, value.data.movement.state) },
          { key: "net", label: "净核销金额", value: confirmedMoney(value.data.balance.allocatedAmount, value.data.movement.state) }, { key: "available", label: "银行账未核销余额", value: confirmedMoney(value.data.balance.availableAmount, value.data.movement.state) },
          { key: "held", label: "退款在途占用", value: confirmedMoney(value.data.balance.reservedRefundAmount, value.data.movement.state) }, { key: "refundable", label: "银行账可退余额", value: confirmedMoney(value.data.balance.refundableAmount, value.data.movement.state) },
          { key: "evidence", label: "原凭证", value: value.data.movement.voucherEvidence, wide: true }, { key: "verification", label: "核实依据", value: value.data.movement.verificationEvidence ?? "尚待核实", wide: true }
        ]} /></ListSection>
        <ListSection title="当前资金上限"><SettlementMovementFundingPanel enterpriseId={enterpriseId}
          movementId={value.data.movement.id} movementRevision={value.data.movement.revision} bankFundingFingerprint={value.data.funding.fingerprint}
          disabled={blocked || !query.isSuccess || query.isPlaceholderData || query.fetchStatus !== "idle"} /></ListSection>
        <ListSection title="逐笔正反核销"><Table rowKey="id" pagination={false} dataSource={value.data.allocations} columns={[
          { title: "核销编号", dataIndex: "id" }, { title: "费用编号", dataIndex: "chargeId" }, { title: "方向", dataIndex: "kind", render: state => state === "allocate" ? "正向核销" : state === "refund" ? "退款反向" : "错配冲销" },
          { title: "金额", key: "amount", render: (_, row) => money(row.amount) }, { title: "原核销", dataIndex: "originalId" },
          { title: "操作", key: "action", render: (_, row) => row.kind === "allocate" ? <Button onClick={() => go("reverse-allocation", row.id)}>纠正错配</Button> : null }
        ]} /></ListSection>
        <ListSection title="关联退款"><Table rowKey="id" pagination={false} dataSource={value.data.refunds} columns={[
          { title: "原申请", dataIndex: "id" }, { title: "金额", key: "amount", render: (_, row) => money(row.amount) }, { title: "状态", dataIndex: "state", render: state => <SettlementStatus state={state} /> },
          { title: "实际退款引用", dataIndex: "resultReference" }, { title: "操作", key: "action", render: (_, row) => <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "refunds", recordId: row.id })}>查看退款</Button> }
        ]} /></ListSection>
      </RecordDetailStack>}
      {value?.kind === "refunds" && <RecordDetailStack>
        <ListSection title="原退款申请与占额"><RecordFacts items={[
          { key: "movement", label: "原款项", value: value.data.movementId }, { key: "amount", label: "申请退款金额", value: money(value.data.amount) },
          { key: "prepaid", label: "其中未核销预收预付", value: money(value.data.unallocatedAmount) }, { key: "source", label: "原变更依据", value: value.data.changeSourceId },
          { key: "reserved", label: "正式占用时间", value: value.data.reservedAt ? at(value.data.reservedAt) : "尚未占用" },
          { key: "result", label: "真实结果引用", value: value.data.resultReference ?? "尚未取得" }, { key: "result-at", label: "真实结果时间", value: value.data.resultAt ? at(value.data.resultAt) : "待核" },
          { key: "evidence", label: "结果依据", value: value.data.resultEvidence ?? value.data.evidence, wide: true }
        ]} /></ListSection>
        <ListSection title="原核销退款分配"><Table rowKey="allocationId" pagination={false} dataSource={value.data.allocations} columns={[
          { title: "原正向核销", dataIndex: "allocationId" }, { title: "退款金额", key: "amount", render: (_, row) => money(row.amount) }
        ]} /></ListSection>
        {value.data.state !== "succeeded" && <Alert type="info" title="申请与占用不代表资金已退" description="unknown继续保留原占用；已核明成功后生成一次关联反向核销。" />}
      </RecordDetailStack>}
      {value?.kind === "statements" && <RecordDetailStack>
        <ListSection title="销购主体与双方确认"><RecordFacts items={[
          { key: "seller", label: "销售方", value: value.data.seller.legalName }, { key: "buyer", label: "购买方", value: value.data.buyer.legalName },
          { key: "amount", label: "账单金额", value: money(value.data.amount) }, { key: "replaces", label: "被替代原账单", value: value.data.replacesId ?? "首次编制" },
          { key: "owner", label: "本方确认", value: value.data.ownerConfirmation ? `${value.data.ownerConfirmation.name} · ${at(value.data.ownerConfirmation.at)} · ${value.data.ownerConfirmation.evidence}` : "尚未确认", wide: true },
          { key: "counterparty", label: "对方确认凭据", value: value.data.counterpartyConfirmation ? `${value.data.counterpartyConfirmation.name} · ${at(value.data.counterpartyConfirmation.at)} · ${value.data.counterpartyConfirmation.evidence}` : "尚未取得", wide: true },
          { key: "dispute", label: "异议", value: value.data.dispute ?? "未登记异议", wide: true }, { key: "evidence", label: "编制依据", value: value.data.evidence, wide: true }
        ]} /></ListSection>
        <ListSection title="原费用逐行归集"><Table rowKey="chargeId" pagination={false} dataSource={value.data.lines} columns={[
          { title: "原费用编号", dataIndex: "chargeId" }, { title: "归集金额", key: "amount", render: (_, row) => money(row.amount) },
          { title: "操作", key: "action", render: (_, row) => <Button onClick={() => navigate("statement-charge-source", { enterpriseId, sourceStatementId: recordId, recordId: row.chargeId })}>查看费用来源</Button> }
        ]} /></ListSection>
      </RecordDetailStack>}
    </QueryState>
  </RecordDetailLayout>;
}
/** 当前履约回查独立核权，不能改写已保存报告或据此确认财务结清。 */
function TransportCloseoutWork({ enterpriseId, orderId, disabled }: { enterpriseId: string; orderId: string; disabled: boolean }) {
  const { navigate } = useSettlementNavigation(), { request, queryKey } = useCoreRequest();
  const [expanded, setExpanded] = useState(false);
  const status = useQuery({ queryKey: [...queryKey, "exception-fulfillment", enterpriseId, orderId], enabled: expanded && !disabled,
    retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const source = FulfillmentStatusSchema.parse(await request(`/enterprises/${enterpriseId}/transport-fulfillment`, { signal, params: { orderId } }));
      if (source.orderId !== orderId) throw new Error("履约明细与当前结单合同不符");
      return source;
    } });
  const current = status.data?.orderId === orderId && !status.isPlaceholderData && status.isSuccess ? status.data : undefined;
  return <ListSection title="运输履约">
    <RowActions>
      <RowAction disabled={disabled} onClick={() => setExpanded(!expanded)}>{expanded ? "收起履约明细" : "查看当前货量和未决事项"}</RowAction>
      <RowAction disabled={disabled} onClick={() => navigate("exceptions-order", { enterpriseId, orderId, side: "owner" })}>签收与异常</RowAction>
    </RowActions>
    {expanded && <QueryState loading={status.isPending} error={status.error} onRetry={() => status.refetch({ throwOnError: true })}>
      {current && <ContractFulfillmentItems enterpriseId={enterpriseId} status={current} locked={disabled || status.isFetching} />}
    </QueryState>}
  </ListSection>;
}

export function SettlementCloseoutPage() {
  const { params } = useSettlementNavigation(); return <SettlementCloseout key={JSON.stringify([params.enterpriseId, params.businessKind, params.businessId])} />;
}
function closeoutId(kind: unknown, raw: string) {
  const id = raw.trim();
  return kind === "transport" ? id.replace(/^MM-/i, "") : id;
}

const obligationStatus = new Map([
  ["basis_pending", "依据待核"], ["charge_pending", "费用待确认"], ["red_required", "需红冲"],
  ["difference_pending", "票据差异待核"], ["request_pending", "申请处理中"], ["dispute_pending", "争议待处理"],
  ["basis_partial", "部分已核准"], ["outstanding", "尚未齐备"], ["balanced", "已核平"]
]);
const reportDocumentNames = new Map<string, string>(Object.entries({ ...documentTypes, waybill: "运单", delivery: "签收回单",
  transport_document_draft: "运输单证草稿", service_delivery: "服务回执" }));
const serviceEvidenceStates = new Map([["submitted", "待验收"], ["accepted", "已验收"], ["disputed", "验收有异议"]]);

function CloseoutEvidence({ report, disabled }: { report: Closeout; disabled: boolean }) {
  const { navigate, can } = useSettlementNavigation(), { enterpriseId, details } = report;
  if (!details) return null;
  const service = report.business.kind === "service", rows = details.quantities;
  const open = (kind: string, recordId: string) => {
    const link = (page: string, permission: string, recordKind: string) => can(permission)
      ? <RowAction disabled={disabled} onClick={() => navigate(page, { enterpriseId, kind: recordKind, recordId })}>查看原件</RowAction> : "—";
    if (kind === "service_delivery") return link("orders-detail", "orders:read", "delivery");
    if (kind === "delivery" || kind === "incident") return link("exceptions-detail", "exceptions:read", kind);
    if (kind === "transport_document_draft") return link("transport-plans-detail", "plans:read", "document");
    if (kind === "waybill") return link("waybills-detail", "waybills:read", "waybill");
    return Object.prototype.hasOwnProperty.call(documentTypes, kind) ? link("waybills-detail", "waybills:read", "document") : "—";
  };
  const amount = (value?: string | null) => value ?? "待核";
  const transfers = rows.some(row => row.handedOver !== undefined), terms = rows.some(row => row.terminatedDelivery !== undefined);
  return <>
    <ListSection title={service ? "服务验收" : "合同货量"}><Table rowKey="cargoId" dataSource={rows} pagination={{ pageSize: 10 }} columns={[
      { title: service ? "服务项" : "货物", key: "cargo", ...columnRole.primary(163), render: (_, row) => row.title ?? <ShortCode value={row.cargoId} /> },
      { title: "单位", key: "unit", ...columnRole.compact(64), render: (_, row) => service ? row.unit : transportUnit(row.unit) },
      { title: "合同量", dataIndex: "contracted" },
      ...(!service ? [{ title: "起点首接", dataIndex: "firstReceived", render: amount }] : []),
      ...(transfers ? [{ title: "本段实收", dataIndex: "received", render: amount }, { title: "已交下段", dataIndex: "handedOver", render: amount }] : []),
      ...(terms ? [{ title: "终止交付", dataIndex: "terminatedDelivery" }, { title: "终止后应交", dataIndex: "requiredDelivery" }] : []),
      { title: service ? "客户已验收" : "净交付", dataIndex: "delivered", render: amount },
      ...(!service ? [{ title: "退回", dataIndex: "returned", render: amount }, { title: "损失", dataIndex: "lost", render: amount }] : []),
      { title: service ? "待验收" : "待履行", dataIndex: "remaining", render: amount }
    ]} /></ListSection>
    <ListSection title={service ? "验收回执" : "单证与回单"}><Table rowKey={row => `${row.kind}:${row.id}`} dataSource={details.documents} pagination={{ pageSize: 10 }} columns={[
      { title: "单号 / 关联运单", key: "number", ...columnRole.primary(190), render: (_, doc) => doc.number ?? <ShortCode value={doc.id} /> },
      { title: "类型", key: "kind", render: (_, doc) => reportDocumentNames.get(doc.kind) ?? "其他单证" },
      { title: "状态", key: "state", ...columnRole.status(142), render: (_, doc) => (doc.kind === "delivery" ? exceptionStates[doc.state]
        : doc.kind === "service_delivery" ? serviceEvidenceStates.get(doc.state) : doc.kind === "transport_document_draft" ? "草稿" : waybillStates[doc.state]) ?? "待核" },
      { title: "版本", dataIndex: "version", ...columnRole.compact(70) },
      { title: "操作", key: "open", render: (_, doc) => open(doc.kind, doc.id) }
    ]} /></ListSection>
    {!!details.exceptions.length && <ListSection title="异常事项"><Table rowKey="id" dataSource={details.exceptions} pagination={{ pageSize: 10 }} columns={[
      { title: "异常说明", dataIndex: "summary", ...columnRole.primary(248) },
      { title: "状态", key: "state", render: (_, row) => exceptionStates[row.state] ?? "待核" },
      { title: "财务影响", dataIndex: "financialImpact", render: value => value === null ? "待核" : money(value) },
      { title: "操作", key: "open", render: (_, row) => open("incident", row.id) }
    ]} /></ListSection>}
  </>;
}

function SettlementCloseout() {
  const observer = useFinanceObserver();
  const { params, can, navigate } = useSettlementNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<{ kind: "transport" | "service"; id: string }>();
  const locator = BusinessReference.safeParse({ kind: params.businessKind, id: params.businessId });
  const initialBusiness = locator.success ? locator.data : undefined;
  const [scope, setScope] = useState<z.infer<typeof BusinessReference> | undefined>(initialBusiness);
  const lifetime = useRef(new AbortController()), [downloadError, setDownloadError] = useState<unknown>(), [downloading, setDownloading] = useState(false);
  useEffect(() => () => lifetime.current.abort(), []);
  const query = useQuery({ retry: false, meta: { liveRefresh: false }, queryKey: [...queryKey, "settlement-closeout", enterpriseId, scope], enabled: Boolean(scope), queryFn: async ({ signal }) => {
    if (!scope) throw new Error("请选择结单业务");
    const result = CloseoutViewSchema.parse(await request(settlementPath(enterpriseId, "closeout"), { params: scope, signal }));
    if ([result.current, ...result.history].some(report => report.enterpriseId !== enterpriseId || report.business.kind !== scope.kind || report.business.id !== scope.id))
      throw new Error("结单报告与当前企业或业务不一致");
    return result;
  } });
  const editor = useCoreForm({ form, permissions: permit("settlements:read"), onSave: async values => {
    const business = BusinessReference.parse({ kind: values.kind, id: closeoutId(values.kind, values.id) });
    form.setFieldValue("id", business.id);
    setDownloadError(undefined);
    if (scope?.id === business.id && scope.kind === business.kind) await query.refetch();
    else setScope(business);
  } });
  const value = scope && query.isSuccess && !query.isPlaceholderData ? query.data : undefined;
  const conflict = (query.error as { response?: { status?: number } } | null)?.response?.status === 409;
  const feeLink = (recordId: string) => <RowAction disabled={!value || query.isFetching || downloading || !can("settlements:read")}
    onClick={() => value && navigate("settlement-closeout-charge", { enterpriseId, businessKind: value.current.business.kind,
      businessId: value.current.business.id, recordId })}><ShortCode value={recordId} /></RowAction>;
  const download = async (reportId: string | null) => {
    setDownloading(true); setDownloadError(undefined);
    try {
      const output = SettlementExportSchema.parse(await request(settlementPath(enterpriseId, "closeout/export"), { method: "post", data: { ...scope, reportId }, signal: lifetime.current.signal, retryAuthentication: false }));
      lifetime.current.signal.throwIfAborted(); const url = URL.createObjectURL(new Blob([output.content], { type: output.mediaType }));
      try { const link = document.createElement("a"); link.href = url; link.download = `multimodal-closeout-${BusinessReference.parse(scope).id}.json`; link.click(); } finally { URL.revokeObjectURL(url); }
    } catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
    finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
  };
  return <Form form={form} initialValues={initialBusiness} layout="vertical" disabled={downloading} {...editor.formProps} onValuesChange={(changed, values) => {
    editor.formProps.onValuesChange?.(changed, values);
    // 切换业务类型后不能把上一张合同的编号带入独立服务查询。
    if (Object.hasOwn(changed, "kind")) form.setFieldValue("id", "");
    setScope(undefined);
    setDownloadError(undefined);
  }}><CorePage actions={[
    { id: "back", kind: "navigate", label: "返回财务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    ...(value && can("orders:read") ? [{ id: "source-contract", kind: "navigate" as const, label: value.current.business.kind === "service" ? "查看服务合同" : "查看运输合同",
      disabled: downloading || query.isFetching, permissions: permit("orders:read"),
      to: destination("orders-detail", { enterpriseId, kind: "order", recordId: value.current.business.id }) }] : []),
    { id: "query", kind: "save", presentation: { control: "button" }, pending: editor.busy, disabled: downloading || query.isFetching, label: "读取当前结单", form, onSave: editor.submit, emphasis: "primary", permissions: permit("settlements:read") },
    ...(observer || !value || query.isFetching || downloading ? [] : [{ id: "save", kind: "navigate" as const, label: "保存报告或确认结清", permissions: permit("settlements:close"), to: destination("settlement-closeout-save", { enterpriseId, businessKind: value.current.business.kind, businessId: value.current.business.id }) }]),
    { id: "export", kind: "command", label: "导出当前报告", intent: "review", disabled: !value || query.isFetching || downloading, execute: () => download(null) }
  ]}>
    {Boolean(downloadError) && <Alert type="error" title="结单导出未完成" description={enterpriseOperationFailure(downloadError)} />}
    <FormSection title="结单业务"><Form.Item name="kind" label="业务类型" rules={[{ required: true }]}><Select options={options({ transport: "运输合同", service: "独立服务委托" })} /></Form.Item>
      <Form.Item name="id" label="原业务编号" dependencies={["kind"]} rules={[
        { required: true, message: "请输入完整合同号或独立服务编号" },
        ({ getFieldValue }) => ({ validator: async (_, input?: string) => {
          const kind = getFieldValue("kind");
          if (input && kind && !BusinessReference.safeParse({ kind, id: closeoutId(kind, input) }).success)
            throw new Error(kind === "transport" ? "请输入完整运输合同号，可包含 MM- 前缀" : "请输入完整独立服务编号");
        } })
      ]}><Input placeholder="运输合同号（可含 MM-）或独立服务编号" /></Form.Item></FormSection>
    {scope && conflict &&
      <Alert type="warning" title="当前业务暂不能生成结单报告" description={enterpriseOperationFailure(query.error)} />}
    {scope && !conflict && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack>
      <ListSection title="当前业务与财务状态"><RecordFacts items={[
        { key: "financial", label: "财务", value: <SettlementStatus state={value.current.financialState} /> },
        { key: "fulfillment", label: "履约", value: value.current.fulfillmentComplete === null ? "待核" : value.current.fulfillmentComplete ? "已完成" : "尚未完成" },
        { key: "documents", label: "单证", value: value.current.documentsComplete === null ? "待核" : value.current.documentsComplete ? "已齐备" : "尚待齐备" },
        { key: "invoice", label: "发票", value: value.current.invoicesComplete === null ? "待核" : value.current.invoicesComplete ? "已齐备" : "尚有后续义务" }
      ]} />{value.originalReportChanged && value.financialReview?.state !== "reopened" && <Alert type="info" title="原报告之后出现账务或依据变化" />}
        {value.current.reasons.filter(reason => !value.financialReview?.blockers.some(item => item.reason === reason)).map((reason, index) => <Alert key={`${index}:${reason}`} type="info" title={reason} />)}</ListSection>
      <CloseoutLines rows={value.lineSummary} />
      <CloseoutSettlementReview review={value.financialReview} enterpriseId={enterpriseId} disabled={query.isFetching || downloading} />
      {value.current.contractFees && <CloseoutContractFeeReview value={value.current.contractFees} fingerprint={value.current.sourceFingerprint} disabled={query.isFetching || downloading} />}
      {value.current.additionalFees && <CloseoutAdditionalFeeReview rows={value.current.additionalFees} enterpriseId={enterpriseId} disabled={query.isFetching || downloading} />}
      {value.current.business.kind === "transport" && can("exceptions:read") && <TransportCloseoutWork key={value.current.business.id}
        enterpriseId={enterpriseId} orderId={value.current.business.id} disabled={query.isFetching || downloading} />}
      <ListSection title="实际费用余额"><Table rowKey="chargeId" pagination={false} dataSource={value.current.balances} columns={[
        { title: "费用编号", dataIndex: "chargeId", ...columnRole.primary(168), render: feeLink }, { title: "确认净额", key: "net", ...columnRole.money(126), render: (_, row) => money(row.amounts.net) }, { title: "含税额", key: "gross", ...columnRole.money(126), render: (_, row) => money(row.amounts.gross) },
        { title: "净收付", key: "settled", ...columnRole.money(126), render: (_, row) => money(row.settledGross) }, { title: "待收付／应退", key: "balance", ...columnRole.money(126), render: (_, row) => money(row.outstandingGross) }
      ]} /></ListSection>
      {value.current.details && <>
        <CloseoutEvidence report={value.current} disabled={query.isFetching || downloading} />
        <ListSection title="开票与收票核对"><Table rowKey={row => `${row.direction}:${row.chargeId}`} dataSource={value.current.details.invoiceObligations} pagination={{ pageSize: 10 }} columns={[
          { title: "原费用", dataIndex: "chargeId", ...columnRole.primary(168), render: feeLink }, { title: "方向", dataIndex: "direction", render: value => value === "outgoing" ? "对客销项" : "供应商来票" },
          { title: "剩余含税额", dataIndex: "remainingGross", render: value => value === null ? "待核" : money(value) }, { title: "状态", dataIndex: "state", ...columnRole.status(126), render: value => obligationStatus.get(value) ?? "待核" }, { title: "原依据", dataIndex: "evidence" }
        ]} /></ListSection>
        <ListSection title="关联附件目录"><Table rowKey="attachmentId" dataSource={value.current.details.attachments} pagination={{ pageSize: 10 }} columns={[{ title: "文件", dataIndex: "fileName" }, { title: "原受控引用", dataIndex: "attachmentId" }]} /></ListSection>
      </>}
      <ListSection title="保留的结单版本"><Table rowKey="id" pagination={false} dataSource={value.history} columns={[
        { title: "版本", dataIndex: "version" }, { title: "原财务状态", dataIndex: "financialState", render: state => <SettlementStatus state={state} /> },
        { title: "保存时间", dataIndex: "createdAt", render: at }, { title: "原依据", dataIndex: "evidence" },
        { title: "原快照", key: "export", render: (_, row) => <Button disabled={downloading} onClick={() => download(row.id)}>导出此版本</Button> }
      ]} /></ListSection>
    </RecordDetailStack>}</QueryState>}
  </CorePage></Form>;
}
