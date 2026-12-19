/** CRM首次跟进模板和最小执行结果；公共规则版、队列、围栏仍由底座维护。 */
import { z } from "zod";
import { AutomationExecutionIdSchema, AutomationRuleIdSchema } from "@rental-os/core-contracts/automation/http";
import { AUTOMATION_EXECUTION_STATES, AUTOMATION_EXECUTION_REASONS } from "@rental-os/platform-contracts/automation";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmCustomerNameSchema } from "./customer-contracts";

export const CrmFirstFollowUpInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(160),
  delayHours: z.number().int().min(1).max(720)
}).strict();
export type CrmFirstFollowUpInput = z.infer<typeof CrmFirstFollowUpInputSchema>;
export const CrmAutomationRuleIdSchema = z.string().regex(/^rule_[a-f0-9-]{36}$(?![\s\S])/);
export const CrmFirstFollowUpRuleSchema = z.object({
  id: CrmAutomationRuleIdSchema, ownerId: CrmMemberIdSchema, revision: CrmRevisionSchema,
  enabled: z.boolean(), publishedVersion: CrmRevisionSchema.nullable(), publishedHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  draft: CrmFirstFollowUpInputSchema, updatedAt: z.string().datetime({ precision: 3 })
}).strict();
export type CrmFirstFollowUpRule = z.infer<typeof CrmFirstFollowUpRuleSchema>;
export const CrmAutomationWorkerStateSchema = z.enum(["disabled", "stopped", "running", "unavailable"]);
export const CrmAutomationSettingsSchema = z.object({
  rule: CrmFirstFollowUpRuleSchema.nullable(),
  eventHandoff: z.enum(["configured", "unavailable"]),
  worker: CrmAutomationWorkerStateSchema
}).strict();
export const SaveCrmFirstFollowUpSchema = CrmFirstFollowUpInputSchema.extend({
  operationId: CrmIdSchema, expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
}).strict();
export const PublishCrmFirstFollowUpSchema = z.object({ operationId: CrmIdSchema,
  expectedRevision: CrmRevisionSchema, draftHash: z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/)
}).strict();
export const DisableCrmFirstFollowUpSchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema }).strict();
export const CrmAutomationReceiptSchema = z.object({ operationId: CrmIdSchema, ruleId: CrmAutomationRuleIdSchema,
  revision: CrmRevisionSchema, action: z.enum(["saved", "published", "disabled"]), publishedVersion: CrmRevisionSchema.nullable()
}).strict();
export type CrmAutomationReceipt = z.infer<typeof CrmAutomationReceiptSchema>;
export const CrmAutomationReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmAutomationReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmAutomationDraftPreviewSchema = z.object({ hash: z.string().regex(/^[a-f0-9]{64}$/),
  draft: CrmFirstFollowUpInputSchema }).strict();
export const CrmFirstFollowUpEffectSchema = z.object({
  id: CrmIdSchema, customerId: CrmIdSchema, ownerId: CrmMemberIdSchema,
  eventId: z.string().min(1).max(128), actionKey: z.string().min(1).max(191), operationId: CrmIdSchema,
  state: z.enum(["task_created", "existing_task", "existing_activity"]),
  taskId: CrmIdSchema.nullable(), at: z.string().datetime({ precision: 3 })
}).strict();
export type CrmFirstFollowUpEffect = z.infer<typeof CrmFirstFollowUpEffectSchema>;
export const CrmAutomationActionKeySchema = z.string().regex(/^automation:[a-f0-9]{64}$(?![\s\S])/);
export const CrmAutomationExecutionCursorSchema = z.object({ createdAt: z.string().datetime({ precision: 3 }),
  id: AutomationExecutionIdSchema }).strict();
export type CrmAutomationExecutionCursor = z.infer<typeof CrmAutomationExecutionCursorSchema>;
export const CrmAutomationExecutionQuerySchema = z.object({
  state: z.enum(AUTOMATION_EXECUTION_STATES).optional(), before: CrmAutomationExecutionCursorSchema.optional(),
  includeArchived: z.boolean().default(false), limit: z.number().int().min(1).max(30).default(20)
}).strict();
export const CrmAutomationExecutionSummarySchema = z.object({
  id: AutomationExecutionIdSchema, ruleId: AutomationRuleIdSchema, ruleVersion: z.number().int().min(1).max(1000),
  customerId: CrmIdSchema, customerName: CrmCustomerNameSchema, actionKey: CrmAutomationActionKeySchema,
  state: z.enum(AUTOMATION_EXECUTION_STATES), reason: z.enum(AUTOMATION_EXECUTION_REASONS),
  attempt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), maxAttempts: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  scheduledFor: z.string().datetime({ precision: 3 }).nullable(), nextAttemptAt: z.string().datetime({ precision: 3 }).nullable(),
  startedAt: z.string().datetime({ precision: 3 }).nullable(), finishedAt: z.string().datetime({ precision: 3 }).nullable(),
  createdAt: z.string().datetime({ precision: 3 }), recovery: z.enum(["read_original_result", "manual_review", "none"])
}).strict();
export type CrmAutomationExecutionSummary = z.infer<typeof CrmAutomationExecutionSummarySchema>;
export const CrmAutomationExecutionPageSchema = z.object({ rows: z.array(CrmAutomationExecutionSummarySchema).max(30),
  next: CrmAutomationExecutionCursorSchema.nullable(), worker: CrmAutomationWorkerStateSchema }).strict();
export const ControlCrmAutomationExecutionSchema = z.object({ operationId: CrmIdSchema, actionKey: CrmAutomationActionKeySchema }).strict();
export const CrmAutomationExecutionReceiptSchema = z.object({ operationId: CrmIdSchema, executionId: AutomationExecutionIdSchema,
  actionKey: CrmAutomationActionKeySchema, action: z.enum(["cancel-requested", "reconcile-requested"]), state: z.enum(AUTOMATION_EXECUTION_STATES)
}).strict();
export type CrmAutomationExecutionReceipt = z.infer<typeof CrmAutomationExecutionReceiptSchema>;
export const CrmAutomationExecutionReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmAutomationExecutionReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CRM_AUTOMATION_PERMISSIONS = [
  { resource: "automation", action: "read", name: "读取本人CRM自动化模板与原结果" },
  { resource: "automation", action: "manage", name: "维护本人CRM自动化草稿" },
  { resource: "automation", action: "publish", name: "发布或停用本人CRM自动化版本" },
  { resource: "automation", action: "run", name: "委托CRM自动化执行本人首次跟进" },
  { resource: "automation", action: "control", name: "停止本人CRM自动执行或请求原键核对" },
  { resource: "automation", action: "takeover", name: "人工接管本人维护范围；恢复另核当前发布与执行资格" }
] as const;
