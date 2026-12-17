/** 已登记财务表单与命令映射；用户不能提供任意路径、动作或HTTP方法。 */
import type { z } from "zod";
import { AdjustCharge, AllocateDirectCost, AllocateMoney, CancelRefundDraft, ConfirmChargeDue, ConfirmRetainedFixedTotal, ConfirmStatement, CreateCloseout, DecideCharge, DisputeStatement,
  PostChargeAdjustment, PrepareCharge, RecognizeRevenue, RecordRefundResult, RefreshCharge, ReverseAllocation, ReverseRevenue, SaveMoneyMovement, SaveRefund, SaveStatement,
  SetDeductibleTax, SettlementId, SubmitRefund, SubmitStatement, VerifyMoneyMovement, SaveReconciliationDraft, ReconciliationDraftView,
  type MoneyMovement, type SettlementPermission } from "../../src/settlements/contracts";
import type { SettlementTab } from "./shared";
export const settlementForms = {
  "save-reconciliation": { title: "保存对账建议草稿", permission: "settlements:prepare", schema: SaveReconciliationDraft, path: "reconciliations", tab: "reconciliations" },
  "prepare-charge": { title: "准备实际费用", permission: "settlements:prepare", schema: PrepareCharge, path: "charges", tab: "charges" },
  "refresh-charge": { title: "刷新草稿依据", permission: "settlements:prepare", schema: RefreshCharge, path: "charges/:recordId/refresh", tab: "charges" },
  "decide-charge": { title: "确认实际费用", permission: "settlements:confirm", schema: DecideCharge, path: "charges/:recordId/decision", tab: "charges" },
  "confirm-charge-due": { title: "核实结算期限", permission: "settlements:confirm", schema: ConfirmChargeDue, path: "charges/:recordId/decision", tab: "charges" },
  "retain-charge-total": { title: "核定减量后维持总价", permission: "settlements:confirm", schema: ConfirmRetainedFixedTotal, path: "charges/:recordId/decision", tab: "charges" },
  "adjust-charge": { title: "追加费用调整", permission: "settlements:confirm", schema: AdjustCharge, path: "charges/:recordId/adjustments", tab: "charges" },
  "post-charge-adjustment": { title: "确认费用差额入账", permission: "settlements:confirm", schema: PostChargeAdjustment, path: "charges/:recordId/adjustments", tab: "charges" },
  "deductible-tax": { title: "确认采购成本税务", permission: "settlements:confirm", schema: SetDeductibleTax, path: "charges/:recordId/deductible-tax", tab: "charges" },
  "recognize-revenue": { title: "确认履约收入", permission: "settlements:revenue", schema: RecognizeRevenue, path: "revenue", tab: "charges" },
  "reverse-revenue": { title: "冲减原收入", permission: "settlements:revenue", schema: ReverseRevenue, path: "revenue/reverse", tab: "charges" },
  "save-movement": { title: "登记收付款凭证", permission: "settlements:money", schema: SaveMoneyMovement, path: "movements", tab: "movements" },
  "verify-movement": { title: "核实银行结果", permission: "settlements:money", schema: VerifyMoneyMovement, path: "movements/:recordId/verification", tab: "movements" },
  "allocate-money": { title: "款项核销", permission: "settlements:allocate", schema: AllocateMoney, path: "allocations", tab: "movements" },
  "reverse-allocation": { title: "纠正原核销", permission: "settlements:allocate", schema: ReverseAllocation, path: "allocations/reverse", tab: "movements" },
  "save-refund": { title: "准备退款申请", permission: "settlements:prepare", schema: SaveRefund, path: "refunds", tab: "refunds" },
  "submit-refund": { title: "提交退款并占额", permission: "settlements:refund", schema: SubmitRefund, path: "refunds/:recordId/submit", tab: "refunds" },
  "cancel-refund": { title: "取消退款草稿", permission: "settlements:prepare", schema: CancelRefundDraft, path: "refunds/:recordId/cancel-draft", tab: "refunds" },
  "refund-result": { title: "登记实际退款结果", permission: "settlements:refund", schema: RecordRefundResult, path: "refunds/:recordId/result", tab: "refunds" },
  "save-statement": { title: "编制双方对账单", permission: "settlements:reconcile", schema: SaveStatement, path: "statements", tab: "statements" },
  "submit-statement": { title: "提交对账单", permission: "settlements:reconcile", schema: SubmitStatement, path: "statements/:recordId/submit", tab: "statements" },
  "confirm-statement": { title: "登记双方确认", permission: "settlements:reconcile", schema: ConfirmStatement, path: "statements/:recordId/confirmation", tab: "statements" },
  "dispute-statement": { title: "登记对账异议", permission: "settlements:reconcile", schema: DisputeStatement, path: "statements/:recordId/dispute", tab: "statements" },
  "allocate-cost": { title: "分摊自营成本", permission: "settlements:cost", schema: AllocateDirectCost, path: "costs", tab: "costs" },
  "create-closeout": { title: "保存结单报告", permission: "settlements:close", schema: CreateCloseout, path: "closeout", tab: "charges" }
} as const satisfies Record<string, { title: string; permission: SettlementPermission; schema: z.ZodTypeAny; path: string; tab: SettlementTab }>;
export type SettlementFormKind = keyof typeof settlementForms;
export const actionDestination = (enterpriseId: string, action: SettlementFormKind, recordId = "new") => ({ coreId: "multimodal", pageId: "settlement-form", params: { enterpriseId, action, recordId } });

const sourceForms = {
  "movement-from-charge": { action: "save-movement", source: "chargeId", target: null },
  "movement-from-claim": { action: "save-movement", source: "claimChargeId", target: null },
  "movement-from-payment": { action: "save-movement", source: "paymentItemId", target: null },
  "movement-from-statement": { action: "save-movement", source: "statementId", target: null },
  "statement-from-charge": { action: "save-statement", source: "chargeId", target: null },
  "reconciliation-from-movement": { action: "save-reconciliation", source: "movementId", target: null },
  "allocate-from-reconciliation": { action: "allocate-money", source: "reconciliationId", target: "recordId" },
  "reverse-revenue-from-charge": { action: "reverse-revenue", source: "chargeId", target: "recordId" },
  "reverse-allocation-from-movement": { action: "reverse-allocation", source: "movementId", target: "recordId" },
  "refund-from-approval": { action: "save-refund", source: "refundApprovalId", target: "movementId" }
} as const;
type SourceForm = keyof typeof sourceForms;

/** 登记路径只定位原对象；表单与原服务继续核当前权限、范围、状态和金额。 */
export function settlementSourceDestination<K extends SourceForm>(enterpriseId: string, action: K, sourceId: string,
  ...target: typeof sourceForms[K]["target"] extends null ? [] : [recordId: string]): { coreId: string; pageId: string; params: Record<string, string> } {
  const recordId = target[0];
  return recordId === undefined ? { coreId: "multimodal", pageId: "settlement-form", params: { enterpriseId, action, recordId: sourceId } }
    : { coreId: "multimodal", pageId: "settlement-form-source", params: { enterpriseId, action, recordId, sourceId } };
}

export function settlementFormRouteParams(params: Record<string, string>): Record<string, string> {
  const { enterpriseId, action, recordId, sourceId } = params;
  if (!Object.hasOwn(sourceForms, action)) return sourceId === undefined ? params : { enterpriseId, action: "" };
  const route = sourceForms[action as SourceForm];
  if (!SettlementId.safeParse(recordId).success || (route.target ? !SettlementId.safeParse(sourceId).success : sourceId !== undefined))
    return { enterpriseId, action: "" };
  return { enterpriseId, action: route.action, recordId: route.target === "recordId" ? recordId : "new",
    [route.source]: route.target ? sourceId : recordId, ...(route.target === "movementId" ? { movementId: recordId } : {}) };
}

export function paymentPreparationDestination(enterpriseId: string, kind: "charge" | "statement", recordId: string) {
  return { coreId: "multimodal", pageId: "settlement-payment-form", params: { enterpriseId, action: `prepare-from-${kind}`, recordId } };
}

export function paymentPreparationSource(params: Record<string, string>) {
  const kind = params.action === "prepare-from-charge" ? "charge" : params.action === "prepare-from-statement" ? "statement" : undefined;
  const recordId = SettlementId.safeParse(params.recordId);
  return kind && recordId.success ? { kind, id: recordId.data } : undefined;
}

export function reconciliationAllocationSource(input: unknown, movement: MoneyMovement, reconciliationId: string, tenantId: string) {
  const { draft, sourceChanged, currentSourceFingerprint } = ReconciliationDraftView.parse(input);
  if (movement.state !== "confirmed" || draft.movementState !== "confirmed" || movement.tenantId !== tenantId || draft.tenantId !== tenantId
    || draft.id !== reconciliationId || draft.enterpriseId !== movement.enterpriseId || draft.movementId !== movement.id
    || draft.movementRevision !== movement.revision || draft.counterpartyId !== movement.counterpartyId
    || draft.direction !== (movement.kind === "receipt" ? "receivable" : "payable") || draft.currency !== movement.currency
    || sourceChanged || draft.sourceFingerprint !== currentSourceFingerprint)
    throw new Error("原对账建议已变化，请核对原款项并重新准备建议");
  const lines = draft.candidates.filter(line => line.proposedAmount !== "0.00").map(line => ({ chargeId: line.chargeId, amount: line.proposedAmount }));
  if (!lines.length || new Set(lines.map(line => line.chargeId)).size !== lines.length || lines.some(line => !draft.chargeIds.includes(line.chargeId)))
    throw new Error("原对账建议没有可核对的有效金额行");
  return { fingerprint: draft.sourceFingerprint, fields: { movementId: movement.id, lines } };
}
