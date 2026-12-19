/** Rental 模板的原范围及模型政策消费者。读取当前原身份、原请求、Step和Gateway配置；
 * 不签发身份、不换模型、不重建额度或收据，不调用Provider或在此执行业务。 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { CoreAiConversationSceneSchema, type CoreAiConversationSelection, type CoreAiConversationToolSelection, type CoreAiContribution } from '@rental-os/core-contracts/ai';
import { getRequestIdentity } from '@rental-os/platform-server/request-identity';
import { AI_CONTRACT_DRAFT_VERSION, type AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { AI_TOOL_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import type { RentalCoreFactRepository } from '@rental-os/rental-core/postgres-core-facts';
import { RENTAL_AI_SCOPE_POLICIES } from '@rental-os/rental-core/ai';
import { AiTaskRepositoryError } from './ai-task.repository';
import { coreConversationModelPolicyHash, type AiCoreConversationPresetOwner, type AiCoreConversationOriginal, type AiCoreConversationTool, type AiCoreConversationPolicies } from './core-conversation-bindings';
import { assertCoreConversationModelSelectionIn } from './conversation-model-catalogue';
import type { TextProbeEvidenceDatabase } from '../configuration/text-capability-evidence.reader';
import { parseStoredOriginalRequest, originalBody, originalRequestPayload } from './task-request/original-request.validation';
import { isTaskModelTool, parseTaskModelInput, taskModelFingerprint, taskModelIdentity, taskModelPolicy,
  taskModelCapabilities, taskModelStreamOwner, type TaskModelPolicy } from './model-input/task-model-input';
import { taskModelInputBindingSchema } from './model-input/task-model-input-binding';
import { isGatewayConfig } from './gateway-contract-validation';
import { readGatewayConfigurationProfile } from './budget/prisma-gateway-invocation.store';
import { parseAiProviderProfileRecord } from './provider-profile.repository';
import { aiTaskRunnerLimitsSchema } from './runner/task-run-plan.repository';

export const RENTAL_CORE_CONVERSATION_SCOPE_POLICIES = RENTAL_AI_SCOPE_POLICIES;
const registrationSchema = z.object({
  id: z.string().min(1).max(80).regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$(?![\s\S])/),
  conversationScene: CoreAiConversationSceneSchema,
  modelChoice: z.literal('organization_only').optional(),
  platformProfileId: z.string().min(1).max(36).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u),
  serviceModes: z.array(z.enum(['platform_managed', 'tenant_managed'])).min(1).max(2)
    .refine(values => new Set(values).size === values.length),
  roles: z.array(z.enum(['DEFAULT', 'REASONING', 'VISION', 'EMBEDDING'])).min(1).max(4)
    .refine(values => new Set(values).size === values.length),
}).strict();
export const rentalCoreConversationModelBoundsSchema = registrationSchema.pick({ serviceModes: true, roles: true, modelChoice: true });
/** Supplied from the original scene's fixed gateway policy, never an HTTP
 * choice. Profile/role and mode bounds further restrict the same original route. */
export type RentalCoreConversationModelRegistration = z.input<typeof registrationSchema> & { policy: TaskModelPolicy };
type Owner = Pick<AiCoreConversationOriginal, 'scopeId' | 'ownerId' | 'tenantId' | 'workspaceId' | 'sceneCode' | 'sceneVersion'>;
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');

/** Capture only the original JSON policy definition. Roles and model modes are
 * bounds on a current Gateway profile, never a cached profile or permission. */
export function snapshotRentalCoreConversationModels(values: readonly RentalCoreConversationModelRegistration[]) {
  if (!Array.isArray(values) || values.length > 32) throw unavailable();
  const registrations = values.map(({ policy, ...value }: RentalCoreConversationModelRegistration) => {
    const selected = registrationSchema.parse(value);
    Object.freeze(selected.serviceModes); Object.freeze(selected.roles); Object.freeze(selected.conversationScene);
    return Object.freeze({ ...selected, policy: taskModelPolicy(policy) });
  });
  if (new Set(registrations.map(item => item.id)).size !== registrations.length) throw unavailable();
  return Object.freeze(registrations);
}

/** Fail before publishing a standard template that the selected Runtime cannot
 * consume. This checks definitions only; current model availability is separate. */
export function assertRentalCoreConversationPolicies(contribution: CoreAiContribution,
  registrations: ReturnType<typeof snapshotRentalCoreConversationModels>): void {
  const models = new Map(registrations.map(item => [item.id, item]));
  for (const preset of contribution.presets) {
    const scene = CoreAiConversationSceneSchema.safeParse(preset.conversationScene);
    if (!scene.success || !preset.requiredScopePolicies.includes('rental.current-workspace')
      || [...preset.requiredScopePolicies, ...preset.optionalScopePolicies].some(id =>
        !(RENTAL_AI_SCOPE_POLICIES as readonly string[]).includes(id))
      || preset.requiredScopePolicies.includes('rental.original-order') && scene.data.code !== 'order_explanation') throw unavailable();
    for (const id of preset.modelPolicies) {
      const policy = models.get(id);
      // These standard templates currently bind the original text-model tool.
      // A media/embedding policy needs its own actual Core template and consumer.
      if (!policy || policy.conversationScene.code !== scene.data.code || policy.conversationScene.version !== scene.data.version
        || policy.policy.sceneCode !== scene.data.code
        || policy.policy.kind || policy.roles.some(role => role !== 'DEFAULT' && role !== 'REASONING')) throw unavailable();
    }
    for (const [key, value] of Object.entries(preset.resourceLimits)) {
      if (!Object.hasOwn(aiTaskRunnerLimitsSchema.shape, key)
        || !aiTaskRunnerLimitsSchema.shape[key as keyof typeof aiTaskRunnerLimitsSchema.shape].safeParse(value).success) throw unavailable();
    }
  }
}

export function createRentalCoreConversationPolicies(input: {
  db: TextProbeEvidenceDatabase;
  models: readonly RentalCoreConversationModelRegistration[];
  orders: Pick<RentalCoreFactRepository<Prisma.TransactionClient>, 'lockOrder' | 'findOrder'>;
  clock?: () => Date;
}): AiCoreConversationPolicies {
  if (typeof input.orders?.lockOrder !== 'function' || typeof input.orders.findOrder !== 'function') throw unavailable();
  const registrations = snapshotRentalCoreConversationModels(input.models);
  const models = new Map(registrations.map(item => [item.id, item]));
  const lockOrder = input.orders.lockOrder.bind(input.orders), findOrder = input.orders.findOrder.bind(input.orders), clock = input.clock ?? (() => new Date());
  const now = () => {
    const value = clock();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw unavailable();
    return value;
  };
  const current = (owner: Owner): AiExecutionContext => {
    const identity = getRequestIdentity();
    if (!identity || identity.audience !== 'operator' || identity.staffApi || identity.isSaasAdmin !== false
      || identity.tenantId !== owner.tenantId || identity.workspaceId !== owner.workspaceId || identity.userId !== owner.ownerId
      || !identity.accessSession || !identity.permissions || !identity.dataScope || !identity.locationScope) throw denied();
    if (identity.locationScope.mode === 'all' && identity.locationScope.locationIds.length) throw denied();
    // This projection verifies the existing Guard context only; it never runs
    // an ALS scope or creates a durable/background delegation for the owner.
    return { contractVersion: AI_CONTRACT_DRAFT_VERSION, requestId: 'core-conversation-policy', authorizedAt: now().toISOString(),
      audience: 'operator', actor: { kind: 'user', userId: identity.userId },
      scope: { kind: 'workspace', tenantId: identity.tenantId, workspaceId: identity.workspaceId },
      access: { permissions: [...identity.permissions], dataScope: identity.dataScope,
        locationScope: identity.locationScope.mode === 'all' ? { mode: 'all', locationIds: [] }
          : { mode: 'selected', locationIds: [...identity.locationScope.locationIds] },
        ...(identity.organizationId ? { organizationId: identity.organizationId } : {}) } };
  };
  const selected = async (native: Prisma.TransactionClient, owner: Owner, selection: CoreAiConversationSelection) => {
    if (!native || '$transaction' in native || selection.binding.tenantId !== owner.tenantId
      || selection.binding.subjectId !== owner.ownerId || selection.binding.audience !== 'operator') throw denied();
    current(owner);
    const scope = await native.aiScope.findFirst({ where: { id: owner.scopeId, kind: 'WORKSPACE',
      tenantId: owner.tenantId, workspaceId: owner.workspaceId } });
    if (!scope || scope.id !== owner.scopeId || scope.kind !== 'WORKSPACE'
      || scope.tenantId !== owner.tenantId || scope.workspaceId !== owner.workspaceId) throw denied();
    const policies = selection.limits.scopePolicies;
    if (!policies.includes('rental.current-workspace') || policies.some(id =>
      !(RENTAL_CORE_CONVERSATION_SCOPE_POLICIES as readonly string[]).includes(id))
      || policies.includes('rental.original-order') && owner.sceneCode !== 'order_explanation') throw unavailable();
    for (const id of selection.limits.modelPolicies) {
      const policy = models.get(id);
      if (!policy || policy.conversationScene.code !== owner.sceneCode || policy.conversationScene.version !== owner.sceneVersion) throw unavailable();
    }
    current(owner);
  };
  const original = async (native: Prisma.TransactionClient, owner: AiCoreConversationOriginal, selection: CoreAiConversationSelection) => {
    await selected(native, owner, selection);
    const row = await native.aiTaskOriginalRequest.findFirst({ where: { id: owner.originalRequestId, scopeId: owner.scopeId,
      audience: 'OPERATOR', ownerKind: 'USER', ownerId: owner.ownerId } });
    if (!row || row.id !== owner.originalRequestId || row.scopeId !== owner.scopeId || row.audience !== 'OPERATOR'
      || row.ownerKind !== 'USER' || row.ownerId !== owner.ownerId || row.sceneCode !== owner.sceneCode || row.sceneVersion !== owner.sceneVersion
      || row.status !== 'STORED' || row.erasedAt || !(row.expiresAt instanceof Date) || row.expiresAt <= now()) throw denied();
    const body = originalBody(parseStoredOriginalRequest(row));
    const hash = requestFingerprint({ version: row.contractVersion, scopeId: row.scopeId, audience: row.audience,
      ownerKind: row.ownerKind, ownerId: row.ownerId, sceneCode: row.sceneCode, sceneVersion: row.sceneVersion,
      revision: row.revision, previousInputRef: row.previousRequestId, input: originalRequestPayload(body) });
    if (hash !== row.contentHash) throw denied();
    if (body.modelSelection && body.modelSelection.policyHash !== coreConversationModelPolicyHash(selection, owner)) throw denied();
    if (selection.limits.scopePolicies.includes('rental.original-order')) {
      if (body.sceneCode !== 'order_explanation') throw unavailable();
      // The original reader retains workspace/location/field visibility. The
      // template does not expand it from an order ID or a remembered response.
      await lockOrder(owner.tenantId, body.input.orderId, native);
      const order = await findOrder(owner.tenantId, body.input.orderId, native);
      if (!order || order.id !== body.input.orderId || order.tenantId !== owner.tenantId) throw denied();
    }
    current(owner);
    return row;
  };
  // The browser catalogue and the admitting transaction must use identical bounds.
  const modelPolicyBounds = (id: string) => {
    const model = models.get(id);
    return model ? Object.freeze({ serviceModes: model.serviceModes, roles: model.roles,
      requiredCapabilities: Object.freeze(taskModelCapabilities(model.policy)), maxOutputTokens: model.policy.maxOutputTokens,
      platformProfileId: model.platformProfileId, modelChoice: model.modelChoice }) : undefined;
  };
  return Object.freeze<AiCoreConversationPolicies>({
    modelPolicyBounds,
    async assertSelectionIn(native, head: AiCoreConversationPresetOwner, selection) { await selected(native, { ...head }, selection); },
    async assertModelSelectionIn(native, owner, selection, value) {
      await selected(native, owner, selection);
      await assertCoreConversationModelSelectionIn(input.db, native, owner, selection, modelPolicyBounds, value, now);
      current(owner);
    },
    async assertOriginalIn(native, owner, selection) { await original(native, { ...owner }, selection); },
    async assertToolIn(native, owner, value: AiCoreConversationTool, selection: CoreAiConversationToolSelection) {
      owner = { ...owner }; value = { ...value };
      if (value.code === 'rental.order.commit' && (selection.capability.effectLevel !== 'commit'
        || selection.capability.approvalPolicy !== 'mandatory_proposal' || !selection.minimumApprovalRequired
        || selection.capability.idempotencyPolicy !== 'original-approved-order'
        || selection.capability.reconcileRead?.id !== 'rental.order.receipt'
        || !selection.capability.preconditions.includes('order-current-quote')
        || !selection.capability.preconditions.includes('order-human-approval'))) throw unavailable();
      const source = await original(native, owner, selection);
      const originalRequest = parseStoredOriginalRequest(source);
      if (value.code === 'rental.order.commit' && originalRequest.sceneCode === 'quote_clarification'
        && originalRequest.input.deliverable === 'saved_quote') throw denied();
      // Legacy requests did not record a deliverable. Preserve their original
      // mandatory approval workflow without inferring completion criteria.
      const step = await native.aiStep.findFirst({ where: { id: value.stepId, scopeId: owner.scopeId,
        toolCode: value.code, toolVersion: value.version } });
      if (!step || step.id !== value.stepId || step.scopeId !== owner.scopeId || step.toolCode !== value.code || step.toolVersion !== value.version) throw denied();
      const task = await native.aiTask.findFirst({ where: { id: step.taskId, scopeId: owner.scopeId, scopeKind: 'WORKSPACE',
        ownerKind: 'USER', ownerId: owner.ownerId, audience: 'OPERATOR', archivedAt: null } });
      const run = await native.aiRun.findFirst({ where: { id: step.runId, scopeId: owner.scopeId, taskId: step.taskId, actorKind: 'USER', actorId: owner.ownerId } });
      if (!task || task.id !== step.taskId || task.scopeId !== owner.scopeId || task.inputRef !== owner.originalRequestId
        || task.sceneCode !== owner.sceneCode || task.sceneVersion !== owner.sceneVersion || task.inputRevision !== source.revision || task.inputHash !== source.contentHash
        || !run || run.id !== step.runId || run.scopeId !== owner.scopeId || run.taskId !== task.id || run.actorKind !== 'USER' || run.actorId !== owner.ownerId) throw denied();
      if (!isTaskModelTool(step.toolCode)) { current(owner); return; }
      if (step.toolVersion !== AI_TOOL_DRAFT_VERSION || !step.inputRef) throw unavailable();
      const saved = await native.aiTaskActionInput.findFirst({ where: { id: step.inputRef, scopeId: owner.scopeId,
        taskId: task.id, runId: run.id, toolCode: step.toolCode, toolVersion: step.toolVersion, fingerprint: step.requestFingerprint } });
      if (!saved || saved.id !== step.inputRef || saved.scopeId !== owner.scopeId || saved.taskId !== task.id || saved.runId !== run.id
        || saved.toolCode !== step.toolCode || saved.toolVersion !== step.toolVersion || saved.fingerprint !== step.requestFingerprint
        || !(saved.expiresAt instanceof Date) || saved.expiresAt <= now()) throw denied();
      const binding = taskModelInputBindingSchema.passthrough().parse(saved.payload);
      const context = current(owner);
      if (binding.mode === 'stream' && !taskModelStreamOwner(context)
        || !isGatewayConfig(binding.configuration) || !('tenantId' in binding.configuration)
        || binding.configuration.tenantId !== owner.tenantId || binding.identityHash !== taskModelIdentity(context)) throw denied();
      const profile = parseAiProviderProfileRecord(await readGatewayConfigurationProfile(native, binding.configuration, { tenantId: owner.tenantId }));
      const originalBodyValue = originalBody(parseStoredOriginalRequest(source));
      const choice = originalBodyValue.modelSelection;
      if (choice && (choice.serviceMode !== profile.serviceMode || choice.kind === 'model'
        && (choice.profileId !== profile.id || choice.configRevision !== profile.configRevision))) throw denied();
      const applicable = selection.limits.modelPolicies.map(id => models.get(id)!).filter(policy => policy
        && policy.serviceModes.includes(profile.serviceMode));
      if (choice?.kind === 'model' && applicable.some(policy => policy.modelChoice === 'organization_only')) throw denied();
      const allowed = applicable.filter(policy => policy.roles.includes(profile.role));
      if (!allowed.length) throw denied();
      // Try only the explicitly allowed original policies. No routing/profile
      // fallback occurs: every successful parse must describe the same frozen input.
      const valid = allowed.some(policy => {
        try {
          const frozen = parseTaskModelInput(saved.payload, policy.policy);
          return taskModelFingerprint(frozen, policy.policy) === step.requestFingerprint;
        } catch { return false; }
      });
      if (!valid) throw denied();
      current(owner);
    },
  });
}
