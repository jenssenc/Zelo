/** 财务模块表单集中承载原业务动作；确认金额和核销余额来自Core，原unknown只能核收据恢复。 */
import { useFinanceObserver, FinanceObserverNotice } from "../directory-shared";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { isZeroFixedTotal, RevisedFixedTotal } from "../../src/billing/contract-line-pricing";
import { BusinessReference, ChargeDetailSchema, CloseoutDetails, CloseoutViewSchema, MoneyMovementFields, MovementDetailSchema, ReconciliationDraftFields, ReconciliationDraftView, RefundFields, RefundSchema, StatementFields, StatementSchema } from "../../src/settlements/contracts";
import { SettlementReceiptSchema } from "../../src/settlements/receipt-contracts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { destination, directionLabels, options, permit, SettlementDirectorySelect, settlementPath, useSettlementNavigation } from "./shared";
import { reconciliationAllocationSource, settlementForms, type SettlementFormKind } from "./form-definition";
import { statementReplacementSource } from "./statement-replacement";
import { refundApprovalDraftSource } from "./refund-approval-selection";
import { closeoutEvidenceSelection, type AttachmentActivity } from "../attachments";
import { CloseoutFormAttachments } from "./attachments";
import { ClaimMovementSelector } from "./claim-movement";
import { closeoutFeeLocator, closeoutFeeSelection, CloseoutReview, CloseoutSettlementReview, sameCloseoutFeeSource } from "./closeout-review";
import { latestChargePriceReview, OrderFeeSourceFields, RefreshOrderFeeReview, RetainChargeTotalFields } from "./charge-source";
import { CommissionFeeSourceFields } from "./commission-source";
import { ConfirmedChargeSelect } from "./charge-select";
import { RevenuePerformancePicker } from "./revenue-performance";
import { RevenueStageApprovalPicker } from "./revenue-stage-picker";
import { ChargeOriginPicker } from "./charge-origin-picker";
import { StatementPaymentPicker } from "./statement-payment";
import { SettlementMovementFundingPanel, type MovementFundingTarget } from "./movement-funding";
import { FeeSourceReference, SettlementId, type Charge, type ChargeQuantityChangeOption, type ChargeQuantityChangeReference, type MoneyMovement } from "../../src/settlements/contracts";
import { SettlementChargeBasis } from "./charge-basis";
type Values = Record<string, unknown>;
function normalizeAmounts(value: unknown, key = ""): unknown {
  if (["amount", "amountNet", "deductibleTax", "unallocatedAmount", "net", "tax", "gross"].includes(key) && typeof value === "string" && /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(value))
    return `${value.split(".")[0]}.${(value.split(".")[1] ?? "").padEnd(2, "0")}`;
  if (Array.isArray(value)) return value.map(item => normalizeAmounts(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, normalizeAmounts(child, name)]));
  return value;
}
function ChargeQuantityChangeSelect({ values, value, onChange, disabled }: { values: ChargeQuantityChangeOption[];
  value?: ChargeQuantityChangeReference; onChange?(value: ChargeQuantityChangeReference | undefined): void; disabled: boolean }) {
  const selected = values.find(row => row.reference.adjustmentId === value?.adjustmentId);
  return <>
    <Select aria-label="选择本费用对应的原合同减量" allowClear value={selected?.reference.adjustmentId} disabled={disabled}
      options={values.map(row => ({ value: row.reference.adjustmentId,
        label: `${row.appliedAt.replace("T", " ")} · 原合同第 ${row.reference.orderRevision} 版${row.postedAdjustmentId ? " · 已入账" : row.retainedOperationId ? " · 已核价" : ""}`,
        disabled: Boolean(row.postedAdjustmentId || row.retainedOperationId) }))}
      onChange={id => onChange?.(values.find(row => row.reference.adjustmentId === id && !row.postedAdjustmentId && !row.retainedOperationId)?.reference)} />
    {selected && <Table rowKey="lineId" dataSource={selected.lines} pagination={false} columns={[
      { title: "原货物行", dataIndex: "lineId" }, { title: "原有效量", dataIndex: "previousQuantity" }, { title: "减量后", dataIndex: "quantity" },
      { title: "已实收", dataIndex: "receivedQuantity" }, { title: "单位", dataIndex: "unit" }
    ]} />}
  </>;
}
export function SettlementFormPage() {
  return useFinanceObserver() ? <FinanceObserverNotice pageId="settlements-enterprise" /> : <EnterpriseSettlementFormPage />;
}
function EnterpriseSettlementFormPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <SettlementForm key={JSON.stringify([queryKey, params])} />;
}
export function SettlementCloseoutFormPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  if (useFinanceObserver()) return <FinanceObserverNotice pageId="settlements-enterprise" />;
  if (!BusinessReference.safeParse({ kind: params.businessKind, id: params.businessId }).success)
    return <Alert type="warning" title="未找到对应的结单业务，请从原报告重新进入" />;
  return <SettlementForm key={JSON.stringify([queryKey, params])} scopedCloseout />;
}
export function SettlementCloseoutChargeFormPage() {
  const { params, can } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  if (useFinanceObserver()) return <FinanceObserverNotice pageId="settlements-enterprise" />;
  if (!can("settlements:prepare") || !can("settlements:read") || !closeoutFeeLocator(params))
    return <Alert type="warning" title="无法准备这笔费用，请回原结单核对权限和收费行" />;
  return <SettlementForm key={JSON.stringify([queryKey, params])} fromCloseoutFee />;
}
function SettlementForm({ scopedCloseout = false, fromCloseoutFee = false }: { scopedCloseout?: boolean; fromCloseoutFee?: boolean }) {
  const { params, can } = useSettlementNavigation(), { enterpriseId } = params, fromStatement = params.action === "replace-statement",
    recordId = scopedCloseout || fromStatement || fromCloseoutFee ? "new" : params.recordId,
    kind = (scopedCloseout ? "create-closeout" : fromStatement ? "save-statement" : fromCloseoutFee ? "prepare-charge" : params.action) as SettlementFormKind;
  const closeoutLocator = BusinessReference.safeParse({ kind: params.businessKind, id: params.businessId });
  const reconciliationId = kind === "allocate-money" ? params.reconciliationId : undefined;
  const fromRefundApproval = kind === "save-refund" && Boolean(params.refundApprovalId);
  const definition = settlementForms[kind], { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId);
  const queryClient = useQueryClient();
  const session = useCoreSession(), tenantId = session.data?.tenantId;
  const replacementReadable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const [baseline, setBaseline] = useState<{ value: { revision: number; values?: Values; chargeAmounts?: Charge["amounts"]; chargeQuantityChanges?: ChargeQuantityChangeOption[]; sourceStatementRevision?: number; refundApproval?: ReturnType<typeof refundApprovalDraftSource>["approval"]; reconciliation?: { movement: MoneyMovement; fingerprint: string } } | undefined }>();
  const [attachmentActivity, setAttachmentActivity] = useState<AttachmentActivity>({ dirty: false, busy: false }), [attachmentScope, setAttachmentScope] = useState<string>();
  const claimChargeId = kind === "save-movement" && recordId === "new" && SettlementId.safeParse(params.claimChargeId).success ? params.claimChargeId : undefined;
  const [movementPurpose, setMovementPurpose] = useState<"trade" | "claim">(claimChargeId ? "claim" : "trade");
  const [statementPartyKind, setStatementPartyKind] = useState<"customer" | "carrier">();
  const [orderRefreshReady, setOrderRefreshReady] = useState(false);
  const [selectedFeeSource, setSelectedFeeSource] = useState<FeeSourceReference>();
  const sourceDraft = FeeSourceReference.partial().safeParse(Form.useWatch("source", form)), partyDraft = SettlementId.safeParse(Form.useWatch("counterpartyId", form));
  const feeSource = sourceDraft.success ? sourceDraft.data : undefined, counterpartyId = partyDraft.success ? partyDraft.data : undefined;
  const contractSourceKind = feeSource?.kind === "order" || feeSource?.kind === "service" ? feeSource.kind : undefined;
  const statementLines = Form.useWatch("lines", form), hasStatementLines = Array.isArray(statementLines) && statementLines.length > 0;
  const selectsContract = kind === "prepare-charge" && can("orders:read") && Boolean(contractSourceKind);
  const selectsCommission = kind === "prepare-charge" && can("plans:read") && feeSource?.kind === "commission";
  const feeSourceReady = !(selectsContract || selectsCommission) || Boolean(selectedFeeSource && feeSource?.kind === selectedFeeSource.kind
    && feeSource?.id === selectedFeeSource.id && feeSource?.lineId === selectedFeeSource.lineId);
  const businessValue = Form.useWatch("business", form), attachmentBusiness = BusinessReference.safeParse(businessValue);
  const currentAttachmentScope = JSON.stringify(businessValue), changedAttachmentScope = Boolean(attachmentScope && attachmentScope !== currentAttachmentScope);
  const [reviewedCloseout, setReviewedCloseout] = useState<{ scope: string; fingerprint: string }>();
  const sourceReadable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const feeLocator = fromCloseoutFee ? closeoutFeeLocator(params) : undefined;
  const feeDomain = feeLocator?.source.kind === "commission" ? "plans:read" : "orders:read";
  const closeoutFeeReadable = Boolean(feeLocator && sourceReadable && can(feeDomain));
  const readCloseoutFee = async (signal?: AbortSignal) => {
    if (!feeLocator || !tenantId || !sourceReadable || !can(feeDomain)) throw new Error("请先读取本企业原结单及对应合同");
    const value = await request(settlementPath(enterpriseId, "closeout"), { params: feeLocator.business, signal });
    signal?.throwIfAborted();
    if (!session.isCurrent("multimodal") || !can("settlements:read") || !can(feeDomain)) throw new Error("原结单或合同的当前读取权限已变化");
    return closeoutFeeSelection(value, feeLocator, tenantId, enterpriseId);
  };
  const closeoutFeeQuery = useQuery({ queryKey: [...queryKey, "prepare-closeout-fee", enterpriseId, feeLocator], enabled: closeoutFeeReadable,
    refetchOnMount: "always", meta: { liveRefresh: false }, queryFn: ({ signal }) => readCloseoutFee(signal) });
  const closeoutFee = closeoutFeeReadable && closeoutFeeQuery.isSuccess && !closeoutFeeQuery.isPlaceholderData
    && closeoutFeeQuery.fetchStatus === "idle" ? closeoutFeeQuery.data : undefined;
  const closeoutQuery = useQuery({ queryKey: [...queryKey, "settlement-closeout-review", enterpriseId, businessValue],
    enabled: kind === "create-closeout" && attachmentBusiness.success && sourceReadable, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const business = BusinessReference.parse(businessValue), value = CloseoutViewSchema.parse(await request(settlementPath(enterpriseId, "closeout"), { params: business, signal }));
      if (value.current.tenantId !== tenantId || value.current.enterpriseId !== enterpriseId || value.current.business.kind !== business.kind || value.current.business.id !== business.id)
        throw new Error("结单依据与当前企业或原业务不一致");
      return value;
    } });
  const closeoutView = sourceReadable && attachmentBusiness.success && closeoutQuery.isSuccess && !closeoutQuery.isPlaceholderData
    && !closeoutQuery.isFetching && closeoutQuery.fetchStatus === "idle" && closeoutQuery.data.current.tenantId === tenantId && closeoutQuery.data.current.enterpriseId === enterpriseId
    && closeoutQuery.data.current.business.kind === attachmentBusiness.data.kind && closeoutQuery.data.current.business.id === attachmentBusiness.data.id ? closeoutQuery.data : undefined;
  const closeoutValue = closeoutView?.current, closeoutFinancialReview = closeoutView?.financialReview;
  const closeoutChanged = Boolean(closeoutValue && reviewedCloseout?.scope === currentAttachmentScope && reviewedCloseout.fingerprint !== closeoutValue.sourceFingerprint);
  const closeoutReady = kind !== "create-closeout" || Boolean(closeoutValue && reviewedCloseout?.scope === currentAttachmentScope && reviewedCloseout.fingerprint === closeoutValue.sourceFingerprint);
  const closeoutCanConfirm = closeoutReady && Boolean(closeoutFinancialReview && closeoutFinancialReview.state !== "settled" && !closeoutFinancialReview.blockers.length);
  const confirmingCloseout = Form.useWatch("confirmFinancialSettlement", form) === true;
  useEffect(() => {
    if (kind === "create-closeout" && closeoutValue && reviewedCloseout?.scope !== currentAttachmentScope)
      setReviewedCloseout({ scope: currentAttachmentScope, fingerprint: closeoutValue.sourceFingerprint });
  }, [kind, closeoutValue, currentAttachmentScope, reviewedCloseout]);
  const loadsRecord = fromStatement || fromRefundApproval || Boolean(reconciliationId) || recordId !== "new" && Boolean(definition) && !["recognize-revenue", "reverse-revenue", "reverse-allocation", "allocate-cost", "create-closeout"].includes(kind);
  const readSuggestion = async (movement: MoneyMovement, signal?: AbortSignal) => {
    if (!tenantId || !session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("请先取得当前原对账建议的读取权限");
    const id = SettlementId.parse(reconciliationId);
    const value = await request(settlementPath(enterpriseId, `reconciliations/${id}`), { signal });
    if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("原对账建议的读取权限已变化");
    return reconciliationAllocationSource(value, movement, id, tenantId);
  };
  const query = useQuery<{ revision: number; values?: Values; chargeAmounts?: Charge["amounts"]; chargeQuantityChanges?: ChargeQuantityChangeOption[]; reconciliation?: { movement: MoneyMovement; fingerprint: string }; sourceStatementRevision?: number; refundApproval?: ReturnType<typeof refundApprovalDraftSource>["approval"]; sourceStatement?: ReturnType<typeof statementReplacementSource>["source"]; chargeBasis?: Charge; movementFunding?: Omit<MovementFundingTarget, "disabled">; chargeScope?: { counterpartyId: string; direction: "receivable" | "payable"; business?: Charge["business"] | null } }>({ queryKey: [...queryKey, "settlement-form", enterpriseId, kind, recordId, fromStatement ? params.recordId : null, reconciliationId ?? null, fromRefundApproval ? [params.movementId, params.refundApprovalId] : null],
    enabled: loadsRecord && (!(fromStatement || fromRefundApproval || reconciliationId) || replacementReadable), refetchOnMount: reconciliationId || fromRefundApproval ? "always" : undefined, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if ((fromStatement || fromRefundApproval || reconciliationId) && (!tenantId || !replacementReadable || !session.isCurrent("multimodal"))) throw new Error("请先取得当前原账的读取权限");
      if (fromRefundApproval) {
        if (recordId !== "new") throw new Error("请从原核准记录新建退款草稿，已有退款须从原记录办理");
        const movementId = SettlementId.parse(params.movementId), approvalId = SettlementId.parse(params.refundApprovalId);
        const [view, movement] = await Promise.all([
          request(settlementPath(enterpriseId, `movements/${movementId}/refund-approvals`), { signal }),
          request(settlementPath(enterpriseId, `movements/${movementId}`), { signal })
        ]);
        if (!tenantId || !session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("原退款核准的读取权限已变化");
        const prepared = refundApprovalDraftSource(view, movement, { tenantId, enterpriseId, movementId, approvalId });
        return { revision: 0, values: prepared.fields, refundApproval: prepared.approval };
      }
      if (reconciliationId) SettlementId.parse(recordId);
      const result = await request(settlementPath(enterpriseId, `${definition.tab}/${fromStatement ? params.recordId : recordId}`), { signal });
      if (fromStatement) {
        const prepared = statementReplacementSource(result, { tenantId: tenantId!, enterpriseId, statementId: params.recordId });
        return { revision: 0, values: prepared.fields, sourceStatementRevision: prepared.source.revision, sourceStatement: prepared.source };
      }
      const original = <T extends { id: string; enterpriseId: string }>(value: T): T => {
        if (value.enterpriseId !== enterpriseId || value.id !== recordId) throw new Error("财务资料与原企业记录不一致"); return value;
      };
      if (definition.tab === "charges") {
        const detail = ChargeDetailSchema.parse(result), value = original(detail.charge);
        if (kind === "post-charge-adjustment" && (!tenantId || !session.isCurrent("multimodal") || !can("settlements:read")
          || value.tenantId !== tenantId || value.state !== "confirmed" || value.source.kind === "claim"))
          throw new Error("请从当前获权的原已确认费用办理差额入账");
        if (kind === "retain-charge-total" && (!sourceReadable || value.tenantId !== tenantId || value.state !== "confirmed"
          || value.contractPricing?.kind !== "fixed_total" || !latestChargePriceReview(detail.quantityChanges)))
          throw new Error("请从当前已确认费用进入，核对本行最新尚未核价的原减量");
        return { revision: value.revision, chargeBasis: value, chargeAmounts: detail.balance.amounts,
          chargeQuantityChanges: detail.quantityChanges };
      }
      if (definition.tab === "movements") {
        const detail = MovementDetailSchema.parse(result), value = original(detail.movement);
        if (kind === "allocate-money" && value.state !== "confirmed") throw new Error("原款项尚未确认，请先核实银行结果再核销");
        const suggestion = reconciliationId ? await readSuggestion(value, signal) : undefined;
        return { revision: value.revision, values: suggestion?.fields ?? (kind === "save-movement" ? MoneyMovementFields.strip().parse(value) : undefined),
          reconciliation: suggestion ? { movement: value, fingerprint: suggestion.fingerprint } : undefined,
          movementFunding: { enterpriseId: value.enterpriseId, movementId: value.id, movementRevision: value.revision, bankFundingFingerprint: detail.funding.fingerprint },
          chargeScope: { counterpartyId: value.counterpartyId, direction: value.kind === "receipt" ? "receivable" : "payable", business: value.business } };
      }
      if (definition.tab === "refunds") { const value = original(RefundSchema.parse(result)); return { revision: value.revision, values: kind === "save-refund" ? RefundFields.strip().parse(value) : undefined }; }
      if (definition.tab === "reconciliations") { const value = original(ReconciliationDraftView.parse(result).draft); return { revision: value.revision,
        values: { ...ReconciliationDraftFields.strip().parse(value), replacesId: value.id } }; }
      const value = original(StatementSchema.parse(result)); return { revision: value.revision, values: kind === "save-statement" ? StatementFields.strip().parse(value) : undefined };
    } });
  const retention = kind === "retain-charge-total" ? latestChargePriceReview(query.data?.chargeQuantityChanges) : undefined;
  const viewedRetention = kind === "retain-charge-total" ? latestChargePriceReview(baseline?.value?.chargeQuantityChanges) : undefined;
  const unavailable = !definition || loadsRecord && (!query.data || query.isFetching || Boolean(query.error))
    || fromCloseoutFee && !closeoutFee?.canPrepare
    || kind === "retain-charge-total" && (!sourceReadable || !retention || !query.isSuccess || query.isPlaceholderData || query.fetchStatus !== "idle")
    || (fromStatement || fromRefundApproval || reconciliationId) && (!replacementReadable || !query.isSuccess || query.isPlaceholderData || query.fetchStatus !== "idle")
    || fromStatement && query.data?.sourceStatement?.tenantId !== tenantId
    || fromRefundApproval && query.data?.refundApproval?.tenantId !== tenantId
    || Boolean(reconciliationId && query.data?.reconciliation?.movement.tenantId !== tenantId);
  const changed = Boolean(baseline?.value && query.data && (baseline.value.revision !== query.data.revision
    || kind === "retain-charge-total" && JSON.stringify(viewedRetention?.reference) !== JSON.stringify(retention?.reference)
    || fromStatement && baseline.value.sourceStatementRevision !== query.data.sourceStatementRevision
    || reconciliationId && baseline.value.reconciliation?.fingerprint !== query.data.reconciliation?.fingerprint));
  const refreshOrderCharge = kind === "refresh-charge" && query.data?.chargeBasis?.source.kind === "order" ? query.data.chargeBasis : undefined;
  const refreshScopeReady = !refreshOrderCharge || orderRefreshReady;
  const editor = useCoreForm({ form, permissions: permit(definition?.permission ?? "settlements:read"), disabled: !baseline || unavailable || changed || !closeoutReady || !feeSourceReady || !refreshScopeReady || attachmentActivity.busy || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      if (!baseline || unavailable || changed || !closeoutReady || attachmentActivity.busy) throw new Error("请先完成当前原账和文件核对");
      if (!feeSourceReady || !refreshScopeReady) throw new Error("请先读取并核对原合同费用行");
      if (kind === "post-charge-adjustment" && (!tenantId || !session.isCurrent("multimodal") || !can("settlements:read")
        || !can("settlements:confirm") || query.data?.chargeBasis?.tenantId !== tenantId))
        throw new Error("当前原费用或核准权限已变化，请重新核对");
      if (kind === "create-closeout" && changedAttachmentScope) throw new Error("原结单业务已变化，请按当前业务重新选入附件");
      const fields = normalizeAmounts({ ...form.getFieldsValue(true), ...values }) as Values;
      if (fromCloseoutFee) {
        if (!closeoutFee?.canPrepare || !sameCloseoutFeeSource(FeeSourceReference.parse(fields.source), closeoutFee.row.source))
          throw new Error("本次费用须沿已核对的原结单收费行准备");
        const fresh = await readCloseoutFee();
        if (!fresh.canPrepare || !can("settlements:prepare")) throw new Error("原结单已变化或已有入账记录，请回原报告重新核对");
        fields.source = fresh.row.source;
      }
      if (kind === "post-charge-adjustment" && fields.quantityChange && !query.data?.chargeQuantityChanges?.some(row =>
        !row.postedAdjustmentId && !row.retainedOperationId && JSON.stringify(row.reference) === JSON.stringify(fields.quantityChange)))
        throw new Error("原合同减量与本笔费用的核对依据已变化，请重新选择");
      if (kind === "retain-charge-total") {
        const approval = RevisedFixedTotal.parse(fields.revisedFixedTotal);
        if (!sourceReadable || !can("settlements:confirm") || !retention || query.data?.chargeBasis?.tenantId !== tenantId
          || JSON.stringify(retention.reference) !== JSON.stringify(approval.quantityChange)
          || JSON.stringify(query.data?.chargeAmounts) !== JSON.stringify(approval.amounts))
          throw new Error("请按当前原减量及费用金额重新核对双方确认凭据");
        fields.decision = "retain_fixed_total";
      }
      if (kind === "allocate-money" && recordId !== "new" && (fields.movementId !== recordId || query.data?.movementFunding?.movementId !== recordId))
        throw new Error("本次核销须沿当前已读原款项办理，请从对应款项详情重新进入");
      if (reconciliationId) {
        const previous = baseline.value?.reconciliation;
        if (!previous || !can("settlements:allocate")) throw new Error("请核对已读对账建议及当前核销权限");
        const current = await readSuggestion(previous.movement);
        if (!can("settlements:allocate") || current.fingerprint !== previous.fingerprint) throw new Error("原对账建议已有变化，请返回建议重新核对");
      }
      if (kind === "create-closeout") {
        const business = BusinessReference.parse(fields.business);
        if (scopedCloseout && (!closeoutLocator.success || business.kind !== closeoutLocator.data.kind || business.id !== closeoutLocator.data.id))
          throw new Error("结单业务已变化，请从对应报告重新进入");
        if (!can("settlements:read") || !can("settlements:close") || !closeoutValue || business.kind !== closeoutValue.business.kind || business.id !== closeoutValue.business.id)
          throw new Error("请先读取并核对当前原业务的结单依据");
        if (fields.confirmFinancialSettlement === true && !closeoutCanConfirm) throw new Error("当前仍有结清待办或缺少核对结果，可先保存阶段报告");
        fields.sourceFingerprint = reviewedCloseout!.fingerprint;
      }
      if (kind === "save-movement" && movementPurpose === "claim" && !MoneyMovementFields.shape.claim.unwrap().safeParse(fields.claim).success)
        throw new Error("请先读取并选入本企业的原理赔费用引用");
      if (kind === "save-movement" || kind === "save-statement") fields.currency = "CNY";
      if (kind === "save-movement" && !((fields.business as { kind?: string } | null)?.kind)) fields.business = null;
      if (kind === "allocate-cost") fields.replacesId ||= null;
      if (kind === "save-refund") fields.allocations ??= [];
      if (fromRefundApproval) {
        const approval = baseline.value?.refundApproval, selections = fields.allocations as { allocationId?: string }[];
        if (!approval || !replacementReadable || !session.isCurrent("multimodal") || !can("settlements:prepare")
          || approval.id !== params.refundApprovalId || approval.movementId !== params.movementId || approval.tenantId !== tenantId
          || fields.movementId !== approval.movementId || fields.accountId !== approval.account.id || fields.changeSourceId !== approval.id
          || fields.unallocatedAmount !== "0.00" || !Array.isArray(selections) || selections.length !== 1 || selections[0]?.allocationId !== approval.allocationId)
          throw new Error("退款草稿须保留已读核准的原款项、账户及核销范围");
      }
      if (kind === "save-statement") fields.replacesId ||= null;
      if (fromStatement && (!session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:reconcile")
        || !query.data?.sourceStatement || query.data.sourceStatement.tenantId !== tenantId || fields.replacesId !== params.recordId
        || fields.counterpartyId !== query.data.sourceStatement.counterpartyId || fields.direction !== query.data.sourceStatement.direction))
        throw new Error("替代草稿须保留已读原账单和原双方关系，请从原单重新办理");
      if (kind === "save-reconciliation") { fields.replacesId ||= null; fields.statementId ||= null; }
      if (kind === "verify-movement") fields.bankReference ||= null;
      if (kind === "refund-result") { fields.resultReference ||= null; fields.resultAt ??= null; }
      const revisable = ["save-movement", "save-refund", "save-statement"].includes(kind);
      const hasExpected = revisable || kind === "retain-charge-total" || ["refresh-charge", "decide-charge", "adjust-charge", "post-charge-adjustment", "deductible-tax", "verify-movement", "submit-refund", "cancel-refund", "refund-result", "submit-statement", "confirm-statement", "dispute-statement"].includes(kind);
      const parsed = definition.schema.parse({ ...fields, operationId: crypto.randomUUID(), ...(hasExpected ? { expectedRevision: baseline.value?.revision ?? 0 } : {}),
        ...(revisable && recordId !== "new" ? { id: recordId } : {}) });
      const { operationId: _operationId, ...body } = parsed;
      return operation.execute(settlementPath(enterpriseId, definition.path.replace(":recordId", recordId)), body);
    } });
  useEffect(() => {
    if (baseline || unavailable) return;
    const initial: Values = query.data?.values ?? (kind === "save-reconciliation" ? { chargeIds: [], replacesId: null, statementId: null } : kind === "save-movement" ? { currency: "CNY", business: null } : kind === "save-refund" ? { allocations: [] }
      : kind === "save-statement" ? { currency: "CNY", replacesId: null, lines: [] } : kind === "allocate-money" ? { movementId: recordId === "new" ? undefined : recordId, lines: [] }
      : kind === "recognize-revenue" ? { chargeId: recordId === "new" ? undefined : recordId } : kind === "reverse-revenue" || kind === "reverse-allocation" ? { originalId: recordId === "new" ? undefined : recordId }
      : kind === "verify-movement" ? { bankReference: null } : kind === "refund-result" ? { resultReference: null, resultAt: null } : kind === "allocate-cost" ? { items: [] }
      : kind === "prepare-charge" ? { source: closeoutFee?.row.source ?? { kind: "order" } }
      : kind === "create-closeout" && closeoutLocator.success ? { business: closeoutLocator.data } : {});
    form.setFieldsValue(initial); setBaseline({ value: query.data }); editor.markClean();
    if (kind === "save-movement" && initial.claim) setMovementPurpose("claim");
  }, [unavailable, query.data, baseline, closeoutFee]);
  const baseLocked = !baseline || unavailable || changed || editor.busy || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(definition?.permission ?? "settlements:read");
  const locked = baseLocked || attachmentActivity.busy;
  const movementKind = Form.useWatch("kind", form), direction = Form.useWatch("direction", form), result = Form.useWatch("result", form);
  const adjustmentBasis = Form.useWatch(["basis", "kind"], form);
  const adjustmentDirection = Form.useWatch("kind", form);
  const quantityChangesReady = !unavailable && !changed && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const revenueChargeId = Form.useWatch("chargeId", form);
  const text = (name: string | (string | number)[], label: string, required = true, extra?: string) => <Form.Item name={name} label={label} rules={[{ required }]} extra={extra}><Input disabled={locked} /></Form.Item>;
  const amount = (name: string | (string | number)[], label: string) => <Form.Item name={name} label={label} rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/, message: "填写非负金额，最多两位小数" }]}>
    <Input disabled={locked} inputMode="decimal" /></Form.Item>;
  const select = (name: string | (string | number)[], label: string, values: Record<string, string>, required = true, fixed = false) => <Form.Item name={name} label={label} rules={[{ required }]}><Select disabled={locked || fixed} allowClear={!required} options={options(values)} /></Form.Item>;
  const date = (name: string | (string | number)[], label: string, required = true, preserve = true) => <Form.Item name={name} label={label} rules={[{ required }]} preserve={preserve}
    getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}><DatePicker showTime disabled={locked} /></Form.Item>;
  const business = (base: (string | number)[] = [], optional = false) => <>{select([...base, "business", "kind"], "业务类型", { transport: "运输主订单", service: "独立服务委托" }, !optional)}{text([...base, "business", "id"], "业务单号", !optional)}</>;
  const evidence = <Form.Item name={kind === "save-movement" ? "voucherEvidence" : "evidence"} label="真实依据与处理说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea maxLength={2000} disabled={locked} /></Form.Item>;
  const list = (name: "lines" | "allocations", label: string, field: "chargeId" | "allocationId") => <Form.List name={name}>{(fields, controls) => <FormSection title={label}>
    {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}行`}>{field === "chargeId"
      ? <Form.Item name={[item.name, field]} label="原已确认费用" rules={[{ required: true }]}><ConfirmedChargeSelect enterpriseId={enterpriseId} disabled={locked}
        counterpartyId={kind === "save-statement" ? counterpartyId : query.data?.chargeScope?.counterpartyId}
        business={kind === "allocate-money" ? query.data?.chargeScope?.business ?? undefined : undefined}
        direction={kind === "save-statement" ? direction === "receivable" || direction === "payable" ? direction : undefined : query.data?.chargeScope?.direction} /></Form.Item>
      : text([item.name, field], "原正向核销编号")}{amount([item.name, "amount"], "本次金额（元）")}
      <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此行</Button></FormSection>)}<Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>增加一行</Button></FormSection>}</Form.List>;
  const receipt = operation.receipt ? SettlementReceiptSchema.parse(operation.receipt) : undefined;
  const chargePricing = query.data?.chargeBasis?.contractPricing;
  const zeroDecision = kind === "decide-charge" && query.data?.chargeBasis?.amounts.gross === "0.00"
    && chargePricing?.kind === "fixed_total" && isZeroFixedTotal(chargePricing.revisedTotal);
  const returnToRow = recordId !== "new" && definition && ["refresh-charge", "decide-charge", "retain-charge-total", "adjust-charge", "post-charge-adjustment", "recognize-revenue", "deductible-tax", "save-movement", "verify-movement",
    "allocate-money", "save-refund", "submit-refund", "cancel-refund", "refund-result", "save-statement", "submit-statement",
    "confirm-statement", "dispute-statement", "save-reconciliation"].includes(kind) && !reconciliationId && !fromRefundApproval;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: scopedCloseout || fromCloseoutFee ? "返回原结单" : returnToRow ? "返回原账务记录" : "返回财务", slot: "navigation",
    to: scopedCloseout || fromCloseoutFee ? destination("settlement-closeout-business", { enterpriseId, businessKind: params.businessKind, businessId: params.businessId })
      : returnToRow ? destination("settlement-detail", { enterpriseId, kind: definition.tab, recordId })
      : destination("settlements-enterprise", { enterpriseId }) }];
  const preparedCloseoutCharge = fromCloseoutFee && receipt?.settlement.kind === "charge" && receipt.settlement.value.tenantId === tenantId
    && receipt.settlement.value.enterpriseId === enterpriseId && feeLocator && sameCloseoutFeeSource(receipt.settlement.value.source, feeLocator.source)
    ? receipt.settlement.value.id : undefined;
  const originalCloseoutChargeId = preparedCloseoutCharge ?? closeoutFee?.row.charge?.id;
  if (sourceReadable && originalCloseoutChargeId && feeLocator) actions.push({ id: "closeout-original-charge", kind: "navigate", label: "查看原费用并继续办理", permissions: permit("settlements:read"),
    to: destination("settlement-closeout-charge", { enterpriseId, businessKind: feeLocator.business.kind, businessId: feeLocator.business.id, recordId: originalCloseoutChargeId }) });
  if (reconciliationId) actions.push({ id: "source-reconciliation", kind: "navigate", label: "返回原对账建议", slot: "navigation",
    to: destination("settlement-detail", { enterpriseId, kind: "reconciliations", recordId: reconciliationId }) });
  if (fromRefundApproval) actions.push({ id: "source-refund-approval", kind: "navigate", label: "返回原退款核准", slot: "navigation",
    to: destination("settlement-refund-change-approvals", { enterpriseId, movementId: params.movementId }) });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", intent: "review", execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (!receipt) actions.push({ id: "submit", kind: "save", label: definition?.title ?? "办理", form, onSave: editor.submit, emphasis: "primary", disabled: locked || !closeoutReady || kind === "create-closeout" && confirmingCloseout && !closeoutCanConfirm || !feeSourceReady || !refreshScopeReady, permissions: permit(definition?.permission ?? "settlements:read") });
  if (kind === "allocate-money" && recordId !== "new" && !operation.unknown && !receipt) actions.push({ id: "refresh-funding", kind: "command", label: "刷新原款项及占额", slot: "tools", intent: "refresh",
    disabled: query.isFetching || editor.busy || operation.busy, execute: async () => {
      const current = await query.refetch({ throwOnError: true });
      await queryClient.invalidateQueries({ queryKey: [...queryKey, "settlement-movement-funding", enterpriseId, recordId] }); return current;
    } });
  if (changed && !operation.unknown && !receipt) actions.push({ id: "current", kind: "navigate", label: "查看当前原记录",
    to: destination("settlement-detail", { enterpriseId, kind: definition.tab, recordId: fromStatement ? params.recordId : recordId }) });
  if (receipt) {
    const result = receipt.settlement;
    const target = result.kind === "charge" ? { kind: "charges", recordId: result.value.id }
      : result.kind === "revenue" ? { kind: "charges", recordId: result.value.chargeId }
      : result.kind === "movement" ? { kind: "movements", recordId: result.value.id }
      : result.kind === "allocation" ? { kind: "movements", recordId: result.values[0].movementId }
      : result.kind === "refund" ? { kind: "refunds", recordId: result.value.id }
      : result.kind === "statement" ? { kind: "statements", recordId: result.value.id }
      : result.kind === "reconciliation" ? { kind: "reconciliations", recordId: result.value.id } : undefined;
    if (target) actions.push({ id: "saved", kind: "navigate", label: "查看原结果并继续办理", to: destination("settlement-detail", { enterpriseId, ...target }) });
  }
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown || attachmentActivity.dirty} busy={editor.busy || operation.busy || attachmentActivity.busy} />
    <CorePage<Values> title={fromCloseoutFee ? "准备原结单费用" : fromStatement ? "编制关联替代账单" : definition?.title} actions={actions}>
      {fromCloseoutFee && !closeoutFeeReadable && <Alert type="warning" title="当前无法读取原收费行" description="请从当前已核对的结单重新选择该行。" />}
      {fromCloseoutFee && closeoutFeeReadable && <QueryState loading={closeoutFeeQuery.isPending || closeoutFeeQuery.isFetching} error={closeoutFeeQuery.error}
        onRetry={() => closeoutFeeQuery.refetch({ throwOnError: true })}>
        {closeoutFee && !receipt && <Alert type={closeoutFee.canPrepare ? "info" : "warning"} title={closeoutFee.row.name}
          description={closeoutFee.row.charge ? "这条收费行已有原费用，请进入原记录办理。"
            : closeoutFee.changed ? "原结单依据已变化，请返回原报告核对当前收费行。" : closeoutFee.row.note} />}
      </QueryState>}
      {fromStatement && !replacementReadable && <Alert type="warning" title="当前没有读取原账单的权限" />}
      {reconciliationId && !replacementReadable && <Alert type="warning" title="当前没有读取原对账建议的权限" />}
      {reconciliationId && !unavailable && !receipt && <Alert type="info" title="已带入原对账建议" description="核对逐笔金额和当前资金后，补充本次办理依据再提交。" />}
      {fromRefundApproval && !replacementReadable && <Alert type="warning" title="当前没有读取原退款核准的权限" />}
      {loadsRecord && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {receipt && <Alert type="success" title="已保存原业务结果" description={`操作号 ${receipt.operationId}`} />}
      {changed && !receipt && <Alert type="warning" title="原账记录已有新修订" description={`本页输入仍绑定修订${fromStatement ? baseline!.value!.sourceStatementRevision : baseline!.value!.revision}；当前为修订${fromStatement ? query.data!.sourceStatementRevision : query.data!.revision}，请查看当前原记录后重新办理。`} />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，不要重新提交。`} />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认本次办理成功" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      {["decide-charge", "refresh-charge", "adjust-charge", "retain-charge-total", "post-charge-adjustment", "deductible-tax"].includes(kind) && query.data?.chargeBasis
        && !unavailable && !changed && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" && <FormSection title="原费用及计费依据">
          <SettlementChargeBasis charge={query.data.chargeBasis} />
        </FormSection>}
      {fromStatement && query.data?.sourceStatement && !unavailable && !changed && <Alert type="info" title="编制原账单的关联替代草稿"
        description={`原账单 ${query.data.sourceStatement.id} · ${query.data.sourceStatement.seller.legalName} → ${query.data.sourceStatement.buyer.legalName} · 原归集 CNY ${query.data.sourceStatement.amount}。逐行填写本次金额；保存草稿不替代原单，原单和新单的确认依据分别保留。`} />}
      <FormSection title="办理内容">
        {kind === "save-reconciliation" && <>{text("movementId", "原收付款凭证编号")}{text("statementId", "原对账单编号（可选）", false)}{text("replacesId", "关联上一版建议（可选）", false)}
          <Alert type="info" title="只保存核对候选，不占用资金、不核销" description="建议核原合同、款项可分配余额及费用未清额，扣除原待付和分配占用；保存后可查看来源是否变化，实际办理仍走原财务核销入口。" /></>}
        {kind === "prepare-charge" && <><Form.Item name={["source", "kind"]} label="实际交易来源" rules={[{ required: true }]}>
          <Select disabled={locked || fromCloseoutFee} options={options({ order: "主订单", service: "服务委托", commission: "分段委托", job: "作业", claim: "已确认索赔" })}
            onChange={() => { form.setFieldsValue({ source: { id: undefined, lineId: undefined } }); form.setFieldValue("revisedFixedTotal", undefined); setSelectedFeeSource(undefined);
              editor.formProps.onValuesChange?.({ source: form.getFieldValue("source") }, form.getFieldsValue(true)); }} /></Form.Item>
          {selectsContract && contractSourceKind ? <OrderFeeSourceFields enterpriseId={enterpriseId} kind={contractSourceKind} fixedSource={fromCloseoutFee} disabled={locked} onReady={setSelectedFeeSource}
            onChange={() => editor.formProps.onValuesChange?.({ source: form.getFieldValue("source") }, form.getFieldsValue(true))} />
            : selectsCommission ? <CommissionFeeSourceFields enterpriseId={enterpriseId} fixedSource={fromCloseoutFee} disabled={locked} onReady={setSelectedFeeSource}
              onChange={() => editor.formProps.onValuesChange?.({ source: form.getFieldValue("source") }, form.getFieldsValue(true))} />
              : !fromCloseoutFee && <>{text(["source", "id"], "原来源编号")}{text(["source", "lineId"], "原费用行编号")}</>}</>}
        {refreshOrderCharge && <RefreshOrderFeeReview charge={refreshOrderCharge} disabled={locked} onReady={setOrderRefreshReady} />}
        {kind === "decide-charge" && <>
          {zeroDecision && <Alert type="info" title="双方核价结果为零元" description="核定后记录本收费行无应收。已经收到的预付款仍需另行办理。" />}
          {select("decision", "处理方式", zeroDecision
            ? { confirm_no_receivable: "核定无应收", void: "作废尚未确认费用" }
            : { confirm: "确认实际应收应付", void: "作废尚未确认费用" })}
        </>}
        {kind === "retain-charge-total" && sourceReadable && viewedRetention && baseline?.value?.chargeAmounts
          && <RetainChargeTotalFields change={viewedRetention} amounts={baseline.value.chargeAmounts} disabled={locked} />}
        {kind === "adjust-charge" && text("sourceId", "已确认费用变更编号", true, "变更金额从原已确认记录读取，保留原费用不覆盖。")}
        {kind === "post-charge-adjustment" && <>
          {query.data?.chargeAmounts && !unavailable && <Alert type="info" title={`当前原费用含税 ${query.data.chargeAmounts.gross} 元`}
            description={`未税 ${query.data.chargeAmounts.net} 元，税额 ${query.data.chargeAmounts.tax} 元。填写已核实的本次差额。`} />}
          {select("kind", "调整方向", { debit: "补收或补付", credit: "冲减" })}
          {select(["basis", "kind"], "核实依据", { contract_term: "已签原合同的适用条款", counterparty_confirmation: "双方已确认的变更" })}
          {text(["basis", "reference"], "原依据编号及费用行号")}
          {adjustmentBasis === "counterparty_confirmation" && <>
            <Form.Item name={["basis", "confirmedBy"]} label="对方确认人" preserve={false} rules={[{ required: true }]}><Input disabled={locked} maxLength={160} /></Form.Item>
            {date(["basis", "confirmedAt"], "对方实际确认时间", true, false)}
            {adjustmentDirection === "credit" && Boolean(baseline?.value?.chargeQuantityChanges?.length || query.data?.chargeQuantityChanges?.length) && <>
              <Form.Item name="quantityChange" label="关联已生效的原合同减量（可选）" preserve={false}>
                <ChargeQuantityChangeSelect values={quantityChangesReady ? query.data?.chargeQuantityChanges ?? [] : []} disabled={locked || !quantityChangesReady} />
              </Form.Item>
              <Alert type="info" title="减量只用于核对原业务范围" description="请按双方确认的价税差额及原凭据入账；数量变化不自动计算冲减或退款。" />
            </>}
          </>}
          {date("occurredAt", "本次差额发生时间")}
          {amount(["amounts", "net"], "差额未税金额（元）")}{amount(["amounts", "tax"], "差额税额（元）")}{amount(["amounts", "gross"], "差额含税金额（元）")}
          {text("reason", "调整原因")}
        </>}
        {kind === "deductible-tax" && amount("deductibleTax", "已核实可抵扣税额（元）")}
        {kind === "recognize-revenue" && <>
          <Form.Item name="chargeId" label="原已确认销售费用" rules={[{ required: true }]}>
            <ConfirmedChargeSelect enterpriseId={enterpriseId} direction="receivable" disabled={locked} />
          </Form.Item>
          <RevenuePerformancePicker enterpriseId={enterpriseId} chargeId={revenueChargeId} disabled={locked} onSelect={option => {
            const fields = { performanceId: option.basis.source.id }; form.setFieldsValue(fields);
            editor.formProps.onValuesChange?.(fields, form.getFieldsValue(true));
          }} />
          <RevenueStageApprovalPicker enterpriseId={enterpriseId} chargeId={revenueChargeId} disabled={locked} onSelect={value => {
            const fields = { performanceId: value.performanceId }; form.setFieldsValue(fields);
            editor.formProps.onValuesChange?.(fields, form.getFieldsValue(true));
          }} />
          {text("performanceId", "实际履约节点编号")}{amount("amountNet", "本次确认收入净额（元）")}{date("recognizedAt", "收入确认日期")}
        </>}
        {kind === "reverse-revenue" && <>{text("originalId", "原收入确认编号")}{amount("amountNet", "本次冲减净额（元）")}{date("recognizedAt", "冲减日期")}</>}
        {kind === "save-movement" && <>
          <Form.Item label="款项用途"><Select value={movementPurpose} disabled={locked || Boolean(baseline?.value?.values?.claim) || Boolean(claimChargeId)}
            options={options({ trade: "运输或服务收付", claim: "原理赔赔付或追偿" })} onChange={purpose => {
              if (purpose !== "trade" && purpose !== "claim" || purpose === movementPurpose) return;
              setMovementPurpose(purpose); form.setFieldsValue({ claim: undefined, kind: undefined, counterpartyId: undefined, business: null });
              editor.formProps.onValuesChange?.({ claim: undefined, kind: undefined, counterpartyId: undefined, business: null }, form.getFieldsValue(true));
            }} /></Form.Item>
          {movementPurpose === "claim" && !baseline?.value?.values?.claim && <ClaimMovementSelector enterpriseId={enterpriseId} initialChargeId={claimChargeId} disabled={locked} onSelect={source => {
            form.setFieldsValue(source.fields); editor.formProps.onValuesChange?.(source.fields, form.getFieldsValue(true));
          }} />}
          {movementPurpose === "trade" && recordId === "new" && params.statementId && <StatementPaymentPicker enterpriseId={enterpriseId} statementId={params.statementId} disabled={locked} onSelect={source => {
            form.setFieldsValue(source.fields); editor.formProps.onValuesChange?.(source.fields, form.getFieldsValue(true));
          }} />}
          {movementPurpose === "trade" && recordId === "new" && !params.statementId && <ChargeOriginPicker enterpriseId={enterpriseId} purpose="movement" disabled={locked} onSelect={source => {
            form.setFieldsValue(source.movement); editor.formProps.onValuesChange?.(source.movement, form.getFieldsValue(true));
          }} />}
          <Form.Item name="kind" label="款项方向" rules={[{ required: true }]}><Select disabled={locked || movementPurpose === "claim"}
            options={options(movementPurpose === "claim" ? { receipt: "供应商追偿收款", payment: "客户赔付付款" } : { receipt: "客户收款／预收", payment: "供应商付款／预付" })} /></Form.Item>
          <Form.Item name="counterpartyId" label={movementPurpose === "claim" ? "原理赔往来主体" : "原合同客户或供应商"} rules={[{ required: true }]}>
            {movementPurpose === "claim" ? <Input disabled /> : <SettlementDirectorySelect enterpriseId={enterpriseId} kind={movementKind === "payment" ? "carrier" : "customer"} disabled={locked} />}
          </Form.Item>
          {movementPurpose === "claim" && <><Form.Item name={["claim", "id"]} label="原理赔编号" rules={[{ required: true }]}><Input disabled /></Form.Item>
            <Form.Item name={["claim", "revision"]} label="原理赔修订" rules={[{ required: true }]}><Input disabled /></Form.Item></>}
          <Form.Item name="accountId" label="本企业已核实账户" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind="account" disabled={locked} /></Form.Item>
          {movementPurpose === "claim" ? <><Form.Item name={["business", "kind"]} label="原业务类型" rules={[{ required: true }]}><Select disabled options={options({ transport: "运输主订单" })} /></Form.Item>
            <Form.Item name={["business", "id"]} label="原理赔合同编号" rules={[{ required: true }]}><Input disabled /></Form.Item></> : business([], true)}
          {amount("amount", "款项金额（元）")}{text("actualPayer", "实际付款人")}{text("actualPayee", "实际收款人")}{date("occurredAt", "凭证发生时间")}
          <Alert type="info" title="凭证保存为待核实" description="实际代付人不改变合同债务主体，须另由财务核实银行记录后确认。" />
        </>}
        {kind === "verify-movement" && <>{select("decision", "银行核实结论", { confirm: "已核实实际到账／付款", reject: "已核实拒绝该凭证", unknown: "结果尚未核明" })}{text("bankReference", "银行原流水或核实引用", false)}</>}
        {kind === "allocate-money" && <Form.Item name="movementId" label="原已确认款项编号" rules={[{ required: true }]}><Input disabled={locked || recordId !== "new"} /></Form.Item>}
        {kind === "reverse-allocation" && <>{text("originalId", "原正向核销编号")}{amount("amount", "错配冲销金额（元）")}<Alert type="info" title="错配冲销不代表退款" description="只恢复原款项可分配余额；真实退款须走原退款占用及结果登记。" /></>}
        {kind === "save-refund" && !fromRefundApproval && <>{text("movementId", "原已确认款项编号")}
          <Form.Item name="accountId" label="退款所用本企业账户" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind="account" disabled={locked} /></Form.Item>
          {amount("unallocatedAmount", "原预收预付未核销部分退款（元）")}{text("changeSourceId", "已确认取消、减量或其他退款依据编号")}{text("reason", "退款原因")}
          <Alert type="info" title="草稿不占退款额" description="正式提交后占用原可退余额；unknown不释放占用，成功后只反向冲减一次原核销。" /></>}
        {fromRefundApproval && query.data?.refundApproval && !unavailable && <FormSection title="按原财务核准准备退款">
          <RecordFacts items={[
            { key: "reference", label: "原核准单号及行号", value: query.data.refundApproval.decisionReference },
            { key: "amount", label: "原核准金额", value: `CNY ${query.data.refundApproval.maximumAmount}` },
            { key: "account", label: "customerId" in query.data.refundApproval ? "原收款账户" : "原付款及退回账户", value: `${query.data.refundApproval.account.bankName} · ${query.data.refundApproval.account.accountName}` },
            { key: "evidence", label: "原核准凭据", value: query.data.refundApproval.evidence }
          ]} />
          {["movementId", "accountId", "changeSourceId", "unallocatedAmount"].map(name => <Form.Item key={name} name={name} hidden><Input /></Form.Item>)}
          <Form.Item name={["allocations", 0, "allocationId"]} hidden><Input /></Form.Item>
          {amount(["allocations", 0, "amount"], "本次退款金额（元）")}{text("reason", "退款原因")}
          <Alert type="info" title="保存草稿后仍须提交占额并登记实际退款结果" description="原核准金额不代表当前可退余额。草稿绑定原收付账户及核销，实际金额和剩余核准额度由原退款服务复核。" />
        </FormSection>}
        {kind === "refund-result" && <>{select("result", "真实退款结果", { unknown: "仍待核实", succeeded: "已核实实际退款", failed: "已核实确定失败" })}{text("resultReference", "银行原退款或失败回执", result !== "unknown")}{date("resultAt", "结果发生时间", result !== "unknown")}</>}
        {kind === "save-statement" && <>{recordId === "new" && !fromStatement && <ChargeOriginPicker enterpriseId={enterpriseId} purpose="statement" disabled={locked || hasStatementLines} onSelect={source => {
            if ((form.getFieldValue("lines") ?? []).length) throw new Error("账单已有费用行，请先核对当前对账主体");
            const fields = { ...source.statement, lines: [{ chargeId: source.charge.id }] };
            setStatementPartyKind(source.charge.direction === "receivable" ? "customer" : "carrier");
            form.setFieldsValue(fields); editor.formProps.onValuesChange?.(fields, form.getFieldsValue(true));
          }} />}{select("direction", "账单方向", directionLabels, true, fromStatement)}
          {!fromStatement && <Form.Item label="往来主体类型"><Select value={statementPartyKind ?? (direction === "payable" ? "carrier" : "customer")} disabled={locked}
            options={options({ customer: "客户", carrier: "供应商／承运商" })} onChange={partyKind => {
              if (partyKind === "customer" || partyKind === "carrier") setStatementPartyKind(partyKind);
            }} /></Form.Item>}
          <Form.Item name="counterpartyId" label="原费用的对账往来主体" rules={[{ required: true }]}>{fromStatement ? <Input readOnly disabled={locked} /> : <SettlementDirectorySelect enterpriseId={enterpriseId}
            kind={statementPartyKind ?? (direction === "payable" ? "carrier" : "customer")} disabled={locked} />}</Form.Item>
          {fromStatement ? <Form.Item name="replacesId" label="替代原账单编号" rules={[{ required: true }]}><Input readOnly disabled={locked} /></Form.Item>
            : text("replacesId", "替代原账单编号", false, "更正已提交账单须关联原单；提交时同事务替代，原证据保留。")}</>}
        {kind === "confirm-statement" && <>{select("side", "确认来源", { owner: "本企业财务确认", counterparty_evidence: "登记对方真实确认凭据" })}{text("confirmedName", "确认人或签署方")}{date("confirmedAt", "真实确认时间")}</>}
        {kind === "allocate-cost" && <>{text("sourceId", "本次已核成本来源编号")}{text("replacesId", "暂估转实或更正的原分摊编号", false)}{select("category", "成本类别", { labour: "人工", fuel: "燃油", toll: "通行", handling: "装卸", other: "其他直接成本" })}
          {amount("amount", "待分摊实际成本（元）")}{select("taxStatus", "成本税务口径", { verified: "已有真实税务依据", estimated: "暂估待调整" })}
          {select("basis", "分摊依据", { weight: "实际重量", volume: "实际体积", distance: "实际里程", ratio: "经确认固定比例" })}{text("remainderBusinessId", "尾差归属业务编号")}{date("occurredAt", "成本发生日期")}</>}
        {kind === "create-closeout" && <>{scopedCloseout ? <>
          {select(["business", "kind"], "业务类型", { transport: "运输合同", service: "独立服务委托" }, true, true)}
          <Form.Item name={["business", "id"]} label="原业务编号" rules={[{ required: true }]}><Input readOnly /></Form.Item>
        </> : business()}<Form.Item name="confirmFinancialSettlement" label="报告处理" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: false, label: "保存阶段报告" }, { value: true, label: "确认财务结清，未完开票义务保留", disabled: !closeoutCanConfirm }]} /></Form.Item></>}
        {evidence}
      </FormSection>
      {kind === "allocate-money" && query.data?.movementFunding && <FormSection title="原款项当前资金上限">
        <SettlementMovementFundingPanel {...query.data.movementFunding} disabled={unavailable || changed || !query.isSuccess || query.isPlaceholderData || query.fetchStatus !== "idle"} />
      </FormSection>}
      {kind === "create-closeout" && <>
        {!can("settlements:read") ? <Alert type="warning" title="当前没有读取结单依据的权限" description="已填写资料仍保留；恢复当前读取权限后重新核对报告。" />
          : attachmentBusiness.success ? <QueryState loading={closeoutQuery.isPending || closeoutQuery.isFetching} error={closeoutQuery.error}
          onRetry={() => closeoutQuery.refetch({ throwOnError: true })}>
          {closeoutValue && <><CloseoutSettlementReview review={closeoutFinancialReview} enterpriseId={enterpriseId} business={closeoutValue.business} disabled={editor.busy || operation.busy || operation.unknown} />
            <CloseoutReview value={closeoutValue} disabled={editor.busy || operation.busy || operation.unknown} /></>}
        </QueryState> : <Alert type="info" title="填写原业务后读取当前结单依据" />}
        {closeoutChanged && <Alert type="warning" title="结单依据已有变化" description="本页说明与附件仍保留，请核对当前报告后再确认保存。" />}
        {closeoutValue && <Button disabled={locked} onClick={async () => {
          const current = await closeoutQuery.refetch({ throwOnError: true });
          if (current.data?.current.sourceFingerprint === closeoutValue.sourceFingerprint)
            setReviewedCloseout({ scope: currentAttachmentScope, fingerprint: closeoutValue.sourceFingerprint });
        }}>{closeoutChanged ? "核对并采用当前报告依据" : "重新核对报告依据"}</Button>}
        {changedAttachmentScope && <Alert type="warning" title="结单附件仍关联原业务" description="请移除旧选择，再按当前业务核对选入；已上传文件仍保留在原对象。" />}
        {attachmentBusiness.success ? <CloseoutFormAttachments key={currentAttachmentScope} enterpriseId={enterpriseId} businessId={attachmentBusiness.data.id} disabled={baseLocked}
          onActivityChange={setAttachmentActivity} onSelect={async (proof, life) => {
            life.assertCurrent(); if (baseLocked || changedAttachmentScope) throw new Error("请先核对当前结单业务");
            const { reference } = closeoutEvidenceSelection(proof), current = CloseoutDetails.shape.attachments.parse(form.getFieldValue("attachments") ?? []);
            const next = CloseoutDetails.shape.attachments.parse([...current.filter(value => value.attachmentId !== reference.attachmentId), reference]);
            life.assertCurrent(); form.setFieldValue("attachments", next); setAttachmentScope(currentAttachmentScope);
            editor.formProps.onValuesChange?.({ attachments: next }, form.getFieldsValue(true));
          }} /> : <Alert type="info" title="填写原业务后可补充结单附件" description="人工附件随本次报告保存，原数量、单证与资金结论仍由原业务账决定。" />}
        <Form.List name="attachments">{(fields, { remove }) => <FormSection title="本次补充的原文件">
          {fields.map(field => <FormSection key={field.key} title={String(form.getFieldValue(["attachments", field.name, "fileName"]))}>
            {["attachmentId", "fileName"].map(name => <Form.Item key={name} name={[field.name, name]} hidden><Input /></Form.Item>)}
            <Button disabled={locked} onClick={() => { remove(field.name); if (fields.length === 1) setAttachmentScope(undefined);
              editor.formProps.onValuesChange?.({ attachments: form.getFieldValue("attachments") }, form.getFieldsValue(true)); }}>移除此项引用</Button>
          </FormSection>)}
        </FormSection>}</Form.List>
      </>}
      {kind === "save-reconciliation" && <Form.List name="chargeIds">{(fields, controls) => <FormSection title="原费用候选">
        {fields.map(item => <FormSection key={item.key} title={`候选${item.name + 1}`}>{text([item.name], "原实际费用编号")}
          <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除候选</Button></FormSection>)}
        <Button disabled={locked || fields.length >= 50} onClick={() => controls.add()}>增加费用候选</Button></FormSection>}</Form.List>}
      {kind === "allocate-money" || kind === "save-statement" ? list("lines", "费用逐行金额", "chargeId") : kind === "save-refund" && !fromRefundApproval ? list("allocations", "已核销部分的原行退款", "allocationId") : null}
      {kind === "allocate-cost" && <Form.List name="items">{(fields, controls) => <FormSection title="成本分摊计量">
        {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}笔`}>{business([item.name])}
          <Form.Item name={[item.name, "weight"]} label="本单实际计量或比例" rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/ }]}><Input inputMode="decimal" disabled={locked} /></Form.Item>
          <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此项</Button></FormSection>)}<Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>添加业务分摊</Button>
      </FormSection>}</Form.List>}
    </CorePage></Form>;
}
