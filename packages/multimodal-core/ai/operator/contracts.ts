/** 后台业务入口的有界请求与投影；身份、工具发布、原输入/Task/C05均由原宿主核定。 */
import { z } from "zod";
import { CoreObjectReferenceSchema } from "@rental-os/core-contracts";
import { AI_TASK_STATUSES_DRAFT } from "@rental-os/platform-contracts/ai-task";

export const Key = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const Revision = z.number().int().positive().max(4294967294);
export const OperatorRole = z.enum(["carrier", "regulator", "operator"]);
export type OperatorRole = z.infer<typeof OperatorRole>;
export const Selection = z.discriminatedUnion("role", [
  z.object({ role: z.literal("carrier"), enterpriseId: z.string().uuid() }).strict(),
  z.object({ role: z.literal("regulator"), enterpriseId: z.null() }).strict(),
  z.object({ role: z.literal("operator"), enterpriseId: z.null() }).strict()
]);
export type Selection = z.infer<typeof Selection>;
export const CarrierScopeQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(20).default(20) }).strict();
export type CarrierScopeQuery = z.infer<typeof CarrierScopeQuery>;
export const CarrierScopePage = z.object({ rows: z.array(z.object({ enterpriseId: z.string().uuid(), title: z.string().min(1).max(160),
  memberRole: z.string().min(1).max(64), memberRevision: Revision }).strict()).max(20), nextOffset: z.number().int().min(0).nullable() }).strict();
export type CarrierScopePage = z.infer<typeof CarrierScopePage>;
export const SourceReference = CoreObjectReferenceSchema.extend({ coreId: z.literal("multimodal"), revision: Key }).strict();
export const GoalFields = z.object({
  from: z.string().datetime({ offset: true }).nullable(), to: z.string().datetime({ offset: true }).nullable(),
  mode: z.enum(["road", "rail", "water", "air"]).nullable(), region: z.string().trim().min(1).max(160).nullable(),
  enterpriseIds: z.array(z.string().uuid()).max(20), projectId: z.string().uuid().nullable()
}).strict().refine(value => value.from === null && value.to === null || value.from !== null && value.to !== null && Date.parse(value.from) < Date.parse(value.to), "请明确完整时间范围");
export const PrepareGoal = z.object({ preparationKey: z.string().uuid(), selection: Selection,
  goal: z.string().trim().min(1).max(4000), variant: Key.max(64), fields: GoalFields,
  sources: z.array(SourceReference).max(20)
}).strict().refine(value => new Set(value.sources.map(source => `${source.objectType}:${source.objectId}`)).size === value.sources.length, "业务来源重复");
export type PrepareGoal = z.infer<typeof PrepareGoal>;
export const PreparationQuery = z.object({ selection: Selection, preparationKey: z.string().uuid() }).strict();
export type PreparationQuery = z.infer<typeof PreparationQuery>;
export const TaskQuery = z.object({ selection: Selection, taskId: Key.max(36) }).strict();
export type TaskQuery = z.infer<typeof TaskQuery>;
export const TaskListQuery = z.object({ selection: Selection, limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().max(512).optional(), status: z.enum(AI_TASK_STATUSES_DRAFT).optional() }).strict();
export const ContinueTask = TaskQuery.extend({ continuationRef: Key, expectedTaskRevision: Revision }).strict();
export type ContinueTask = z.infer<typeof ContinueTask>;
export const Continuation = z.object({ continuationRef: Key, taskId: Key.max(36), runId: Key.max(36), taskRevision: Revision,
  kind: z.enum(["start", "pending", "confirmation"]), label: z.string().min(1).max(160)
}).strict();
export type Continuation = z.infer<typeof Continuation>;
export const ScopeProof = z.object({ selection: Selection, tenantId: Key, userId: Key, title: z.string().min(1).max(160),
  projection: z.enum(["enterprise_current", "regulatory_current", "operations_current"]),
  authorityHash: Hash, memberRole: z.string().max(64).nullable(), memberRevision: Revision.nullable()
}).strict();
export type ScopeProof = z.infer<typeof ScopeProof>;
export const CreationLocator = z.object({ creationKey: Key.max(128), sceneCode: Key.max(128), inputRef: Key }).strict();
export type CreationLocator = z.infer<typeof CreationLocator>;
export const PreparedGoal = z.object({ request: PrepareGoal, scope: ScopeProof, locator: CreationLocator,
  inputRevision: Revision, inputHash: Hash, expiresAt: z.string().datetime({ offset: true }),
  fields: z.array(z.object({ label: z.string().min(1).max(160), value: z.string().max(4000) }).strict()).max(40)
}).strict();
export type PreparedGoal = z.infer<typeof PreparedGoal>;
export const PreparationObservation = z.discriminatedUnion("state", [
  z.object({ state: z.literal("observed"), preparationKey: z.string().uuid(), prepared: PreparedGoal, retryable: z.literal(false) }).strict(),
  z.object({ state: z.enum(["not_observed", "unknown"]), preparationKey: z.string().uuid(), prepared: z.null(), retryable: z.literal(false) }).strict()
]);
export type PreparationObservation = z.infer<typeof PreparationObservation>;
export const ToolState = z.object({ code: Key, version: z.literal("1"), risk: z.enum(["R0", "R1", "R2"]),
  state: z.enum(["published", "unpublished", "not_connected", "denied"]), reason: z.string().min(1).max(500),
  publicationRevision: Revision.nullable() }).strict();
export type ToolState = z.infer<typeof ToolState>;
export const Publication = z.object({ state: z.enum(["available", "disabled", "unpublished", "not_connected", "denied"]),
  revision: Revision.nullable(), reason: z.string().min(1).max(500), tools: z.array(ToolState).max(51) }).strict();
export type Publication = z.infer<typeof Publication>;
export const ManualDestination = z.object({ coreId: z.literal("multimodal"), pageId: Key, params: z.record(z.string().max(191)).optional() }).strict();
export const WorkEntry = z.object({ reference: Key, kind: z.enum(["business", "approval", "todo"]), label: z.string().min(1).max(160),
  location: ManualDestination }).strict();
export type WorkEntry = z.infer<typeof WorkEntry>;
export class OperatorAssistantError extends Error {
  constructor(readonly code: "denied" | "changed" | "not_connected" | "unpublished" | "invalid", message: string) { super(message); }
}
export function denied(): never { throw new OperatorAssistantError("denied", "当前身份、业务范围或原任务不可访问"); }
export function unavailable(message: string): never { throw new OperatorAssistantError("not_connected", message); }
