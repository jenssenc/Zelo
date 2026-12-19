/** Projects the original result's configuration after the task/source reader
 * has authorized it. No current profile read, credential, price or execution.
 * A prepared configuration or missing invocation is not consumption evidence. */
import type { AiTask, PrismaClient } from '@prisma/client';
import { AI_GATEWAY_MODEL_OBSERVATION_VERSION, isAiGatewayModelObservation,
  type AiGatewayModelObservationDraft, type AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from '../ai-task.repository';
import { isGatewayConfig, isGatewayIntent, isGatewayResult } from '../gateway-contract-validation';
import { taskModelInputBindingSchema } from './task-model-input-binding';
import { isTaskModelTool } from './task-model-input';
import { AI_TOOL_DRAFT_VERSION } from '@rental-os/shared';

export type TaskModelObservationDb = Pick<PrismaClient, 'aiTaskResultArtifact' | 'aiStep' | 'aiTaskActionInput' | 'aiGatewayInvocation'>;
export function hasTaskModelObservationDb(db: Partial<TaskModelObservationDb>): db is TaskModelObservationDb {
  return typeof db.aiTaskResultArtifact?.findFirst === 'function' && typeof db.aiStep?.findFirst === 'function'
    && typeof db.aiTaskActionInput?.findFirst === 'function' && typeof db.aiGatewayInvocation?.findMany === 'function';
}
const unavailable = () => new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
const basis = { observationVersion: AI_GATEWAY_MODEL_OBSERVATION_VERSION, source: 'original_gateway_result' as const,
  consumption: 'not_inferred_from_configuration' as const };

export async function readTaskModelObservation(input: { db: TaskModelObservationDb; task: AiTask; resultId: string; runId: string;
  originalAuthorizationHash: string; modelSelection?: AiGatewayModelSelectionDraft;
  current(): Promise<void> }): Promise<AiGatewayModelObservationDraft> {
  const { db, task, resultId, runId } = input;
  await input.current();
  const where = { scopeId: task.scopeId, taskId: task.id, runId, id: resultId };
  const read = async () => {
    const artifact = await db.aiTaskResultArtifact.findFirst({ where });
    if (!artifact) return null;
    if (artifact.id !== resultId || artifact.scopeId !== task.scopeId || artifact.taskId !== task.id || artifact.runId !== runId
      || !artifact.stepId || requestFingerprint(artifact.payload) !== artifact.contentHash) throw unavailable();
    const step = await db.aiStep.findFirst({ where: { scopeId: task.scopeId, taskId: task.id, runId, id: artifact.stepId,
      actionId: artifact.actionId, requestFingerprint: artifact.stepFingerprint } });
    if (!step || step.resultRef !== resultId || !isTaskModelTool(step.toolCode) || step.toolVersion !== AI_TOOL_DRAFT_VERSION
      || !step.inputRef || step.scopeId !== task.scopeId || step.taskId !== task.id || step.runId !== runId) throw unavailable();
    const stored = await db.aiTaskActionInput.findFirst({ where: { scopeId: task.scopeId, taskId: task.id, runId,
      id: step.inputRef, toolCode: step.toolCode, toolVersion: step.toolVersion, fingerprint: step.requestFingerprint } });
    if (!stored || stored.id !== step.inputRef || !isGatewayResult(artifact.payload)) throw unavailable();
    // The original result reader owns full material/schema/dispatch validation.
    // This narrow projection still binds the same frozen input and original
    // authorization, not today's model choice or the current input deadline.
    const frozen = taskModelInputBindingSchema.passthrough().safeParse(stored.payload);
    if (!frozen.success || frozen.data.identityHash !== input.originalAuthorizationHash || !isGatewayConfig(frozen.data.configuration)
      || !isGatewayIntent(frozen.data.intent))
      throw unavailable();
    const result = artifact.payload, configuration = result.actual;
    if (result.requestId !== frozen.data.intent.requestId || !('tenantId' in configuration)
      || configuration.configurationScope.kind === 'tenant' && configuration.configurationScope.tenantId !== configuration.tenantId
      || requestFingerprint(configuration) !== requestFingerprint(frozen.data.configuration)) throw unavailable();
    const rows = await db.aiGatewayInvocation.findMany({ where: { scopeId: task.scopeId, taskId: task.id, runId,
      stepId: step.id, callId: result.requestId }, take: 2 });
    if (rows.length > 1) throw unavailable();
    const invocation = rows[0];
    if (!invocation) return null;
    if (invocation.scopeId !== task.scopeId || invocation.taskId !== task.id || invocation.runId !== runId
      || invocation.stepId !== step.id || invocation.actionId !== step.actionId || invocation.actorId !== task.ownerId
      || invocation.callId !== result.requestId || invocation.stepFingerprint !== step.requestFingerprint
      // Invocation intentHash covers the original prepared model intent;
      // Step requestFingerprint covers its frozen tool input. They are not
      // interchangeable. The original result reader validates that intent.
      || invocation.sceneCode !== task.sceneCode || invocation.mode !== frozen.data.mode
      || invocation.maxOutputTokens !== frozen.data.intent.maxOutputTokens || invocation.priceVersion !== frozen.data.priceVersion
      || invocation.configurationHash !== requestFingerprint(configuration)
      || requestFingerprint(invocation.configuration) !== invocation.configurationHash) throw unavailable();
    const choice = input.modelSelection;
    if (choice && (choice.serviceMode !== configuration.serviceMode || choice.kind === 'model'
      && (choice.profileId !== configuration.configId || choice.configRevision !== configuration.configRevision))) throw unavailable();
    return { artifact: { id: artifact.id, contentHash: artifact.contentHash }, step: { id: step.id, revision: step.revision,
      inputRef: step.inputRef, resultRef: step.resultRef }, inputHash: requestFingerprint(stored.payload),
      invocation: { id: invocation.id, callId: invocation.callId, runId, stepId: step.id,
        configurationHash: invocation.configurationHash }, configuration, resultStatus: result.status, evidence: result.evidence };
  };
  const before = await read();
  await input.current();
  const after = await read();
  if (requestFingerprint(before) !== requestFingerprint(after)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  await input.current();
  if (!after) return { ...basis, state: 'not_recorded' };
  const { configuration, invocation } = after;
  const original = { ...basis, state: 'observed' as const, invocationId: invocation.id, callId: invocation.callId,
    runId, stepId: invocation.stepId, configRevision: configuration.configRevision,
    selectedBy: input.modelSelection?.kind ?? 'not_recorded' as const, resultStatus: after.resultStatus, evidence: after.evidence };
  const model: AiGatewayModelObservationDraft = configuration.serviceMode === 'tenant_managed'
    ? { ...original, serviceMode: 'tenant_managed', billingSource: 'provider_direct', model: configuration.model }
    : { ...original, serviceMode: 'platform_managed', billingSource: 'platform_ai' };
  if (!isAiGatewayModelObservation(model)) throw unavailable();
  return model;
}
