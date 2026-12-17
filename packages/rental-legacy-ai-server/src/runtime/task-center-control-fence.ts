/** Server-side service for browser GUI inspection, human takeover, pause,
 * cancel, and explicit re-authorized resume over the original Task scope (AGW-06.4).
 *
 * Responsibilities:
 * - Enforces live operator authentication, current Rental Core tenant fence,
 *   workspace lock, original `AiScope` + `AiTask` owner access, and per-task
 *   action policies (`read_metadata` for read/inspect, `transition_task` for
 *   explicit control commands).
 * - Delegates state machine & CAS invariants to `createGuiTakeoverFenceCoordinator`
 *   backed by `createPrismaGuiFenceStore` (`SystemParameterSet` CAS, zero SQL migration).
 *
 * Non-responsibilities:
 * - Never auto-cancels or fences on GUI inspection (`inspect_gui`).
 * - Never starts new runs or clears `unknown` reconciliation keys without explicit resume. */
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  AI_TASK_GUI_CONTROL_FENCE_VERSION,
  isAiTaskGuiControlValue,
  type AiTaskGuiControlAction,
  type AiTaskGuiControlCommand,
  type AiTaskGuiControlObservation,
  type AiTaskGuiControlOperationQuery,
  type AiTaskGuiControlQuery,
  type AiTaskGuiControlReceipt,
  type AiTaskGuiControlStateProjection,
  type SystemUserRow,
} from '@rental-os/platform-contracts';
import { AI_TASK_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import {
  createGuiTakeoverFenceCoordinator,
  createPrismaGuiFenceStore,
  type GuiFenceIdentity,
  type GuiFenceMutationResult,
  type GuiTaskFenceRecord,
} from '@rental-os/ai-native-server/runtime/gui-takeover-fence';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { getRequestIdentity } from '@rental-os/platform-server/request-identity';
import {
  assertRentalBusinessTenantAccessAfterLock,
  hasRentalBusinessTenantFence,
} from '@rental-os/rental-core/mysql-business-fence';
import { AI_TASK_CENTER_ENTRY_PERMISSIONS } from '@rental-os/shared';
import { AiTaskRepositoryError } from './ai-task.repository';
import { aiPersistenceScopeColumns } from './persistence-scope';
import type { AuthService } from './rental-adapters/auth.service';

type Database = Pick<
  PrismaClient,
  '$transaction' | 'aiScope' | 'aiTask' | 'aiTaskActionPolicy' | 'systemParameterSet'
>;

const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');

function computeAllowedActions(
  record: GuiTaskFenceRecord,
  canTransition: boolean,
): readonly AiTaskGuiControlAction[] {
  const actions: AiTaskGuiControlAction[] = ['inspect_gui'];
  if (!canTransition || record.controlState === 'cancelled') {
    return Object.freeze(actions);
  }
  if (record.controlState === 'active') {
    actions.push('human_takeover', 'pause', 'cancel');
  } else if (record.controlState === 'paused') {
    actions.push('human_takeover', 'resume', 'cancel');
  } else if (record.controlState === 'taken_over_by_human') {
    actions.push('pause', 'resume', 'cancel');
  }
  return Object.freeze(actions);
}

function projectFenceState(record: GuiTaskFenceRecord): AiTaskGuiControlStateProjection {
  const observedBusinessObjects = Object.values(record.observedBusinessObjects)
    .map(item =>
      Object.freeze({
        coreId: item.coreId,
        resourceType: item.resourceType,
        resourceId: item.resourceId,
        revision: item.revision,
        stateHash: item.stateHash,
        updatedAt: item.updatedAt,
        updatedBySubjectId: item.updatedBySubjectId,
      }),
    )
    .sort((left, right) =>
      `${left.coreId}:${left.resourceType}:${left.resourceId}`.localeCompare(
        `${right.coreId}:${right.resourceType}:${right.resourceId}`,
      ),
    );

  return Object.freeze({
    fenceVersion: AI_TASK_GUI_CONTROL_FENCE_VERSION,
    taskId: record.taskId,
    controlState: record.controlState,
    controlRevision: record.controlRevision,
    fencingToken: record.fencingToken,
    activeOwnerSubjectId: record.activeOwnerSubjectId,
    lastControlOperationId: record.lastControlOperationId,
    lastControlReason: record.lastControlReason,
    lastControlAt: record.lastControlAt,
    lastGuiInspectionAt: record.lastGuiInspectionAt,
    observedBusinessObjects: Object.freeze(observedBusinessObjects),
    inFlightUnknownKeys: Object.freeze([...record.inFlightUnknownKeys]),
    newDispatchPermitted: record.controlState === 'active',
    reconcileOriginalKeysPermitted: true,
  });
}

function projectMutationReceipt(
  taskId: string,
  operationId: string | null,
  result: GuiFenceMutationResult,
  canTransition: boolean,
): AiTaskGuiControlReceipt {
  if (result.ok) {
    return Object.freeze({
      state: 'committed' as const,
      taskId,
      operationId,
      idempotentReplay: result.idempotentReplay,
      fence: projectFenceState(result.record),
      allowedActions: computeAllowedActions(result.record, canTransition),
    });
  }
  return Object.freeze({
    state: 'rejected' as const,
    taskId,
    operationId: operationId ?? 'rejected',
    code: result.code,
    detail: result.detail,
  });
}

export function createRentalTaskControlFence(input: {
  readonly db: Database;
  readonly auth: Pick<AuthService, 'lockRequestWorkspaceAccess'>;
  readonly clock?: () => Date;
}) {
  const { db, auth } = input;
  const clock = input.clock ?? (() => new Date());
  const check = (signal?: AbortSignal) => {
    if (signal?.aborted) throw denied();
  };

  const readOperator = (requireEntryGate: boolean) => {
    const who = getRequestIdentity();
    if (
      !who?.tenantId ||
      !who.workspaceId ||
      !who.userId ||
      !who.accessSession ||
      who.audience !== 'operator' ||
      who.staffApi ||
      who.isSaasAdmin !== false ||
      !hasRentalBusinessTenantFence()
    ) {
      throw denied();
    }
    if (
      requireEntryGate &&
      !AI_TASK_CENTER_ENTRY_PERMISSIONS.some(code => hasEffectivePermission(who.permissions ?? [], code))
    ) {
      throw denied();
    }
    return {
      who,
      tenantId: who.tenantId,
      workspaceId: who.workspaceId,
      userId: who.userId,
    };
  };

  type OperatorActor = ReturnType<typeof readOperator>;

  async function inspectTaskAuthority(
    tx: Prisma.TransactionClient,
    actor: OperatorActor,
    user: SystemUserRow,
    taskId: string,
  ) {
    const columns = aiPersistenceScopeColumns({
      kind: 'workspace',
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
    });
    const scope = await tx.aiScope.findFirst({
      where: columns,
      select: { id: true, kind: true, scopeKey: true, tenantId: true, workspaceId: true },
    });
    if (
      !scope ||
      scope.kind !== columns.kind ||
      scope.scopeKey !== columns.scopeKey ||
      scope.tenantId !== actor.tenantId ||
      scope.workspaceId !== actor.workspaceId
    ) {
      throw denied();
    }
    const task = await tx.aiTask.findFirst({
      where: {
        id: taskId,
        scopeId: scope.id,
        scopeKind: 'WORKSPACE',
        ownerId: actor.userId,
        ownerKind: 'USER',
        audience: 'OPERATOR',
        contractVersion: AI_TASK_DRAFT_VERSION,
      },
      select: {
        id: true,
        scopeId: true,
        ownerId: true,
        status: true,
        archivedAt: true,
        createdAt: true,
      },
    });
    if (!task || task.id !== taskId || task.ownerId !== actor.userId) {
      throw denied();
    }

    const policies = await tx.aiTaskActionPolicy.findMany({
      where: {
        scopeId: scope.id,
        taskId,
        operation: { in: ['read_metadata', 'transition_task'] },
      },
    });
    const now = clock();
    const hasPolicy = (operation: 'read_metadata' | 'transition_task') => {
      const policy = policies.find(item => item.operation === operation);
      if (!policy) return operation === 'transition_task' ? false : true;
      if (!(policy.expiresAt instanceof Date) || policy.expiresAt <= now) return false;
      if (!Array.isArray(policy.requiredPermissions)) return false;
      return (policy.requiredPermissions as unknown[]).every(
        code => typeof code === 'string' && code.length > 0 && hasEffectivePermission(user.permissions, code),
      );
    };

    const canRead = hasPolicy('read_metadata');
    if (!canRead) throw denied();
    const canEntry = AI_TASK_CENTER_ENTRY_PERMISSIONS.some(code =>
      hasEffectivePermission(user.permissions, code),
    );
    const canTransition =
      canEntry &&
      task.archivedAt === null &&
      hasPolicy('transition_task') &&
      task.status !== 'SUCCEEDED' &&
      task.status !== 'FAILED' &&
      task.status !== 'CANCELLED';

    return {
      scopeId: scope.id,
      task,
      canTransition,
    };
  }

  async function withinTaskScope<T>(
    taskId: string,
    requireEntryGate: boolean,
    signal: AbortSignal | undefined,
    work: (
      tx: Prisma.TransactionClient,
      actor: OperatorActor,
      authority: Awaited<ReturnType<typeof inspectTaskAuthority>>,
    ) => Promise<T>,
  ): Promise<T> {
    check(signal);
    const actor = readOperator(requireEntryGate);
    const identityHash = requestFingerprint(actor.who);

    return db.$transaction(
      async tx => {
        const lease = await auth.lockRequestWorkspaceAccess(tx);
        const verifyPrincipal = async (user: SystemUserRow) => {
          check(signal);
          const latest = readOperator(requireEntryGate);
          if (
            latest.who !== actor.who ||
            requestFingerprint(actor.who) !== identityHash ||
            !user.isActive ||
            user.isSaasAdmin ||
            user.mustChangePassword ||
            user.id !== actor.userId ||
            user.tenantId !== actor.tenantId
          ) {
            throw denied();
          }
          await assertRentalBusinessTenantAccessAfterLock(tx, actor.tenantId);
          return inspectTaskAuthority(tx, actor, user, taskId);
        };

        const initial = await verifyPrincipal(lease.user);
        const result = await work(tx, actor, initial);
        const after = await verifyPrincipal(await lease.revalidate());
        if (after.scopeId !== initial.scopeId || after.task.id !== initial.task.id) {
          throw conflict();
        }
        return result;
      },
      { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 },
    );
  }

  function buildCoordinator(
    tx: Prisma.TransactionClient,
    actor: OperatorActor,
    canTransition: boolean,
  ) {
    const store = createPrismaGuiFenceStore({ db: tx, clock });
    const coordinator = createGuiTakeoverFenceCoordinator({
      store,
      clock,
      authority: {
        async authorizeTaskControl(identity: GuiFenceIdentity, targetTaskId: string, action) {
          if (
            identity.tenantId !== actor.tenantId ||
            identity.subjectId !== actor.userId ||
            identity.workspaceId !== actor.workspaceId ||
            !targetTaskId
          ) {
            return false;
          }
          if (action === 'inspect' || action === 'reconcile') {
            return true;
          }
          return canTransition;
        },
      },
    });
    return { store, coordinator };
  }

  function defaultActiveRecord(
    actor: OperatorActor,
    taskCreatedAt: Date,
    taskStatus: string,
    taskId: string,
  ): GuiTaskFenceRecord {
    return Object.freeze({
      tenantId: actor.tenantId,
      taskId,
      controlState: taskStatus === 'CANCELLED' ? 'cancelled' : 'active',
      controlRevision: 0,
      fencingToken: 1,
      activeOwnerSubjectId: actor.userId,
      lastControlOperationId: null,
      lastControlReason: null,
      lastControlAt: taskCreatedAt.toISOString(),
      lastGuiInspectionAt: null,
      observedBusinessObjects: Object.freeze({}),
      inFlightUnknownKeys: Object.freeze([]),
    });
  }

  return Object.freeze({
    async read(value: AiTaskGuiControlQuery, signal?: AbortSignal): Promise<AiTaskGuiControlObservation> {
      const query = structuredClone(value);
      if (!isAiTaskGuiControlValue('AiTaskGuiControlQuery', query)) throw invalid();
      return withinTaskScope(query.taskId, false, signal, async (tx, actor, authority) => {
        const store = createPrismaGuiFenceStore({ db: tx, clock });
        const stored = await store.get(actor.tenantId, query.taskId);
        const observed = stored !== null && stored.controlRevision > 0;
        const effective =
          (observed ? stored : null) ??
          defaultActiveRecord(actor, authority.task.createdAt, authority.task.status, query.taskId);
        const observation: AiTaskGuiControlObservation = Object.freeze({
          state: observed ? 'observed' : 'default_active',
          fence: projectFenceState(effective),
          allowedActions: computeAllowedActions(effective, authority.canTransition),
          observedAt: clock().toISOString(),
          execution: 'read_only_no_start_no_dispatch',
        });
        if (!isAiTaskGuiControlValue('AiTaskGuiControlObservation', observation)) {
          throw unavailable();
        }
        return observation;
      });
    },

    async operation(
      value: AiTaskGuiControlOperationQuery,
      signal?: AbortSignal,
    ): Promise<AiTaskGuiControlReceipt> {
      const query = structuredClone(value);
      if (!isAiTaskGuiControlValue('AiTaskGuiControlOperationQuery', query)) throw invalid();
      return withinTaskScope(query.taskId, false, signal, async (tx, actor, authority) => {
        const store = createPrismaGuiFenceStore({ db: tx, clock });
        const found = await store.findOperationReceipt(
          actor.tenantId,
          query.taskId,
          query.operationId,
        );
        const receipt: AiTaskGuiControlReceipt = found
          ? projectMutationReceipt(query.taskId, query.operationId, found, authority.canTransition)
          : Object.freeze({
              state: 'not_observed' as const,
              taskId: query.taskId,
              operationId: query.operationId,
            });
        if (!isAiTaskGuiControlValue('AiTaskGuiControlReceipt', receipt)) {
          throw unavailable();
        }
        return receipt;
      });
    },

    async command(
      value: AiTaskGuiControlCommand,
      signal?: AbortSignal,
    ): Promise<AiTaskGuiControlReceipt> {
      const cmd = structuredClone(value);
      if (!isAiTaskGuiControlValue('AiTaskGuiControlCommand', cmd)) throw invalid();
      const requireEntry = cmd.action !== 'inspect_gui';
      return withinTaskScope(cmd.taskId, requireEntry, signal, async (tx, actor, authority) => {
        const { coordinator } = buildCoordinator(tx, actor, authority.canTransition);
        const identity: GuiFenceIdentity = Object.freeze({
          tenantId: actor.tenantId,
          subjectId: actor.userId,
          workspaceId: actor.workspaceId,
        });

        if (cmd.action === 'inspect_gui') {
          const inspected = await coordinator.recordGuiInspection({
            identity,
            taskId: cmd.taskId,
          });
          if (!inspected.ok) throw denied();
          const receipt: AiTaskGuiControlReceipt = Object.freeze({
            state: 'committed' as const,
            taskId: cmd.taskId,
            operationId: null,
            idempotentReplay: false,
            fence: projectFenceState(inspected.record),
            allowedActions: computeAllowedActions(inspected.record, authority.canTransition),
          });
          if (!isAiTaskGuiControlValue('AiTaskGuiControlReceipt', receipt)) throw unavailable();
          return receipt;
        }

        if (cmd.action === 'resume') {
          const resumed = await coordinator.resumeAfterControl({
            identity,
            taskId: cmd.taskId,
            operationId: cmd.operationId,
            expectedControlRevision: cmd.expectedControlRevision,
            acknowledgedBusinessObjects: cmd.acknowledgedBusinessObjects,
            remainingUnknownKeys: cmd.remainingUnknownKeys,
          });
          if (!resumed.ok && resumed.code === 'AI_ACCESS_DENIED') throw denied();
          const receipt = projectMutationReceipt(
            cmd.taskId,
            cmd.operationId,
            resumed,
            authority.canTransition,
          );
          if (!isAiTaskGuiControlValue('AiTaskGuiControlReceipt', receipt)) throw unavailable();
          return receipt;
        }

        const applied = await coordinator.applyControlAction({
          identity,
          taskId: cmd.taskId,
          operationId: cmd.operationId,
          expectedControlRevision: cmd.expectedControlRevision,
          action: cmd.action,
          reason: cmd.reason,
          inFlightUnknownKeys: cmd.inFlightUnknownKeys,
        });
        if (!applied.ok && applied.code === 'AI_ACCESS_DENIED') throw denied();
        const receipt = projectMutationReceipt(
          cmd.taskId,
          cmd.operationId,
          applied,
          authority.canTransition,
        );
        if (!isAiTaskGuiControlValue('AiTaskGuiControlReceipt', receipt)) throw unavailable();
        return receipt;
      });
    },
  });
}

export type RentalTaskControlFence = ReturnType<typeof createRentalTaskControlFence>;
