/** 显式实际账务HTTP定义，逐项权限和动作；金融确认只能原人工入口调用，不提供Agent执行器。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { z } from "zod";
import { ProjectCloseoutView } from "./contracts";
import { ChargeAdjustmentCommand, AllocateDirectCost, AllocateMoney, BusinessReference, CancelRefundDraft, ChargeDetailSchema, ChargePage, CloseoutViewSchema,
  ConfirmStatement, CostAllocationPage, CreateCloseout, DecideCharge, DisputeStatement, ExportCloseout, MovementDetailSchema, MovementPage, PrepareCharge,
  RecognizeRevenue, RecordRefundResult, RefreshCharge, RefundPage, RefundSchema, ReverseAllocation, ReverseRevenue, SaveMoneyMovement, SaveRefund,
  SaveStatement, SetDeductibleTax, SettlementExportSchema, SettlementQuery, StatementListQuery, StatementPage, StatementSchema, SubmitRefund, SubmitStatement, VerifyMoneyMovement,
  SaveReconciliationDraft, ReconciliationDraftPage, ReconciliationDraftView, type SettlementPermission } from "./contracts";
import { SettlementReceiptSchema } from "./receipt-contracts";
const scope = z.object({ enterpriseId: z.string().uuid() }).strict(), record = scope.extend({ recordId: z.string().uuid() });
const business = { purpose: "business", startsNewBusiness: false } as const;
export type SettlementHttpRouteId = "settlementCharges" | "settlementCharge" | "prepareSettlementCharge" | "refreshSettlementCharge" | "decideSettlementCharge" | "adjustSettlementCharge"
  | "settlementDeductibleTax" | "recognizeSettlementRevenue" | "reverseSettlementRevenue" | "settlementMovements" | "settlementMovement" | "saveSettlementMovement"
  | "verifySettlementMovement" | "allocateSettlementMoney" | "reverseSettlementAllocation" | "settlementRefunds" | "settlementRefund" | "saveSettlementRefund"
  | "submitSettlementRefund" | "cancelSettlementRefund" | "resultSettlementRefund" | "settlementStatements" | "settlementStatement" | "saveSettlementStatement"
  | "submitSettlementStatement" | "confirmSettlementStatement" | "disputeSettlementStatement" | "settlementCosts" | "allocateSettlementCost" | "settlementCloseout" | "settlementProjectCloseout" | "saveSettlementCloseout" | "exportSettlementCloseout"
  | "settlementReconciliationDrafts" | "settlementReconciliationDraft" | "saveSettlementReconciliationDraft";
export type SettlementHttpRoute = { purpose: "business"; startsNewBusiness: false; method: "GET" | "POST"; path: string;
  permission: SettlementPermission; summary: string; params: z.AnyZodObject; response: z.ZodTypeAny } & ({ body: z.ZodTypeAny } | { query: z.AnyZodObject } | Record<never, never>);
export function chargeAdjustmentOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === DecideCharge) return { oneOf: DecideCharge.options.map(option => coreOpenApiSchema(option)) };
  // 两个闭合分支分别要求原来源或本次凭据，保留老请求无需新辨识字段的合同。
  if (schema === ChargeAdjustmentCommand) return { oneOf: ChargeAdjustmentCommand.options.map(option => coreOpenApiSchema(option)) };
}
export const MULTIMODAL_SETTLEMENT_HTTP: Readonly<Record<SettlementHttpRouteId, SettlementHttpRoute>> = {
  settlementReconciliationDrafts: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/reconciliations", permission: "settlements:read", summary: "查询保留原来源的对账建议草稿", params: scope, query: SettlementQuery, response: ReconciliationDraftPage },
  settlementReconciliationDraft: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/reconciliations/:recordId", permission: "settlements:read", summary: "读取原建议及当前来源是否变化", params: record, response: ReconciliationDraftView },
  saveSettlementReconciliationDraft: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/reconciliations", permission: "settlements:prepare", summary: "按原金额保存不核销不占用的对账准备稿", params: scope, body: SaveReconciliationDraft, response: SettlementReceiptSchema },
  settlementCharges: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/charges", permission: "settlements:read", summary: "查询实际费用及确认状态", params: scope, query: SettlementQuery, response: ChargePage },
  settlementCharge: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/charges/:recordId", permission: "settlements:read", summary: "读取费用原金额调整收入及核销", params: record, response: ChargeDetailSchema },
  prepareSettlementCharge: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/charges", permission: "settlements:prepare", summary: "由原业务实际计费依据准备费用", params: scope, body: PrepareCharge, response: SettlementReceiptSchema },
  refreshSettlementCharge: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/charges/:recordId/refresh", permission: "settlements:prepare", summary: "按原来源刷新未确认费用并保留原操作快照", params: record, body: RefreshCharge, response: SettlementReceiptSchema },
  decideSettlementCharge: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/charges/:recordId/decision", permission: "settlements:confirm", summary: "财务确认实际费用、核定无应收或减量后维持总价、作废草稿或补核结算期限", params: record, body: DecideCharge, response: SettlementReceiptSchema },
  adjustSettlementCharge: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/charges/:recordId/adjustments", permission: "settlements:confirm", summary: "按已确认来源或核实的业务凭据追加费用调整", params: record, body: ChargeAdjustmentCommand, response: SettlementReceiptSchema },
  settlementDeductibleTax: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/charges/:recordId/deductible-tax", permission: "settlements:confirm", summary: "核实采购成本可抵扣税额及依据", params: record, body: SetDeductibleTax, response: SettlementReceiptSchema },
  recognizeSettlementRevenue: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/revenue", permission: "settlements:revenue", summary: "按实际履约节点确认收入净额", params: scope, body: RecognizeRevenue, response: SettlementReceiptSchema },
  reverseSettlementRevenue: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/revenue/reverse", permission: "settlements:revenue", summary: "追加原收入确认的冲减记录", params: scope, body: ReverseRevenue, response: SettlementReceiptSchema },
  settlementMovements: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/movements", permission: "settlements:read", summary: "查询企业收付款凭证及原结果", params: scope, query: SettlementQuery, response: MovementPage },
  settlementMovement: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/movements/:recordId", permission: "settlements:read", summary: "读取原款项余额核销及退款", params: record, response: MovementDetailSchema },
  saveSettlementMovement: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/movements", permission: "settlements:money", summary: "保存待核实收付款凭证", params: scope, body: SaveMoneyMovement, response: SettlementReceiptSchema },
  verifySettlementMovement: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/movements/:recordId/verification", permission: "settlements:money", summary: "登记真实银行核实结果", params: record, body: VerifyMoneyMovement, response: SettlementReceiptSchema },
  allocateSettlementMoney: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/allocations", permission: "settlements:allocate", summary: "在款项与费用余额内核销", params: scope, body: AllocateMoney, response: SettlementReceiptSchema },
  reverseSettlementAllocation: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/allocations/reverse", permission: "settlements:allocate", summary: "关联原核销追加错配冲销", params: scope, body: ReverseAllocation, response: SettlementReceiptSchema },
  settlementRefunds: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/refunds", permission: "settlements:read", summary: "查询原退款申请及占用状态", params: scope, query: SettlementQuery, response: RefundPage },
  settlementRefund: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/refunds/:recordId", permission: "settlements:read", summary: "读取退款原依据和实际结果", params: record, response: RefundSchema },
  saveSettlementRefund: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/refunds", permission: "settlements:prepare", summary: "保存不占额度的退款草稿", params: scope, body: SaveRefund, response: SettlementReceiptSchema },
  submitSettlementRefund: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/refunds/:recordId/submit", permission: "settlements:refund", summary: "按原款项及变更依据占用退款额", params: record, body: SubmitRefund, response: SettlementReceiptSchema },
  cancelSettlementRefund: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/refunds/:recordId/cancel-draft", permission: "settlements:prepare", summary: "取消尚未正式提交的退款草稿", params: record, body: CancelRefundDraft, response: SettlementReceiptSchema },
  resultSettlementRefund: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/refunds/:recordId/result", permission: "settlements:refund", summary: "登记真实退款结果并只反向核销一次", params: record, body: RecordRefundResult, response: SettlementReceiptSchema },
  settlementStatements: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/statements", permission: "settlements:read", summary: "查询双方对账单，可按原核销付款状态筛选", params: scope, query: StatementListQuery, response: StatementPage },
  settlementStatement: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/statements/:recordId", permission: "settlements:read", summary: "读取账单逐行来源及双方确认", params: record, response: StatementSchema },
  saveSettlementStatement: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/statements", permission: "settlements:reconcile", summary: "保存对账草稿或关联替代账单", params: scope, body: SaveStatement, response: SettlementReceiptSchema },
  submitSettlementStatement: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/statements/:recordId/submit", permission: "settlements:reconcile", summary: "提交账单并原子核对有效归集", params: record, body: SubmitStatement, response: SettlementReceiptSchema },
  confirmSettlementStatement: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/statements/:recordId/confirmation", permission: "settlements:reconcile", summary: "确认本方或登记对方真实确认凭据", params: record, body: ConfirmStatement, response: SettlementReceiptSchema },
  disputeSettlementStatement: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/statements/:recordId/dispute", permission: "settlements:reconcile", summary: "登记对账异议并保留原金额", params: record, body: DisputeStatement, response: SettlementReceiptSchema },
  settlementCosts: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/costs", permission: "settlements:read", summary: "查询自营成本及守恒分摊", params: scope, query: SettlementQuery, response: CostAllocationPage },
  allocateSettlementCost: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/costs", permission: "settlements:cost", summary: "确认原自营成本及逐订单分摊", params: scope, body: AllocateDirectCost, response: SettlementReceiptSchema },
  settlementCloseout: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/closeout", permission: "settlements:read", summary: "读取当前结单报告及原保存版本", params: scope, query: BusinessReference, response: CloseoutViewSchema },
  settlementProjectCloseout: { ...business, method: "GET", path: "enterprises/:enterpriseId/settlements/project-closeout/:projectId", permission: "settlements:read", summary: "按项目核对本企业销售合同及结单版本", params: scope.extend({ projectId: z.string().uuid() }).strict(), response: ProjectCloseoutView },
  exportSettlementCloseout: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/closeout/export", permission: "settlements:read", summary: "重新核权导出原结单快照或当前业务报告", params: scope, body: ExportCloseout, response: SettlementExportSchema },
  saveSettlementCloseout: { ...business, method: "POST", path: "enterprises/:enterpriseId/settlements/closeout", permission: "settlements:close", summary: "保存结单版本或确认财务结清", params: scope, body: CreateCloseout, response: SettlementReceiptSchema }
} as const;
