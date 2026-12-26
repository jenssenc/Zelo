/** 原账详情及财务结单读取；退款、收入、款项和票据状态分别显示，不合并为单个已完成标记。 */
import { columnRole, RowAction, RowActions, ShortCode } from "../list-ui";
import { ContractFulfillmentItems, exceptionStates } from "../exceptions/shared";
import { documentTypes, transportUnit, waybillStates } from "../waybills/shared";
import type { Closeout } from "../../src/settlements/contracts";
import { ProjectPlansOverview } from "../../src/transport-plans/project-contracts";
import { FulfillmentStatusSchema } from "../../src/exceptions/contracts";
import { useFinanceObserver } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { BusinessReference, ChargeDetailSchema, CloseoutViewSchema, MovementDetailSchema, ReconciliationDraftView, RefundSchema, SettlementExportSchema, StatementSchema } from "../../src/settlements/contracts";
import { chargeCollectionText } from "../../src/settlements/client-shared";
import { actionDestination, paymentPreparationDestination, settlementForms, settlementSourceDestination, type SettlementFormKind } from "./form-definition";
import { enterpriseOperationFailure } from "../operations";
import { prepaidCarryoverListAction, prepaidSurplusAction } from "./prepaid-balances";
import { statementDisputeAction } from "./statement-disputes";
import { statementReplacementAction } from "./statement-replacement";
import { statementPaymentAction } from "./statement-payment";
import { paymentStatementAction } from "./payment-statement";
import { SettlementMovementFundingPanel } from "./movement-funding";
import { SettlementChargeBasis } from "./charge-basis";
import { latestChargePriceReview } from "./charge-source";
import { CloseoutAdditionalFeeReview, CloseoutChecklist, CloseoutContractFeeReview, CloseoutLines, CloseoutSettlementReview } from "./closeout-review";
import { feeCreditRefundDestination, refundChangeApprovalAction } from "./refund-change-approvals";
import { refundFollowupAction } from "./refund-followups";
import { invoiceBasisAction } from "../invoices/charge-flow";
import { costPeriodAction } from "./cost-periods";
import { invoiceStatementRequestAction } from "../invoices/statement-request";
import { invoiceStatementRegistrationAction } from "../invoices/statement-registration";
import { invoicePayableRegistrationAction } from "../invoices/payable-registration";
import { PayableInvoiceTrace } from "../invoices/payable-trace";
import { additionalChargeFromChargeAction } from "./additional-charge-bases";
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
  const { params, navigate, can } = useSettlementNavigation(), { enterpriseId, sourceStatementId } = params, { request, queryKey } = useCoreRequest();
  const recordId = params.movementId ?? params.recordId;
  const kind = params.movementId ? "movements" : sourceStatementId || params.businessId ? "charges" : params.kind;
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
    if (params.businessId && detail.kind === "movements") {
      const business = BusinessReference.parse({ kind: params.businessKind, id: params.businessId });
      const report = CloseoutViewSchema.parse(await request(settlementPath(enterpriseId, "closeout"), { params: business, signal })).current;
      if (report.tenantId !== session.data?.tenantId || report.enterpriseId !== enterpriseId || report.business.kind !== business.kind
        || report.business.id !== business.id || report.movements.filter(row => row.movementId === recordId).length !== 1
        || detail.data.movement.tenantId !== report.tenantId || !session.isCurrent("multimodal") || !can("settlements:read"))
        throw new Error("当前结单无法核实这笔收付款，请回原报告重新读取");
    } else if (params.businessId && (detail.kind !== "charges" || detail.data.charge.business.id !== params.businessId
      || detail.data.charge.business.kind !== params.businessKind)) throw new Error("费用不属于当前结单业务");
    return detail;
  } });
  const value = query.error ? undefined : query.data, blocked = !value || query.isFetching;
  const collection = value?.kind === "charges" && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle"
    && session.isCurrent("multimodal") && can("settlements:read") && value.data.charge.tenantId === session.data?.tenantId
    ? value.data.collection : undefined;
  const collectionMovementId = collection?.status === "verify_original" ? collection.reviewMovementId : null;
  const revenueReversalReady = !blocked && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle"
    && session.isCurrent("multimodal") && can("settlements:read") && can("settlements:revenue") && value?.kind === "charges"
    && value.data.charge.tenantId === session.data?.tenantId && value.data.charge.enterpriseId === enterpriseId
    && value.data.charge.id === recordId && value.data.charge.state === "confirmed" && value.data.charge.direction === "receivable";
  const relationSource = value?.kind === "charges" ? value.data.charge : value?.kind === "movements" ? value.data.movement : undefined;
  const relationReady = !blocked && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle"
    && session.isCurrent("multimodal") && can("settlements:read") && relationSource?.tenantId === session.data?.tenantId
    && relationSource?.enterpriseId === enterpriseId && relationSource.id === recordId;
  const viewRelated = (target: "charges" | "movements", id: string) => {
    const linked = target === "movements" && value?.kind === "charges"
      ? value.data.allocations.some(row => row.tenantId === session.data?.tenantId && row.enterpriseId === enterpriseId && row.chargeId === recordId && row.movementId === id)
      : target === "charges" && value?.kind === "movements"
        && value.data.allocations.some(row => row.tenantId === session.data?.tenantId && row.enterpriseId === enterpriseId && row.movementId === recordId && row.chargeId === id);
    if (!relationReady || !linked || !session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("请先读取当前原账及其核销关联");
    navigate("settlement-detail", { enterpriseId, kind: target, recordId: id });
  };
  const back = params.businessId ? destination("settlement-closeout-business", { enterpriseId, businessKind: params.businessKind, businessId: params.businessId })
    : sourceStatementId ? destination("settlement-detail", { enterpriseId, kind: "statements", recordId: sourceStatementId })
    : destination("settlements-enterprise", { enterpriseId });
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: params.businessId ? "返回原结单" : sourceStatementId ? "返回原账单" : "返回财务", slot: "navigation", to: back },
    { id: "refresh", kind: "command", label: "刷新原账", slot: "tools", intent: "refresh", execute: () => query.refetch({ throwOnError: true }) }];
  const action = (id: SettlementFormKind, target = recordId) => actions.push({ id, kind: "navigate", label: settlementForms[id].title, permissions: permit(settlementForms[id].permission), disabled: blocked, to: actionDestination(enterpriseId, id, target) });
  const go = (id: SettlementFormKind, target: string) => navigate("settlement-form", { enterpriseId, action: id, recordId: target });
  const closeoutOrigin = value?.kind === "charges" ? value.data.charge : value?.kind === "movements" ? value.data.movement : undefined;
  if (closeoutOrigin?.business && closeoutOrigin.enterpriseId === enterpriseId && closeoutOrigin.id === recordId
    && closeoutOrigin.tenantId === session.data?.tenantId && session.isCurrent("multimodal") && can("settlements:read")
    && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") actions.push({
    id: "business-closeout", kind: "navigate", label: "查看本业务结单", slot: "tools", permissions: permit("settlements:read"), disabled: blocked,
    to: destination("settlement-closeout-business", { enterpriseId, businessKind: closeoutOrigin.business.kind, businessId: closeoutOrigin.business.id }) });
  if (value?.kind === "charges") {
    const additional = additionalChargeFromChargeAction(enterpriseId, value.data.charge);
    if (additional) actions.push({ ...additional, disabled: blocked, slot: "tools" });
    if (value.data.charge.enterpriseId === enterpriseId && value.data.charge.id === recordId && value.data.charge.direction === "receivable") actions.push({
      ...prepaidCarryoverListAction(value.data.charge.enterpriseId, value.data.charge.counterpartyId, value.data.charge.business), disabled: blocked, slot: "tools" });
    if (value.data.charge.state === "draft") action("decide-charge");
    if (value.data.charge.state !== "confirmed") action("refresh-charge");
    if (value.data.charge.state === "confirmed") {
      if (value.data.charge.dueAt === null && value.data.charge.source.kind !== "claim") action("confirm-charge-due");
      if (value.data.charge.source.kind === "claim" && value.data.charge.claim?.claimId === value.data.charge.source.id
        && value.data.charge.enterpriseId === enterpriseId && value.data.charge.id === recordId && can("settlements:read")
        && session.isCurrent("multimodal") && value.data.charge.tenantId === session.data?.tenantId
        && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") actions.push({
        id: "movement-from-claim", kind: "navigate", label: value.data.charge.direction === "payable" ? "登记本笔客户赔付" : "登记本笔供应商追偿收款",
        permissions: permit("settlements:money"), disabled: blocked,
        to: settlementSourceDestination(enterpriseId, "movement-from-claim", value.data.charge.id) });
      if (value.data.charge.source.kind !== "claim" && !value.data.charge.claim && can("settlements:read")
        && session.isCurrent("multimodal") && value.data.charge.tenantId === session.data?.tenantId
        && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") {
        actions.push({ id: "movement-from-charge", kind: "navigate", label: value.data.charge.direction === "receivable" ? "登记本费用收款" : "登记本费用付款",
          permissions: permit("settlements:money"), disabled: blocked,
          to: settlementSourceDestination(enterpriseId, "movement-from-charge", value.data.charge.id) },
        { id: "statement-from-charge", kind: "navigate", label: "编制本费用账单", permissions: permit("settlements:reconcile"), disabled: blocked,
          to: settlementSourceDestination(enterpriseId, "statement-from-charge", value.data.charge.id) });
      }
      action(value.data.charge.source.kind === "claim" ? "adjust-charge" : "post-charge-adjustment");
      if (value.data.charge.contractPricing?.kind === "fixed_total" && latestChargePriceReview(value.data.quantityChanges)
        && can("settlements:read") && session.isCurrent("multimodal") && value.data.charge.tenantId === session.data?.tenantId
        && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") action("retain-charge-total");
      if (value.data.charge.direction === "receivable" && value.data.charge.source.kind !== "claim" && value.data.charge.source.kind !== "commission"
        && !value.data.charge.claim && can("settlements:read") && session.isCurrent("multimodal") && value.data.charge.tenantId === session.data?.tenantId
        && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") actions.push({
        id: "prepare-payment-from-charge", kind: "navigate", label: "准备本费用付款明细", permissions: permit("settlements:prepare"), disabled: blocked,
        to: paymentPreparationDestination(value.data.charge.enterpriseId, "charge", value.data.charge.id) });
      if (value.data.charge.direction === "payable" && value.data.charge.tenantId === session.data?.tenantId
        && session.isCurrent("multimodal") && can("settlements:read") && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") {
        const periods = costPeriodAction(enterpriseId, value.data.charge);
        if (periods) actions.push({ ...periods, disabled: blocked, slot: "tools" });
      }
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
    if (original.state !== "rejected") actions.push({ id: "prepare-reconciliation", kind: "navigate", label: "准备本笔对账建议",
      permissions: permit("settlements:prepare"), disabled: blocked,
      to: settlementSourceDestination(enterpriseId, "reconciliation-from-movement", original.id) });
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
      if (value.data.id === recordId && value.data.enterpriseId === enterpriseId && value.data.replacesId && value.data.state === "confirmed"
        && value.data.ownerConfirmation && value.data.counterpartyConfirmation) actions.push({ ...statementDisputeAction(enterpriseId, value.data.replacesId),
        id: "predecessor-statement-line-review", label: "查看被替代账单的对账往返", disabled: blocked, slot: "tools" });
      const invoice = invoiceStatementRequestAction(enterpriseId, value.data);
      if (invoice) actions.push({ ...invoice, disabled: blocked });
      const incoming = invoiceStatementRegistrationAction(enterpriseId, value.data);
      if (incoming) actions.push({ ...incoming, disabled: blocked });
      const replacement = statementReplacementAction(enterpriseId, value.data);
      if (replacement) actions.push({ ...replacement, disabled: blocked });
      const payment = statementPaymentAction(enterpriseId, value.data);
      if (payment) actions.push({ ...payment, disabled: blocked });
      const preparation = paymentStatementAction(enterpriseId, value.data);
      if (preparation) actions.push({ ...preparation, disabled: blocked });
    }
  } else if (value?.kind === "reconciliations") {
    action("save-reconciliation");
    const { draft, sourceChanged } = value.data;
    if (can("settlements:read") && session.isCurrent("multimodal") && draft.tenantId === session.data?.tenantId
      && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" && !sourceChanged && draft.movementState === "confirmed"
      && draft.candidates.some(line => line.proposedAmount !== "0.00")) actions.push({ id: "allocate-money", kind: "navigate", label: "按建议核对并办理核销",
        permissions: permit(settlementForms["allocate-money"].permission), disabled: blocked,
        to: settlementSourceDestination(enterpriseId, "allocate-from-reconciliation", draft.id, draft.movementId) });
  }
  const state = value?.kind === "charges" ? value.data.charge.noReceivable ? "no_receivable" : value.data.charge.state : value?.kind === "movements" ? value.data.movement.state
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
          { key: "available", label: "当时可分配余额", value: confirmedMoney(value.data.draft.availableAmount, value.data.draft.movementState) }, { key: "remaining", label: "建议后未匹配额", value: confirmedMoney(value.data.draft.unmatchedAmount, value.data.draft.movementState) },
          { key: "replaces", label: "关联原准备稿", value: value.data.draft.replacesId ?? "首次准备" }, { key: "evidence", label: "准备依据", value: value.data.draft.evidence, wide: true }
        ]} /></ListSection>
        <ListSection title="逐笔核对建议"><Table rowKey="chargeId" pagination={false} dataSource={value.data.draft.candidates} columns={[
          { title: "原费用", dataIndex: "chargeId", render: id => <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: id })}>{id}</Button> },
          { title: "当时费用未清额", dataIndex: "outstandingAmount", render: money }, { title: "原账单行金额", dataIndex: "statementAmount", render: amount => amount === null ? "未指定账单" : money(amount) },
          { title: "建议核销额", dataIndex: "proposedAmount", render: amount => confirmedMoney(amount, value.data.draft.movementState) }, { title: "核对说明", dataIndex: "reason" }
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
          { key: "due", label: "结算期限", value: value.data.due ? `${value.data.due.basis.localDueAt} · ${value.data.due.basis.timeZone}`
            : value.data.charge.dueAt ? at(value.data.charge.dueAt) : "到期日待核实" },
          ...(value.data.due ? [{ key: "due-basis", label: "已核期限依据", value: `${value.data.due.basis.reference} · ${value.data.due.basis.trigger}`, wide: true }] : []),
          ...(collection ? [{ key: "collection", label: "到期收款", wide: true, value: <>{chargeCollectionText(collection)}
            {collectionMovementId && <Button disabled={blocked} onClick={() => {
              if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("请重新读取本企业原款项");
              navigate("settlement-detail", { enterpriseId, kind: "movements", recordId: collectionMovementId });
            }}>核对原凭证</Button>}</> }] : []),
          { key: "cost-tax", label: "已核可抵扣税额", value: value.data.charge.deductibleTax === null ? "税务依据待齐" : money(value.data.charge.deductibleTax) },
          { key: "amount-source", label: "金额依据", value: value.data.charge.amountEvidence, wide: true }
        ]} /></ListSection>
        <ListSection title="原计费与核准依据"><SettlementChargeBasis charge={value.data.charge} /></ListSection>
        {value.data.charge.direction === "payable" && value.data.charge.state === "confirmed" && value.data.charge.enterpriseId === enterpriseId
          && value.data.charge.id === recordId && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle"
          && <PayableInvoiceTrace charge={value.data.charge} />}
        <ListSection title="追加费用调整"><Table rowKey="id" pagination={false} dataSource={value.data.adjustments} columns={[
          { title: "方向", dataIndex: "kind", render: state => state === "debit" ? "追加" : "冲减" }, { title: "含税额", key: "amount", render: (_, row) => money(row.amounts.gross) },
          { title: "原变更凭据", key: "source", render: (_, row) => row.recordedBasis?.basis.reference ?? row.sourceId },
          { title: "原因", dataIndex: "reason" }, { title: "依据", dataIndex: "evidence" }
        ]} /></ListSection>
        <ListSection title="本费用原款项核销"><Table rowKey="id" pagination={false} dataSource={value.data.allocations} columns={[
          { title: "核销编号", dataIndex: "id" }, { title: "原收付款", key: "movement", render: (_, row) =>
            <Button disabled={!relationReady} onClick={() => viewRelated("movements", row.movementId)}>查看原收付款</Button> },
          { title: "方向", dataIndex: "kind", render: state => state === "allocate" ? "正向核销" : state === "refund" ? "退款反向" : "错配冲销" },
          { title: "本行金额", key: "amount", render: (_, row) => money(row.amount) }, { title: "原核销", dataIndex: "originalId" },
          { title: "依据", dataIndex: "evidence" }, ...(value.data.balance.outstandingGross.startsWith("-") && value.data.adjustments.some(item => item.kind === "credit")
            && can("settlements:refund") ? [{ title: "操作", key: "action", render: (_: unknown, row: typeof value.data.allocations[number]) => {
              const target = feeCreditRefundDestination(enterpriseId, value.data.charge, row);
              return target && <Button disabled={!relationReady} onClick={() => navigate(target.pageId, target.params)}>核准调减退款</Button>;
            } }] : [])
        ]} /></ListSection>
        <ListSection title="履约收入确认"><Table rowKey="id" pagination={false} dataSource={value.data.revenues} columns={[
          { title: "收入记录", dataIndex: "id" }, { title: "方向", dataIndex: "kind", render: state => state === "recognize" ? "确认" : "冲减" },
          { title: "净额", key: "amount", render: (_, row) => money(row.amountNet) }, { title: "确认日期", dataIndex: "recognizedAt", render: at },
          { title: "地区归属", key: "regions", render: (_, row) => row.regions?.map(line => line.region + " " + money(line.amountNet)).join("、") ?? "未归属" },
          { title: "依据", dataIndex: "evidence" }, { title: "操作", key: "action", render: (_, row) => row.kind === "recognize" ? <Button disabled={!revenueReversalReady}
            onClick={() => {
              if (!revenueReversalReady || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:revenue") || value.kind !== "charges"
                || row.chargeId !== value.data.charge.id || row.enterpriseId !== enterpriseId || row.tenantId !== session.data?.tenantId)
                throw new Error("请先核对当前原费用与收入确认");
              const target = settlementSourceDestination(enterpriseId, "reverse-revenue-from-charge", value.data.charge.id, row.id);
              navigate(target.pageId, target.params);
            }}>冲减原确认</Button> : null }
        ]} /></ListSection>
      </RecordDetailStack>}
      {value?.kind === "movements" && <RecordDetailStack>
        <ListSection title="款项与真实资金状态"><RecordFacts items={[
          { key: "kind", label: "款项方向", value: value.data.movement.kind === "receipt" ? "收款／预收" : "付款／预付" },
          { key: "recorded", label: "录入款项金额", value: money(value.data.movement.amount) },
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
          { title: "核销编号", dataIndex: "id" }, { title: "费用编号", dataIndex: "chargeId", render: (id, row) =>
            <Button disabled={!relationReady} onClick={() => viewRelated("charges", row.chargeId)}>{id}</Button> },
          { title: "方向", dataIndex: "kind", render: state => state === "allocate" ? "正向核销" : state === "refund" ? "退款反向" : "错配冲销" },
          { title: "金额", key: "amount", render: (_, row) => money(row.amount) }, { title: "原核销", dataIndex: "originalId" },
          { title: "原对账建议", key: "reconciliation", render: (_, row) => row.reconciliationId ? <Button disabled={!relationReady} onClick={() => {
            if (!relationReady || !session.isCurrent("multimodal") || !can("settlements:read") || row.movementId !== recordId || row.enterpriseId !== enterpriseId
              || row.tenantId !== session.data?.tenantId) return;
            navigate("settlement-detail", { enterpriseId, kind: "reconciliations", recordId: row.reconciliationId! });
          }}>查看原建议</Button> : null },
          { title: "操作", key: "action", render: (_, row) => row.kind === "allocate" ? <Button disabled={blocked || !can("settlements:read") || !can("settlements:allocate")
            || !session.isCurrent("multimodal") || !query.isSuccess || query.isPlaceholderData || query.fetchStatus !== "idle"} onClick={() => {
            if (value?.kind !== "movements" || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:allocate")
              || value.data.movement.tenantId !== session.data?.tenantId || value.data.movement.enterpriseId !== enterpriseId
              || value.data.movement.id !== recordId || row.tenantId !== session.data?.tenantId || row.enterpriseId !== enterpriseId || row.movementId !== recordId)
              throw new Error("请先读取当前原款项及正向核销");
            const target = settlementSourceDestination(enterpriseId, "reverse-allocation-from-movement", row.movementId, row.id);
            navigate(target.pageId, target.params);
          }}>纠正错配</Button> : null }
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
          { title: "费用依据", key: "source", render: (_, row) => {
            const source = value.data.chargeSnapshots.find(item => item.chargeId === row.chargeId);
            return source ? `${source.name} · 版本 ${source.revision} · ${at(source.sourceUpdatedAt)}` : "原账单未记录费用版本";
          } },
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
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <SettlementCloseout key={JSON.stringify([queryKey, params])} />;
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

// 仅比较已经过当前读权核验的两个版本。没有快照的字段不取当前配置回填。
function reportEntries(report: Closeout) {
  const entries = new Map<string, { group: string; id: string; name: string; value: string }>();
  const put = (group: string, id: string, name: string, value: string, key = id) =>
    entries.set(JSON.stringify([group, key]), { group, id, name, value });
  const status = (value: boolean | null) => value === null ? "待核" : value ? "完成" : "未完成";
  put("业务", report.business.id, "履约、单证、票据", [report.fulfillmentComplete, report.documentsComplete, report.invoicesComplete].map(status).join(" / "));
  for (const row of report.details?.quantities ?? []) {
    const qty = (n: string | null | undefined) => n == null ? "待核" : `${n} ${row.unit}`;
    put("履约", row.cargoId, row.title ?? "合同数量", `约定 ${qty(row.contracted)}，交付 ${qty(row.delivered)}，剩余 ${qty(row.remaining)}`);
  }
  for (const row of report.contractFees?.rows ?? []) {
    const label = { not_posted: "未入账", draft: "待确认", confirmed: "已确认", void: "已作废", review: "待核", reference_only: "参考价", no_receivable: "核定无应收", commission_cancelled: "委托已取消" }[row.state];
    put(row.direction === "payable" ? "采购" : "销售", row.source.id, row.name,
      `依据第 ${row.contract.version} 版，${label}${row.charge ? `，费用修订 ${row.charge.revision}` : ""}`,
      [row.source.kind, row.source.id, row.source.lineId].join("/"));
  }
  for (const row of report.additionalFees ?? []) put("附加费用", row.basisId, row.name,
    `核准第 ${row.version} 版，含税 ${row.amounts.gross} 元，${row.charge?.state === "confirmed" ? "已确认" : "未确认"}`);
  for (const row of report.balances) put("费用", row.chargeId, "费用余额（元）",
    `含税 ${row.amounts.gross}，净收付 ${row.settledGross}，待收付 ${row.outstandingGross}，确认收入 ${row.recognizedNet}`);
  for (const row of report.movements) put("资金", row.movementId, "原收付款（元）",
    `核实 ${row.confirmedAmount}，核销 ${row.allocatedAmount}，已退 ${row.refundedAmount}，退款占用 ${row.reservedRefundAmount}`);
  for (const row of report.details?.invoiceObligations ?? []) put("票据", row.chargeId, row.direction === "outgoing" ? "销项" : "进项",
    `${obligationStatus.get(row.state) ?? "待核"}，剩余含税额 ${row.remainingGross === null ? "待核" : `${row.remainingGross} 元`}`);
  return entries;
}

function ReportChanges({ saved, current }: { saved: Closeout; current: Closeout }) {
  const original = reportEntries(saved), now = reportEntries(current);
  const changes = Array.from(new Set([...original.keys(), ...now.keys()])).flatMap(key => {
    const a = original.get(key), b = now.get(key);
    if (a?.value === b?.value) return [];
    const entry = b ?? a!;
    return [{ ...entry, key, old: a?.value ?? "该版未列", next: b?.value ?? "当前未列" }];
  });
  return <ListSection title={`第 ${saved.version} 版与当前原账的差异`}>
    {changes.length ? <Table rowKey="key" dataSource={changes} pagination={{ pageSize: 10 }} columns={[
      { title: "事项", dataIndex: "group", ...columnRole.compact(), filters: [...new Set(changes.map(row => row.group))].map(value => ({ text: value, value })), onFilter: (key, row) => row.group === key },
      { title: "来源", key: "source", ...columnRole.primary(166), render: (_, row) => <>{row.name} · <ShortCode value={row.id} /></> },
      { title: `第 ${saved.version} 版`, dataIndex: "old", ...columnRole.text(230) },
      { title: "当前原账", dataIndex: "next", ...columnRole.text(230) }
    ]} /> : <Alert type="info" title={saved.sourceFingerprint === current.sourceFingerprint ? "该版与当前报告依据一致" : "原始依据已变化，已列金额和数量未见差异"} />}
  </ListSection>;
}

function SettlementCloseout() {
  const observer = useFinanceObserver();
  const { params, can, navigate } = useSettlementNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<{ kind: "transport" | "service"; id: string }>();
  const session = useCoreSession(), tenantId = session.data?.tenantId, readable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const locator = BusinessReference.safeParse({ kind: params.projectId ? "transport" : params.businessKind, id: params.businessId });
  const initialBusiness = locator.success ? locator.data : undefined;
  const [scope, setScope] = useState<z.infer<typeof BusinessReference> | undefined>(initialBusiness);
  const [comparedId, setComparedId] = useState<string>();
  const selectedKind = Form.useWatch("kind", form), selectedId = Form.useWatch("id", form);
  const selectionChanged = Boolean(scope && (selectedKind !== scope.kind || selectedId !== scope.id));
  const lifetime = useRef(new AbortController()), [downloadError, setDownloadError] = useState<unknown>(), [downloading, setDownloading] = useState(false);
  useEffect(() => () => lifetime.current.abort(), []);
  const query = useQuery({ retry: false, meta: { liveRefresh: false }, queryKey: [...queryKey, "settlement-closeout", enterpriseId, scope, params.projectId], enabled: readable && Boolean(scope), queryFn: async ({ signal }) => {
    if (!scope || !readable) throw new Error("请先选定当前可读的结单业务");
    if (params.projectId) {
      if (scope.kind !== "transport" || scope.id !== params.businessId || !can("plans:read")) throw new Error("请返回原项目选择本企业的合同");
      const project = ProjectPlansOverview.parse(await request(`/enterprises/${encodeURIComponent(enterpriseId)}/transport-projects/${encodeURIComponent(params.projectId)}/plans`, { signal }));
      if (project.projectId !== params.projectId || project.contracts.filter(row => row.orderId === scope.id && row.own).length !== 1)
        throw new Error("这份合同不在当前项目的本企业范围内");
    }
    const value = CloseoutViewSchema.parse(await request(settlementPath(enterpriseId, "closeout"), { params: scope, signal }));
    if (!session.isCurrent("multimodal") || !can("settlements:read") || params.projectId && !can("plans:read")) throw new Error("当前业务范围已变化，请重新读取");
    if ([value.current, ...value.history].some(report => report.tenantId !== tenantId || report.enterpriseId !== enterpriseId || report.business.kind !== scope.kind || report.business.id !== scope.id))
      throw new Error("结单报告与原企业或业务范围不一致");
    return value;
  } });
  const editor = useCoreForm({ form, permissions: permit("settlements:read"), disabled: downloading, onSave: async values => {
    if (downloading) throw new Error("请等原报告下载结束后再切换结单业务");
    if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("请先取得当前结单业务的读取权限");
    const business = BusinessReference.parse({ kind: values.kind, id: closeoutId(values.kind, values.id) });
    form.setFieldValue("id", business.id);
    setDownloadError(undefined);
    if (scope?.id === business.id && scope.kind === business.kind) await query.refetch();
    else setScope(business);
  } });
  const value = readable && scope && !selectionChanged && query.isSuccess && !query.isPlaceholderData && !query.error ? query.data : undefined;
  const uses = new Map(value?.movementUses?.map(row => [row.movementId, row] as const));
  const payments = value?.current.movements.map(row => ({ ...row, use: uses.get(row.movementId) })) ?? [];
  const conflict = (query.error as { response?: { status?: number } } | null)?.response?.status === 409;
  const feeLink = (recordId: string) => <RowAction disabled={selectionChanged || !value || query.isFetching || downloading || !can("settlements:read")}
    onClick={() => value && navigate("settlement-closeout-charge", { enterpriseId, businessKind: value.current.business.kind,
      businessId: value.current.business.id, recordId })}><ShortCode value={recordId} /></RowAction>;
  const download = async (reportId: string | null) => {
    if (downloading) return;
    setDownloading(true); setDownloadError(undefined);
    try {
      if (!value || selectionChanged || query.fetchStatus !== "idle" || reportId !== null && !value.history.some(report => report.id === reportId)) throw new Error("请先读取同一原业务的结单报告");
      const output = SettlementExportSchema.parse(await request(settlementPath(enterpriseId, "closeout/export"), { method: "post", data: { ...scope, reportId }, signal: lifetime.current.signal, retryAuthentication: false }));
      lifetime.current.signal.throwIfAborted();
      if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("当前结单读取权限已变化，请重新读取报告");
      const url = URL.createObjectURL(new Blob([output.content], { type: output.mediaType }));
      try { const link = document.createElement("a"); link.href = url; link.download = `multimodal-closeout-${BusinessReference.parse(scope).id}.json`; link.click(); } finally { URL.revokeObjectURL(url); }
    } catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
    finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
  };
  return <Form form={form} initialValues={initialBusiness} layout="vertical" {...editor.formProps} onValuesChange={(changed, values) => {
    editor.formProps.onValuesChange?.(changed, values);
    // 切换业务类型后不能把上一张合同的编号带入独立服务查询。
    if (Object.hasOwn(changed, "kind")) form.setFieldValue("id", "");
    setComparedId(undefined);
    setScope(undefined);
    setDownloadError(undefined);
  }}><CorePage actions={[
    { id: "back", kind: "navigate", label: params.projectId && can("plans:read") ? "返回项目结单" : "返回财务", slot: "navigation",
      to: params.projectId && can("plans:read") ? destination("transport-project-plans", { enterpriseId, projectId: params.projectId }) : destination("settlements-enterprise", { enterpriseId }) },
    ...(value && can("orders:read") ? [{ id: "source-contract", kind: "navigate" as const, label: value.current.business.kind === "service" ? "查看服务合同" : "查看运输合同",
      disabled: downloading || query.isFetching, permissions: permit("orders:read"),
      to: destination("orders-detail", { enterpriseId, kind: "order", recordId: value.current.business.id }) }] : []),
    { id: "query", kind: "save", presentation: { control: "button" }, pending: editor.busy, label: "读取当前结单", form, onSave: editor.submit, disabled: downloading || query.isFetching, emphasis: "primary", permissions: permit("settlements:read") },
    ...(!observer && value ? [{ id: "save", kind: "navigate" as const, label: "保存报告或确认结清", permissions: permit("settlements:close"), disabled: selectionChanged || query.fetchStatus !== "idle" || downloading,
      to: destination("settlement-closeout-save", { enterpriseId, businessKind: value.current.business.kind, businessId: value.current.business.id }) }] : []),
    { id: "export", kind: "command", label: "导出当前报告", intent: "review", disabled: !value || selectionChanged || query.fetchStatus !== "idle" || downloading, execute: () => download(null) }
  ]}>
    {Boolean(downloadError) && <Alert type="error" title="结单导出未完成" description={enterpriseOperationFailure(downloadError)} />}
    <FormSection title="结单业务"><Form.Item name="kind" label="业务类型" rules={[{ required: true }]}><Select disabled={downloading || !!params.projectId} options={options({ transport: "运输合同", service: "独立服务委托" })} /></Form.Item>
      <Form.Item name="id" label="原业务编号" dependencies={["kind"]} rules={[
        { required: true, message: "请输入完整合同号或独立服务编号" },
        ({ getFieldValue }) => ({ validator: async (_, input?: string) => {
          const kind = getFieldValue("kind");
          if (input && kind && !BusinessReference.safeParse({ kind, id: closeoutId(kind, input) }).success)
            throw new Error(kind === "transport" ? "请输入完整运输合同号，可包含 MM- 前缀" : "请输入完整独立服务编号");
        } })
      ]}><Input placeholder="运输合同号（可含 MM-）或独立服务编号" disabled={downloading || !!params.projectId} /></Form.Item></FormSection>
    {selectionChanged && <Alert type="info" title="结单业务已修改，请重新读取后再办理" />}
    {scope && conflict &&
      <Alert type="warning" title="当前业务暂不能生成结单报告" description={enterpriseOperationFailure(query.error)} />}
    {scope && !conflict && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack>
      <ListSection title="当前业务与财务状态"><RecordFacts items={[
        { key: "financial", label: "财务", value: <SettlementStatus state={value.current.financialState} /> },
        { key: "fulfillment", label: "履约", value: value.current.fulfillmentComplete === null ? "待核" : value.current.fulfillmentComplete ? "已完成" : "尚未完成" },
        { key: "documents", label: "单证", value: value.current.documentsComplete === null ? "待核" : value.current.documentsComplete ? "已齐备" : "尚待齐备" },
        { key: "invoice", label: "发票", value: value.current.invoicesComplete === null ? "待核" : value.current.invoicesComplete ? "已齐备" : "尚有后续义务" }
      ]} />{value.originalReportChanged && value.financialReview?.state !== "reopened" && <Alert type="info" title="原报告之后出现账务或依据变化" />}
      </ListSection>
      <CloseoutChecklist report={value.current} review={value.financialReview} />
      <CloseoutLines rows={value.lineSummary} />
      <CloseoutSettlementReview review={value.financialReview} enterpriseId={enterpriseId} business={value.current.business} disabled={selectionChanged || query.fetchStatus !== "idle" || downloading} />
      {value.current.contractFees && <CloseoutContractFeeReview value={value.current.contractFees} fingerprint={value.current.sourceFingerprint} disabled={selectionChanged || query.fetchStatus !== "idle" || downloading} />}
      {value.current.additionalFees && <CloseoutAdditionalFeeReview rows={value.current.additionalFees} enterpriseId={enterpriseId} disabled={selectionChanged || query.fetchStatus !== "idle" || downloading} />}
      {value.current.business.kind === "transport" && can("exceptions:read") && <TransportCloseoutWork key={value.current.business.id}
        enterpriseId={enterpriseId} orderId={value.current.business.id} disabled={selectionChanged || query.isFetching || downloading} />}
      <ListSection title="实际费用余额"><Table rowKey="chargeId" pagination={false} dataSource={value.current.balances} columns={[
        { title: "费用编号", dataIndex: "chargeId", ...columnRole.primary(168), render: feeLink }, { title: "确认净额", key: "net", ...columnRole.money(126), render: (_, row) => money(row.amounts.net) }, { title: "含税额", key: "gross", ...columnRole.money(126), render: (_, row) => money(row.amounts.gross) },
        { title: "净收付", key: "settled", ...columnRole.money(126), render: (_, row) => money(row.settledGross) }, { title: "待收付／应退", key: "balance", ...columnRole.money(126), render: (_, row) => money(row.outstandingGross) }
      ]} /></ListSection>
      {payments.length > 0 && <ListSection title="关联收付款"><Table rowKey="movementId" pagination={{ pageSize: 10 }} dataSource={payments} columns={[
        { title: "原款项", key: "id", ...columnRole.primary(155), render: (_, row) => <ShortCode value={row.movementId} /> },
        { title: "业务", key: "kind", ...columnRole.compact(), render: (_, row) => row.use ? ({ receipt: "收款", payment: "付款", recovery: "追偿", compensation: "赔付" })[row.use.kind] : "待核" },
        { title: "状态", key: "state", ...columnRole.status(), render: (_, row) => row.use ? <SettlementStatus state={row.use.state} /> : "待核" },
        { title: "整笔实收付", key: "confirmed", ...columnRole.money(135), render: (_, row) => row.use?.state === "confirmed" ? money(row.confirmedAmount) : "待核" },
        { title: "本合同净核销", key: "allocated", ...columnRole.money(145), render: (_, row) => row.use?.allocated == null ? "待核" : money(row.use.allocated) },
        { title: "本合同待处置", key: "remaining", ...columnRole.money(145), render: (_, row) => row.use?.sourceBound === false ? "非本合同专款" : row.use?.undisposed == null ? "待核" : money(row.use.undisposed) },
        { title: "整笔已退", key: "refunded", ...columnRole.money(), render: (_, row) => money(row.refundedAmount) },
        { title: "整笔退款占用", key: "reserved", ...columnRole.money(135), render: (_, row) => money(row.reservedRefundAmount) },
        { title: "操作", ...columnRole.actions(), render: (_, row) => <RowAction disabled={query.fetchStatus !== "idle" || downloading}
          onClick={() => navigate("settlement-closeout-movement", { enterpriseId, businessKind: value.current.business.kind, businessId: value.current.business.id, movementId: row.movementId })}>查看原款项</RowAction> }
      ]} /></ListSection>}
      {value.current.details && <>
        <CloseoutEvidence report={value.current} disabled={selectionChanged || query.isFetching || downloading} />
        <ListSection title="开票与收票核对"><Table rowKey={row => `${row.direction}:${row.chargeId}`} dataSource={value.current.details.invoiceObligations} pagination={{ pageSize: 10 }} columns={[
          { title: "原费用", dataIndex: "chargeId", ...columnRole.primary(168), render: feeLink }, { title: "方向", dataIndex: "direction", render: value => value === "outgoing" ? "对客销项" : "供应商来票" },
          { title: "剩余含税额", dataIndex: "remainingGross", render: value => value === null ? "待核" : money(value) }, { title: "状态", dataIndex: "state", ...columnRole.status(126), render: value => obligationStatus.get(value) ?? "待核" }, { title: "原依据", dataIndex: "evidence" }
        ]} /></ListSection>
        <ListSection title="关联附件目录"><Table rowKey="attachmentId" dataSource={value.current.details.attachments} pagination={{ pageSize: 10 }} columns={[{ title: "文件", dataIndex: "fileName" }, { title: "原受控引用", dataIndex: "attachmentId" }]} /></ListSection>
      </>}
      <ListSection title="保留的结单版本"><Table rowKey="id" pagination={{ pageSize: 10 }} dataSource={value.history} columns={[
        { title: "版本", dataIndex: "version" }, { title: "保存用途", dataIndex: "financialState", render: state => state === "settled" ? "正式结清确认" : "阶段报告" },
        { title: "保存时间", dataIndex: "createdAt", render: at }, { title: "原依据", dataIndex: "evidence" },
        { title: "操作", ...columnRole.actions(176), render: (_, row) => <RowActions>
          <RowAction disabled={downloading || selectionChanged || query.fetchStatus !== "idle"} onClick={() => setComparedId(comparedId === row.id ? undefined : row.id)}>{comparedId === row.id ? "收起差异" : "对比当前"}</RowAction>
          <RowAction disabled={downloading || selectionChanged || query.fetchStatus !== "idle"} onClick={() => download(row.id)}>导出此版本</RowAction>
        </RowActions> }
      ]} /></ListSection>
      {value.history.filter(row => row.id === comparedId).map(saved => <ReportChanges key={saved.id} saved={saved} current={value.current} />)}
    </RecordDetailStack>}</QueryState>}
  </CorePage></Form>;
}
