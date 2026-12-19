/** 申请API只提交待审、撤回和关联原办理事实；正式退款占额/执行仍走原人工money入口。 */
import { z } from "zod";
import { SettlementId } from "../contracts";
import { PrepareRefundApplication, RefundApplicationLookup, RefundApplicationPreview, RefundApplicationQuery, RefundApplicationReceiptView, RefundApplicationView, RefundDraftMaterial,
  ReviewRefundApplication, SubmitRefundApplication, WithdrawRefundApplication } from "./contracts";
const scope = z.object({ enterpriseId: SettlementId }).strict(), record = scope.extend({ recordId: SettlementId }), customer = scope.extend({ customerId: SettlementId });
const base = { purpose: "business", startsNewBusiness: false } as const, self = { ...base, audience: "client", permission: "settlements:self" } as const;
const page = z.object({ rows: z.array(RefundApplicationView), total: z.number().int().min(0) }).strict();
export const REFUND_APPLICATION_HTTP = {
  refundDraftMaterial: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/refund-applications/drafts/:recordId", permission: "settlements:read", params: record, response: RefundDraftMaterial },
  refundApplicationReceipt: { ...base, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/settlements/refund-applications/operations/:operationId", permission: "settlements:read", params: scope.extend({ operationId: SettlementId }), response: RefundApplicationLookup },
  refundApplications: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/refund-applications", permission: "settlements:read", params: scope, query: RefundApplicationQuery, response: page },
  refundApplication: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/refund-applications/:recordId", permission: "settlements:read", params: record, response: RefundApplicationView },
  prepareRefundApplication: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/refund-applications/preview", permission: "settlements:prepare", params: scope, body: PrepareRefundApplication, response: RefundApplicationPreview },
  submitRefundApplication: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/refund-applications", permission: "settlements:prepare", params: scope, body: SubmitRefundApplication, response: RefundApplicationReceiptView },
  reviewRefundApplication: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/refund-applications/:recordId/review", permission: "settlements:prepare", params: record, body: ReviewRefundApplication, response: RefundApplicationReceiptView },
  withdrawRefundApplication: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/refund-applications/:recordId/withdraw", permission: "settlements:prepare", params: record, body: WithdrawRefundApplication, response: RefundApplicationReceiptView },
  customerRefundApplications: { ...self, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-applications", params: customer, query: RefundApplicationQuery, response: page },
  customerRefundDraftMaterial: { ...self, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-applications/drafts/:recordId", params: customer.extend({ recordId: SettlementId }), response: RefundDraftMaterial },
  customerRefundApplicationReceipt: { ...self, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-applications/operations/:operationId", params: customer.extend({ operationId: SettlementId }), response: RefundApplicationLookup },
  customerRefundApplication: { ...self, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-applications/:recordId", params: customer.extend({ recordId: SettlementId }), response: RefundApplicationView },
  prepareCustomerRefundApplication: { ...self, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-applications/preview", params: customer, body: PrepareRefundApplication, response: RefundApplicationPreview },
  submitCustomerRefundApplication: { ...self, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-applications", params: customer, body: SubmitRefundApplication, response: RefundApplicationReceiptView },
  withdrawCustomerRefundApplication: { ...self, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/refund-applications/:recordId/withdraw", params: customer.extend({ recordId: SettlementId }), body: WithdrawRefundApplication, response: RefundApplicationReceiptView }
} as const;
