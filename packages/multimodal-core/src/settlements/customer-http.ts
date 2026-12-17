/** 本人及当前获权货主业务的财务入口；不注册企业核销、银行确认、退款执行或收入确认权限。 */
import { z } from "zod";
import { BusinessReference, SettlementExportSchema, SettlementId } from "./contracts";
import { CreateCustomerRefundDraft, CustomerBusinessFinanceSchema, CustomerFinanceTarget, CustomerMovementSchema, CustomerSettlementReceiptLookupSchema,
  CustomerSettlementReceiptSchema, CustomerStatementDecision, CustomerStatementSchema, SubmitCustomerTransfer } from "./customer-contracts";
import { ConfirmCustomerPayment, CustomerPaymentOrderSchema, PrepareCustomerPayment } from "./customer-contracts";
const scope = CustomerFinanceTarget, record = scope.extend({ recordId: SettlementId }), receipt = scope.extend({ operationId: SettlementId });
const business = { purpose: "business", startsNewBusiness: false, audience: "client", permission: "settlements:self" } as const;
type ClientSettlementRoute = { purpose: "business" | "original_receipt"; startsNewBusiness: false; audience: "client"; permission: "settlements:self";
  method: "GET" | "POST"; path: string; summary: string; params: z.AnyZodObject; response: z.ZodTypeAny; body?: z.ZodTypeAny; query?: z.AnyZodObject };
export type SettlementClientRouteId = "customerBusinessFinance" | "customerStatement" | "customerMovement" | "submitCustomerTransfer" | "createCustomerRefundDraft"
  | "confirmCustomerStatement" | "disputeCustomerStatement" | "customerSettlementReceipt" | "customerStatementExport"
  | "customerPaymentOrder" | "prepareCustomerPaymentOrder" | "confirmCustomerPaymentOrder";
export const MULTIMODAL_SETTLEMENT_CLIENT_HTTP: Readonly<Record<SettlementClientRouteId, ClientSettlementRoute>> = {
  customerPaymentOrder: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/payments/:recordId", summary: "逐合同复权读取本人付款明细及各项到账状态", params: record, response: CustomerPaymentOrderSchema },
  prepareCustomerPaymentOrder: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/payments", summary: "按原合同债务准备冻结付款方案", params: scope, body: PrepareCustomerPayment, response: CustomerSettlementReceiptSchema },
  confirmCustomerPaymentOrder: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/payments/:recordId/confirmation", summary: "当前客户财务成员确认已查看的原付款明细", params: record, body: ConfirmCustomerPayment, response: CustomerSettlementReceiptSchema },
  customerBusinessFinance: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance", summary: "读取当前获权业务费用账单与收款账户", params: scope, query: BusinessReference, response: CustomerBusinessFinanceSchema },
  customerStatement: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/statements/:recordId", summary: "逐业务复权读取客户账单", params: record, response: CustomerStatementSchema },
  customerStatementExport: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/statements/:recordId/export", summary: "导出本人原账单版本、观察截止及本账单付款余额", params: record, response: SettlementExportSchema },
  customerMovement: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/movements/:recordId", summary: "读取本客户款项凭证与实际状态", params: record, response: CustomerMovementSchema },
  submitCustomerTransfer: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/transfers", summary: "提交待核实转账凭证", params: scope, body: SubmitCustomerTransfer, response: CustomerSettlementReceiptSchema },
  createCustomerRefundDraft: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-drafts", summary: "保存不占额度且不执行资金退款的申请", params: scope, body: CreateCustomerRefundDraft, response: CustomerSettlementReceiptSchema },
  confirmCustomerStatement: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/statements/:recordId/confirmation", summary: "当前客户财务成员确认本方账单", params: record, body: CustomerStatementDecision, response: CustomerSettlementReceiptSchema },
  disputeCustomerStatement: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/statements/:recordId/dispute", summary: "当前客户财务成员提出账单异议", params: record, body: CustomerStatementDecision, response: CustomerSettlementReceiptSchema },
  customerSettlementReceipt: { ...business, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/operations/:operationId", summary: "按当前客户关系读取原财务提交结果", params: receipt, response: CustomerSettlementReceiptLookupSchema }
};
