/** 原受信报告尚未完成邮件关联时保留原文和来源。pending不等于已回复、已退订或已送达。 */
import { z } from "zod";
import { CrmIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmOutreachFeedbackReportSchema, CrmOutreachFeedbackServiceSourceSchema, CrmOutreachFeedbackReceiptSchema,
  CrmOutreachFeedbackQuerySchema, ReceiveCrmOutreachFeedbackSchema, ReceiveCrmOutreachBounceSchema } from "./outreach-feedback-contracts";

export const CrmOutreachPendingStateSchema = z.enum(["pending", "linked"]);
export const CrmOutreachPendingSchema = z.object({
  id: CrmIdSchema, revision: CrmRevisionSchema, state: CrmOutreachPendingStateSchema,
  report: CrmOutreachFeedbackReportSchema, source: CrmOutreachFeedbackServiceSourceSchema,
  recordedAt: z.string().datetime({ precision: 3 }),
  resolution: z.object({ at: z.string().datetime({ precision: 3 }), source: CrmOutreachFeedbackServiceSourceSchema,
    receipt: CrmOutreachFeedbackReceiptSchema }).strict().optional()
}).strict().superRefine((value, context) => {
  if ((value.state === "linked") !== Boolean(value.resolution))
    context.addIssue({ code: "custom", path: ["resolution"], message: "原待处理关联状态与结果不一致" });
});
export type CrmOutreachPending = z.infer<typeof CrmOutreachPendingSchema>;
export const CrmOutreachPendingReceiptSchema = z.object({
  id: CrmIdSchema, revision: CrmRevisionSchema, state: CrmOutreachPendingStateSchema,
  outboundHeld: z.boolean(), feedbackEventId: CrmIdSchema.nullable()
}).strict();
export const CrmOutreachPendingQuerySchema = CrmOutreachFeedbackQuerySchema.extend({ state: CrmOutreachPendingStateSchema.optional() }).strict();
export const CrmOutreachPendingPageSchema = z.object({ rows: z.array(CrmOutreachPendingSchema).max(30),
  next: CrmOutreachFeedbackQuerySchema.shape.before.unwrap().nullable(), ingress: z.enum(["configured", "unavailable"]) }).strict();
export const CRM_OUTREACH_PENDING_SERVICE_HTTP = [
  { operation: "outreach.feedback.pending", version: 1, body: ReceiveCrmOutreachFeedbackSchema, response: CrmOutreachPendingReceiptSchema },
  { operation: "outreach.bounce.pending", version: 1, body: ReceiveCrmOutreachBounceSchema, response: CrmOutreachPendingReceiptSchema }
] as const;
