/** CRM动态分群保存受控条件与入组事实；名单不是触达许可，人工标签和原客户事实不被改写。 */
import { z } from "zod";
import { AutomationScheduleSchema } from "@rental-os/core-contracts/automation";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmPartyKindSchema } from "./customer-contracts";

const at = z.string().datetime({ precision: 3 }), hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const lifecycle = z.enum(["prospect", "customer", "inactive"]), reason = z.string().trim().min(1).max(240);
export const CrmSegmentCriteriaSchema = z.object({
  kind: CrmPartyKindSchema.optional(), lifecycle: lifecycle.optional(), sourceId: CrmIdSchema.optional(),
  tagsAll: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  minimumAgeDays: z.number().int().min(1).max(3650).optional(),
  sinceContactDays: z.number().int().min(1).max(3650).optional()
}).strict();
export type CrmSegmentCriteria = z.infer<typeof CrmSegmentCriteriaSchema>;
export const CrmSegmentInputSchema = z.object({ name: z.string().trim().min(1).max(100), criteria: CrmSegmentCriteriaSchema,
  maxCustomers: z.number().int().min(1).max(100).default(100), reentry: z.literal("once_per_version").default("once_per_version") }).strict();
export type CrmSegmentInput = z.infer<typeof CrmSegmentInputSchema>;
export const CreateCrmSegmentSchema = CrmSegmentInputSchema.extend({ operationId: CrmIdSchema, reason });
export const UpdateCrmSegmentSchema = CreateCrmSegmentSchema.extend({ expectedRevision: CrmRevisionSchema });
const command = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, reason }).strict();
export const PublishCrmSegmentSchema = command.extend({ draftHash: hash,
  localTime: z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$(?![\s\S])/),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7), startsAt: at, endsAt: at.nullable() });
export const DisableCrmSegmentSchema = command;
export const CrmSegmentPublicationSchema = z.object({ segmentId: CrmIdSchema, version: CrmRevisionSchema,
  definition: CrmSegmentInputSchema, definitionHash: hash, schedule: AutomationScheduleSchema,
  ruleId: z.string().regex(/^rule_[a-f0-9-]{36}$(?![\s\S])/), ruleVersion: CrmRevisionSchema,
  ruleHash: hash, publishedBy: CrmMemberIdSchema, publishedAt: at }).strict();
export type CrmSegmentPublication = z.infer<typeof CrmSegmentPublicationSchema>;
export const CrmSegmentSchema = z.object({ id: CrmIdSchema, ownerId: CrmMemberIdSchema, revision: CrmRevisionSchema,
  state: z.enum(["draft", "active", "paused"]), definition: CrmSegmentInputSchema, definitionHash: hash,
  publication: CrmSegmentPublicationSchema.nullable(), ruleRevision: CrmRevisionSchema.nullable(),
  createdAt: at, updatedAt: at }).strict();
export type CrmSegment = z.infer<typeof CrmSegmentSchema>;
export const CrmSegmentReceiptSchema = z.object({ operationId: CrmIdSchema, segmentId: CrmIdSchema,
  revision: CrmRevisionSchema, action: z.enum(["created", "updated", "published", "disabled"]), version: CrmRevisionSchema.nullable() }).strict();
export type CrmSegmentReceipt = z.infer<typeof CrmSegmentReceiptSchema>;
export const CrmSegmentReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmSegmentReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmSegmentQuerySchema = z.object({ offset: z.number().int().min(0).max(10000).default(0),
  limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmSegmentPageSchema = z.object({ rows: z.array(CrmSegmentSchema).max(30), total: z.number().int().safe().nonnegative(),
  worker: z.enum(["disabled", "stopped", "running", "unavailable"]) }).strict();
export const CrmSegmentReadSchema = z.object({ segment: CrmSegmentSchema,
  worker: z.enum(["disabled", "stopped", "running", "unavailable"]) }).strict();
export const CrmSegmentContactBasisSchema = z.object({ kind: z.enum(["activity", "feedback"]), id: CrmIdSchema,
  at, revision: CrmRevisionSchema.optional() }).strict();
export const CrmSegmentMatchSchema = z.object({ customerId: CrmIdSchema, customerRevision: CrmRevisionSchema,
  name: z.string().min(1).max(160), kind: CrmPartyKindSchema, lifecycle,
  definitionHash: hash, baselineAt: at, lastContact: CrmSegmentContactBasisSchema.nullable() }).strict();
export type CrmSegmentMatch = z.infer<typeof CrmSegmentMatchSchema>;
export const CrmSegmentPreviewSchema = z.object({ rows: z.array(CrmSegmentMatchSchema).max(100),
  observedAt: at, definitionHash: hash, total: z.number().int().min(0).max(100) }).strict();
export const CrmSegmentMemberSchema = z.object({ id: CrmIdSchema, segmentId: CrmIdSchema, version: CrmRevisionSchema,
  customerId: CrmIdSchema, customerRevision: CrmRevisionSchema, revision: CrmRevisionSchema,
  state: z.enum(["active", "exited"]), evaluationId: CrmIdSchema, enteredAt: at, exitedAt: at.nullable(),
  definitionHash: hash, baselineAt: at, lastContact: CrmSegmentContactBasisSchema.nullable() }).strict();
export type CrmSegmentMember = z.infer<typeof CrmSegmentMemberSchema>;
export const CrmSegmentMemberQuerySchema = CrmSegmentQuerySchema.extend({ includeExited: z.boolean().default(false) });
export const CrmSegmentMemberPageSchema = z.object({ rows: z.array(CrmSegmentMemberSchema.extend({ name: z.string().min(1).max(160),
  currentlyMatches: z.boolean() })).max(30), total: z.number().int().safe().nonnegative(), observedAt: at,
  version: CrmRevisionSchema.nullable() }).strict();
export const CrmSegmentEvaluationSchema = z.object({ id: CrmIdSchema, segmentId: CrmIdSchema, version: CrmRevisionSchema,
  ownerId: CrmMemberIdSchema, operationId: CrmIdSchema, actionKey: z.string().regex(/^automation:[a-f0-9]{64}$(?![\s\S])/),
  executionId: z.string().min(1).max(191), observedAt: at, entered: z.number().int().min(0).max(100),
  exited: z.number().int().min(0).max(100), matched: z.number().int().min(0).max(100) }).strict();
export type CrmSegmentEvaluation = z.infer<typeof CrmSegmentEvaluationSchema>;
export const CRM_SEGMENT_PERMISSIONS = [
  { resource: "segment", action: "read", name: "读取本人客户维护分群及当前获权成员" },
  { resource: "segment", action: "manage", name: "保存本人受控分群条件" },
  { resource: "segment", action: "publish", name: "发布或停用本人维护分群定时委托" },
  { resource: "segment", action: "run", name: "委托原执行者计算本人分群及入组事实" }
] as const;
