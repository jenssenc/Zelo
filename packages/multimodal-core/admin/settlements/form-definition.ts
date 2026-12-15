/** 已登记财务表单与命令映射；用户不能提供任意路径、动作或HTTP方法。 */
import type { z } from "zod";
import { AdjustCharge, AllocateDirectCost, AllocateMoney, CancelRefundDraft, ConfirmStatement, CreateCloseout, DecideCharge, DisputeStatement,
  PrepareCharge, RecognizeRevenue, RecordRefundResult, RefreshCharge, ReverseAllocation, ReverseRevenue, SaveMoneyMovement, SaveRefund, SaveStatement,
  SetDeductibleTax, SubmitRefund, SubmitStatement, VerifyMoneyMovement, SaveReconciliationDraft, type SettlementPermission } from "../../src/settlements/contracts";
import type { SettlementTab } from "./shared";
export const settlementForms = {
  "save-reconciliation": { title: "保存对账建议草稿", permission: "settlements:prepare", schema: SaveReconciliationDraft, path: "reconciliations", tab: "reconciliations" },
  "prepare-charge": { title: "准备实际费用", permission: "settlements:prepare", schema: PrepareCharge, path: "charges", tab: "charges" },
  "refresh-charge": { title: "刷新草稿依据", permission: "settlements:prepare", schema: RefreshCharge, path: "charges/:recordId/refresh", tab: "charges" },
  "decide-charge": { title: "确认实际费用", permission: "settlements:confirm", schema: DecideCharge, path: "charges/:recordId/decision", tab: "charges" },
  "adjust-charge": { title: "追加费用调整", permission: "settlements:confirm", schema: AdjustCharge, path: "charges/:recordId/adjustments", tab: "charges" },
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
