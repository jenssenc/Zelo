/** CRM触达意图保存固定收件关系、正文和批准；批准不表示派发或送达。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmContactPurposeSchema } from "./contact-point-contracts";
import { CrmCustomerNameSchema } from "./customer-contracts";

export const CrmOutreachRelationSchema = z.object({ contactId: CrmIdSchema.optional() }).strict();
export const CrmOutreachMessageSchema = z.object({
  subject: z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]+$/),
  text: z.string().trim().min(1).max(10000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/)
}).strict();
export const CrmOutreachStateSchema = z.enum(["pending_approval", "approved", "cancelled"]);
export const CrmOutreachReasonSchema = z.enum(["eligible", "expired", "customer_changed", "relationship_changed", "point_changed", "contact_not_allowed", "cancelled",
  "authorization_unavailable", "authorization_changed", "authorization_revoked", "feedback_received", "feedback_pending"]);
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const time = z.string().datetime({ precision: 3 });
export const CrmOutreachSnapshotSchema = CrmOutreachRelationSchema.extend({
  customerId: CrmIdSchema, customerRevision: CrmRevisionSchema, contactRevision: CrmRevisionSchema.optional(),
  pointId: CrmIdSchema, pointRevision: CrmRevisionSchema, preferenceRevision: CrmRevisionSchema,
  recipient: z.string().min(1).max(254), destinationKey: hash, channel: z.literal("email"), purpose: CrmContactPurposeSchema,
  message: CrmOutreachMessageSchema, template: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("manual"), version: z.literal(1) }).strict(),
    z.object({ kind: z.literal("published"), version: z.literal(1), authorizationId: CrmIdSchema,
      publishedRevision: CrmRevisionSchema, definitionHash: hash, mode: z.enum(["per_message_review", "bounded_automatic"]),
      variables: z.object({ customerName: CrmCustomerNameSchema, contactName: z.string().trim().min(1).max(160).optional() }).strict()
    }).strict()
  ]),
  expiresAt: time
}).strict();
export type CrmOutreachSnapshot = z.infer<typeof CrmOutreachSnapshotSchema>;
export const CrmOutreachIntentSchema = z.object({
  id: CrmIdSchema, ownerId: CrmMemberIdSchema, sourceKey: z.string().min(1).max(64),
  snapshot: CrmOutreachSnapshotSchema, contentHash: hash, revision: CrmRevisionSchema, state: CrmOutreachStateSchema,
  createdAt: time, updatedAt: time,
  approval: z.object({ actorId: CrmMemberIdSchema, at: time, contentHash: hash, reason: z.string().trim().min(1).max(240),
    basis: z.object({ kind: z.literal("bounded_authorization"), authorizationId: CrmIdSchema,
      publishedRevision: CrmRevisionSchema, definitionHash: hash }).strict().optional()
  }).strict().optional(),
  cancellation: z.object({ actorId: CrmMemberIdSchema, at: time, reason: z.string().trim().min(1).max(240) }).strict().optional()
}).strict();
export type CrmOutreachIntent = z.infer<typeof CrmOutreachIntentSchema>;
export const PrepareCrmOutreachSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, expectedCustomerRevision: CrmRevisionSchema, pointId: CrmIdSchema,
  expectedPointRevision: CrmRevisionSchema, purpose: CrmContactPurposeSchema, message: CrmOutreachMessageSchema,
  validForHours: z.number().int().min(1).max(168).default(24)
}).strict();
export const DecideCrmOutreachSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, contentHash: hash,
  reason: z.string().trim().min(1).max(240)
}).strict();
export const CrmOutreachOptionsSchema = z.object({
  customerName: CrmCustomerNameSchema, customerRevision: CrmRevisionSchema,
  points: z.array(z.object({ id: CrmIdSchema, revision: CrmRevisionSchema, value: z.string().min(1).max(254) }).strict()).max(100),
  channel: z.literal("email"), mode: z.literal("per_message_review"), delivery: z.enum(["unavailable", "configured"]), dispatchRecordsAvailable: z.boolean().optional(), feedbackRecordsAvailable: z.boolean().optional(), pendingFeedbackRecordsAvailable: z.boolean().optional()
}).strict();
export const CrmOutreachCursorSchema = z.object({ createdAt: time, id: CrmIdSchema }).strict();
export const CrmOutreachQuerySchema = CrmOutreachRelationSchema.extend({
  state: CrmOutreachStateSchema.optional(), before: CrmOutreachCursorSchema.optional(), limit: z.number().int().min(1).max(30).default(20)
}).strict();
export type CrmOutreachQuery = z.infer<typeof CrmOutreachQuerySchema>;
export const CrmOutreachSummarySchema = z.object({
  id: CrmIdSchema, state: CrmOutreachStateSchema, revision: CrmRevisionSchema, subject: z.string().min(1).max(160),
  purpose: CrmContactPurposeSchema, createdAt: time, expiresAt: time
}).strict();
export const CrmOutreachPageSchema = z.object({ rows: z.array(CrmOutreachSummarySchema).max(30), next: CrmOutreachCursorSchema.nullable(), delivery: z.enum(["unavailable", "configured"]) }).strict();
export const CrmOutreachDetailSchema = z.object({
  intent: CrmOutreachIntentSchema, customerName: CrmCustomerNameSchema,
  eligibility: CrmOutreachReasonSchema, delivery: z.enum(["unavailable", "configured"]),
  dispatch: z.enum(["not_dispatched", "dispatch_fenced", "accepted", "not_accepted", "unknown"]), dispatchRecordsAvailable: z.boolean().optional(), feedbackRecordsAvailable: z.boolean().optional(), pendingFeedbackRecordsAvailable: z.boolean().optional()
}).strict();
export const CrmOutreachReceiptSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, customerId: CrmIdSchema, intentId: CrmIdSchema, revision: CrmRevisionSchema,
  action: z.enum(["prepared", "approved", "cancelled"])
}).strict();
export type CrmOutreachReceipt = z.infer<typeof CrmOutreachReceiptSchema>;
export const CrmOutreachReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmOutreachReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CRM_OUTREACH_PERMISSIONS = [
  { resource: "outreach", action: "read", name: "读取本人CRM触达意图及原操作" },
  { resource: "outreach", action: "prepare", name: "为本人获权联系点准备逐次审核内容" },
  { resource: "outreach", action: "approve", name: "逐次批准本人范围内的固定触达内容" },
  { resource: "outreach", action: "cancel", name: "取消本人尚未派发的触达意图" }
] as const;
