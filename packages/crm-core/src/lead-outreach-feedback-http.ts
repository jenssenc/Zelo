/** 运营成员只读本人线索原反馈；写入仅沿宿主明确登记的公共服务身份操作。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmLeadOutreachFeedbackQuerySchema, CrmLeadOutreachFeedbackPageSchema, CrmLeadOutreachFeedbackSchema,
  CrmLeadOutreachPendingQuerySchema, CrmLeadOutreachPendingPageSchema, CrmLeadOutreachPendingSchema } from "./lead-outreach-feedback-contracts";
const lead = z.object({ leadId: CrmIdSchema }).strict();
const base = { resource: "outreach-feedback", permission: "read", purpose: "original_receipt", startsNewBusiness: false } as const;
export const CRM_LEAD_OUTREACH_FEEDBACK_HTTP = {
  leadOutreachFeedbackQuery: { ...base, method: "POST", path: "leads/:leadId/outreach-feedback/query", params: lead,
    body: CrmLeadOutreachFeedbackQuerySchema, response: CrmLeadOutreachFeedbackPageSchema, summary: "分页读取本人线索原邮件反馈与停发依据" },
  leadOutreachFeedbackRead: { ...base, method: "POST", path: "leads/:leadId/outreach-feedback/:eventId/read", params: lead.extend({ eventId: CrmIdSchema }).strict(),
    body: z.object({}).strict(), response: CrmLeadOutreachFeedbackSchema, summary: "读取本人线索原邮件反馈及可信来源" },
  leadOutreachPendingQuery: { ...base, method: "POST", path: "leads/:leadId/outreach-feedback-pending/query", params: lead,
    body: CrmLeadOutreachPendingQuerySchema, response: CrmLeadOutreachPendingPageSchema, summary: "分页读取本人线索尚待核定的原邮件报告" },
  leadOutreachPendingRead: { ...base, method: "POST", path: "leads/:leadId/outreach-feedback-pending/:eventId/read", params: lead.extend({ eventId: CrmIdSchema }).strict(),
    body: z.object({}).strict(), response: CrmLeadOutreachPendingSchema, summary: "读取线索原待核报告与原来源完成的关联" }
} as const;
