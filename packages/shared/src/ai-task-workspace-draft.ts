/** An original task's owned navigation reference, never a route string or
 * execution grant. Missing conversation leaves the original task readable. */
import { CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION, CoreAiTaskWorkspaceReferenceSchema,
  type CoreAiTaskWorkspaceReference } from '@rental-os/core-contracts/ai';
import { coreOpenApiSchema } from '@rental-os/core-contracts';
import type { AiLeafSchemaDraft } from './ai-gateway-draft-schemas';
export const AI_TASK_WORKSPACE_REFERENCE_VERSION = CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION;
export type AiTaskWorkspaceReferenceDraft = CoreAiTaskWorkspaceReference;
export const AI_TASK_WORKSPACE_REFERENCE_SCHEMA: AiLeafSchemaDraft = coreOpenApiSchema(CoreAiTaskWorkspaceReferenceSchema);
export function isAiTaskWorkspaceReference(value: unknown, taskId: string): value is AiTaskWorkspaceReferenceDraft {
  return CoreAiTaskWorkspaceReferenceSchema.safeParse(value).success
    && (value as AiTaskWorkspaceReferenceDraft).taskId === taskId;
}
