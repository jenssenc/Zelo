/** 原ActionInput中的服务器来源清单与父成果链。只参加原Native，不认证worker、开启事务或生成模型答案。 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { AiCollaborationPlan } from '@rental-os/platform-contracts/ai-collaboration';
import { AI_TEXT_MODEL_STEP_CODE, AI_TOOL_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { bindAiBodyStorageTransaction, type AiTaskResultSourceAuthority } from '@rental-os/ai-native-server/task-persistence';
import { taskModelInputBindingSchema, taskModelIdentity, type AiTenantModelSourceAuthority } from '@rental-os/ai-native-server/public-tenant-gateway';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from '@rental-os/ai-native-server/task-transactions';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import { createCrmRenewalSources } from './renewal-sources';

type Tx = Prisma.TransactionClient;
type Principal = { tenantId: string; subjectId: string; audience: 'operator' };
const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const digest = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/u);
const parentSchema = z.object({ nodeId: id.max(64), taskId: id.max(36), resultId: id.max(36),
  contentHash: digest, manifestHash: digest }).strict();
export const CrmRenewalSourceManifestSchema = z.object({ contractVersion: z.literal('crm-renewal-input-v1'),
  scopeId: id.max(36), tenantId: id, ownerId: id, collaborationId: id.max(36), nodeId: id.max(64),
  planRevision: z.number().int().min(1).max(8), planHash: digest,
  inputRevision: z.number().int().min(1).max(4294967294), goalHash: digest,
  sources: z.unknown(), parents: z.array(parentSchema).max(6) }).strict();
export type CrmRenewalSourceManifest = z.infer<typeof CrmRenewalSourceManifestSchema>;
type SourceSnapshot = Awaited<ReturnType<ReturnType<typeof createCrmRenewalSources>['readOn']>>;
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
    const task = await db.aiTask.findFirst({ where: { scopeId: value.scopeId, id: taskId } });
    const saved = await db.aiCollaborationPlan.findUnique({ where: { scopeId_collaborationId_revision: {
      scopeId: value.scopeId, collaborationId: value.collaborationId, revision: value.planRevision } } });
    const content = saved?.content as unknown as AiCollaborationPlan | undefined;
    if (!root || root.id !== value.collaborationId || root.scopeId !== value.scopeId || root.ownerId !== value.ownerId
      || root.scopeKind !== 'TENANT' || root.confirmedInputHash !== value.goalHash
      || root.templateId !== 'crm-customer-renewal' || root.templateVersion !== 1
      || !task || task.scopeId !== value.scopeId || task.id !== taskId || task.ownerKind !== 'USER'
      || task.ownerId !== value.ownerId || task.audience !== 'OPERATOR' || task.scopeKind !== 'TENANT'
      || task.sceneCode !== root.templateId || task.sceneVersion !== '1' || task.archivedAt
      || !saved || saved.contentHash !== value.planHash || hash(content) !== value.planHash
      || content?.collaborationId !== root.id || content.revision !== value.planRevision || !Array.isArray(content.nodes)) throw denied();
    const scope = await db.aiScope.findUnique({ where: { id: value.scopeId } });
    if (!scope || scope.id !== value.scopeId || scope.kind !== 'TENANT' || scope.tenantId !== value.tenantId || scope.workspaceId !== null) throw denied();
    const node = content.nodes.find(node => node.nodeId === value.nodeId);
    const row = await db.aiCollaborationPlanNode.findUnique({ where: { scopeId_collaborationId_planRevision_nodeId: {
      scopeId: value.scopeId, collaborationId: root.id, planRevision: value.planRevision, nodeId: value.nodeId } } });
    if (!node || !row || row.inputRevision !== value.inputRevision || row.inputHash !== hash(value)
      || row.taskKey !== node.taskKey || row.dispatchKey !== node.dispatchKey || task.creationKey !== node.taskKey
      || (node.role === 'coordinator') !== (root.rootTaskId === taskId)
      || hash([...node.dependsOn].sort()) !== hash(value.parents.map(parent => parent.nodeId).sort())) throw denied();
    if (purpose === 'work' && (root.cancelRequestedAt || root.expiresAt <= clock() || root.planRevision !== value.planRevision
      || task.cancelRequestedAt)) throw denied();
    return { context, root, task, node };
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
  async function original(native: Tx, parent: z.infer<typeof parentSchema>, owner: CrmRenewalSourceManifest) {
    const db = reader(native), result = await db.aiTaskResultArtifact.findFirst({ where: {
      scopeId: owner.scopeId, taskId: parent.taskId, id: parent.resultId } });
    if (!result || result.id !== parent.resultId || result.taskId !== parent.taskId || result.scopeId !== owner.scopeId
      || result.outcome !== 'SUCCEEDED' || !result.completeMeasurement || result.contentHash !== parent.contentHash
      || hash(result.payload) !== result.contentHash || BigInt(Buffer.byteLength(JSON.stringify(result.payload), 'utf8')) !== result.outputBytes) throw denied();
    const step = await db.aiStep.findFirst({ where: { scopeId: owner.scopeId, taskId: parent.taskId, id: result.stepId } });
    if (!step || step.scopeId !== owner.scopeId || step.taskId !== parent.taskId || step.id !== result.stepId
      || step.runId !== result.runId || step.actionId !== result.actionId || step.status !== 'SUCCEEDED'
      || step.resultRef !== result.id || step.requestFingerprint !== result.stepFingerprint || !step.inputRef) throw denied();
    const action = await readAction(native, { ...step, inputRef: step.inputRef, fingerprint: step.requestFingerprint });
    if (hash(action.manifest) !== parent.manifestHash || action.manifest.nodeId !== parent.nodeId
      || action.manifest.collaborationId !== owner.collaborationId || action.manifest.ownerId !== owner.ownerId
      || action.manifest.tenantId !== owner.tenantId || action.manifest.scopeId !== owner.scopeId
      || action.manifest.planRevision > owner.planRevision || action.manifest.goalHash !== owner.goalHash) throw denied();
    const required = await db.aiCollaborationPlanNode.findUnique({ where: { scopeId_collaborationId_planRevision_nodeId: {
      scopeId: owner.scopeId, collaborationId: owner.collaborationId, planRevision: owner.planRevision, nodeId: parent.nodeId } } });
    const task = await db.aiTask.findFirst({ where: { scopeId: owner.scopeId, id: parent.taskId } });
    if (!required || required.inputHash !== parent.manifestHash || required.inputRevision !== action.manifest.inputRevision
      || !task || task.status !== 'SUCCEEDED') throw denied();
    return { ...action, result };
  }
  async function validate(native: Tx, taskId: string, value: CrmRenewalSourceManifest,
    purpose: 'read' | 'work', seen = new Set<string>(), path = new Set<string>()) {
    const key = `${taskId}:${hash(value)}`;
    if (path.has(key) || !seen.has(key) && seen.size >= 7) throw denied();
    path.add(key); seen.add(key);
    await location(native, taskId, value, purpose);
    if (!object(value.sources)) throw denied();
    // Entire server snapshot is inherited. Model citations never enter this decision.
    await sources.revalidateOn(native, principal(value), value.sources as unknown as SourceSnapshot);
    for (const parent of value.parents) {
      const prior = await original(native, parent, value);
      await validate(native, parent.taskId, prior.manifest, 'read', seen, path);
    }
    path.delete(key);
    await current(native, taskId, value, purpose);
  }
  const resultSources: AiTaskResultSourceAuthority = { async revalidateOn(native, request) {
    if (request.sceneCode !== 'crm-customer-renewal' || request.sceneVersion !== '1'
      || request.actorKind !== 'USER' || request.audience !== 'OPERATOR') throw denied();
    const result = request.result;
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
  return Object.freeze({ resultSources, modelSources,
    /** Called only by savePlan's original held preparation. Atomic with that Run plan. */
    async publishOn(native: Tx, command: { scopeId: string; taskId: string; runId: string; registrationRef: string;
      fingerprint: string; policyRevision: number; expiresAt: Date; payload: unknown }) {
      command = structuredClone(command);
      return input.transactions.withHeldAiTaskTransaction(native, { kind: 'task', taskId: command.taskId }, async () => {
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
