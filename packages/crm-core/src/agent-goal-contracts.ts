/** CRM目标与候选计划是业务草稿，不是公共Task、批准或已执行结果。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmAiResearchToolCodeSchema, CRM_AI_RESEARCH_TOOL_VERSION } from "./ai-research-contracts";
import { CrmAiResearchSelectionSchema } from "./ai-research-contracts";
import { CrmAcquisitionTargetSchema } from "./acquisition-contracts";
import { CrmDiscoverySourceIdSchema, CrmDiscoveryFieldsSchema } from "./acquisition-discovery-contracts";
import { CrmContactPurposeSchema } from "./contact-point-contracts";
import { CrmOutreachTemplateModeSchema } from "./outreach-template-contracts";

const at = z.string().datetime({ precision: 3 }), hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const text = (maximum: number) => z.string().trim().min(1).max(maximum).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/);
const selections = () => z.array(CrmAiResearchSelectionSchema).max(10).optional();
export const CrmAgentSubjectSchema = z.object({ objectType: z.enum(["customer", "lead"]), id: CrmIdSchema,
  expectedRevision: CrmRevisionSchema, contacts: selections(), activities: selections(), tasks: selections() }).strict();
export type CrmAgentSubject = z.infer<typeof CrmAgentSubjectSchema>;
export const CrmAgentGoalBoundarySchema = z.object({
  scope: z.discriminatedUnion("kind", [z.object({ kind: z.literal("selected") }).strict(),
    z.object({ kind: z.literal("discovery"), target: CrmAcquisitionTargetSchema, candidateLimit: z.number().int().min(1).max(1000) }).strict(),
    z.object({ kind: z.literal("segment"), segmentId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
      definitionHash: hash, maxCustomers: z.number().int().min(1).max(100) }).strict()]),
  sources: z.array(z.object({ id: CrmDiscoverySourceIdSchema, version: CrmRevisionSchema, fields: CrmDiscoveryFieldsSchema }).strict()).max(20),
  review: z.object({ nextAt: at, intervalDays: z.number().int().min(1).max(90) }).strict().nullable(),
  outreach: z.object({ channels: z.array(z.literal("email")).max(1), purpose: CrmContactPurposeSchema,
    mode: CrmOutreachTemplateModeSchema, rolling24HourLimit: z.number().int().min(1).max(20),
    minimumIntervalHours: z.number().int().min(1).max(720) }).strict().nullable(),
  human: z.object({ assignee: z.literal("owner"), responseHours: z.number().int().min(1).max(168),
    points: z.array(z.enum(["plan_publication", "outbound_review", "unverified_fact", "disputed_reply", "boundary_extension"])).min(1).max(5) }).strict().nullable()
}).strict();
export type CrmAgentGoalBoundary = z.infer<typeof CrmAgentGoalBoundarySchema>;
export const CrmAgentGoalDefinitionSchema = z.object({ name: text(100), mode: z.enum(["acquisition", "maintenance"]), objective: text(4000),
  subjects: z.array(CrmAgentSubjectSchema).max(20).default([]), deadline: at.nullable().default(null),
  success: z.object({ kind: z.enum(["leads_admitted", "customer_followups", "manual_review"]), target: z.number().int().min(1).max(1000) }).strict().nullable().default(null),
  limits: z.object({ steps: z.number().int().min(1).max(32).nullable(), modelCalls: z.number().int().min(1).max(100).nullable(),
    modelTokens: z.number().int().min(1).max(1000000).nullable(), replans: z.number().int().min(0).max(10).nullable(),
    sourceQueries: z.number().int().min(0).max(1000).nullable(), outboundMessages: z.number().int().min(0).max(1000).nullable() }).strict(),
  allowedTools: z.array(CrmAiResearchToolCodeSchema).max(2).default([]), exclusions: z.array(text(160)).max(10).default([]),
  stopConditions: z.array(text(240)).max(10).default([]),
  // 新边界不向旧JSON注入默认值，保持既有definitionHash及原操作指纹。
  boundary: CrmAgentGoalBoundarySchema.optional() }).strict();
export type CrmAgentGoalDefinition = z.infer<typeof CrmAgentGoalDefinitionSchema>;
export const CrmAgentPlanStepSchema = z.object({ id: CrmIdSchema, toolCode: CrmAiResearchToolCodeSchema,
  subject: CrmAgentSubjectSchema, dependsOn: z.array(CrmIdSchema).max(31).default([]), reason: text(240) }).strict();
export type CrmAgentPlanStep = z.infer<typeof CrmAgentPlanStepSchema>;
export const CrmAgentPlanDraftSchema = z.object({ version: CrmRevisionSchema, goalDefinitionHash: hash,
  toolVersion: z.literal(CRM_AI_RESEARCH_TOOL_VERSION), steps: z.array(CrmAgentPlanStepSchema).max(32),
  createdAt: at, createdBy: CrmMemberIdSchema, state: z.literal("draft") }).strict();
export const CrmAgentGoalInputCodeSchema = z.enum(["subjects", "deadline", "success", "limits", "allowed_tools", "stop_conditions", "scope",
  "target_profile", "sources", "review_cycle", "contact_boundary", "human_handling"]);
export const CrmAgentGoalSchema = z.object({ id: CrmIdSchema, ownerId: CrmMemberIdSchema, revision: CrmRevisionSchema,
  state: z.enum(["draft", "archived"]), definition: CrmAgentGoalDefinitionSchema, definitionHash: hash,
  lastPlanVersion: z.number().int().safe().nonnegative(), plan: CrmAgentPlanDraftSchema.nullable(), createdAt: at, updatedAt: at,
  inputAnswer: z.object({ questionKey: hash, code: CrmAgentGoalInputCodeSchema, note: text(1000), at, by: CrmMemberIdSchema,
    definitionHash: hash }).strict().optional() }).strict();
export type CrmAgentGoal = z.infer<typeof CrmAgentGoalSchema>;
export const CrmAgentGoalMissingSchema = z.enum([...CrmAgentGoalInputCodeSchema.options, "plan_steps"]);
export const CrmAgentGoalInputRequestSchema = z.object({ key: hash, code: CrmAgentGoalInputCodeSchema, expectedRevision: CrmRevisionSchema,
  question: text(240), state: z.literal("draft_needs_input") }).strict();
export const CrmAgentGoalReadSchema = z.object({ goal: CrmAgentGoalSchema, missing: z.array(CrmAgentGoalMissingSchema).max(13),
  inputRequest: CrmAgentGoalInputRequestSchema.nullable(), planning: z.literal("unavailable"), execution: z.literal("unavailable") }).strict();
const reason = text(240), command = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, reason }).strict();
export const CreateCrmAgentGoalSchema = z.object({ operationId: CrmIdSchema, definition: CrmAgentGoalDefinitionSchema }).strict();
export const SaveCrmAgentGoalSchema = command.extend({ definition: CrmAgentGoalDefinitionSchema });
export const AnswerCrmAgentGoalSchema = SaveCrmAgentGoalSchema.extend({ questionKey: hash, answer: text(1000) });
export const SaveCrmAgentPlanSchema = command.extend({ steps: z.array(CrmAgentPlanStepSchema).max(32) });
export const ArchiveCrmAgentGoalSchema = command;
export const CrmAgentGoalReceiptSchema = z.object({ operationId: CrmIdSchema, goalId: CrmIdSchema, revision: CrmRevisionSchema,
  action: z.enum(["created", "updated", "plan_saved", "archived"]), planVersion: CrmRevisionSchema.nullable() }).strict();
export type CrmAgentGoalReceipt = z.infer<typeof CrmAgentGoalReceiptSchema>;
export const CrmAgentGoalReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmAgentGoalReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const CrmAgentGoalCursorSchema = z.object({ id: CrmIdSchema, createdAt: at }).strict();
export const CrmAgentGoalQuerySchema = z.object({ before: CrmAgentGoalCursorSchema.optional(), includeArchived: z.boolean().default(false),
  limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAgentGoalPageSchema = z.object({ rows: z.array(CrmAgentGoalReadSchema).max(30), next: CrmAgentGoalCursorSchema.nullable() }).strict();
export const CrmAgentGoalLocatorSchema = CrmAgentGoalSchema.pick({ id: true, revision: true, state: true, createdAt: true, updatedAt: true })
  .extend({ scopeStatus: z.enum(["current", "requires_reselection"]) }).strict();
export const CrmAgentGoalLocatorPageSchema = z.object({ rows: z.array(CrmAgentGoalLocatorSchema).max(30), next: CrmAgentGoalCursorSchema.nullable() }).strict();
export const CrmAgentGoalOptionsSchema = z.object({ sources: z.array(z.object({ id: CrmDiscoverySourceIdSchema, version: CrmRevisionSchema,
  name: text(100), fields: CrmDiscoveryFieldsSchema }).strict()).max(20),
  boundaryEditing: z.enum(["ready", "unavailable"]), sourceConnection: z.literal("not_authorized_by_goal"), knowledge: z.literal("unavailable") }).strict();
export const CrmAgentGoalHistoryQuerySchema = z.object({ before: CrmRevisionSchema.optional(), limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAgentGoalVersionSummarySchema = z.object({ revision: CrmRevisionSchema, action: CrmAgentGoalReceiptSchema.shape.action,
  at, planVersion: CrmRevisionSchema.nullable() }).strict();
export const CrmAgentGoalHistorySchema = z.object({ rows: z.array(CrmAgentGoalVersionSummarySchema).max(30), next: CrmRevisionSchema.nullable() }).strict();
export const CRM_AGENT_GOAL_PERMISSIONS = [{ resource: "agent", action: "manage", name: "保存本人 CRM Agent 目标与候选计划" }] as const;
