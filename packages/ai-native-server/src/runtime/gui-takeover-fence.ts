/** Server-side execution fence for GUI inspection, human takeover, pause, cancel,
 * business-object mutation invalidation, and explicit re-authorized resume (AGW-06.4).
 *
 * Core security & reliability invariants:
 * - Viewing a business page in GUI (`inspect_gui`) NEVER auto-cancels or fences an active task.
 * - `human_takeover`, `pause`, and `cancel` advance the CAS fencing token and immediately
 *   refuse ALL new step dispatches while keeping in-flight `unknown` operations reconcilable
 *   via their original idempotency keys.
 * - Any human edit to an underlying business object bumps its observed revision/fingerprint,
 *   marking pre-mutation plans/approvals stale (`AI_STALE_DUE_TO_GUI_MUTATION`) so commit is refused.
 * - `cancelled` is terminal and cannot resume; resuming after takeover/pause requires fresh
 *   live authorization, CAS revision match, and zero blocking unresolved `unknown` steps. */

export type GuiTaskControlState = 'active' | 'paused' | 'taken_over_by_human' | 'cancelled';

export interface GuiBusinessObjectFingerprint {
  readonly coreId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly revision: number;
  readonly stateHash: string;
  readonly updatedAt: string;
  readonly updatedBySubjectId: string;
}

export interface GuiTaskFenceRecord {
  readonly tenantId: string;
  readonly taskId: string;
  readonly controlState: GuiTaskControlState;
  readonly controlRevision: number;
  readonly fencingToken: number;
  readonly activeOwnerSubjectId: string;
  readonly lastControlOperationId: string | null;
  readonly lastControlReason: string | null;
  readonly lastControlAt: string;
  readonly lastGuiInspectionAt: string | null;
  readonly observedBusinessObjects: Readonly<Record<string, GuiBusinessObjectFingerprint>>;
  readonly inFlightUnknownKeys: readonly string[];
}

export interface GuiFenceIdentity {
  readonly tenantId: string;
  readonly subjectId: string;
  readonly workspaceId: string | null;
}

export interface GuiFenceAuthorityPort {
  authorizeTaskControl(identity: GuiFenceIdentity, taskId: string, action: 'inspect' | 'control' | 'resume' | 'reconcile'): Promise<boolean>;
}

export interface GuiFenceStorePort {
  get(tenantId: string, taskId: string): Promise<GuiTaskFenceRecord | null>;
  saveCas(
    tenantId: string,
    taskId: string,
    expectedRevision: number | null,
    next: GuiTaskFenceRecord,
  ): Promise<{ saved: true; record: GuiTaskFenceRecord } | { saved: false; conflict: true }>;
  findOperationReceipt(tenantId: string, taskId: string, operationId: string): Promise<GuiFenceMutationResult | null>;
  saveOperationReceipt(
    tenantId: string,
    taskId: string,
    operationId: string,
    receipt: GuiFenceMutationResult,
    fallbackRecord?: GuiTaskFenceRecord,
  ): Promise<void>;
}

export type GuiFenceMutationResult =
  | { readonly ok: true; readonly record: GuiTaskFenceRecord; readonly idempotentReplay: boolean }
  | {
      readonly ok: false;
      readonly code:
        | 'AI_ACCESS_DENIED'
        | 'AI_REVISION_CONFLICT'
        | 'AI_TASK_CANCELLED_TERMINAL'
        | 'AI_UNRESOLVED_UNKNOWN_BLOCKS_RESUME'
        | 'AI_BUSINESS_OBJECT_STALE_ON_RESUME';
      readonly detail: string;
    };

export type GuiDispatchFenceDecision =
  | { readonly allowed: true; readonly fencingToken: number; readonly controlRevision: number }
  | {
      readonly allowed: false;
      readonly code: 'AI_GUI_TAKEOVER_FENCED' | 'AI_TASK_PAUSED' | 'AI_TASK_CANCELLED' | 'AI_FENCING_TOKEN_STALE';
      readonly inFlightReconcileAllowed: true;
      readonly detail: string;
    };

export type GuiEvidenceFreshnessDecision =
  | { readonly fresh: true }
  | {
      readonly fresh: false;
      readonly code: 'AI_STALE_DUE_TO_GUI_MUTATION';
      readonly requiresReReview: true;
      readonly mutatedKeys: readonly string[];
      readonly detail: string;
    };

function businessObjectKey(coreId: string, resourceType: string, resourceId: string): string {
  return `${coreId}:${resourceType}:${resourceId}`;
}

export interface GuiTakeoverFenceCoordinator {
  /** Records a read-only GUI visit. NEVER cancels, pauses, or fences the running task. */
  recordGuiInspection(input: {
    readonly identity: GuiFenceIdentity;
    readonly taskId: string;
  }): Promise<{ readonly ok: true; readonly record: GuiTaskFenceRecord } | { readonly ok: false; readonly code: 'AI_ACCESS_DENIED' }>;

  /** Executes human_takeover / pause / cancel under CAS + idempotency. Blocks new dispatches
   * while preserving in-flight unknown reconciliation. */
  applyControlAction(input: {
    readonly identity: GuiFenceIdentity;
    readonly taskId: string;
    readonly operationId: string;
    readonly expectedControlRevision: number | null;
    readonly action: 'human_takeover' | 'pause' | 'cancel';
    readonly reason: string;
    /** Compatibility hints may add blockers. They cannot authorize a lookup or a resume. */
    readonly inFlightUnknownKeys?: readonly string[];
  }): Promise<GuiFenceMutationResult>;

  /** Records a human business edit made in GUI so any stale pre-edit approval/evidence is refused. */
  recordGuiBusinessMutation(input: {
    readonly identity: GuiFenceIdentity;
    readonly taskId: string;
    readonly object: GuiBusinessObjectFingerprint;
  }): Promise<{ readonly ok: true; readonly record: GuiTaskFenceRecord } | { readonly ok: false; readonly code: 'AI_ACCESS_DENIED' | 'AI_REVISION_CONFLICT' }>;

  /** Explicitly resumes a paused or human-taken-over task after live re-auth and current
   * business-object freshness verification. Terminal cancelled tasks can NEVER resume. */
  resumeAfterControl(input: {
    readonly identity: GuiFenceIdentity;
    readonly taskId: string;
    readonly operationId: string;
    readonly expectedControlRevision: number;
    readonly acknowledgedBusinessObjects: readonly Pick<GuiBusinessObjectFingerprint, 'coreId' | 'resourceType' | 'resourceId' | 'revision' | 'stateHash'>[];
    /** @deprecated Only a fresh server-side read can establish that nothing is pending. */
    readonly remainingUnknownKeys?: readonly string[];
  }): Promise<GuiFenceMutationResult>;

  /** Dispatch-time hard fence checked before starting any new Runner step. */
  assertDispatchAllowed(input: {
    readonly tenantId: string;
    readonly taskId: string;
    readonly expectedFencingToken: number;
  }): Promise<GuiDispatchFenceDecision>;

  /** Reconcile-time check: even after takeover/pause/cancel, reconciling an existing
   * in-flight unknown operation via its original idempotency key stays permitted (with live auth). */
  canReconcileInFlightOperation(input: {
    readonly identity: GuiFenceIdentity;
    readonly taskId: string;
    readonly originalIdempotencyKey: string;
  }): Promise<boolean>;

  /** Commit-time freshness check: refuses execution when a human modified any bound
   * business object in GUI after the proposal/plan evidence snapshot was captured. */
  assertEvidenceFreshForCommit(input: {
    readonly tenantId: string;
    readonly taskId: string;
    readonly evidenceSnapshots: readonly Pick<GuiBusinessObjectFingerprint, 'coreId' | 'resourceType' | 'resourceId' | 'revision' | 'stateHash'>[];
  }): Promise<GuiEvidenceFreshnessDecision>;
}

export function createGuiTakeoverFenceCoordinator(deps: {
  readonly authority: GuiFenceAuthorityPort;
  readonly store: GuiFenceStorePort;
  /** Installed by a host using the original Task transaction, after authority,
   * receipt replay and revision checks. It supersedes compatibility input. */
  readonly readOriginalInFlightKeys?: (identity: GuiFenceIdentity, taskId: string) => Promise<readonly string[]>;
  /** Domain authority verifies frozen business material in the same Task
   * transaction. An unavailable source throws; only observed staleness is a rejection. */
  readonly checkOriginalResumeBasis?: (identity: GuiFenceIdentity, taskId: string) => Promise<'current' | 'stale'>;
  readonly clock?: () => Date;
}): GuiTakeoverFenceCoordinator {
  const nowIso = () => (deps.clock?.() ?? new Date()).toISOString();

  function defaultRecord(identity: GuiFenceIdentity, taskId: string): GuiTaskFenceRecord {
    return {
      tenantId: identity.tenantId,
      taskId,
      controlState: 'active',
      controlRevision: 1,
      fencingToken: 1,
      activeOwnerSubjectId: identity.subjectId,
      lastControlOperationId: null,
      lastControlReason: null,
      lastControlAt: nowIso(),
      lastGuiInspectionAt: null,
      observedBusinessObjects: {},
      inFlightUnknownKeys: [],
    };
  }

  function uninitializedBaselineRecord(identity: GuiFenceIdentity, taskId: string): GuiTaskFenceRecord {
    return {
      ...defaultRecord(identity, taskId),
      controlRevision: 0,
    };
  }

  async function rejectAndPersist(
    identity: GuiFenceIdentity,
    taskId: string,
    operationId: string,
    current: GuiTaskFenceRecord | null,
    rejection: Extract<GuiFenceMutationResult, { readonly ok: false }>,
  ): Promise<GuiFenceMutationResult> {
    if (rejection.code !== 'AI_ACCESS_DENIED') {
      await deps.store.saveOperationReceipt(
        identity.tenantId,
        taskId,
        operationId,
        rejection,
        current ?? uninitializedBaselineRecord(identity, taskId),
      );
    }
    return rejection;
  }

  return {
    async recordGuiInspection({ identity, taskId }) {
      const allowed = await deps.authority.authorizeTaskControl(identity, taskId, 'inspect');
      if (!allowed) return { ok: false, code: 'AI_ACCESS_DENIED' };
      const rawCurrent = await deps.store.get(identity.tenantId, taskId);
      const existing = rawCurrent ?? defaultRecord(identity, taskId);
      // Viewing GUI is strictly non-destructive: controlState and fencingToken NEVER change.
      const next: GuiTaskFenceRecord = {
        ...existing,
        controlRevision: rawCurrent && rawCurrent.controlRevision === 0 ? 1 : existing.controlRevision,
        lastGuiInspectionAt: nowIso(),
      };
      const saved = await deps.store.saveCas(
        identity.tenantId,
        taskId,
        rawCurrent ? rawCurrent.controlRevision : null,
        next,
      );
      if (saved.saved) return { ok: true, record: saved.record };
      // A concurrent takeover wins over the read-only visit. Never return the unsaved state.
      const latest = await deps.store.get(identity.tenantId, taskId);
      if (!latest || !await deps.authority.authorizeTaskControl(identity, taskId, 'inspect')) {
        return { ok: false, code: 'AI_ACCESS_DENIED' };
      }
      return { ok: true, record: latest };
    },

    async applyControlAction({ identity, taskId, operationId, expectedControlRevision, action, reason, inFlightUnknownKeys }) {
      const allowed = await deps.authority.authorizeTaskControl(identity, taskId, 'control');
      if (!allowed) {
        return { ok: false, code: 'AI_ACCESS_DENIED', detail: '当前成员无权接管、暂停或取消该任务' };
      }
      const existingReceipt = await deps.store.findOperationReceipt(identity.tenantId, taskId, operationId);
      if (existingReceipt) {
        return existingReceipt.ok ? { ...existingReceipt, idempotentReplay: true } : existingReceipt;
      }

      const current = await deps.store.get(identity.tenantId, taskId);
      const hasCommittedFence = current !== null && current.controlRevision > 0;
      if (hasCommittedFence && expectedControlRevision !== null && current.controlRevision !== expectedControlRevision) {
        return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_REVISION_CONFLICT',
          detail: '任务控制修订已变化，请刷新后重试',
        });
      }
      if (!hasCommittedFence && expectedControlRevision !== null && expectedControlRevision !== 0) {
        return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_REVISION_CONFLICT',
          detail: '任务控制基线不存在，请重新核对修订',
        });
      }

      const base = current ?? defaultRecord(identity, taskId);
      if (base.controlState === 'cancelled' && action !== 'cancel') {
        return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_TASK_CANCELLED_TERMINAL',
          detail: '已取消的任务为终态，无法改为暂停或人工接管',
        });
      }

      const nextState: GuiTaskControlState =
        action === 'human_takeover' ? 'taken_over_by_human' : action === 'pause' ? 'paused' : 'cancelled';
      const currentUnknown = deps.readOriginalInFlightKeys
        ? await deps.readOriginalInFlightKeys(identity, taskId)
        : Array.from(new Set([...base.inFlightUnknownKeys, ...(inFlightUnknownKeys ?? [])]));
      const nextRecord: GuiTaskFenceRecord = {
        ...base,
        controlState: nextState,
        controlRevision: hasCommittedFence ? base.controlRevision + 1 : 1,
        fencingToken: base.fencingToken + 1,
        activeOwnerSubjectId: identity.subjectId,
        lastControlOperationId: operationId,
        lastControlReason: reason.trim() || action,
        lastControlAt: nowIso(),
        inFlightUnknownKeys: currentUnknown,
      };

      const saved = await deps.store.saveCas(identity.tenantId, taskId, current ? current.controlRevision : null, nextRecord);
      if (!saved.saved) {
        const latest = await deps.store.get(identity.tenantId, taskId);
        return rejectAndPersist(identity, taskId, operationId, latest ?? current, {
          ok: false,
          code: 'AI_REVISION_CONFLICT',
          detail: '并发更新冲突，请重新读取任务状态',
        });
      }
      const receipt: GuiFenceMutationResult = { ok: true, record: saved.record, idempotentReplay: false };
      await deps.store.saveOperationReceipt(identity.tenantId, taskId, operationId, receipt);
      return receipt;
    },

    async recordGuiBusinessMutation({ identity, taskId, object }) {
      const allowed = await deps.authority.authorizeTaskControl(identity, taskId, 'control');
      if (!allowed) return { ok: false, code: 'AI_ACCESS_DENIED' };
      const current = await deps.store.get(identity.tenantId, taskId);
      const base = current ?? defaultRecord(identity, taskId);
      const key = businessObjectKey(object.coreId, object.resourceType, object.resourceId);
      const nextRecord: GuiTaskFenceRecord = {
        ...base,
        controlRevision: current ? base.controlRevision + 1 : 1,
        observedBusinessObjects: {
          ...base.observedBusinessObjects,
          [key]: object,
        },
      };
      const saved = await deps.store.saveCas(identity.tenantId, taskId, current ? current.controlRevision : null, nextRecord);
      if (!saved.saved) return { ok: false, code: 'AI_REVISION_CONFLICT' };
      return { ok: true, record: saved.record };
    },

    async resumeAfterControl({
      identity,
      taskId,
      operationId,
      expectedControlRevision,
      acknowledgedBusinessObjects,
    }) {
      const allowed = await deps.authority.authorizeTaskControl(identity, taskId, 'resume');
      if (!allowed) {
        return { ok: false, code: 'AI_ACCESS_DENIED', detail: '当前成员无权恢复该任务执行' };
      }
      const existingReceipt = await deps.store.findOperationReceipt(identity.tenantId, taskId, operationId);
      if (existingReceipt) {
        return existingReceipt.ok ? { ...existingReceipt, idempotentReplay: true } : existingReceipt;
      }

      const current = await deps.store.get(identity.tenantId, taskId);
      if (!current || current.controlRevision === 0 || current.controlRevision !== expectedControlRevision) {
        return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_REVISION_CONFLICT',
          detail: '任务控制修订已变化，禁止基于旧状态续接',
        });
      }
      if (current.controlState === 'cancelled') {
        return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_TASK_CANCELLED_TERMINAL',
          detail: '已取消任务不可恢复，请创建新目标',
        });
      }
      if (current.controlState !== 'paused' && current.controlState !== 'taken_over_by_human') {
        return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_REVISION_CONFLICT',
          detail: '只有已暂停或已接管的任务可以续接',
        });
      }
      const unresolved = await deps.readOriginalInFlightKeys?.(identity, taskId);
      if (!unresolved || unresolved.length > 0) {
        return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_UNRESOLVED_UNKNOWN_BLOCKS_RESUME',
          detail: '仍有未核清的在途 unknown 操作，必须先完成原收据对账后才可续接',
        });
      }

      // Every GUI-mutated business object must be re-acknowledged at its latest revision & stateHash
      const ackMap = new Map(
        acknowledgedBusinessObjects.map(obj => [businessObjectKey(obj.coreId, obj.resourceType, obj.resourceId), obj]),
      );
      for (const [key, latest] of Object.entries(current.observedBusinessObjects)) {
        const ack = ackMap.get(key);
        if (!ack || ack.revision !== latest.revision || ack.stateHash !== latest.stateHash) {
          return rejectAndPersist(identity, taskId, operationId, current, {
            ok: false,
            code: 'AI_BUSINESS_OBJECT_STALE_ON_RESUME',
            detail: `业务对象 ${key} 已被人工修改至修订 ${latest.revision}，须重读并重新确认依据后方可续接`,
          });
        }
      }

      if (deps.checkOriginalResumeBasis) {
        const basis = await deps.checkOriginalResumeBasis(identity, taskId);
        if (basis === 'stale') return rejectAndPersist(identity, taskId, operationId, current, {
          ok: false,
          code: 'AI_BUSINESS_OBJECT_STALE_ON_RESUME',
          detail: '原业务依据已失效，请重新核对业务资料后再续接',
        });
        if (basis !== 'current') throw new Error('Original resume basis unavailable');
      }

      const nextRecord: GuiTaskFenceRecord = {
        ...current,
        controlState: 'active',
        controlRevision: current.controlRevision + 1,
        fencingToken: current.fencingToken + 1,
        activeOwnerSubjectId: identity.subjectId,
        lastControlOperationId: operationId,
        lastControlReason: 'explicit_resume',
        lastControlAt: nowIso(),
        inFlightUnknownKeys: [],
      };
      const saved = await deps.store.saveCas(identity.tenantId, taskId, current.controlRevision, nextRecord);
      if (!saved.saved) {
        const latest = await deps.store.get(identity.tenantId, taskId);
        return rejectAndPersist(identity, taskId, operationId, latest ?? current, {
          ok: false,
          code: 'AI_REVISION_CONFLICT',
          detail: '续接提交发生并发冲突',
        });
      }
      const receipt: GuiFenceMutationResult = { ok: true, record: saved.record, idempotentReplay: false };
      await deps.store.saveOperationReceipt(identity.tenantId, taskId, operationId, receipt);
      return receipt;
    },

    async assertDispatchAllowed({ tenantId, taskId, expectedFencingToken }) {
      const current = await deps.store.get(tenantId, taskId);
      if (!current || (current.controlRevision === 0 && current.controlState === 'active')) {
        return { allowed: true, fencingToken: expectedFencingToken, controlRevision: 0 };
      }
      if (current.controlState === 'taken_over_by_human') {
        return {
          allowed: false,
          code: 'AI_GUI_TAKEOVER_FENCED',
          inFlightReconcileAllowed: true,
          detail: '任务已由人工在 GUI 接管，禁止新步骤派发；已在途操作可继续按原键核对',
        };
      }
      if (current.controlState === 'paused') {
        return {
          allowed: false,
          code: 'AI_TASK_PAUSED',
          inFlightReconcileAllowed: true,
          detail: '任务已暂停，禁止新步骤派发；已在途操作可继续按原键核对',
        };
      }
      if (current.controlState === 'cancelled') {
        return {
          allowed: false,
          code: 'AI_TASK_CANCELLED',
          inFlightReconcileAllowed: true,
          detail: '任务已取消，禁止新步骤派发；已在途操作可继续按原键核对',
        };
      }
      if (current.fencingToken !== expectedFencingToken) {
        return {
          allowed: false,
          code: 'AI_FENCING_TOKEN_STALE',
          inFlightReconcileAllowed: true,
          detail: `派发围栏令牌已过期（期望 ${current.fencingToken}，收到 ${expectedFencingToken}）`,
        };
      }
      return {
        allowed: true,
        fencingToken: current.fencingToken,
        controlRevision: current.controlRevision,
      };
    },

    async canReconcileInFlightOperation({ identity, taskId, originalIdempotencyKey }) {
      if (!deps.readOriginalInFlightKeys || !originalIdempotencyKey.trim()) return false;
      const allowed = await deps.authority.authorizeTaskControl(identity, taskId, 'reconcile');
      if (!allowed) return false;
      const current = await deps.store.get(identity.tenantId, taskId);
      if (current && (current.tenantId !== identity.tenantId || current.taskId !== taskId
        || current.activeOwnerSubjectId !== identity.subjectId)) return false;
      // The fence may be absent before takeover or stale after settlement. Only the
      // original operation ledger can establish the live key for this exact task.
      const keys = await deps.readOriginalInFlightKeys(identity, taskId);
      return keys.includes(originalIdempotencyKey);
    },

    async assertEvidenceFreshForCommit({ tenantId, taskId, evidenceSnapshots }) {
      const current = await deps.store.get(tenantId, taskId);
      if (!current) return { fresh: true };
      const mutatedKeys: string[] = [];
      for (const snap of evidenceSnapshots) {
        const key = businessObjectKey(snap.coreId, snap.resourceType, snap.resourceId);
        const latest = current.observedBusinessObjects[key];
        if (latest && (latest.revision !== snap.revision || latest.stateHash !== snap.stateHash)) {
          mutatedKeys.push(key);
        }
      }
      if (mutatedKeys.length > 0) {
        return {
          fresh: false,
          code: 'AI_STALE_DUE_TO_GUI_MUTATION',
          requiresReReview: true,
          mutatedKeys,
          detail: `检测到人工已在业务页面修改对象（${mutatedKeys.join(', ')}），旧批准与计划依据已失效，禁止执行提交`,
        };
      }
      return { fresh: true };
    },
  };
}

export {
  createPrismaGuiFenceStore,
  type PrismaGuiFenceDatabase,
} from './prisma-gui-takeover-fence.store';
