/** 已发布模板同时固定一次有界触达授权；发布后正文、关系、有效期和额度不可修改或重置。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmOutreachRelationSchema, CrmOutreachMessageSchema, CrmOutreachCursorSchema } from "./outreach-contracts";
import { CrmContactPurposeSchema } from "./contact-point-contracts";
import { CrmCustomerNameSchema } from "./customer-contracts";

const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const time = z.string().datetime({ precision: 3 });
const reason = z.string().trim().min(1).max(240);
export const CrmOutreachTemplateModeSchema = z.enum(["per_message_review", "bounded_automatic"]);
export const CrmOutreachTemplateVariablesSchema = z.object({ customerName: CrmCustomerNameSchema,
  contactName: z.string().trim().min(1).max(160).optional() }).strict();
export const CrmOutreachTemplateInputSchema = z.object({
  name: z.string().trim().min(1).max(100), mode: CrmOutreachTemplateModeSchema.default("per_message_review"),
  purpose: CrmContactPurposeSchema, message: CrmOutreachMessageSchema,
  validForHours: z.number().int().min(1).max(720).default(24),
  messageLifetimeHours: z.number().int().min(1).max(168).default(24),
  totalIntentLimit: z.number().int().min(1).max(100).default(1),
  rolling24HourLimit: z.number().int().min(1).max(20).default(1)
}).strict();
export const CreateCrmOutreachTemplateSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, expectedCustomerRevision: CrmRevisionSchema, pointId: CrmIdSchema,
  expectedPointRevision: CrmRevisionSchema, template: CrmOutreachTemplateInputSchema
}).strict();
export const PreviewCrmOutreachTemplateSchema = CreateCrmOutreachTemplateSchema.omit({ operationId: true }).strict();
export const CrmOutreachTemplateDefinitionSchema = CrmOutreachRelationSchema.extend({
  customerId: CrmIdSchema, customerRevision: CrmRevisionSchema, contactRevision: CrmRevisionSchema.optional(),
  pointId: CrmIdSchema, pointRevision: CrmRevisionSchema, preferenceRevision: CrmRevisionSchema,
  recipient: z.string().min(1).max(254), destinationKey: hash, channel: z.literal("email"),
  name: z.string().trim().min(1).max(100), mode: CrmOutreachTemplateModeSchema, purpose: CrmContactPurposeSchema,
  template: z.object({ version: z.literal(1), message: CrmOutreachMessageSchema, variables: CrmOutreachTemplateVariablesSchema }).strict(),
  startsAt: time, expiresAt: time, messageLifetimeHours: z.number().int().min(1).max(168),
  totalIntentLimit: z.number().int().min(1).max(100), rolling24HourLimit: z.number().int().min(1).max(20)
}).strict();
export type CrmOutreachTemplateDefinition = z.infer<typeof CrmOutreachTemplateDefinitionSchema>;
export const CrmOutreachTemplateSchema = z.object({
  id: CrmIdSchema, ownerId: CrmMemberIdSchema, revision: CrmRevisionSchema, state: z.enum(["draft", "published", "revoked"]),
  definition: CrmOutreachTemplateDefinitionSchema, definitionHash: hash, createdAt: time, updatedAt: time,
  publication: z.object({ actorId: CrmMemberIdSchema, at: time, revision: CrmRevisionSchema, definitionHash: hash, reason }).strict().optional(),
  revocation: z.object({ actorId: CrmMemberIdSchema, at: time, reason }).strict().optional()
}).strict();
export type CrmOutreachTemplate = z.infer<typeof CrmOutreachTemplateSchema>;
export const DecideCrmOutreachTemplateSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, definitionHash: hash, reason
}).strict();
export const UseCrmOutreachTemplateSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, definitionHash: hash
}).strict();
export const CrmOutreachTemplateUseSchema = z.object({
  authorizationId: CrmIdSchema, publishedRevision: CrmRevisionSchema, definitionHash: hash,
  sourceKey: hash, operationId: CrmIdSchema, intentId: CrmIdSchema, at: time
}).strict();
export type CrmOutreachTemplateUse = z.infer<typeof CrmOutreachTemplateUseSchema>;
export const CrmOutreachTemplateReceiptSchema = CrmOutreachRelationSchema.extend({
  operationId: CrmIdSchema, customerId: CrmIdSchema, authorizationId: CrmIdSchema,
  revision: CrmRevisionSchema, action: z.enum(["template_created", "template_published", "template_revoked", "intent_prepared"]),
  intentId: CrmIdSchema.optional(), intentRevision: CrmRevisionSchema.optional()
}).strict();
export type CrmOutreachTemplateReceipt = z.infer<typeof CrmOutreachTemplateReceiptSchema>;
export const CrmOutreachTemplateReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmOutreachTemplateReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmOutreachTemplateQuerySchema = CrmOutreachRelationSchema.extend({
  before: CrmOutreachCursorSchema.optional(), limit: z.number().int().min(1).max(30).default(20)
}).strict();
export type CrmOutreachTemplateQuery = z.infer<typeof CrmOutreachTemplateQuerySchema>;
export const CrmOutreachTemplateSummarySchema = z.object({ id: CrmIdSchema, revision: CrmRevisionSchema,
  name: z.string().min(1).max(100), mode: CrmOutreachTemplateModeSchema, state: z.enum(["draft", "published", "revoked"]),
  createdAt: time, expiresAt: time, totalIntentLimit: z.number().int().min(1).max(100), rolling24HourLimit: z.number().int().min(1).max(20)
}).strict();
export const CrmOutreachTemplatePageSchema = z.object({ rows: z.array(CrmOutreachTemplateSummarySchema).max(30),
  next: CrmOutreachCursorSchema.nullable() }).strict();
export const CrmOutreachTemplatePreviewSchema = z.object({
  message: CrmOutreachMessageSchema, variables: CrmOutreachTemplateVariablesSchema, recipient: z.string().min(1).max(254),
  mode: CrmOutreachTemplateModeSchema, validForHours: z.number().int().min(1).max(720),
  totalIntentLimit: z.number().int().min(1).max(100), rolling24HourLimit: z.number().int().min(1).max(20)
}).strict();
export const CrmOutreachTemplateDetailSchema = z.object({ authorization: CrmOutreachTemplateSchema, message: CrmOutreachMessageSchema,
  consumedIntents: z.number().int().min(0).max(100), eligibility: z.enum(["eligible", "draft", "revoked", "expired", "relationship_changed", "contact_not_allowed", "quota_exhausted", "feedback_received", "feedback_pending"]),
  /** 返回宿主实际选装和运行状态，不能把已准备模板当成后台已经运行。 */
  persistentConsumer: z.enum(["unavailable", "disabled", "stopped", "running"])
}).strict();
export const CRM_OUTREACH_TEMPLATE_PERMISSIONS = [
  { resource: "outreach-template", action: "read", name: "读取本人关系的固定触达模板和授权" },
  { resource: "outreach-template", action: "create", name: "为本人获权关系创建触达模板草稿" },
  { resource: "outreach-template", action: "publish", name: "明确发布固定范围的触达模板和授权" },
  { resource: "outreach-template", action: "revoke", name: "撤回本人的原触达模板授权" },
  { resource: "outreach-template", action: "use", name: "按原模板授权准备本人关系的固定触达意图" }
] as const;
