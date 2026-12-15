/** Public Task action authorization with the original persisted policy and
 * current scope. Scene eligibility and business-object ACL remain host ports. */
import type { Prisma } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { AiTaskRepositoryError } from './task-errors';
import { AiScopeRepository, PublicTenantNativeTaskScopes, originalNativeTaskIdentityHandoff, type AiCurrentScopeAuthority } from './runtime/ai-scope.repository';
import { aiTaskAccessFromContext } from './runtime/task-owner-access';
import { AiTaskActionChecks } from './runtime/task-action-checks';
import { PrismaTaskActionPolicySource } from './runtime/task-action-policy.reader';
import type { AiTaskRepositoryOperation } from './runtime/task-persistence.repository';

type Database = Pick<Prisma.TransactionClient, 'aiScope' | 'aiTask' | 'aiTaskActionPolicy'>;
type Action = AiTaskRepositoryOperation;
export type PublicTenantTaskContext<Audience extends 'operator' | 'client' = 'operator'> = Extract<AiExecutionContext, { access: unknown }> & {
  audience: Audience; actor: { kind: 'user'; userId: string }; scope: { kind: 'tenant'; tenantId: string };
};
type PermissionSource = (operation: Action) => string | undefined;
type ResourcePurpose = 'write' | 'read' | 'settle' | 'settle_released_run';
type ResourceCall = { factory: object; native: object; identities: AiCurrentScopeAuthority; invocation: object;
  taskId: string; operation: Action; purpose?: ResourcePurpose; active: boolean; scopeIds: string[]; policyScopeIds: string[] };
const resourceCalls = new AsyncLocalStorage<ResourceCall>();
const nativeResourceReaders = new WeakMap<object, { native: object; identities: AiCurrentScopeAuthority;
  read(taskId: string, operation: Action, purpose: ResourcePurpose, invocation: object): Promise<object> }>();
const resourceResults = new WeakMap<object, Omit<ResourceCall, 'active' | 'scopeIds' | 'policyScopeIds'> & { scopeId: string; context: AiExecutionContext }>();

/** Internal one-call participant. A method name, caller context or root authority
 * cannot supply a scope. Only this factory's two real owner observations can. */
export async function readPublicTenantNativeResourceScope(factory: object, native: Prisma.TransactionClient,
  taskId: string, operation: Action, purpose: ResourcePurpose) {
  const registered = nativeResourceReaders.get(factory), invocation = Object.freeze({});
  if (!registered || registered.native !== native || !['write', 'read', 'settle', 'settle_released_run'].includes(purpose)
    || operation !== (purpose === 'write' ? 'transition_task' : purpose === 'read' ? 'read_metadata' : 'read_step_terminal'))
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const token = await registered.read(taskId, operation, purpose, invocation), result = resourceResults.get(token);
  resourceResults.delete(token);
  if (!result || result.factory !== factory || result.native !== native || result.identities !== registered.identities
    || result.invocation !== invocation || result.taskId !== taskId || result.operation !== operation || result.purpose !== purpose
    || !result.scopeId) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  return { context: structuredClone(result.context), scopeId: result.scopeId };
}

/** Accepts a host-authenticated identity source, never an execution context
 * from a body. When used inside a held transaction, both the identity source
 * and db must be bound to that exact transaction. No policy is seeded here. */
type ActionAuthorityInput<Audience extends 'operator' | 'client' = 'operator'> = {
  db: Database;
  identities: AiCurrentScopeAuthority;
  entryPermission: PermissionSource;
  audience?: Audience;
  assertTaskAction(context: PublicTenantTaskContext<Audience>, taskId: string, operation: Action): Promise<void>;
  clock?: () => Date;
};
export function createPublicTaskActionAuthority<Audience extends 'operator' | 'client' = 'operator'>(input: ActionAuthorityInput<Audience>) {
  return createActionAuthority(input);
}

/** Internal explicit assembly; not a public package export or a method-shape
 * capability. Only the original public tenant factory selects it after locking
 * the current signed principal on this Native. Root/legacy never select it. */
export function createPublicTenantNativeTaskActionAuthority<Audience extends 'operator' | 'client' = 'operator'>(input: ActionAuthorityInput<Audience> & { db: Prisma.TransactionClient }) {
  return createActionAuthority(input, new PublicTenantNativeTaskScopes(input.db, input.identities, input.clock ?? (() => new Date())));
}

function createActionAuthority<Audience extends 'operator' | 'client'>(input: ActionAuthorityInput<Audience>, native?: PublicTenantNativeTaskScopes) {
  if (typeof input?.db?.aiTask?.findFirst !== 'function' || typeof input.identities?.resolve !== 'function'
    || typeof input.entryPermission !== 'function' || typeof input.assertTaskAction !== 'function'
    || input.audience !== undefined && !['operator', 'client'].includes(input.audience))
    throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const { db, identities, entryPermission } = input, clock = input.clock ?? (() => new Date());
  const scopes = new AiScopeRepository(db, identities, clock);
  const original = new PrismaTaskActionPolicySource(db, scopes, clock, native);
  const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const checks = new AiTaskActionChecks(identities, { async resolve(taskId, operation, context, adjacentIdentity) {
    // Identity policy determines the current permission; the owner predicate
    // also binds the operation to the original scope row and actual Task.
    const permission = native && adjacentIdentity
      ? native.adjacentEntryPermission(adjacentIdentity, taskId, operation) : entryPermission(operation);
    const effective = 'access' in context ? context.access.permissions : undefined;
    if (!permission || !effective || context.scope.kind !== 'tenant' || context.actor.kind !== 'user' || context.audience !== (input.audience ?? 'operator')
      || !hasEffectivePermission(effective, permission)) throw denied();
    const access = aiTaskAccessFromContext(context, taskId, clock());
    const observed = native ? await native.resolveTaskOwner(taskId, access, adjacentIdentity, operation) : undefined;
    const owner = observed ?? await scopes.resolveCurrent();
    const current = aiTaskAccessFromContext(owner.context, taskId, clock());
    if (current.bindingKey !== access.bindingKey) throw denied();
    // Root and Native sources use the same owner predicate. Comparing the
    // returned row protects the authorization path from mismatched custody.
    const task = observed ? observed.task : await db.aiTask.findFirst({ where: { ...access.where, scopeId: owner.scope.id }, select: {
      id: true, scopeId: true, scopeKind: true, audience: true, ownerKind: true, ownerId: true, archivedAt: true
    } });
    if (!task || task.id !== taskId || task.scopeId !== owner.scope.id || task.scopeKind !== access.scope.kind
      || task.audience !== access.audience || task.ownerKind !== access.actorKind || task.ownerId !== access.actorId
      || task.archivedAt !== null) throw denied();
    const call = resourceCalls.getStore();
    if (call?.purpose) {
      if (!native || !call.active || call.factory !== factory || call.native !== db || call.identities !== identities
        || call.taskId !== taskId || call.operation !== operation || call.scopeIds.length >= 2
        || typeof owner.scope.id !== 'string' || !owner.scope.id
        || call.scopeIds.length === 1 && call.scopeIds[0] !== owner.scope.id) throw denied();
      call.scopeIds.push(owner.scope.id);
    }
    await input.assertTaskAction(structuredClone(context as PublicTenantTaskContext<Audience>), taskId, operation);
    const policyObservation = call?.purpose ? await original.resolveWithScope(taskId, operation, context) : undefined;
    if (call?.purpose) {
      if (!call.active || !policyObservation || !policyObservation.scopeId
        || call.policyScopeIds.length !== call.scopeIds.length - 1
        || policyObservation.scopeId !== call.scopeIds[0]) throw denied();
      call.policyScopeIds.push(policyObservation.scopeId);
    }
    const policy = policyObservation ? policyObservation.policy : await original.resolve(taskId, operation, context);
    if (call?.purpose && call.scopeIds.length === 2) {
      // Both owner observations precede their host callback. Recheck the actual
      // Task after the second host/policy, before checks performs final identity:
      // a same-Native host mutation must not escape via the observed scope ID.
      const finalTask = await db.aiTask.findFirst({ where: { ...access.where, scopeId: call.scopeIds[0] }, select: {
        id: true, scopeId: true, scopeKind: true, audience: true, ownerKind: true, ownerId: true, archivedAt: true,
        scope: { select: { id: true, kind: true, scopeKey: true, tenantId: true, workspaceId: true } }
      } });
      if (!call.active || !finalTask || finalTask.id !== taskId || finalTask.scopeId !== call.scopeIds[0]
        || finalTask.scopeKind !== access.scope.kind || finalTask.audience !== access.audience
        || finalTask.ownerKind !== access.actorKind || finalTask.ownerId !== access.actorId
        || finalTask.archivedAt !== null || !finalTask.scope || finalTask.scope.id !== call.scopeIds[0]
        || finalTask.scope.kind !== access.scope.kind || finalTask.scope.scopeKey !== access.scope.scopeKey
        || finalTask.scope.tenantId !== access.scope.tenantId || finalTask.scope.workspaceId !== access.scope.workspaceId) throw denied();
    }
    return policy;
  } }, clock, native ? originalNativeTaskIdentityHandoff(native, identities, entryPermission) : undefined);
  // Every resolve, including an ordinary nested host call, gets its own frame.
  // No authority or partial observation survives this invocation.
  const resolve = (taskId: string, operation: Action, purpose?: ResourcePurpose, invocation = Object.freeze({})):
    Promise<{ context: AiExecutionContext; token?: object }> => {
    const call: ResourceCall = { factory, native: db, identities, invocation, taskId, operation, purpose, active: true, scopeIds: [], policyScopeIds: [] };
    return resourceCalls.run(call, async () => {
      try {
        const context = await checks.resolve(taskId, operation);
        if (!purpose) return { context };
        if (!call.active || call.scopeIds.length !== 2 || !call.scopeIds[0] || call.scopeIds[0] !== call.scopeIds[1]
          || call.policyScopeIds.length !== 2 || call.policyScopeIds.some(id => id !== call.scopeIds[0])) throw denied();
        const token = Object.freeze({});
        resourceResults.set(token, { factory, native: db, identities, invocation, taskId, operation, purpose,
          scopeId: call.scopeIds[0], context });
        return { context, token };
      } finally { call.active = false; call.scopeIds.length = 0; call.policyScopeIds.length = 0; }
    });
  };
  const factory: Readonly<{ resolve(taskId: string, operation: Action): Promise<AiExecutionContext> }> =
    Object.freeze({ resolve: async (taskId: string, operation: Action) => (await resolve(taskId, operation)).context });
  if (native) nativeResourceReaders.set(factory, { native: db, identities, async read(taskId, operation, purpose, invocation) {
    const result = await resolve(taskId, operation, purpose, invocation);
    if (!result.token) throw denied();
    return result.token;
  } });
  return factory;
}
