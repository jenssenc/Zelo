/** 触达政策与请求/响应同源；这里只登记准备、批准、取消和原读取，不声明发送成功。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachRelationSchema, CrmOutreachOptionsSchema, CrmOutreachQuerySchema, CrmOutreachPageSchema,
  CrmOutreachDetailSchema, PrepareCrmOutreachSchema, DecideCrmOutreachSchema, CrmOutreachReceiptSchema, CrmOutreachReceiptLookupSchema } from "./outreach-contracts";
const base = { resource: "outreach", purpose: "business", startsNewBusiness: false } as const;
const customer = z.object({ customerId: CrmIdSchema }).strict();
const intent = customer.extend({ intentId: CrmIdSchema }).strict();
export const CRM_OUTREACH_HTTP = {
  outreachOptions: { ...base, method: "POST", path: "customers/:customerId/outreach/options", permission: "read", params: customer,
    summary: "读取当前本人关系的邮箱选择与触达可用状态", body: CrmOutreachRelationSchema, response: CrmOutreachOptionsSchema },
  outreachQuery: { ...base, method: "POST", path: "customers/:customerId/outreach/query", permission: "read", params: customer,
    summary: "分页读取本人关系的原触达意图", body: CrmOutreachQuerySchema, response: CrmOutreachPageSchema },
  outreachPrepare: { ...base, method: "POST", path: "customers/:customerId/outreach/prepare", permission: "prepare", params: customer,
    summary: "固定当前收件关系与内容，保存逐次审核意图", body: PrepareCrmOutreachSchema, response: CrmOutreachReceiptSchema },
  outreachRead: { ...base, method: "POST", path: "customers/:customerId/outreach/:intentId/read", permission: "read", params: intent, purpose: "original_receipt",
    summary: "读取原触达正文与当前资格，不派发", body: CrmOutreachRelationSchema, response: CrmOutreachDetailSchema },
  outreachApprove: { ...base, method: "POST", path: "customers/:customerId/outreach/:intentId/approve", permission: "approve", params: intent,
    summary: "按原内容摘要逐次批准当前仍合法的触达意图", body: DecideCrmOutreachSchema, response: CrmOutreachReceiptSchema },
  outreachCancel: { ...base, method: "POST", path: "customers/:customerId/outreach/:intentId/cancel", permission: "cancel", params: intent,
    summary: "取消本人尚未派发的原触达意图", body: DecideCrmOutreachSchema, response: CrmOutreachReceiptSchema },
  outreachReceipt: { ...base, method: "POST", path: "customers/:customerId/outreach-operations/:operationId/read", permission: "read", purpose: "original_receipt",
    params: customer.extend({ operationId: CrmIdSchema }).strict(), body: CrmOutreachRelationSchema,
    summary: "读取本人原触达操作的最小收据", response: CrmOutreachReceiptLookupSchema }
} as const;
