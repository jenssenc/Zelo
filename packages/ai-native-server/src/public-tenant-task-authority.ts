/** Bind public tenant Tasks to the same signed request and Native principal.
 * The host must register real scene/source, entitlement and publication gates. */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { PlatformAuthService, PlatformPrincipalAuthority } from '@rental-os/platform-server';
import { PlatformClientPrincipalAuthority, type PlatformClientAuthService } from '@rental-os/platform-server/client-auth';
import type { createExternalClientRuntime } from '@rental-os/platform-server/external-clients';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { AI_CONTRACT_DRAFT_VERSION, type AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { SystemUserRow } from '@rental-os/platform-contracts';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { captureAiRequestBinding } from './request-binding';
import { isAiStepExecutionContext } from './execution-context-validation';
import { AiTaskRepositoryError } from './task-errors';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary,
  type AiTaskTransactionAuthority, type AiTaskTransactionReference } from './task-transactions';
import { aiTaskAccessFromContext, assertOriginalTaskRecoveryLease, type AiTaskRepositoryOperation } from './runtime/task-persistence.repository';
import type { AiTaskExecutionScopeSource } from './task-resource-ledger';
import { isRecoveryTimeLease } from './runtime/runner/task-execution-budget.repository';
import { createPublicTaskActionAuthority, createPublicTenantNativeTaskActionAuthority, readPublicTenantNativeResourceScope,
  type PublicTenantTaskContext as TenantContext } from './task-policy-authorization';

type Tx = Prisma.TransactionClient;
type Action = AiTaskRepositoryOperation;
type TenantIdentity = Pick<Tx, 'aiScope' | 'aiTask' | 'aiRun' | 'aiTaskActionPolicy' | '$queryRaw'>;
type Permission = (operation: Action) => string | undefined;
const effectAuthorities = new WeakMap<object, { db: object; actions: object; execution: object; transactions: object;
  actionOn(tx: Tx, taskId: string): Promise<AiExecutionContext> }>();

/** Internal factory handshake for two bounded effect reads. The token grants no
 * cached identity; every use enters the original bound transition_task action. */
export function consumePublicTenantEffectAuthority(token: object, db: object, actions: object, execution: object, transactions: object) {
  const registered = effectAuthorities.get(token);
  if (!registered || registered.db !== db || registered.actions !== actions || registered.execution !== execution
    || registered.transactions !== transactions) throw denied();
  return registered.actionOn;
}
const bearer = z.string().max(8192).regex(/^Bearer [A-Za-z0-9._~+/-]+=*$/u);
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const subjectKey = ({ requestId: _request, authorizedAt: _at, ...value }: AiExecutionContext) => requestFingerprint(value);

type AccountAuthorityInput<Audience extends 'operator' | 'client'> = {
  db: TenantIdentity;
  auth: Pick<Audience extends 'client' ? PlatformClientAuthService : PlatformAuthService, 'resolveAccessContext'>;
  principals: Pick<Audience extends 'client' ? PlatformClientPrincipalAuthority<Tx> : PlatformPrincipalAuthority<Tx>, 'lock'>;
  entryPermission: Permission;
  creationPermission: string;
  assertDataAvailable(database: Pick<Tx, '$queryRaw'>): Promise<void>;
  /** Allow only the exact scene, publication and original object for this action. */
  assertTaskAction(database: TenantIdentity, identity: TenantContext<Audience>, taskId: string, operation: Action, transaction?: Tx): Promise<void>;
  /** Check the exact source, entitlement and current policy in the owning Native. */
  assertReference(transaction: Tx, identity: TenantContext<Audience>, reference: AiTaskTransactionReference): Promise<void>;
  clock?: () => Date;
};
type ClientPermissions = (database: TenantIdentity, subject: { tenantId: string; userId: string }, transaction?: Tx) => Promise<readonly string[]>;
export type PublicClientTaskContext = TenantContext<'client'>;
export type PublicAccountTaskAuthority = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority | typeof createPublicClientTaskAuthority>['bind']>>;

/** Existing operator callers retain their exact audience and role projection. */
export function createPublicTenantTaskAuthority(input: AccountAuthorityInput<'operator'>) {
  return createAccountTaskAuthority(input, 'operator');
}

/** Public User/client sessions are not domain Customers or operators. The Core
 * reads current customer membership/entitlements on the supplied database, and
 * returns only explicitly registered client permissions, never role wildcards. */
export function createPublicClientTaskAuthority(input: AccountAuthorityInput<'client'> & {
  clientPermissions: ClientPermissions;
}) {
  if (typeof input?.clientPermissions !== 'function') throw unavailable();
  return createAccountTaskAuthority(input, 'client', input.clientPermissions);
}

/** 外部客户直接装配原Task权威。当前客户政策/同版Core关系来自原外部客户实例，
 * 真实场景、权益、原对象与Task动作仍由原assertTaskAction/assertReference参加者核定。 */
export function createPublicExternalClientTaskAuthority(input: Omit<AccountAuthorityInput<'client'>, 'auth' | 'principals'> & {
  externalClients: Pick<ReturnType<typeof createExternalClientRuntime<Tx>>, 'auth' | 'assertReady' | 'customerAgentPermissions'>;
  users: ConstructorParameters<typeof PlatformClientPrincipalAuthority<Tx>>[0];
}) {
  const { externalClients, users, ...task } = input;
  const clientPermissions = externalClients?.customerAgentPermissions;
  if (typeof clientPermissions !== 'function' || typeof externalClients.assertReady !== 'function'
    || typeof externalClients.auth?.resolveAccessContext !== 'function' || typeof users?.findUserById !== 'function') throw unavailable();
  return createPublicClientTaskAuthority({ ...task, principals: new PlatformClientPrincipalAuthority<Tx>(users),
    auth: { async resolveAccessContext(authorization) {
      externalClients.assertReady();
      const current = await externalClients.auth.resolveAccessContext(authorization);
      if (current && current.user.identityKind !== 'external') throw denied();
      return current;
    } },
    async clientPermissions(reader, subject, transaction) {
      externalClients.assertReady();
      // 回调核根数据库/同一Native，最终再读身份、政策和Core权限；不从模型或客户端补权限。
      return clientPermissions(reader, subject, transaction);
    } });
}

function createAccountTaskAuthority<Audience extends 'operator' | 'client'>(input: AccountAuthorityInput<Audience>,
  audience: Audience, clientPermissions?: ClientPermissions) {
  if (typeof input?.db?.$queryRaw !== 'function' || typeof input.auth?.resolveAccessContext !== 'function'
    || typeof input.principals?.lock !== 'function' || typeof input.entryPermission !== 'function'
    || typeof input.assertReference !== 'function' || typeof input.assertTaskAction !== 'function'
    || typeof input.assertDataAvailable !== 'function'
    || typeof input.creationPermission !== 'string' || !input.creationPermission) throw unavailable();
  const { db, auth, principals, entryPermission, creationPermission } = input, clock = input.clock ?? (() => new Date());
  return Object.freeze({ async bind(request: { headers: { authorization?: unknown } }, signal?: AbortSignal) {
    const header = bearer.safeParse(request?.headers?.authorization);
    if (!header.success || signal?.aborted) throw denied();
    const binding = captureAiRequestBinding(denied), identity = binding.identity;
    const { tenantId, userId, accessSession } = identity, requestId = randomUUID();
    const active = () => {
      binding.assertCurrent();
      if (signal?.aborted || !tenantId || !userId || !accessSession || identity.isSaasAdmin !== false
        || identity.audience !== audience || identity.staffApi || identity.workspaceId !== undefined
        || accessSession.expiresAt <= clock().getTime() / 1000) throw denied();
    };
    const validUser = (user: SystemUserRow) => {
      if (user.tenantId !== tenantId || user.id !== userId || !user.isActive || user.isSaasAdmin || user.mustChangePassword) throw denied();
    };
    const project = async (user: SystemUserRow, reader: TenantIdentity = db, transaction?: Tx): Promise<TenantContext<Audience>> => {
      active();
      validUser(user);
      // Public Task scope has no business location grants. Business scopes
      // remain separate participants and must not inherit this projection.
      const permissions = audience === 'client' ? await clientPermissions!(reader, { tenantId: user.tenantId, userId: user.id }, transaction) : user.permissions;
      active();
      if (!Array.isArray(permissions)) throw denied();
      const context = { contractVersion: AI_CONTRACT_DRAFT_VERSION, audience, requestId, authorizedAt: clock().toISOString(),
        actor: { kind: 'user', userId }, scope: { kind: 'tenant', tenantId }, access: {
          permissions: [...permissions].sort(), dataScope: audience === 'client' ? 'own' : user.dataScope,
          locationScope: { mode: 'selected', locationIds: [] },
          ...(audience === 'operator' && user.organizationId ? { organizationId: user.organizationId } : {})
        } };
      if (!isAiStepExecutionContext(context) || context.scope.kind !== 'tenant') throw denied();
      return context as TenantContext<Audience>;
    };
    const authenticated = async () => {
      active();
      const current = await auth.resolveAccessContext(header.data), session = current?.accessSession;
      if (!current || !session || session.sessionId !== accessSession!.sessionId || session.expiresAt !== accessSession!.expiresAt
        || session.workspaceId !== accessSession!.workspaceId) throw denied();
      validUser(current.tenantUser);
      return current.tenantUser;
    };
    const resolveRoot = async () => {
      const projected = await project(await authenticated());
      if (audience === 'client') await authenticated();
      return projected;
    };
    try {
      const initial = await resolveRoot(), currentKey = subjectKey(initial);
      const current = (value: TenantContext<Audience>) => {
        active();
        if (subjectKey(value) !== currentKey) throw denied();
        return value;
      };
      const available = async (reader: Pick<Tx, '$queryRaw'>) => {
        active(); await input.assertDataAvailable(reader); active();
      };
      const identities = { async resolve() {
        await available(db);
        return current(await resolveRoot());
      } };
      const actionsFor = (reader: TenantIdentity, trusted: typeof identities, transaction?: Tx) => {
        const options = { db: reader, identities: trusted, entryPermission, clock, audience,
          assertTaskAction: (context: TenantContext<Audience>, taskId: string, operation: Action) =>
            input.assertTaskAction(reader, context, taskId, operation, transaction) };
        return transaction ? createPublicTenantNativeTaskActionAuthority({ ...options, db: transaction })
          : createPublicTaskActionAuthority(options);
      };
      const actions = actionsFor(db, identities);
      const lockPrincipal = async (tx: Tx) => {
        active();
        if (!tx || '$transaction' in tx) throw denied();
        const lease = await principals.lock(tx, { tenantId: tenantId!, subjectId: userId!, audience }, tenantId!);
        return { async resolve() {
          const projected = await project(await lease.revalidate(), tx, tx);
          // Client capability reads may await Core facts. Recheck the account
          // after that boundary; the complete action still repeats both gates.
          if (audience === 'client') await lease.revalidate();
          return current(projected);
        } };
      };
      const grants = new WeakMap<Tx, ReturnType<typeof actionsFor>>();
      const resourceScopes: AiTaskExecutionScopeSource = { async resolve(taskId, lease, purpose, tx) {
        active();
        if (!lease || lease.taskId !== taskId || !['write', 'read', 'settle', 'settle_released_run', 'recovery_time'].includes(purpose)) throw denied();
        const authority = tx ? grants.get(tx) : actions;
        const reader = tx ?? db;
        if (!authority) throw denied();
        const operation = purpose === 'write' ? 'transition_task' : purpose === 'read' ? 'read_metadata'
          : purpose === 'recovery_time' ? 'claim_recovery_run' : 'read_step_terminal';
        if (tx && purpose !== 'recovery_time') {
          // One complete action already checks two actual owner rows, both host
          // gates/policies and final identity. Consume its exact scope result;
          // do not wrap it in a second complete action or reuse it for a writer.
          const observed = await readPublicTenantNativeResourceScope(authority, tx, taskId, operation, purpose);
          active();
          if (grants.get(tx) !== authority) throw denied();
          const access = aiTaskAccessFromContext(observed.context, taskId, clock());
          return { scopeId: observed.scopeId, bindingKey: access.bindingKey, taskWhere: access.where };
        }
        const access = aiTaskAccessFromContext(await authority.resolve(taskId, operation), taskId, clock());
        const row = await reader.aiTask.findFirst({ where: access.where, select: { scopeId: true } });
        if (!row) throw denied();
        if (purpose === 'recovery_time') {
          if (!isRecoveryTimeLease(lease)) throw denied();
          await assertOriginalTaskRecoveryLease(reader, lease, access);
          if (Date.parse(lease.expiresAt) <= clock().getTime()) throw denied();
        }
        const verified = aiTaskAccessFromContext(await authority.resolve(taskId, operation), taskId, clock());
        if (verified.bindingKey !== access.bindingKey || tx && grants.get(tx) !== authority) throw denied();
        return { scopeId: row.scopeId, bindingKey: verified.bindingKey, taskWhere: verified.where };
      } };
      const transaction: AiTaskTransactionAuthority<Tx> = Object.freeze({ binding: requestFingerprint([requestId, currentKey, accessSession]),
        async begin(tx: Tx, reference: AiTaskTransactionReference) {
          active();
          if (!tx || '$transaction' in tx) throw denied();
          await available(tx);
          const nativeIdentity = await lockPrincipal(tx);
          const nativeActions = actionsFor(tx, nativeIdentity, tx);
          const verify = async (next: AiTaskTransactionReference) => {
            await available(tx);
            const principal = await nativeIdentity.resolve();
            if (next.kind === 'creation' && !hasEffectivePermission(principal.access.permissions, creationPermission)) throw denied();
            if (next.kind === 'task') await nativeActions.resolve(next.taskId, 'claim_run');
            if (next.kind === 'task_control' && next.operation) await nativeActions.resolve(next.taskId, next.operation);
            if (next.kind === 'invocation' && next.tenantSubject && (next.tenantSubject.tenantId !== principal.scope.tenantId
              || next.tenantSubject.actorId !== principal.actor.userId)) throw denied();
            // The host owns the exact control purpose, object and immutable
            // source. A generic 'task_control' ref does not choose a verb.
            await input.assertReference(tx, principal, structuredClone(next));
            await nativeIdentity.resolve();
          };
          await verify(reference);
          grants.set(tx, nativeActions);
          return { verifyReference: verify, revalidate: () => verify(reference), close: () => { grants.delete(tx); } };
        } });
      // Original accounting has its own action permission and can outlive a
      // run's write lease. Its enclosing ledger transaction still uses the
      // original signed principal and same Native connection.
      const principalOn = async (tx: Tx) => {
        const nativeIdentity = await lockPrincipal(tx);
        await available(tx);
        return nativeIdentity.resolve();
      };
      // Delivery can verify the original read policy under the same principal
      // lock without claiming a Run or granting a write action.
      const readActionOn = async (tx: Tx, taskId: string, operation: 'read_metadata' | 'read_step_terminal') => {
        if (operation !== 'read_metadata' && operation !== 'read_step_terminal') throw denied();
        const nativeIdentity = await lockPrincipal(tx);
        await available(tx);
        return actionsFor(tx, nativeIdentity, tx).resolve(taskId, operation);
      };
      const actionOn = (tx: Tx, taskId: string, operation: Action) => {
        const held = grants.get(tx);
        if (!held) throw denied();
        return held.resolve(taskId, operation);
      };
      const measuredEffects = (database: Pick<PrismaClient, '$transaction'>, boundary: AiTaskTransactionBoundary<Tx>,
        rootObservation: { isolationLevel: Prisma.TransactionIsolationLevel; maxWait: number; timeout: number }) => {
        active();
        if (database !== (db as object) || !isStrictAiTaskTransactionBoundary(boundary) || !rootObservation
          || !['ReadUncommitted', 'ReadCommitted', 'RepeatableRead', 'Serializable'].includes(rootObservation.isolationLevel)
          || !Number.isSafeInteger(rootObservation.maxWait) || rootObservation.maxWait < 1
          || !Number.isSafeInteger(rootObservation.timeout) || rootObservation.timeout < 1) throw denied();
        const rootOptions = Object.freeze({ isolationLevel: rootObservation.isolationLevel,
          maxWait: rootObservation.maxWait, timeout: rootObservation.timeout });
        // These exact producers are branded together. A host's extra checks or
        // another bound authority can never be replaced by this Native port.
        const effectActions = Object.freeze({ resolve: (taskId: string, operation: Action) =>
          boundary.withAiTaskTransactionAuthority(transaction, () => database.$transaction(tx =>
            boundary.withAiTaskTransaction(tx, { kind: 'task_control', taskId }, () => actionOn(tx, taskId, operation)),
          rootOptions)),
          readMetadataInTransaction: (taskId: string, tx: Tx) => actionOn(tx, taskId, 'read_metadata') });
        const execution = Object.freeze({ authorize: (taskId: string) => effectActions.resolve(taskId, 'transition_task') });
        const authority = Object.freeze({});
        effectAuthorities.set(authority, { db, actions: effectActions, execution, transactions: boundary,
          actionOn: (tx, taskId) => { active(); return actionOn(tx, taskId, 'transition_task'); } });
        return Object.freeze({ actions: effectActions, execution, authority });
      };
      return Object.freeze({ audience, identities, actions, transaction, principalOn, actionOn, readActionOn, assertCurrent: active,
        measuredEffects, resourceScopes: Object.freeze(resourceScopes), close: binding.close });
    } catch (error) { binding.close(); throw error; }
  } });
}
