/** Explicit Task relations are the authority source for this producer. Grants
 * freeze the target's current data/field/permission projection and immutable Task
 * origin and metadata policy revision. Changes to those facts require a newly authorized grant;
 * an administrator role or an approval record is never an implicit relation. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_TASK_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { isAiTaskReadRelationEvidence, type AiTaskReadRelation, type AiTaskReadRelationEvidence } from '@rental-os/platform-contracts';
import { isAiStepExecutionContext } from '../execution-context-validation';
import { AiTaskRepositoryError } from '../task-errors';
import { aiTaskAccessFromContext } from './task-owner-access';
import type { TaskRelationSubject } from './task-related-read';
import type { TaskReadRelationPolicy } from './task-read-relation.source';

export const EXPLICIT_TASK_RELATION_PRODUCER = 'task-read-relations.v1';
type Db = Pick<PrismaClient, 'aiTask'>;
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const originSelect = { id: true, scopeId: true, scopeKind: true, ownerKind: true, ownerId: true, audience: true,
  contractVersion: true, sceneCode: true, sceneVersion: true, inputRef: true, inputHash: true,
  inputRevision: true, archivedAt: true, actionPolicies: { where: { operation: 'read_metadata' }, take: 2,
    select: { scopeId: true, taskId: true, operation: true, revision: true, requiredPermissions: true, expiresAt: true } } } satisfies Prisma.AiTaskSelect;
function projection(subject: TaskRelationSubject, now: Date) {
  if (!subject || !isAiStepExecutionContext(subject.context) || subject.context.actor.kind !== 'user'
    || subject.context.scope.kind === 'platform' || !['operator', 'staff'].includes(subject.context.audience)
    || typeof subject.scopeId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/u.test(subject.scopeId)) throw denied();
  if (!('access' in subject.context)) throw denied();
  const access = subject.context.access;
  const owner = aiTaskAccessFromContext(subject.context, 'read-relation', now);
  // Permission and location sets have no positional meaning. Bind the current
  // projection independently of the storage/role reader's enumeration order.
  if (subject.memberBinding !== undefined && !/^[a-f0-9]{64}$/u.test(subject.memberBinding)) throw denied();
  // Preserve the original projection for producers that have no separate Core assignment.
  const key = hash([subject.scopeId, owner.ownershipBindingKey, { ...access,
    ...(subject.memberBinding && { memberBinding: subject.memberBinding }), permissions: [...access.permissions].sort(),
    locationScope: { ...access.locationScope, locationIds: [...access.locationScope.locationIds].sort() } }]);
  return { owner, binding: key, tenantId: subject.context.scope.tenantId,
    subjectId: subject.context.actor.userId, audience: subject.context.audience as 'operator' | 'staff' };
}
async function origin(db: Db, subject: TaskRelationSubject, taskId: string, now: Date) {
  const value = projection(subject, now), { ownerId: _owner, ownerKind: _kind, ...where } = value.owner.where;
  let row;
  try { row = await db.aiTask.findFirst({ where: { ...where, id: taskId, scopeId: subject.scopeId,
    contractVersion: AI_TASK_DRAFT_VERSION }, select: originSelect }); }
  catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
  if (!row || row.id !== taskId || row.scopeId !== subject.scopeId || row.archivedAt !== null
    || row.scopeKind !== value.owner.scope.kind || row.audience !== value.owner.audience || row.contractVersion !== AI_TASK_DRAFT_VERSION) throw denied();
  const { actionPolicies, ...task } = row, policy = actionPolicies.length === 1 ? actionPolicies[0] : undefined;
  if (!policy || policy.scopeId !== row.scopeId || policy.taskId !== row.id || policy.operation !== 'read_metadata'
    || !Number.isSafeInteger(policy.revision) || policy.revision < 1 || !(policy.expiresAt instanceof Date)
    || !Number.isFinite(policy.expiresAt.getTime()) || policy.expiresAt <= now
    || !Array.isArray(policy.requiredPermissions) || !policy.requiredPermissions.length || policy.requiredPermissions.length > 64
    || policy.requiredPermissions.some(permission => typeof permission !== 'string' || !permission || permission.length > 191)
    || new Set(policy.requiredPermissions).size !== policy.requiredPermissions.length) throw denied();
  const required = (policy.requiredPermissions as string[]).slice().sort();
  return { ...value, policy: { required, expiresAt: policy.expiresAt.getTime() },
    sourceKey: hash([task, policy.revision, required, policy.expiresAt.toISOString()]) };
}

const matchesPolicy = (evidence: AiTaskReadRelationEvidence, policy: Awaited<ReturnType<typeof origin>>['policy']) =>
  Date.parse(evidence.expiresAt) <= policy.expiresAt && hash([...evidence.requiredPermissions].sort()) === hash(policy.required);
export function createExplicitTaskReadRelationPolicy(input: { db: Db; subject(): Promise<TaskRelationSubject>;
  clock?: () => Date }): TaskReadRelationPolicy {
  const { db } = input, clock = input.clock ?? (() => new Date());
  if (typeof db?.aiTask?.findFirst !== 'function' || typeof input.subject !== 'function') throw unavailable();
  async function current(subject: TaskRelationSubject) {
    const value = projection(subject, clock()), live = projection(await input.subject(), clock());
    if (value.binding !== live.binding) throw denied();
    return value;
  }
  return Object.freeze({ producerId: EXPLICIT_TASK_RELATION_PRODUCER,
    async collection(subject: TaskRelationSubject, relation: AiTaskReadRelation) {
      if (!['assignee', 'participant', 'supervisor'].includes(relation)) throw denied();
      return (await current(subject)).binding;
    },
    async revalidate(subject: TaskRelationSubject, evidence: AiTaskReadRelationEvidence) {
      const initial = await current(subject), task = await origin(db, subject, evidence.taskId, clock());
      if (!isAiTaskReadRelationEvidence(evidence) || evidence.producerId !== EXPLICIT_TASK_RELATION_PRODUCER
        || evidence.state !== 'active' || evidence.scopeId !== subject.scopeId || evidence.tenantId !== initial.tenantId
        || evidence.subjectId !== initial.subjectId || evidence.audience !== initial.audience
        || evidence.sourceKey !== task.sourceKey || evidence.sourceRevision !== initial.binding || !matchesPolicy(evidence, task.policy)
        || !evidence.projections.includes('metadata') || Date.parse(evidence.expiresAt) <= clock().getTime()
        || evidence.requiredPermissions.some(permission => !('access' in subject.context)
          || !hasEffectivePermission(subject.context.access.permissions, permission))) throw denied();
      if ((await current(subject)).binding !== initial.binding) throw denied();
    } });
}

/** Called only by the trusted management participant after authorizing the
 * assignment/participation/supervision for this exact Task and target member.
 * Preparing evidence is not persistence or a read grant. */
export async function prepareExplicitTaskReadRelation(input: { db: Db; target: TaskRelationSubject; taskId: string;
  relation: AiTaskReadRelation; revision: number; state: 'active' | 'revoked';
  projections: AiTaskReadRelationEvidence['projections']; requiredPermissions: readonly string[]; expiresAt: string;
  clock?: () => Date }): Promise<AiTaskReadRelationEvidence> {
  const now = (input.clock ?? (() => new Date()))(), target = await origin(input.db, input.target, input.taskId, now);
  const evidence: AiTaskReadRelationEvidence = { version: 'task-read-relation-1', taskId: input.taskId, scopeId: input.target.scopeId,
    subjectId: target.subjectId, tenantId: target.tenantId, audience: target.audience, relation: input.relation, state: input.state,
    revision: input.revision, projections: [...input.projections], requiredPermissions: [...input.requiredPermissions], expiresAt: input.expiresAt,
    producerId: EXPLICIT_TASK_RELATION_PRODUCER, sourceKey: target.sourceKey, sourceRevision: target.binding };
  if (!isAiTaskReadRelationEvidence(evidence) || !evidence.projections.includes('metadata')
    || evidence.state === 'active' && (Date.parse(evidence.expiresAt) <= now.getTime() || !matchesPolicy(evidence, target.policy)
      || evidence.requiredPermissions.some(permission => !('access' in input.target.context)
        || !hasEffectivePermission(input.target.context.access.permissions, permission)))) throw denied();
  return evidence;
}
