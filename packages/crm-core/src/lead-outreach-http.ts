/** 原线索触达政策和请求/响应同源；逐次批准不表示派发。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmLeadOutreachOptionsSchema, CrmLeadOutreachQuerySchema, CrmLeadOutreachPageSchema, CrmLeadOutreachDetailSchema,
  PrepareCrmLeadOutreachSchema, DecideCrmLeadOutreachSchema, CrmLeadOutreachReceiptSchema, CrmLeadOutreachReceiptLookupSchema } from "./lead-outreach-contracts";
const base = { resource: "outreach", purpose: "business", startsNewBusiness: false } as const;
const lead = z.object({ leadId: CrmIdSchema }).strict(), intent = lead.extend({ intentId: CrmIdSchema }).strict();
export const CRM_LEAD_OUTREACH_HTTP = {
  leadOutreachOptions: { ...base, method: "GET", path: "leads/:leadId/outreach-options", permission: "read", params: lead,
    summary: "读取本人线索的邮箱选择与触达资格", response: CrmLeadOutreachOptionsSchema },
  leadOutreachQuery: { ...base, method: "POST", path: "leads/:leadId/outreach/query", permission: "read", params: lead,
    summary: "分页读取本人线索的原触达意图", body: CrmLeadOutreachQuerySchema, response: CrmLeadOutreachPageSchema },
  leadOutreachPrepare: { ...base, method: "POST", path: "leads/:leadId/outreach/prepare", permission: "prepare", params: lead,
    summary: "固定本人线索收件点和内容，保存逐次审核意图", body: PrepareCrmLeadOutreachSchema, response: CrmLeadOutreachReceiptSchema },
  leadOutreachRead: { ...base, method: "GET", path: "leads/:leadId/outreach/:intentId", permission: "read", params: intent, purpose: "original_receipt",
    summary: "读取原线索触达内容与当前资格，不派发", response: CrmLeadOutreachDetailSchema },
  leadOutreachApprove: { ...base, method: "POST", path: "leads/:leadId/outreach/:intentId/approve", permission: "approve", params: intent,
    summary: "按原内容摘要逐次批准当前仍合法的线索触达", body: DecideCrmLeadOutreachSchema, response: CrmLeadOutreachReceiptSchema },
  leadOutreachCancel: { ...base, method: "POST", path: "leads/:leadId/outreach/:intentId/cancel", permission: "cancel", params: intent,
    summary: "取消本人尚未派发的原线索触达意图", body: DecideCrmLeadOutreachSchema, response: CrmLeadOutreachReceiptSchema },
  leadOutreachReceipt: { ...base, method: "GET", path: "leads/:leadId/outreach-operations/:operationId", permission: "read", purpose: "original_receipt",
    params: lead.extend({ operationId: CrmIdSchema }).strict(), summary: "读取本人原线索触达操作的最小收据", response: CrmLeadOutreachReceiptLookupSchema }
} as const;
