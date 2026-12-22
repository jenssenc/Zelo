/** 客户HTTP边界校验原公共Task读合同；状态和版本直接使用公共单源，不建立客户端状态机。 */
import { z } from "zod";
import type { AiTaskMetadataPageDraft } from "@rental-os/platform-contracts";
import { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT, type AiTaskSnapshotDraft } from "@rental-os/platform-contracts/ai-task";
import { AssistantId, CustomerDecisionReceipt, CustomerProposalReference, CustomerReleasedResult, CustomerReviewCard } from "./contracts";
const time = z.string().datetime({ offset: true }), revision = z.number().int().positive();
const metadata = { taskId: AssistantId, status: z.enum(AI_TASK_STATUSES_DRAFT), revision, sceneCode: AssistantId, sceneVersion: AssistantId,
  createdAt: time, updatedAt: time, cancelRequestedAt: time.nullable() };
export const customerTaskPageCodec: z.ZodType<AiTaskMetadataPageDraft> = z.object({ items: z.array(z.object(metadata).strict()).max(20), nextCursor: z.string().max(512).nullable() }).strict();
export const customerTaskSnapshotCodec: z.ZodType<AiTaskSnapshotDraft> = z.object({ ...metadata, contractVersion: z.literal(AI_TASK_DRAFT_VERSION), cursor: z.string().regex(/^\d+$/),
  steps: z.array(z.object({ stepId: AssistantId, runId: AssistantId, sequence: z.number().int().positive(), revision, status: z.enum(AI_STEP_STATUSES_DRAFT),
    resultId: AssistantId.optional(), kind: z.enum(["model", "confirmation"]).optional() }).strict()) }).strict();
export const customerTaskViewCodec = z.object({ snapshot: customerTaskSnapshotCodec, sourceStatus: z.enum(["available", "not_connected"]),
  cards: z.array(CustomerReviewCard).max(20), clientMultiAgent: z.literal("not_connected") }).strict();
export const customerResultCodec = z.discriminatedUnion("status", [z.object({ status: z.literal("not_connected"), result: z.null() }).strict(),
  z.object({ status: z.literal("not_ready"), taskId: AssistantId, resultId: AssistantId, originalStatus: z.enum(["succeeded", "failed", "unknown"]),
    completeMeasurement: z.boolean(), result: z.null(), retryable: z.literal(false) }).strict(),
  z.object({ status: z.literal("released"), result: CustomerReleasedResult }).strict()]);
export const customerDecisionsCodec = z.object({ rows: z.array(z.discriminatedUnion("observation", [
  z.object({ reference: CustomerProposalReference, observation: z.literal("available"), receipt: CustomerDecisionReceipt }).strict(),
  z.object({ reference: CustomerProposalReference, observation: z.literal("unavailable"), receipt: z.null() }).strict()
])).max(20), contractEffectiveness: z.literal("read_each_original_contract") }).strict();
