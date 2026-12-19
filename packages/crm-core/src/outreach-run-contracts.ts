/** 一个已发布模板的有限触达委托。只保存原关系和操作引用，不复制正文、邮箱或通用编排状态。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmOutreachRelationSchema, CrmOutreachCursorSchema } from "./outreach-contracts";
import { CrmOutreachTemplateModeSchema } from "./outreach-template-contracts";
const time = z.string().datetime({ precision: 3 }).regex(/^[1-9][0-9]{3}-/);
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const reason = z.string().trim().min(1).max(240);
const source = z.object({ ruleId: z.string().min(1).max(191), executionId: z.string().min(1).max(191),
  actionKey: z.string().regex(/^automation:[a-f0-9]{64}$(?![\s\S])/), ruleVersion: CrmRevisionSchema, ruleHash: hash, scheduledFor: time }).strict();
const sourceSchema = z.discriminatedUnion("kind", [source.extend({ kind: z.literal("automation") }),
  source.extend({ kind: z.literal("maintenance"), recipeId: CrmIdSchema, recipeVersion: CrmRevisionSchema, triggerId: CrmIdSchema, evaluationId: CrmIdSchema })]);
export const ScheduleCrmOutreachSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, expectedAuthorizationRevision: CrmRevisionSchema, definitionHash: hash,
  firstAt: time, occurrences: z.number().int().min(1).max(20).default(1),
  intervalHours: z.number().int().min(24).max(720).default(24), reason
}).strict();
export const ControlCrmOutreachRunSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, reason, firstAt: time.optional()
}).strict();
export const CrmOutreachRunStateSchema = z.enum(["running", "waiting_approval", "paused", "completed", "stopped", "failed", "requires_review"]);
export const CrmOutreachRunNoticeSchema = z.enum(["none", "awaiting_approval", "channel_unavailable", "quiet_or_limited", "tenant_paused",
  "authorization_changed", "eligibility_changed", "delegation_changed", "interaction_recorded", "expired", "not_accepted", "original_result_unknown", "manually_paused", "manually_stopped",
  "reply_received", "contact_unsubscribed", "destination_rejected", "feedback_pending"]);
export const CrmOutreachRunSchema = CrmOutreachRelationSchema.extend({
  id: CrmIdSchema, customerId: CrmIdSchema, ownerId: CrmMemberIdSchema, authorizationId: CrmIdSchema,
  publishedRevision: CrmRevisionSchema, definitionHash: hash, mode: CrmOutreachTemplateModeSchema,
  revision: CrmRevisionSchema, state: CrmOutreachRunStateSchema, notice: CrmOutreachRunNoticeSchema,
  firstAt: time, intervalHours: z.number().int().min(24).max(720), occurrences: z.number().int().min(1).max(20),
  confirmed: z.number().int().min(0).max(20), nextAt: time.nullable(), expiresAt: time,
  createdAt: time, updatedAt: time, delegationHash: hash, reason, feedbackEventId: CrmIdSchema.optional(),
  source: sourceSchema.optional()
}).strict();
export type CrmOutreachRun = z.infer<typeof CrmOutreachRunSchema>;
export const CrmOutreachRunViewSchema = CrmOutreachRunSchema.omit({ delegationHash: true }).extend({
  currentIntentId: CrmIdSchema.optional(), currentIntentState: z.enum(["pending_approval", "approved", "cancelled"]).optional(),
  currentStepSequence: z.number().int().min(1).max(20).optional(),
  currentDeliveryState: z.enum(["dispatch_fenced", "accepted", "not_accepted", "unknown"]).optional(),
  worker: z.enum(["disabled", "stopped", "running"])
}).strict();
export const CrmOutreachRunStepSchema = z.object({ runId: CrmIdSchema, sequence: z.number().int().min(1).max(20),
  prepareOperationId: CrmIdSchema, dispatchOperationId: CrmIdSchema, intentId: CrmIdSchema, contentHash: hash,
  preparedAt: time, finishedAt: time.nullable(), outcome: z.enum(["accepted", "not_accepted", "unknown"]).nullable()
}).strict();
export type CrmOutreachRunStep = z.infer<typeof CrmOutreachRunStepSchema>;
export const CrmOutreachRunReceiptSchema = z.object({ operationId: CrmIdSchema, runId: CrmIdSchema, revision: CrmRevisionSchema,
  action: z.enum(["scheduled", "paused", "resumed", "stopped", "reconciled"])
}).strict();
export type CrmOutreachRunReceipt = z.infer<typeof CrmOutreachRunReceiptSchema>;
export const CrmOutreachRunReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmOutreachRunReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmOutreachRunQuerySchema = CrmOutreachRelationSchema.extend({ before: CrmOutreachCursorSchema.optional(),
  limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmOutreachRunPageSchema = z.object({ rows: z.array(CrmOutreachRunViewSchema).max(30),
  next: CrmOutreachCursorSchema.nullable() }).strict();
export const CRM_OUTREACH_RUN_PERMISSIONS = [
  { resource: "outreach-run", action: "read", name: "读取本人有限触达委托及原结果" },
  { resource: "outreach-run", action: "schedule", name: "明确委托原模板的有限持续触达" },
  { resource: "outreach-run", action: "control", name: "暂停、核对或停止本人的原触达委托" }
] as const;
