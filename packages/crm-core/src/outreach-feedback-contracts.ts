/** 受信服务报告的原邮件反馈。联系关系与运输引用须由原账核定，内容不能授予执行权。 */
import { z } from "zod";
import { ServiceIdentityIdSchema } from "@rental-os/core-contracts/service-identities";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmContactPurposeSchema } from "./contact-point-contracts";
import { CrmOutreachRelationSchema, CrmOutreachCursorSchema } from "./outreach-contracts";
import { CrmOutreachChannelReferenceSchema, CrmOutreachDeliveryStateSchema } from "./outreach-delivery-contracts";

const at = z.string().datetime({ precision: 3 });
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const externalId = z.string().trim().min(1).max(191).regex(/^[^\u0000-\u001f\u007f]+$/);
const plainText = z.string().trim().min(1).max(4000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/);
export const CrmOutreachFeedbackKindSchema = z.enum(["reply", "unsubscribe", "delivered", "permanent_failure"]);
const original = CrmOutreachRelationSchema.extend({
  customerId: CrmIdSchema, intentId: CrmIdSchema, sourceEventId: externalId,
  dispatchKey: hash, messageId: z.string().regex(/^[a-f0-9]{64}@crm\.invalid$(?![\s\S])/),
  channel: CrmOutreachChannelReferenceSchema, recipient: z.string().trim().min(1).max(254), occurredAt: at
}).strict();
export const ReceiveCrmOutreachFeedbackSchema = z.discriminatedUnion("kind", [
  original.extend({ kind: z.literal("reply"), text: plainText }).strict(),
  original.extend({ kind: z.literal("unsubscribe") }).strict(),
  original.extend({ kind: z.literal("delivered") }).strict()
]);
export const ReceiveCrmOutreachBounceSchema = original.extend({ kind: z.literal("permanent_failure") }).strict();
export const CrmOutreachFeedbackReportSchema = z.union([ReceiveCrmOutreachFeedbackSchema, ReceiveCrmOutreachBounceSchema]);
export type CrmOutreachFeedbackReport = z.infer<typeof CrmOutreachFeedbackReportSchema>;
export const CrmOutreachFeedbackServiceSourceSchema = z.object({
  kind: z.literal("service"), serviceId: ServiceIdentityIdSchema, ownerUserId: CrmMemberIdSchema,
  authentication: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("credential"), id: ServiceIdentityIdSchema }).strict(),
    z.object({ kind: z.literal("connection"), id: ServiceIdentityIdSchema, version: z.number().int().positive() }).strict()
  ])
}).strict();
export const CrmOutreachFeedbackReceiptSchema = z.object({
  eventId: CrmIdSchema, intentId: CrmIdSchema, kind: CrmOutreachFeedbackKindSchema,
  status: z.literal("recorded"), outboundStopped: z.boolean(), stoppedRuns: z.number().int().min(0).max(100),
  contactDecision: z.enum(["unchanged", "denied"]), originalDeliveryState: CrmOutreachDeliveryStateSchema
}).strict();
export type CrmOutreachFeedbackReceipt = z.infer<typeof CrmOutreachFeedbackReceiptSchema>;
export const CrmOutreachFeedbackSchema = z.object({
  id: CrmIdSchema, report: CrmOutreachFeedbackReportSchema, pointId: CrmIdSchema, purpose: CrmContactPurposeSchema,
  recordedAt: at, source: CrmOutreachFeedbackServiceSourceSchema,
  preferenceRevision: CrmRevisionSchema.optional(), receipt: CrmOutreachFeedbackReceiptSchema
}).strict();
export type CrmOutreachFeedback = z.infer<typeof CrmOutreachFeedbackSchema>;
export const CrmOutreachFeedbackQuerySchema = CrmOutreachRelationSchema.extend({
  intentId: CrmIdSchema.optional(), kind: CrmOutreachFeedbackKindSchema.optional(),
  before: CrmOutreachCursorSchema.optional(), limit: z.number().int().min(1).max(30).default(20)
}).strict();
export const CrmOutreachFeedbackPageSchema = z.object({
  rows: z.array(CrmOutreachFeedbackSchema).max(30), next: CrmOutreachCursorSchema.nullable(),
  ingress: z.enum(["configured", "unavailable"]), pendingRecordsAvailable: z.boolean().optional()
}).strict();
export const CRM_OUTREACH_FEEDBACK_PERMISSIONS = [
  { resource: "outreach-feedback", action: "read", name: "读取本人原邮件的受信反馈及停发依据" },
  { resource: "outreach-feedback", action: "receive", name: "委托服务接纳本人原邮件回复、关系退订及送达报告" },
  { resource: "outreach-feedback", action: "suppress", name: "委托服务记录原邮件永久退信并抑制该地址" }
] as const;
export const CRM_OUTREACH_FEEDBACK_SERVICE_HTTP = [
  { operation: "outreach.feedback", version: 1, body: ReceiveCrmOutreachFeedbackSchema, response: CrmOutreachFeedbackReceiptSchema },
  { operation: "outreach.bounce", version: 1, body: ReceiveCrmOutreachBounceSchema, response: CrmOutreachFeedbackReceiptSchema }
] as const;
