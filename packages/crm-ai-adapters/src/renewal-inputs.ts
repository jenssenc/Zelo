/** 原ActionInput中的服务器来源清单与父成果链。只参加原Native，不认证worker、开启事务或生成模型答案。 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_EXECUTION_CONTEXT_SCHEMAS, AI_GATEWAY_DRAFT_SCHEMAS, AI_GATEWAY_MODEL_OBSERVATION_VERSION,
  isAiGatewayModelObservation, validateAiLeafSchemaValue,
  type AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { AiCollaborationPlan, AiCollaborationPlanNode } from '@rental-os/platform-contracts/ai-collaboration';
import { AI_TEXT_MODEL_STEP_CODE, AI_TOOL_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { isGatewayConfig, isGatewayIntent, prepareGatewayTextIntent } from '@rental-os/platform-server/ai-gateway';
import { bindAiBodyStorageTransaction, type AiTaskResultSourceAuthority } from '@rental-os/ai-native-server/task-persistence';
import { taskModelInputBindingSchema, taskModelIdentity, type AiTenantModelSourceAuthority } from '@rental-os/ai-native-server/public-tenant-gateway';
import { isStrictAiTaskTransactionBoundary, withRequiredHeldAiTaskTransaction, type AiTaskTransactionBoundary } from '@rental-os/ai-native-server/task-transactions';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import { createPrismaGuiFenceStore } from '@rental-os/ai-native-server/runtime/gui-takeover-fence';
import { aiPersistenceScopeColumns, aiStepActionId } from '@rental-os/ai-native-server/task-steps';
import { projectCrmRenewalReview } from '@rental-os/crm-core/collaboration';
import { CrmRevisionSchema, CrmRenewalQuerySchema, CRM_FOLLOWUP_PRESET, CRM_RENEWAL_SCENE, type CrmRenewalResultSchema } from '@rental-os/crm-core/contracts';
import { prepareCrmRenewalAiAction, CrmRenewalAiActionSchema, CRM_RENEWAL_AI_TOOL, type CrmRenewalAiAction } from './renewal-task';
import { createCrmRenewalSources, projectRenewalExcerpts } from './renewal-sources';

type Tx = Prisma.TransactionClient;
type Principal = { tenantId: string; subjectId: string; audience: 'operator' };
const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const digest = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/u);
const gatewaySchemas = { ...AI_EXECUTION_CONTEXT_SCHEMAS, ...AI_GATEWAY_DRAFT_SCHEMAS };
const configuration = CrmRenewalQuerySchema.shape.configuration.unwrap();
const parentSchema = z.object({ nodeId: id.max(64), taskId: id.max(36), resultId: id.max(36),
  contentHash: digest, manifestHash: digest }).strict();
export const CrmRenewalSourceManifestSchema = z.object({ contractVersion: z.literal('crm-renewal-input-v1'),
  scopeId: id.max(36), tenantId: id, ownerId: id, collaborationId: id.max(36), nodeId: id.max(64),
  planRevision: z.number().int().min(1).max(8), planHash: digest,
  inputRevision: z.number().int().min(1).max(4294967294), goalHash: digest,
  sources: z.unknown(), parents: z.array(parentSchema).max(6) }).strict();
export type CrmRenewalSourceManifest = z.infer<typeof CrmRenewalSourceManifestSchema>;
export function renewalFollowupSourcesHash(resultId: string, contentHash: string, source: CrmRenewalSourceManifest,
  assignment: z.infer<typeof configuration>) {
  return hash({ resultId, contentHash, manifestHash: hash(source), assignment });
}
type SourceSnapshot = Awaited<ReturnType<ReturnType<typeof createCrmRenewalSources>['readOn']>>;
type Analyses = z.infer<typeof CrmRenewalResultSchema>['analyses'];
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const manifest = (value: unknown) => {
  const result = CrmRenewalSourceManifestSchema.parse(value);
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 65536
    || new Set(result.parents.map(parent => parent.nodeId)).size !== result.parents.length) throw denied();
  return result;
};

export function createCrmRenewalInputParticipant(input: {
  db: PrismaClient;
  transactions: AiTaskTransactionBoundary<Tx>;
  sources: Parameters<typeof createCrmRenewalSources>[0];
  /** 必须用原会话/单次委托和Task当前权威。read只授正文读取，不能成为执行授权。 */
  currentOn(native: Tx, taskId: string, purpose: 'read' | 'work'): Promise<AiExecutionContext>;
  /** 只有重新核准本人强制审批工具后，才能冻结或消费待办。 */
  configurationOn?(native: Tx): Promise<z.infer<typeof configuration>>;
  clock?: () => Date;
}) {
  if (!isStrictAiTaskTransactionBoundary(input.transactions) || typeof input.currentOn !== 'function') throw denied();
  const sources = createCrmRenewalSources(input.sources), clock = input.clock ?? (() => new Date());
  const principal = (value: CrmRenewalSourceManifest): Principal => ({ tenantId: value.tenantId, subjectId: value.ownerId, audience: 'operator' });
  const reader = (native: Tx) => {
    if (!native || '$transaction' in native || typeof native.$queryRaw !== 'function') throw denied();
    return bindAiBodyStorageTransaction(input.db, native);
  };
  async function current(native: Tx, taskId: string, value: CrmRenewalSourceManifest, purpose: 'read' | 'work') {
    const context = await input.currentOn(native, taskId, purpose);
    if (context.actor.kind !== 'user' || context.actor.userId !== value.ownerId || context.scope.kind !== 'tenant'
      || context.scope.tenantId !== value.tenantId || context.audience !== 'operator') throw denied();
    return context;
  }
  async function location(native: Tx, taskId: string, value: CrmRenewalSourceManifest, purpose: 'read' | 'work') {
    const context = await current(native, taskId, value, purpose), db = reader(native);
    // 与原预算/计划共享scope→根锁序；旧计划可作受权历史读取，不授权新派发。
    await native.$queryRaw`SELECT "id" FROM "ai_scopes" WHERE "id" = ${value.scopeId} FOR UPDATE`;
    await native.$queryRaw`SELECT "id" FROM "ai_collaborations" WHERE "scopeId" = ${value.scopeId} AND "id" = ${value.collaborationId} FOR UPDATE`;
    const root = await db.aiCollaboration.findUnique({ where: { scopeId_id: { scopeId: value.scopeId, id: value.collaborationId } } });
    const task = await db.aiTask.findFirst({ where: { scopeId: value.scopeId, id: taskId }, include: {
      actionPolicies: { where: { operation: 'read_step_terminal' }, select: { expiresAt: true } },
      collaborationDispatches: { where: { collaborationId: value.collaborationId, nodeId: value.nodeId } },
    } });
    const saved = await db.aiCollaborationPlan.findUnique({ where: { scopeId_collaborationId_revision: {
      scopeId: value.scopeId, collaborationId: value.collaborationId, revision: value.planRevision } } });
    const content = saved?.content as unknown as AiCollaborationPlan | undefined;
    if (!root || root.id !== value.collaborationId || root.rootTaskId !== root.id || root.scopeId !== value.scopeId || root.ownerId !== value.ownerId
      || root.scopeKind !== 'TENANT' || root.confirmedInputHash !== value.goalHash
      || root.templateId !== 'crm-customer-renewal' || root.templateVersion !== 1
      || !task || task.scopeId !== value.scopeId || task.id !== taskId || task.ownerKind !== 'USER'
      || task.ownerId !== value.ownerId || task.audience !== 'OPERATOR' || task.scopeKind !== 'TENANT'
      || task.sceneCode !== root.templateId || task.sceneVersion !== '1' || task.archivedAt
      || !saved || saved.contentHash !== value.planHash || hash(content) !== value.planHash
      || content?.collaborationId !== root.id || content.revision !== value.planRevision || !Array.isArray(content.nodes)) throw denied();
    const scope = await db.aiScope.findUnique({ where: { id: value.scopeId } });
    if (!scope || scope.id !== value.scopeId || scope.kind !== 'TENANT' || scope.tenantId !== value.tenantId || scope.workspaceId !== null
      || scope.scopeKey !== aiPersistenceScopeColumns(context.scope).scopeKey) throw denied();
    const node = content.nodes.find(node => node.nodeId === value.nodeId);
    const row = await db.aiCollaborationPlanNode.findUnique({ where: { scopeId_collaborationId_planRevision_nodeId: {
      scopeId: value.scopeId, collaborationId: root.id, planRevision: value.planRevision, nodeId: value.nodeId } } });
    const [dispatch] = task.collaborationDispatches, [policy] = task.actionPolicies;
    if (!node || !row || !dispatch || !policy || policy.expiresAt <= clock()
      || dispatch.dispatchKey !== node.dispatchKey || dispatch.planRevision !== value.planRevision
      || dispatch.inputHash !== row.inputHash || dispatch.inputRevision !== row.inputRevision
      || row.inputRevision !== value.inputRevision || row.inputHash !== hash(value)
      || row.taskKey !== node.taskKey || row.dispatchKey !== node.dispatchKey || task.creationKey !== node.taskKey
      || (node.role === 'coordinator') !== (root.rootTaskId === taskId)
      || (node.role === 'coordinator' ? task.inputHash !== value.goalHash
        : task.inputHash !== row.inputHash || task.inputRevision !== row.inputRevision)
      || hash([...node.dependsOn].sort()) !== hash(value.parents.map(parent => parent.nodeId).sort())) throw denied();
    if (purpose === 'work') {
      const fence = await createPrismaGuiFenceStore({ db: native, clock }).get(value.tenantId, root.id);
      if (root.cancelRequestedAt || root.expiresAt <= clock() || root.planRevision !== value.planRevision || task.cancelRequestedAt
        || fence && (fence.controlState !== 'active' || fence.activeOwnerSubjectId !== root.ownerId)) throw denied();
    }
    return { node, readUntil: policy.expiresAt.getTime() };
  }
  async function readAction(native: Tx, key: { scopeId: string; taskId: string; runId: string; inputRef: string; fingerprint: string }) {
    const row = await reader(native).aiTaskActionInput.findFirst({ where: { scopeId: key.scopeId, taskId: key.taskId,
      runId: key.runId, id: key.inputRef } });
    const body = taskModelInputBindingSchema.safeParse(row?.payload);
    if (!row || row.scopeId !== key.scopeId || row.taskId !== key.taskId || row.runId !== key.runId || row.id !== key.inputRef
      || row.fingerprint !== key.fingerprint || row.toolCode !== AI_TEXT_MODEL_STEP_CODE || row.toolVersion !== AI_TOOL_DRAFT_VERSION
      || !body.success) throw denied();
    return { row, body: body.data, manifest: manifest(body.data.sourceManifest) };
  }
  /** 父成果和负责人方案都必须来自原成功 Step 及其已计量的模型输入。 */
  async function modelResult(native: Tx, scopeId: string, taskId: string, resultId: string) {
    const db = reader(native), result = await db.aiTaskResultArtifact.findFirst({ where: {
      scopeId, taskId, id: resultId } });
    if (!result || result.id !== resultId || result.taskId !== taskId || result.scopeId !== scopeId
      || result.outcome !== 'SUCCEEDED' || !result.completeMeasurement || result.errorCode !== null
      || hash(result.payload) !== result.contentHash || BigInt(Buffer.byteLength(JSON.stringify(result.payload), 'utf8')) !== result.outputBytes) throw denied();
    const step = await db.aiStep.findFirst({ where: { scopeId, taskId, id: result.stepId } });
    if (!step || step.scopeId !== scopeId || step.taskId !== taskId || step.id !== result.stepId
      || step.toolCode !== AI_TEXT_MODEL_STEP_CODE || step.toolVersion !== AI_TOOL_DRAFT_VERSION
      || step.runId !== result.runId || step.actionId !== result.actionId || step.status !== 'SUCCEEDED'
      || step.resultRef !== result.id || step.requestFingerprint !== result.stepFingerprint || !step.inputRef) throw denied();
    const action = await readAction(native, { ...step, inputRef: step.inputRef, fingerprint: step.requestFingerprint });
    const run = await db.aiRun.findFirst({ where: { scopeId, taskId, id: step.runId }, select: { actorKind: true, actorId: true } });
    const scope = aiPersistenceScopeColumns({ kind: 'tenant', tenantId: action.manifest.tenantId });
    if (action.manifest.scopeId !== scopeId || run?.actorKind !== 'USER' || run.actorId !== action.manifest.ownerId
      || step.actionId !== aiStepActionId(scope, taskId, action.row.registrationRef)) throw denied();
    const payload = result.payload;
    if (!object(payload) || !validateAiLeafSchemaValue(gatewaySchemas.AiGatewayResultDraft, payload, gatewaySchemas)
      || payload.status !== 'completed' || payload.evidence !== 'live' || !object(payload.usage) || payload.usage.kind !== 'reported'
      || !object(payload.actual) || payload.actual.tenantId !== action.manifest.tenantId
      || hash(payload.actual) !== hash(action.body.configuration) || typeof payload.text !== 'string' || !payload.text.trim()) throw denied();
    // 只从同一成功步骤和原网关调用投影模型。配置、凭证引用和路由参数留在服务端。
    const invocation = await db.aiGatewayInvocation.findUnique({ where: { scopeId_stepId: { scopeId, stepId: step.id } } });
    const intent = action.body.intent;
    if (!invocation || invocation.taskId !== taskId || invocation.runId !== step.runId || invocation.actionId !== step.actionId
      || invocation.actorId !== run.actorId || invocation.stepFingerprint !== step.requestFingerprint
      || invocation.intentHash !== step.requestFingerprint || action.body.mode !== 'invoke'
      || invocation.sceneCode !== CRM_RENEWAL_SCENE.code || invocation.mode !== action.body.mode
      || !isGatewayIntent(intent) || intent.requestId !== invocation.callId || payload.requestId !== invocation.callId
      || invocation.priceVersion !== action.body.priceVersion || invocation.maxOutputTokens !== intent.maxOutputTokens
      || prepareGatewayTextIntent(intent, { sceneCode: invocation.sceneCode, maxOutputTokens: invocation.maxOutputTokens },
        action.body.mode).intentHash !== invocation.intentHash
      || invocation.configurationHash !== hash(payload.actual) || hash(invocation.configuration) !== invocation.configurationHash
      || payload.actual.serviceMode !== 'tenant_managed') throw denied();
    const actualModel = { observationVersion: AI_GATEWAY_MODEL_OBSERVATION_VERSION, source: 'original_gateway_result',
      consumption: 'not_inferred_from_configuration', state: 'observed', selectedBy: 'organization',
      invocationId: invocation.id, callId: invocation.callId, runId: step.runId, stepId: step.id,
      serviceMode: payload.actual.serviceMode, billingSource: 'provider_direct', model: payload.actual.model,
      configRevision: payload.actual.configRevision, resultStatus: payload.status, evidence: payload.evidence };
    if (!isAiGatewayModelObservation(actualModel)) throw denied();
    return { manifest: action.manifest, contentHash: result.contentHash, text: payload.text, generatedAt: result.createdAt.toISOString(), actualModel };
  }
  async function original(native: Tx, parent: z.infer<typeof parentSchema>, owner: CrmRenewalSourceManifest) {
    const db = reader(native), action = await modelResult(native, owner.scopeId, parent.taskId, parent.resultId);
    if (action.contentHash !== parent.contentHash || hash(action.manifest) !== parent.manifestHash || action.manifest.nodeId !== parent.nodeId
      || action.manifest.collaborationId !== owner.collaborationId || action.manifest.ownerId !== owner.ownerId
      || action.manifest.tenantId !== owner.tenantId || action.manifest.scopeId !== owner.scopeId
      || action.manifest.planRevision > owner.planRevision || action.manifest.goalHash !== owner.goalHash) throw denied();
    const required = await db.aiCollaborationPlanNode.findUnique({ where: { scopeId_collaborationId_planRevision_nodeId: {
      scopeId: owner.scopeId, collaborationId: owner.collaborationId, planRevision: owner.planRevision, nodeId: parent.nodeId } } });
    const task = await db.aiTask.findFirst({ where: { scopeId: owner.scopeId, id: parent.taskId } });
    if (!required || required.inputHash !== parent.manifestHash || required.inputRevision !== action.manifest.inputRevision
      || !task || task.status !== 'SUCCEEDED') throw denied();
    return action;
  }
  async function validate(native: Tx, taskId: string, value: CrmRenewalSourceManifest,
    purpose: 'read' | 'work', seen = new Set<string>(), path = new Set<string>()): Promise<{
      snapshot: SourceSnapshot; node: AiCollaborationPlanNode; analyses: Analyses; readUntil: number;
    }> {
    const key = `${taskId}:${hash(value)}`;
    if (path.has(key) || !seen.has(key) && seen.size >= 7) throw denied();
    path.add(key); seen.add(key);
    const { node, readUntil } = await location(native, taskId, value, purpose);
    let visibleUntil = readUntil;
    if (!object(value.sources)) throw denied();
    // Entire server snapshot is inherited. Model citations never enter this decision.
    const snapshot = await sources.revalidateOn(native, principal(value), value.sources as unknown as SourceSnapshot,
      until => { visibleUntil = Math.min(visibleUntil, until); });
    const analyses: Analyses = [];
    for (const parent of value.parents) {
      const prior = await original(native, parent, value);
      const verified = await validate(native, parent.taskId, prior.manifest, 'read', seen, path);
      visibleUntil = Math.min(visibleUntil, verified.readUntil);
      const { role, roleVersion, generation } = verified.node;
      if (role === 'coordinator' || verified.node.nodeId !== parent.nodeId) throw denied();
      analyses.push({ role, roleVersion, generation, resultId: parent.resultId, planRevision: prior.manifest.planRevision,
        generatedAt: prior.generatedAt, text: prior.text, actualModel: prior.actualModel });
    }
    path.delete(key);
    await current(native, taskId, value, purpose);
    // 汇总和审批均继承所有专业成果中最早失效的读取资格。
    if (visibleUntil <= clock().getTime()) throw denied();
    return { snapshot, node, analyses, readUntil: visibleUntil };
  }
  /** 审阅与执行共用同一份服务端依据。从表单仅接收 CRM 支持的待办字段。 */
  async function prepareFollowupOn(native: Tx, request: { scopeId: string; taskId: string; resultId: string;
    command: Omit<CrmRenewalAiAction['command'], 'operationId'> }) {
    const { scopeId, taskId, resultId, command } = structuredClone(request);
    if (![scopeId, taskId, resultId].every(key => id.max(36).safeParse(key).success)) throw denied();
    const context = await input.currentOn(native, taskId, 'work');
    const { manifest: basis, contentHash, text: recommendation, actualModel } = await modelResult(native, scopeId, taskId, resultId);
    if (context.actor.kind !== 'user' || context.actor.userId !== basis.ownerId || context.audience !== 'operator'
      || context.scope.kind !== 'tenant' || context.scope.tenantId !== basis.tenantId
      || basis.collaborationId !== taskId || basis.nodeId !== 'coordinator:1') throw denied();
    const { snapshot, analyses, readUntil } = await validate(native, taskId, basis, 'work');
    const { objects, orderSelection, customerId, documents } = snapshot;
    const revision = objects.target.reference.revision;
    const expectedRevision = CrmRevisionSchema.parse(Number(revision));
    if (!orderSelection || !objects.sources.length || revision !== String(expectedRevision)
      || objects.target.reference.objectId !== customerId || objects.target.reference.tenantId !== basis.tenantId) throw denied();
    const assignment = configuration.parse(await input.configurationOn?.(native));
    if (assignment.templateVersion !== CRM_FOLLOWUP_PRESET.templateVersion) throw denied();
    const prepared = prepareCrmRenewalAiAction({ contractVersion: 'crm-renewal-task-action-v1', tenantId: basis.tenantId,
      ownerId: basis.ownerId, collaborationId: taskId, planRevision: basis.planRevision, planHash: basis.planHash,
      goalHash: basis.goalHash, sourcesHash: renewalFollowupSourcesHash(resultId, contentHash, basis, assignment),
      resultId, customerId, customerRevision: revision, command });
    return { ...prepared, contentHash, review: { customerName: objects.target.fields.name, recommendation, analyses, actualModel,
      visibleUntil: new Date(readUntil).toISOString(),
      orders: projectCrmRenewalReview(objects, customerId, { expectedRevision }), selection: orderSelection,
      knowledge: projectRenewalExcerpts(documents) } };
  }
  /** 人工审批沿原负责人已冻结动作追到计量成果，不能据此派发新节点。 */
  async function assertReviewInputOn(tx: Tx, scopeId: string, taskId: string, source: { inputHash: string; inputRevision: number }) {
    const [row, extra] = await reader(tx).aiTaskActionInput.findMany({ where: { scopeId, taskId,
      toolCode: CRM_RENEWAL_AI_TOOL.code, toolVersion: CRM_RENEWAL_AI_TOOL.version }, take: 2 });
    if (!row || extra || row.expiresAt <= clock() || hash(row.payload) !== row.fingerprint) throw denied();
    const action = CrmRenewalAiActionSchema.parse(row.payload);
    if (!action.resultId || action.collaborationId !== taskId) throw denied();
    const { manifest } = await modelResult(tx, scopeId, taskId, action.resultId);
    if (source.inputRevision !== manifest.inputRevision || hash(manifest) !== source.inputHash) throw denied();
    await validate(tx, taskId, manifest, 'work');
  }
  async function revalidateSourcesOn(native: Tx, action: Readonly<CrmRenewalAiAction>, scopeId: string) {
    const { operationId: _, ...command } = action.command;
    if (!action.resultId) throw denied();
    const latest = await prepareFollowupOn(native, { scopeId, taskId: action.collaborationId, resultId: action.resultId, command });
    if (latest.fingerprint !== hash(action)) throw conflict();
  }
  const resultSources: AiTaskResultSourceAuthority = { async revalidateOn(native, request) {
    if (request.sceneCode !== 'crm-customer-renewal' || request.sceneVersion !== '1'
      || request.actorKind !== 'USER' || request.audience !== 'OPERATOR') throw denied();
    const result = request.result;
    if (result.status === 'succeeded') {
      const original = await modelResult(native, request.scopeId, request.taskId, result.resultId);
      if (original.manifest.ownerId !== request.actorId || original.contentHash !== result.contentHash
        || original.actualModel.state !== 'observed' || original.actualModel.runId !== result.runId
        || original.actualModel.stepId !== result.stepId) throw denied();
      await validate(native, request.taskId, original.manifest, 'read');
      return;
    }
    const step = await reader(native).aiStep.findFirst({ where: { scopeId: request.scopeId, taskId: request.taskId, id: result.stepId } });
    if (!step || !step.inputRef || step.scopeId !== request.scopeId || step.taskId !== request.taskId || step.runId !== result.runId
      || step.resultRef !== result.resultId || step.actionId !== result.actionId) throw denied();
    const stored = await readAction(native, { ...step, inputRef: step.inputRef, fingerprint: step.requestFingerprint });
    if (stored.manifest.ownerId !== request.actorId || stored.manifest.scopeId !== request.scopeId) throw denied();
    await validate(native, request.taskId, stored.manifest, 'read');
  } };
  const modelSources: AiTenantModelSourceAuthority = { async revalidateOn(native, { step, context }) {
    if (!step.inputRef) throw denied();
    const stored = await readAction(native, { ...step, inputRef: step.inputRef, fingerprint: step.requestFingerprint });
    if (stored.row.expiresAt <= clock() || stored.body.identityHash !== taskModelIdentity(context)) throw denied();
    await validate(native, step.taskId, stored.manifest, 'work');
  } };
  return Object.freeze({ resultSources, modelSources, prepareFollowupOn, revalidateSourcesOn, assertReviewInputOn,
    /** 原账只比较已登记的输入、成员和派发。这里的封存内容不可向用户返回或再次发给模型。 */
    async readSettlementOn(tx: Tx, scopeId: string, taskId: string, runId: string, registrationRef: string, maxOutputTokens: number) {
      const step = await reader(tx).aiStep.findFirst({ where: { scopeId, taskId, runId, sequence: 1 } });
      if (!step?.inputRef || step.toolCode !== AI_TEXT_MODEL_STEP_CODE || step.toolVersion !== AI_TOOL_DRAFT_VERSION) throw denied();
      const stored = await readAction(tx, { scopeId, taskId, runId, inputRef: step.inputRef, fingerprint: step.requestFingerprint });
      const { row, body, manifest } = stored;
      const { node, readUntil } = await location(tx, taskId, manifest, 'read');
      const context = await current(tx, taskId, manifest, 'read');
      if (manifest.scopeId !== scopeId || row.registrationRef !== registrationRef || body.mode !== 'invoke'
        || body.identityHash !== taskModelIdentity(context) || !isGatewayIntent(body.intent) || !isGatewayConfig(body.configuration)
        || body.configuration.serviceMode !== 'tenant_managed' || body.configuration.tenantId !== manifest.tenantId
        || step.actionId !== aiStepActionId(aiPersistenceScopeColumns(context.scope), taskId, registrationRef)
        || !object(manifest.sources) || !digest.safeParse(manifest.sources.hash).success) throw denied();
      const { hash: sourceHash, ...snapshot } = manifest.sources;
      const { intentHash } = prepareGatewayTextIntent(body.intent, { sceneCode: CRM_RENEWAL_SCENE.code, maxOutputTokens }, 'invoke');
      if (sourceHash !== hash(snapshot) || intentHash !== step.requestFingerprint || readUntil <= clock().getTime()) throw denied();
      return { manifest, sourceHash, node, readUntil, intentHash, inputHash: hash(body), inputId: row.id };
    },
    async readAnalysisOn(tx: Tx, scopeId: string, taskId: string) {
      const [step, extra] = await reader(tx).aiStep.findMany({ where: { scopeId, taskId,
        toolCode: AI_TEXT_MODEL_STEP_CODE, toolVersion: AI_TOOL_DRAFT_VERSION }, take: 2 });
      if (!step?.resultRef || extra || step.sequence !== 1) throw denied();
      const result = await modelResult(tx, scopeId, taskId, step.resultRef);
      const { node, analyses, snapshot, readUntil } = await validate(tx, taskId, result.manifest, 'read');
      return { ...result, node, resultId: step.resultRef, runId: step.runId, stepId: step.id,
        analyses, readUntil, knowledge: snapshot.documents.selection };
    },
    /** Called only by savePlan's original held preparation. Atomic with that Run plan. */
    async publishOn(native: Tx, command: { scopeId: string; taskId: string; runId: string; registrationRef: string;
      fingerprint: string; policyRevision: number; expiresAt: Date; payload: unknown }) {
      command = structuredClone(command);
      return withRequiredHeldAiTaskTransaction(input.transactions, native, { kind: 'task', taskId: command.taskId }, async () => {
        const body = taskModelInputBindingSchema.parse(command.payload), value = manifest(body.sourceManifest);
        if (value.scopeId !== command.scopeId || !id.safeParse(command.registrationRef).success
          || !digest.safeParse(command.fingerprint).success || !(command.expiresAt > clock())
          || Buffer.byteLength(JSON.stringify(body), 'utf8') > 131072) throw denied();
        await validate(native, command.taskId, value, 'work');
        const context = await current(native, command.taskId, value, 'work');
        if (taskModelIdentity(context) !== body.identityHash) throw denied();
        const db = reader(native), key = { scopeId: command.scopeId, taskId: command.taskId, runId: command.runId,
          registrationRef: command.registrationRef };
        const run = await db.aiRun.findFirst({ where: { id: command.runId, scopeId: command.scopeId, taskId: command.taskId } });
        if (!run || run.actorKind !== 'USER' || run.actorId !== value.ownerId || run.status !== 'RUNNING') throw denied();
        const previous = await db.aiTaskActionInput.findUnique({ where: { scopeId_taskId_runId_registrationRef: key } });
        if (previous) {
          if (hash(previous.payload) !== hash(body) || previous.fingerprint !== command.fingerprint
            || previous.policyRevision !== command.policyRevision || previous.expiresAt.getTime() !== command.expiresAt.getTime()) throw conflict();
          return { inputRef: previous.id, manifestHash: hash(value), replayed: true };
        }
        const saved = await db.aiTaskActionInput.create({ data: { ...key, id: randomUUID(), toolCode: AI_TEXT_MODEL_STEP_CODE,
          toolVersion: AI_TOOL_DRAFT_VERSION, fingerprint: command.fingerprint, policyRevision: command.policyRevision,
          expiresAt: command.expiresAt, payload: JSON.parse(JSON.stringify(body)) } });
        await current(native, command.taskId, value, 'work');
        return { inputRef: saved.id, manifestHash: hash(value), replayed: false };
      });
    }
  });
}
