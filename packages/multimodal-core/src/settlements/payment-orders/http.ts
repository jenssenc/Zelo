/** 付款编排HTTP定义；中心装配原Auth/Guard/ALS及同一收据，未挂载前不宣称入口已通。 */
import { z } from "zod";
import { SettlementReceiptSchema } from "../receipt-contracts";
import { AllocationReversalSchema, ConfirmPaymentOrder, DecideAllocationReversal, DecidePaymentAllocation, LinkPaymentReceipt, ObservePaymentResult,
  PaymentAllocationPlanSchema, PaymentOrderSchema, RecordManualPaymentOutcome,
  PaymentAllocationDetail, PaymentAllocationPage, PaymentOrderDecision, PaymentOrderDetail, PaymentOrderPage, PaymentQuery,
  PrepareAllocationReversal, PreparePaymentAllocation, PreparePaymentOrder, SellerPaymentItemPage, SellerPaymentItemSchema } from "./contracts";
const scope = z.object({ enterpriseId: z.string().uuid() }).strict(), record = scope.extend({ recordId: z.string().uuid() }).strict();
const business = { audience: "operator", purpose: "business" } as const;
const root = "enterprises/:enterpriseId/settlements";
const receipt = <Name extends string, Schema extends z.ZodTypeAny>(kind: Name, schema: Schema) => SettlementReceiptSchema.extend({ settlement: z.object({ kind: z.literal(kind), value: schema }).strict() });
const OrderReceipt = receipt("payment_order", PaymentOrderSchema), ItemReceipt = receipt("payment_item", SellerPaymentItemSchema),
  PlanReceipt = receipt("payment_allocation", PaymentAllocationPlanSchema), ReversalReceipt = receipt("allocation_reversal", AllocationReversalSchema);
export const PAYMENT_ORDER_HTTP = {
  settlementPaymentOrders: { ...business, method: "GET", path: `${root}/payment-orders`, permission: "settlements:read", summary: "查询当前获权付款总单", params: scope, query: PaymentQuery, response: PaymentOrderPage },
  settlementPaymentOrder: { ...business, method: "GET", path: `${root}/payment-orders/:recordId`, permission: "settlements:read", summary: "读取总子交易与原结果差异", params: record, response: PaymentOrderDetail },
  prepareSettlementPaymentOrder: { ...business, method: "POST", path: `${root}/payment-orders`, permission: "settlements:prepare", summary: "按原合同及真实商户准备付款明细", params: scope, body: PreparePaymentOrder, response: OrderReceipt },
  confirmSettlementPaymentOrder: { ...business, method: "POST", path: `${root}/payment-orders/:recordId/confirmation`, permission: "settlements:money", summary: "核原付款人确认并占用各子单待付额", params: record, body: ConfirmPaymentOrder, response: OrderReceipt },
  decideSettlementPaymentOrder: { ...business, method: "POST", path: `${root}/payment-orders/:recordId/decision`, permission: "settlements:money", summary: "固定原外发操作或保留未知占用", params: record, body: PaymentOrderDecision, response: OrderReceipt },
  observeSettlementPaymentOrder: { ...business, method: "POST", path: `${root}/payment-orders/:recordId/observation`, permission: "settlements:money", summary: "消费MM14已核原结果并保留差异", params: record, body: ObservePaymentResult, response: OrderReceipt },
  linkSettlementPaymentReceipt: { ...business, method: "POST", path: `${root}/payment-orders/:recordId/receipt`, permission: "settlements:money", summary: "关联原真实到账，按原明细、已确认调减或无争议额度核销", params: record, body: LinkPaymentReceipt, response: OrderReceipt },
  settlementSellerPaymentItems: { ...business, method: "GET", path: `${root}/payment-items`, permission: "settlements:read", summary: "按当前企业读取本销售方子单", params: scope, query: PaymentQuery, response: SellerPaymentItemPage },
  settlementSellerPaymentItem: { ...business, method: "GET", path: `${root}/payment-items/:recordId`, permission: "settlements:read", summary: "读取本方子单及原来源版本", params: record, response: SellerPaymentItemSchema },
  linkSettlementSellerPaymentReceipt: { ...business, method: "POST", path: `${root}/payment-items/:recordId/receipt`, permission: "settlements:money", summary: "本销售企业关联原到账，核销现有可核金额并保留未核销余额", params: record, body: LinkPaymentReceipt, response: ItemReceipt },
  recordSettlementManualPaymentOutcome: { ...business, method: "POST", path: `${root}/payment-items/:recordId/manual-outcome`, permission: "settlements:money", summary: "本方财务凭真实核对依据保留未知或确认人工付款已关闭", params: record, body: RecordManualPaymentOutcome, response: ItemReceipt },
  settlementPaymentAllocations: { ...business, method: "GET", path: `${root}/payment-allocations`, permission: "settlements:read", summary: "查询原款项受益分配计划", params: scope, query: PaymentQuery, response: PaymentAllocationPage },
  settlementPaymentAllocation: { ...business, method: "GET", path: `${root}/payment-allocations/:recordId`, permission: "settlements:read", summary: "读取受益分配回退与资金共同占额", params: record, response: PaymentAllocationDetail },
  prepareSettlementPaymentAllocation: { ...business, method: "POST", path: `${root}/payment-allocations`, permission: "settlements:money", summary: "冻结真实供应商债务及受益授权", params: scope, body: PreparePaymentAllocation, response: PlanReceipt },
  decideSettlementPaymentAllocation: { ...business, method: "POST", path: `${root}/payment-allocations/:recordId/decision`, permission: "settlements:money", summary: "核条件及原分配资金结果", params: record, body: DecidePaymentAllocation, response: PlanReceipt },
  prepareSettlementAllocationReversal: { ...business, method: "POST", path: `${root}/allocation-reversals`, permission: "settlements:refund", summary: "按原成功分配占用回退额", params: scope, body: PrepareAllocationReversal, response: ReversalReceipt },
  settlementAllocationReversal: { ...business, method: "GET", path: `${root}/allocation-reversals/:recordId`, permission: "settlements:read", summary: "读取原分配回退与实际结果", params: record, response: AllocationReversalSchema },
  decideSettlementAllocationReversal: { ...business, method: "POST", path: `${root}/allocation-reversals/:recordId/decision`, permission: "settlements:refund", summary: "核原分配回退结果而不代客户退款", params: record, body: DecideAllocationReversal, response: ReversalReceipt }
} as const;
