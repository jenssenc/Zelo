/** 浏览器可用的有界Task投影解码；只依赖公共合同，不将服务器Runner引入UI。 */
import { z } from "zod";
import { CoreObjectReferenceSchema } from "@rental-os/core-contracts";
import type { AiTaskMetadataPageDraft } from "@rental-os/platform-contracts";
import { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT, type AiTaskSnapshotDraft } from "@rental-os/platform-contracts/ai-task";
import { Continuation, CreationLocator, Key, PreparationObservation, Publication, Revision, ScopeProof, WorkEntry } from "./contracts";
const time = z.string().datetime({ offset: true });
const metadata = { taskId: Key.max(36), revision: Revision, status: z.enum(AI_TASK_STATUSES_DRAFT), sceneCode: Key, sceneVersion: Key,
  createdAt: time, updatedAt: time, cancelRequestedAt: time.nullable() };
export const OperatorTaskPage: z.ZodType<AiTaskMetadataPageDraft> = z.object({ items: z.array(z.object(metadata).strict()).max(50), nextCursor: z.string().max(512).nullable() }).strict();
export const OperatorTaskSnapshot: z.ZodType<AiTaskSnapshotDraft> = z.object({ ...metadata, contractVersion: z.literal(AI_TASK_DRAFT_VERSION), cursor: z.string().regex(/^\d+$/),
  steps: z.array(z.object({ stepId: Key, runId: Key, sequence: Revision, revision: Revision, status: z.enum(AI_STEP_STATUSES_DRAFT),
    resultId: Key.optional(), kind: z.enum(["model", "confirmation"]).optional() }).strict()).max(1000) }).strict();
export const OperatorTaskView = z.object({ snapshot: OperatorTaskSnapshot, scope: ScopeProof, goal: z.string().max(4000),
  fields: z.array(z.object({ label: z.string().max(160), value: z.string().max(4000) }).strict()).max(40),
  publication: Publication, continuationState: z.enum(["connected", "not_connected"]), continuations: z.array(Continuation).max(4),
  work: z.object({ state: z.enum(["available", "not_connected"]), entries: z.array(WorkEntry).max(40) }).strict(),
  multiAgent: z.literal("not_connected"), modelTextIsBusinessReceipt: z.literal(false) }).strict();
export type OperatorTaskView = z.infer<typeof OperatorTaskView>;
export const OperatorContext = z.object({ scope: ScopeProof, scene: z.object({ sceneCode: Key, ownerCode: Key, templateCode: Key, title: z.string().max(160) }).strict(),
  publication: Publication, preparation: z.enum(["connected", "not_connected"]), continuation: z.enum(["connected", "not_connected"]),
  variants: z.array(z.object({ value: Key, state: z.enum(["available", "not_connected"]), specialists: z.array(Key).max(3), reason: z.string().max(500) }).strict()).max(4),
  manualEntries: z.array(WorkEntry).max(10), multiAgent: z.literal("not_connected") }).strict();
export type OperatorContext = z.infer<typeof OperatorContext>;
const taskCreated = z.object({ taskId: Key.max(36), runId: Key.max(36), status: z.enum(AI_TASK_STATUSES_DRAFT), revision: Revision, replayed: z.boolean() }).strict();
export const OperatorCreation = z.object({ preparationKey: z.string().uuid(), locator: CreationLocator,
  original: z.discriminatedUnion("state", [
    z.object({ state: z.literal("observed"), creationKey: Key, retryable: z.literal(false), nextAction: z.literal("read_original_task"), task: taskCreated }).strict(),
    z.object({ state: z.enum(["not_observed", "unknown"]), creationKey: Key, retryable: z.literal(false), nextAction: z.literal("reconcile"), task: z.null() }).strict()
  ]), retryable: z.literal(false), dispatch: z.enum(["not_invoked", "unknown", "created"]).optional() }).strict();
export type OperatorCreation = z.infer<typeof OperatorCreation>;
export const OperatorContinueObservation = z.object({ taskId: Key.max(36), continuationRef: Key,
  state: z.enum(["observed", "unknown", "observe_only"]), retryable: z.literal(false),
  outcome: z.object({ status: z.enum(["succeeded", "partially_succeeded", "paused", "cancel_requested", "cancelled", "unknown", "unavailable", "failed"]) }).passthrough().optional() }).strict();
const source = { observedAt: time, fields: z.array(Key).max(100), purposes: z.array(Key).max(10) };
const resultSource = z.discriminatedUnion("kind", [
  z.object({ ...source, kind: z.literal("business"), reference: CoreObjectReferenceSchema.extend({ revision: Key }).strict() }).strip(),
  z.object({ ...source, kind: z.literal("knowledge"), reference: z.object({ kind: z.literal("document"), documentId: Key,
    documentVersion: Key, chunkId: Key, aclRevision: Revision }).strip() }).strip()
]);
// 只展示已由Catalog来源/保留门禁释放的正文及明确来源字段；不接收任意HTML、href或动作。
export const OperatorResult = z.object({ state: z.enum(["released", "not_connected", "not_ready"]), originalStatus: z.string().max(64).optional(),
  result: z.object({ taskId: Key, resultId: Key, text: z.string().max(16000), modelTextIsBusinessReceipt: z.literal(false),
    sources: z.array(resultSource).max(64),
    missing: z.array(z.object({ field: Key, reason: z.string().max(500) }).strict()).max(64),
    receiptReferences: z.array(z.object({ operationId: z.string().uuid(), receiptReference: Key.nullable(), state: z.enum(["recorded", "unknown", "unavailable"]) }).strict()).max(100)
  }).strip().nullable() }).strict().refine(value => (value.state === "released") === (value.result !== null));
export { PreparationObservation };
