import type { Prisma, PrismaClient } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { AiProfileScope, AiProfileServiceMode } from './provider-profile.ports';
import { aiPersistenceScopeColumns } from './persistence-scope';
import { isAiStepExecutionContext } from '../execution-context-validation';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from '../task-errors';
import type { aiTaskAccessFromContext } from './task-owner-access';
import type { AiTaskRepositoryOperation } from './task-persistence.repository';

export class AiScopeResolutionError extends Error {
  constructor(readonly code: 'AI_ACCESS_DENIED' | 'AI_SCOPE_CHANGED' | 'AI_RESOURCE_UNAVAILABLE' | 'AI_STORAGE_UNAVAILABLE') { super(code); }
}
export interface AiCurrentScopeAuthority {
  /** Bound to the real request/job credential by the application. Never accepts model identity fields. */
  resolve(): Promise<AiExecutionContext>;
}
const select = { id: true, kind: true, scopeKey: true, tenantId: true, workspaceId: true } satisfies Prisma.AiScopeSelect;
type ScopeRow = Prisma.AiScopeGetPayload<{ select: typeof select }>;

/** Resolve existing canonical scope metadata only. No scope creation, owner fallback,
 * provider selection or business authorization. Consumers must reauthorize each action.
 */
export class AiScopeRepository {
  constructor(private readonly db: Pick<PrismaClient, 'aiScope'>, private readonly authority: AiCurrentScopeAuthority,
    private readonly clock: () => Date = () => new Date()) {
    if (!authority || typeof authority.resolve !== 'function') throw new AiScopeResolutionError('AI_ACCESS_DENIED');
  }
  protected async current() {
    try { return this.currentIdentity(await this.authority.resolve()); }
    catch { throw new AiScopeResolutionError('AI_ACCESS_DENIED'); }
  }
  protected currentIdentity(value: AiExecutionContext) {
    try {
      const context = structuredClone(value), now = this.clock();
      if (!isAiStepExecutionContext(context) || !(now instanceof Date) || !Number.isFinite(now.getTime())
        || Date.parse(context.authorizedAt) > now.getTime()
        || (context.actor.kind === 'automation' && Date.parse(context.actor.expiresAt) <= now.getTime())) throw Error();
      const columns = aiPersistenceScopeColumns(context.scope);
      const { authorizedAt: _, requestId: __, ...identity } = context;
      return { context, columns, binding: requestFingerprint(identity) };
    } catch { throw new AiScopeResolutionError('AI_ACCESS_DENIED'); }
  }
  private async lookup(columns: ReturnType<typeof aiPersistenceScopeColumns>) {
    try { return await this.db.aiScope.findFirst({ where: { ...columns }, select }); }
    catch { throw new AiScopeResolutionError('AI_STORAGE_UNAVAILABLE'); }
  }
  private project(row: ScopeRow | null, columns: ReturnType<typeof aiPersistenceScopeColumns>): AiProfileScope {
    if (!row) throw new AiScopeResolutionError('AI_RESOURCE_UNAVAILABLE');
    if (row.kind !== columns.kind || row.scopeKey !== columns.scopeKey
      || row.tenantId !== columns.tenantId || row.workspaceId !== columns.workspaceId) throw new AiScopeResolutionError('AI_SCOPE_CHANGED');
    if (typeof row.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/.test(row.id)) throw new AiScopeResolutionError('AI_STORAGE_UNAVAILABLE');
    return { id: row.id, kind: row.kind,
      ...(row.tenantId !== null ? { tenantId: row.tenantId } : {}),
      ...(row.workspaceId !== null ? { workspaceId: row.workspaceId } : {}) };
  }
  async resolveCurrent(): Promise<{ context: AiExecutionContext; scope: AiProfileScope }> {
    const initial = await this.current(), row = await this.lookup(initial.columns);
    return this.finishCurrent(initial, row);
  }
  protected async finishCurrent(initial: Awaited<ReturnType<AiScopeRepository['current']>>, row: ScopeRow | null) {
    const current = await this.current();
    if (initial.binding !== current.binding) throw new AiScopeResolutionError('AI_SCOPE_CHANGED');
    return { context: current.context, scope: this.project(row, current.columns) };
  }
  async resolveRoutingScopes(mode: AiProfileServiceMode): Promise<{ context: AiExecutionContext; consumerScope: AiProfileScope; configurationScope: AiProfileScope }> {
    if (mode !== 'platform_managed' && mode !== 'tenant_managed') throw new AiScopeResolutionError('AI_ACCESS_DENIED');
    const initial = await this.current();
    if (mode === 'tenant_managed' && initial.context.scope.kind === 'platform') throw new AiScopeResolutionError('AI_ACCESS_DENIED');
    const ownerColumns = aiPersistenceScopeColumns(mode === 'platform_managed' ? { kind: 'platform' }
      : { kind: 'tenant', tenantId: initial.columns.tenantId! });
    const consumerRow = await this.lookup(initial.columns);
    const ownerRow = ownerColumns.scopeKey === initial.columns.scopeKey ? consumerRow : await this.lookup(ownerColumns);
    const current = await this.current();
    if (initial.binding !== current.binding) throw new AiScopeResolutionError('AI_SCOPE_CHANGED');
    return { context: current.context, consumerScope: this.project(consumerRow, current.columns), configurationScope: this.project(ownerRow, ownerColumns) };
  }
}

type PostgresScopeRow = Omit<ScopeRow, 'kind'> & { kind: 'platform' | 'tenant' | 'workspace' };
type OwnerRow = Pick<Prisma.AiTaskGetPayload<{}>, 'id' | 'scopeId' | 'scopeKind' | 'audience' | 'ownerKind' | 'ownerId' | 'archivedAt'>;
type PolicyRow = Pick<Prisma.AiTaskActionPolicyGetPayload<{}>, 'taskId' | 'operation' | 'revision' | 'requiredPermissions' | 'expiresAt'>;
const scopeKinds = { platform: 'PLATFORM', tenant: 'TENANT', workspace: 'WORKSPACE' } as const;
const audiences = { operator: 'OPERATOR', staff: 'STAFF', client: 'CLIENT', automation: 'AUTOMATION' } as const;
const actors = { user: 'USER', saas_admin: 'SAAS_ADMIN', customer: 'CUSTOMER', automation: 'AUTOMATION' } as const;
const scopeRow = (row: PostgresScopeRow | undefined): ScopeRow | null => row
  ? { id: row.id, kind: scopeKinds[row.kind], scopeKey: row.scopeKey, tenantId: row.tenantId, workspaceId: row.workspaceId } : null;

type IdentityPhase = 'first' | 'recheck';
type NativeScopeBinding = { scope: object; native: Prisma.TransactionClient; identities: AiCurrentScopeAuthority };
type IdentityCall = NativeScopeBinding & { consumer: object; taskId: string; operation: AiTaskRepositoryOperation;
  phase: number; active: boolean; pending?: object; prepared?: { phase: IdentityPhase; permission: string | undefined } };
const nativeIdentityScopes = new WeakMap<object, NativeScopeBinding>();
const identityHandoffTokens = new WeakMap<object, NativeScopeBinding & {
  entryPermission(operation: AiTaskRepositoryOperation): string | undefined;
}>();
const identityCalls = new AsyncLocalStorage<IdentityCall>();
const identityCredentials = new WeakMap<object, { call: IdentityCall; phase: IdentityPhase;
  context: AiExecutionContext; permission: string | undefined }>();

/** Internal factory-only capability. No Native method shape, request context or
 * subclass can register an adjacent identity handoff. It carries no authority. */
export function originalNativeTaskIdentityHandoff(scope: object, identities: AiCurrentScopeAuthority,
  entryPermission: (operation: AiTaskRepositoryOperation) => string | undefined): object | undefined {
  const registered = nativeIdentityScopes.get(scope);
  if (!registered || registered.identities !== identities) return undefined;
  const token = Object.freeze({});
  if (typeof entryPermission !== 'function') return undefined;
  identityHandoffTokens.set(token, { ...registered, entryPermission });
  return token;
}

export function consumeNativeTaskIdentityHandoff(token: object, identities: AiCurrentScopeAuthority, consumer: object) {
  const binding = identityHandoffTokens.get(token);
  if (!binding || binding.identities !== identities) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  identityHandoffTokens.delete(token);
  return Object.freeze({
    async run<T>(taskId: string, operation: AiTaskRepositoryOperation, read: () => Promise<T>): Promise<T> {
      const call: IdentityCall = { ...binding, consumer, taskId, operation, phase: 0, active: true };
      return identityCalls.run(call, async () => {
        try { return await read(); }
        finally { call.active = false; if (call.pending) identityCredentials.delete(call.pending); }
      });
    },
    prepare(taskId: string, operation: AiTaskRepositoryOperation, phase: IdentityPhase) {
      const call = identityCalls.getStore();
      if (!call || !call.active || call.consumer !== consumer || call.taskId !== taskId || call.operation !== operation
        || call.phase !== (phase === 'first' ? 0 : 1) || call.prepared || call.pending)
        throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
      // Resolve only the permission name before reading fresh identity. The
      // host callback must not sit between that read and its owner entry.
      call.prepared = { phase, permission: binding.entryPermission(operation) };
    },
    offer(taskId: string, operation: AiTaskRepositoryOperation, phase: IdentityPhase, context: AiExecutionContext) {
      const call = identityCalls.getStore(), expected = phase === 'first' ? 0 : 1;
      if (!call || !call.active || call.consumer !== consumer || call.scope !== binding.scope
        || call.native !== binding.native || call.identities !== identities || call.taskId !== taskId
        || call.operation !== operation || call.phase !== expected || call.pending || call.prepared?.phase !== phase)
        throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
      const credential = Object.freeze({});
      call.pending = credential;
      identityCredentials.set(credential, { call, phase, context: structuredClone(context), permission: call.prepared.permission });
      call.prepared = undefined;
      // The original policy enters its owner reader synchronously. Any await,
      // nested call or delayed use before consumption loses this capability.
      queueMicrotask(() => identityCredentials.delete(credential));
      return credential;
    }
  });
}

/** Internal PostgreSQL projection selected only by the public tenant Native factory.
 * Owner entry may consume the immediately preceding real identity once. Its
 * exit and both policy identities remain fresh; nothing crosses the host call. */
export class PublicTenantNativeTaskScopes extends AiScopeRepository {
  constructor(private readonly native: Prisma.TransactionClient, authority: AiCurrentScopeAuthority, clock: () => Date) {
    super(native, authority, clock);
    if (!native || '$transaction' in native || typeof native.$queryRaw !== 'function')
      throw new AiScopeResolutionError('AI_STORAGE_UNAVAILABLE');
    if (new.target === PublicTenantNativeTaskScopes)
      nativeIdentityScopes.set(this, { scope: this, native, identities: authority });
  }
  adjacentEntryPermission(credential: object, taskId: string, operation: AiTaskRepositoryOperation) {
    const held = identityCredentials.get(credential), call = identityCalls.getStore();
    if (!held || !call || held.call !== call || !call.active || call.scope !== this || call.native !== this.native
      || call.taskId !== taskId || call.operation !== operation || call.pending !== credential)
      throw new AiScopeResolutionError('AI_ACCESS_DENIED');
    return held.permission;
  }
  private adjacentIdentity(credential: object, taskId: string, operation: AiTaskRepositoryOperation | undefined) {
    const held = identityCredentials.get(credential), call = identityCalls.getStore(), binding = nativeIdentityScopes.get(this);
    identityCredentials.delete(credential);
    if (!held || !call || held.call !== call || !call.active || !binding || call.scope !== this
      || call.native !== this.native || call.identities !== binding.identities || call.pending !== credential
      || call.taskId !== taskId || call.operation !== operation
      || call.phase !== (held.phase === 'first' ? 0 : 1)) throw new AiScopeResolutionError('AI_ACCESS_DENIED');
    call.pending = undefined; call.phase++;
    return this.currentIdentity(held.context);
  }
  async resolveTaskOwner(taskId: string, access: ReturnType<typeof aiTaskAccessFromContext>,
    credential?: object, operation?: AiTaskRepositoryOperation) {
    // Other actor predicates (including automation policy expiry) keep the ORM path.
    if (access.scope.kind !== 'TENANT' || access.actor.kind !== 'user' || !['OPERATOR', 'CLIENT'].includes(access.audience))
      throw new AiScopeResolutionError('AI_ACCESS_DENIED');
    const initial = credential === undefined ? await this.current() : this.adjacentIdentity(credential, taskId, operation);
    const columns = initial.columns;
    type Row = PostgresScopeRow & {
      taskId: string | null; taskScopeId: string | null; taskScopeKind: keyof typeof scopeKinds | null;
      taskAudience: keyof typeof audiences | null; taskOwnerKind: keyof typeof actors | null;
      taskOwnerId: string | null; taskArchivedAt: Date | null;
    };
    let row: Row | undefined;
    try {
      [row] = await this.native.$queryRaw<Row[]>`
        SELECT s.id, s.kind::text AS kind, s."scopeKey" AS "scopeKey", s."tenantId" AS "tenantId", s."workspaceId" AS "workspaceId",
          t.id AS "taskId", t."scopeId" AS "taskScopeId", t."scopeKind"::text AS "taskScopeKind",
          t.audience::text AS "taskAudience", t."ownerKind"::text AS "taskOwnerKind", t."ownerId" AS "taskOwnerId", t."archivedAt" AS "taskArchivedAt"
        FROM ai_scopes s LEFT JOIN ai_tasks t ON t."scopeId" = s.id AND t."scopeKind" = s.kind
          AND t.id = ${taskId} AND t."archivedAt" IS NULL
          AND t."scopeKind"::text = ${access.scope.kind.toLowerCase()} AND t.audience::text = ${access.audience.toLowerCase()}
          AND t."ownerKind"::text = ${access.actorKind.toLowerCase()} AND t."ownerId" = ${access.actorId}
          AND s.kind::text = ${access.scope.kind.toLowerCase()} AND s."scopeKey" = ${access.scope.scopeKey}
          AND s."tenantId" IS NOT DISTINCT FROM ${access.scope.tenantId} AND s."workspaceId" IS NOT DISTINCT FROM ${access.scope.workspaceId}
        WHERE s.kind::text = ${columns.kind.toLowerCase()} AND s."scopeKey" = ${columns.scopeKey}
          AND s."tenantId" IS NOT DISTINCT FROM ${columns.tenantId} AND s."workspaceId" IS NOT DISTINCT FROM ${columns.workspaceId}
        LIMIT 1`;
    } catch { throw new AiScopeResolutionError('AI_STORAGE_UNAVAILABLE'); }
    const current = await this.finishCurrent(initial, scopeRow(row));
    const task: OwnerRow | null = row?.taskId === null || !row ? null : {
      id: row.taskId, scopeId: row.taskScopeId!, scopeKind: scopeKinds[row.taskScopeKind!],
      audience: audiences[row.taskAudience!], ownerKind: actors[row.taskOwnerKind!],
      ownerId: row.taskOwnerId!, archivedAt: row.taskArchivedAt
    };
    return { ...current, task };
  }
  async resolveTaskActionPolicy(taskId: string, operation: AiTaskRepositoryOperation) {
    const initial = await this.current(), columns = initial.columns;
    type Row = PostgresScopeRow & { policyTaskId: string | null; policyOperation: string | null;
      policyRevision: number | bigint | null; policyPermissions: Prisma.JsonValue; policyExpiresAt: Date | null };
    let row: Row | undefined;
    try {
      [row] = await this.native.$queryRaw<Row[]>`
        SELECT s.id, s.kind::text AS kind, s."scopeKey" AS "scopeKey", s."tenantId" AS "tenantId", s."workspaceId" AS "workspaceId",
          p."taskId" AS "policyTaskId", p.operation AS "policyOperation", p.revision AS "policyRevision",
          p."requiredPermissions" AS "policyPermissions", p."expiresAt" AS "policyExpiresAt"
        FROM ai_scopes s LEFT JOIN ai_task_action_policies p ON p."scopeId" = s.id
          AND p."taskId" = ${taskId} AND p.operation = ${operation}
        WHERE s.kind::text = ${columns.kind.toLowerCase()} AND s."scopeKey" = ${columns.scopeKey}
          AND s."tenantId" IS NOT DISTINCT FROM ${columns.tenantId} AND s."workspaceId" IS NOT DISTINCT FROM ${columns.workspaceId}
        LIMIT 1`;
    } catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
    const current = await this.finishCurrent(initial, scopeRow(row));
    // The original reader validates dates, revisions and JSON. A missing joined
    // policy remains null; it must not turn a missing canonical scope into null.
    const policy: PolicyRow | null = row?.policyTaskId === null || !row ? null : {
      taskId: row.policyTaskId, operation: row.policyOperation!,
      // Restore exact positive integer projection without coercing JSON/string revisions.
      revision: typeof row.policyRevision === 'bigint'
        ? row.policyRevision >= 0n && row.policyRevision <= 2147483647n ? Number(row.policyRevision) : NaN
        : row.policyRevision!,
      requiredPermissions: row.policyPermissions, expiresAt: row.policyExpiresAt!
    };
    return { ...current, policy };
  }
}
