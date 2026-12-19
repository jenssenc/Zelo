/** 人类只读原受信反馈；入站服务操作由宿主在正式服务身份入口显式登记，不能从本表伪造服务身份。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachRelationSchema } from "./outreach-contracts";
import { CrmOutreachFeedbackQuerySchema, CrmOutreachFeedbackPageSchema, CrmOutreachFeedbackSchema } from "./outreach-feedback-contracts";
import { CrmOutreachPendingQuerySchema, CrmOutreachPendingPageSchema, CrmOutreachPendingSchema } from "./outreach-feedback-pending-contracts";
const customer = z.object({ customerId: CrmIdSchema }).strict();
const base = { resource: "outreach-feedback", permission: "read", purpose: "original_receipt", startsNewBusiness: false } as const;
export const CRM_OUTREACH_FEEDBACK_HTTP = {
  outreachPendingQuery: { ...base, method: "POST", path: "customers/:customerId/outreach-feedback-pending/query", params: customer,
    body: CrmOutreachPendingQuerySchema, response: CrmOutreachPendingPageSchema, summary: "分页读取本人选定范围内尚未关联的原邮件报告" },
  outreachPendingRead: { ...base, method: "POST", path: "customers/:customerId/outreach-feedback-pending/:eventId/read",
    params: customer.extend({ eventId: CrmIdSchema }).strict(), body: CrmOutreachRelationSchema, response: CrmOutreachPendingSchema,
    summary: "读取原待核报告及原服务完成的关联结果" },
  outreachFeedbackQuery: { ...base, method: "POST", path: "customers/:customerId/outreach-feedback/query", params: customer,
    body: CrmOutreachFeedbackQuerySchema, response: CrmOutreachFeedbackPageSchema, summary: "分页读取本人关系的原受信反馈与实际入口状态" },
  outreachFeedbackRead: { ...base, method: "POST", path: "customers/:customerId/outreach-feedback/:eventId/read",
    params: customer.extend({ eventId: CrmIdSchema }).strict(), body: CrmOutreachRelationSchema, response: CrmOutreachFeedbackSchema,
    summary: "读取原邮件反馈、服务来源和同事务停发依据" }
} as const;
