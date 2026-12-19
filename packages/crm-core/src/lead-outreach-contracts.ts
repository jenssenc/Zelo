/** 线索触达复用原内容、审核和收据语义，主关联仍为线索，不提前创建客户。 */
import { z } from "zod";
import { CrmIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmLeadSchema } from "./lead-contracts";
import { CrmLeadOutreachTemplateVariablesSchema } from "./lead-outreach-template-contracts";
import { CrmOutreachSnapshotSchema, CrmOutreachIntentSchema, PrepareCrmOutreachSchema, DecideCrmOutreachSchema,
  CrmOutreachQuerySchema, CrmOutreachPageSchema, CrmOutreachDetailSchema, CrmOutreachReceiptSchema } from "./outreach-contracts";

export const CrmLeadOutreachSnapshotSchema = CrmOutreachSnapshotSchema.omit({ customerId: true, customerRevision: true,
  contactId: true, contactRevision: true, template: true }).extend({
  leadId: CrmIdSchema, leadRevision: CrmRevisionSchema,
  template: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("manual"), version: z.literal(1) }).strict(),
    CrmOutreachSnapshotSchema.shape.template.options[1].extend({ variables: CrmLeadOutreachTemplateVariablesSchema }).strict()
  ])
}).strict();
export type CrmLeadOutreachSnapshot = z.infer<typeof CrmLeadOutreachSnapshotSchema>;
export const CrmLeadOutreachIntentSchema = CrmOutreachIntentSchema.omit({ snapshot: true, approval: true }).extend({
  snapshot: CrmLeadOutreachSnapshotSchema,
  approval: CrmOutreachIntentSchema.shape.approval
}).strict();
export type CrmLeadOutreachIntent = z.infer<typeof CrmLeadOutreachIntentSchema>;
export const PrepareCrmLeadOutreachSchema = PrepareCrmOutreachSchema.omit({ contactId: true, expectedCustomerRevision: true })
  .extend({ expectedLeadRevision: CrmRevisionSchema }).strict();
export const DecideCrmLeadOutreachSchema = DecideCrmOutreachSchema.omit({ contactId: true }).strict();
export const CrmLeadOutreachQuerySchema = CrmOutreachQuerySchema.omit({ contactId: true }).strict();
export type CrmLeadOutreachQuery = z.infer<typeof CrmLeadOutreachQuerySchema>;
export const CrmLeadOutreachReasonSchema = z.enum(["eligible", "expired", "lead_changed", "identity_unverified", "point_changed", "contact_not_allowed", "cancelled", "feedback_received", "feedback_pending", "authorization_unavailable", "authorization_revoked", "authorization_expired", "authorization_changed"]);
export const CrmLeadOutreachOptionsSchema = z.object({
  leadName: CrmLeadSchema.shape.name, leadRevision: CrmRevisionSchema,
  preparation: z.enum(["available", "lead_inactive", "identity_unverified"]),
  points: z.array(z.object({ id: CrmIdSchema, revision: CrmRevisionSchema, value: z.string().min(1).max(254) }).strict()).max(100),
  channel: z.literal("email"), mode: z.literal("per_message_review"), delivery: z.enum(["unavailable", "configured"]), dispatchRecordsAvailable: z.boolean().optional(),
  feedbackRecordsAvailable: z.boolean().optional(), templateAuthorizationsAvailable: z.boolean().optional()
}).strict();
export const CrmLeadOutreachPageSchema = CrmOutreachPageSchema;
export const CrmLeadOutreachDetailSchema = CrmOutreachDetailSchema.omit({ intent: true, customerName: true,
  dispatchRecordsAvailable: true, feedbackRecordsAvailable: true, pendingFeedbackRecordsAvailable: true }).extend({
  intent: CrmLeadOutreachIntentSchema, leadName: CrmLeadSchema.shape.name,
  eligibility: CrmLeadOutreachReasonSchema, delivery: z.enum(["unavailable", "configured"]), dispatchRecordsAvailable: z.boolean().optional(),
  feedbackRecordsAvailable: z.boolean().optional()
}).strict();
export const CrmLeadOutreachReceiptSchema = CrmOutreachReceiptSchema.omit({ customerId: true, contactId: true })
  .extend({ leadId: CrmIdSchema }).strict();
export type CrmLeadOutreachReceipt = z.infer<typeof CrmLeadOutreachReceiptSchema>;
export const CrmLeadOutreachReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmLeadOutreachReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
