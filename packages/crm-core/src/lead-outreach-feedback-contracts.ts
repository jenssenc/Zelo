/** 线索原邮件反馈保留线索主关联；客户和线索共用原事件/待核账，操作名分别限定服务对象范围。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { ReceiveCrmOutreachFeedbackSchema, ReceiveCrmOutreachBounceSchema, CrmOutreachFeedbackReportSchema,
  CrmOutreachFeedbackSchema, CrmOutreachFeedbackQuerySchema, CrmOutreachFeedbackPageSchema,
  CrmOutreachFeedbackReceiptSchema } from "./outreach-feedback-contracts";
import { CrmOutreachPendingSchema, CrmOutreachPendingQuerySchema, CrmOutreachPendingPageSchema,
  CrmOutreachPendingReceiptSchema } from "./outreach-feedback-pending-contracts";

const lead = { leadId: CrmIdSchema };
export const ReceiveCrmLeadOutreachFeedbackSchema = z.discriminatedUnion("kind", [
  ReceiveCrmOutreachFeedbackSchema.options[0].omit({ customerId: true, contactId: true }).extend(lead).strict(),
  ReceiveCrmOutreachFeedbackSchema.options[1].omit({ customerId: true, contactId: true }).extend(lead).strict(),
  ReceiveCrmOutreachFeedbackSchema.options[2].omit({ customerId: true, contactId: true }).extend(lead).strict()
]);
export const ReceiveCrmLeadOutreachBounceSchema = ReceiveCrmOutreachBounceSchema.omit({ customerId: true, contactId: true }).extend(lead).strict();
export const CrmLeadOutreachFeedbackReportSchema = z.union([ReceiveCrmLeadOutreachFeedbackSchema, ReceiveCrmLeadOutreachBounceSchema]);
export const CrmLeadOutreachFeedbackSchema = CrmOutreachFeedbackSchema.extend({ report: CrmLeadOutreachFeedbackReportSchema }).strict();
export const CrmLeadOutreachFeedbackQuerySchema = CrmOutreachFeedbackQuerySchema.omit({ contactId: true }).strict();
export const CrmLeadOutreachFeedbackPageSchema = CrmOutreachFeedbackPageSchema.extend({ rows: z.array(CrmLeadOutreachFeedbackSchema).max(30) }).strict();
export const CrmLeadOutreachPendingSchema = CrmOutreachPendingSchema.innerType().extend({ report: CrmLeadOutreachFeedbackReportSchema }).strict().superRefine((value, context) => {
  if ((value.state === "linked") !== Boolean(value.resolution))
    context.addIssue({ code: "custom", path: ["resolution"], message: "原待处理关联状态与结果不一致" });
});
export const CrmLeadOutreachPendingQuerySchema = CrmOutreachPendingQuerySchema.omit({ contactId: true }).strict();
export const CrmLeadOutreachPendingPageSchema = CrmOutreachPendingPageSchema.extend({ rows: z.array(CrmLeadOutreachPendingSchema).max(30) }).strict();
export type CrmLeadOutreachFeedback = z.infer<typeof CrmLeadOutreachFeedbackSchema>;
export type CrmLeadOutreachPending = z.infer<typeof CrmLeadOutreachPendingSchema>;

// 存储层只在已迁移的绑定中读取两种主关联；原客户合同、事件键和JSON保持原样。
export const CrmAnyOutreachFeedbackReportSchema = z.union([CrmOutreachFeedbackReportSchema, CrmLeadOutreachFeedbackReportSchema]);
export const CrmAnyOutreachFeedbackSchema = z.union([CrmOutreachFeedbackSchema, CrmLeadOutreachFeedbackSchema]);
export const CrmAnyOutreachPendingSchema = z.union([CrmOutreachPendingSchema, CrmLeadOutreachPendingSchema]);
export type CrmAnyOutreachFeedbackReport = z.infer<typeof CrmAnyOutreachFeedbackReportSchema>;
export type CrmAnyOutreachFeedback = z.infer<typeof CrmAnyOutreachFeedbackSchema>;
export type CrmAnyOutreachPending = z.infer<typeof CrmAnyOutreachPendingSchema>;
export type CrmOutreachFeedbackScope = { customerId: string; contactId?: string } | { leadId: string };
export const crmOutreachFeedbackScope = (value: CrmAnyOutreachFeedbackReport): CrmOutreachFeedbackScope => "leadId" in value
  ? { leadId: value.leadId } : { customerId: value.customerId, ...(value.contactId ? { contactId: value.contactId } : {}) };
export const CRM_LEAD_OUTREACH_FEEDBACK_SERVICE_HTTP = [
  { operation: "lead.outreach.feedback", version: 1, body: ReceiveCrmLeadOutreachFeedbackSchema, response: CrmOutreachFeedbackReceiptSchema },
  { operation: "lead.outreach.bounce", version: 1, body: ReceiveCrmLeadOutreachBounceSchema, response: CrmOutreachFeedbackReceiptSchema },
  { operation: "lead.outreach.feedback.pending", version: 1, body: ReceiveCrmLeadOutreachFeedbackSchema, response: CrmOutreachPendingReceiptSchema },
  { operation: "lead.outreach.bounce.pending", version: 1, body: ReceiveCrmLeadOutreachBounceSchema, response: CrmOutreachPendingReceiptSchema }
] as const;
