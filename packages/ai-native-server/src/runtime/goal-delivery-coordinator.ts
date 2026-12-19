/** AGW-05.2 获权事实澄清门禁、AGW-05.4 审批派发与部分失败恢复协调器、AGW-05.5 三轴交付核验引擎。
 * 负责：避免重复询问已有事实、支持无写权时的纯只读直答、按原审批/围栏/唯一幂等键派发 Core 动作并保留部分成功收据、
 * 以及严格按「目标结果 × 业务完成 × 财务与任务账结清」三轴生成逐项有来源的交付核验结论。
 * 不负责：绕过 Core 权威、伪造收据/账单、将创建待办冒充业务终态，或对 unknown 换键重做。 */
import {
  CapabilityChannelError,
  computeCanonicalPayloadHash,
  type CapabilityApprovalProof,
  type CapabilityCheckpointEvidence,
  type CommitPathExecutionResult,
  type RuntimeCapabilityRef,
} from './capability-execution-channel';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import type { GuiBusinessObjectFingerprint, GuiTakeoverFenceCoordinator } from './gui-takeover-fence';

// ---------------------------------------------------------------------------
// AGW-05.2：获权事实读取与必要澄清门禁
// ---------------------------------------------------------------------------

export type ObservedAuthorizedFact = Readonly<{
  factKey: string;
  sourceRef: string;
  observedAt: string;
  expiresAt?: string;
  valueSummary: string;
}>;

export type RequiredGoalFactSlot = Readonly<{
  factKey: string;
  label: string;
  critical: boolean;
  clarificationPrompt: string;
}>;

export type FactClarificationEvaluation =
  | Readonly<{
      decision: 'clarify_required';
      knownFactRefs: readonly string[];
      missingCriticalFacts: readonly RequiredGoalFactSlot[];
      clarificationQuestions: readonly Readonly<{ factKey: string; prompt: string }>[];
    }>
  | Readonly<{
      decision: 'direct_read_answer';
      knownFactRefs: readonly string[];
      missingOptionalFacts: readonly RequiredGoalFactSlot[];
      writePermissionRequired: false;
    }>
  | Readonly<{
      decision: 'ready_for_plan';
      knownFactRefs: readonly string[];
      missingOptionalFacts: readonly RequiredGoalFactSlot[];
      writePermissionRequired: boolean;
    }>
  | Readonly<{
      decision: 'denied_no_read_access';
      knownFactRefs: readonly string[];
      reason: 'read_permission_missing';
    }>;

/** 评估当前目标的事实完整度与澄清需求（AGW-05.2）：
 * 1. 已观察且未过期的获权事实绝不重复向用户提问；
 * 2. 关键缺项优先阻断进入计划/执行，输出定向澄清问题；
 * 3. 纯读取类查询即使当前成员无业务写权，只要具备获准读权即可直接回答。 */
export function evaluateFactClarificationGate(input: {
  intentMode: 'read_only_query' | 'action_goal';
  canExecuteRead: boolean;
  canExecuteWrite: boolean;
  knownFacts: readonly ObservedAuthorizedFact[];
  requiredSlots: readonly RequiredGoalFactSlot[];
  now?: Date;
}): FactClarificationEvaluation {
  const nowMs = (input.now ?? new Date()).getTime();
  if (!input.canExecuteRead) {
    return Object.freeze({
      decision: 'denied_no_read_access' as const,
      knownFactRefs: Object.freeze([]),
      reason: 'read_permission_missing' as const,
    });
  }

  const validFacts = new Map<string, ObservedAuthorizedFact>();
  for (const fact of input.knownFacts) {
    if (!fact.factKey.trim() || !fact.sourceRef.trim()) continue;
    if (fact.expiresAt !== undefined) {
      const exp = Date.parse(fact.expiresAt);
      if (!Number.isFinite(exp) || exp <= nowMs) continue;
    }
    validFacts.set(fact.factKey, fact);
  }

  const knownFactRefs = Object.freeze([...new Set([...validFacts.values()].map(f => f.sourceRef))]);
  const missingCritical: RequiredGoalFactSlot[] = [];
  const missingOptional: RequiredGoalFactSlot[] = [];

  for (const slot of input.requiredSlots) {
    if (validFacts.has(slot.factKey)) continue;
    if (slot.critical) missingCritical.push(slot);
    else missingOptional.push(slot);
  }

  if (missingCritical.length > 0) {
    return Object.freeze({
      decision: 'clarify_required' as const,
      knownFactRefs,
      missingCriticalFacts: Object.freeze(missingCritical),
      clarificationQuestions: Object.freeze(
        missingCritical.map(slot => Object.freeze({ factKey: slot.factKey, prompt: slot.clarificationPrompt })),
      ),
    });
  }

  if (input.intentMode === 'read_only_query') {
    return Object.freeze({
      decision: 'direct_read_answer' as const,
      knownFactRefs,
      missingOptionalFacts: Object.freeze(missingOptional),
      writePermissionRequired: false as const,
    });
  }

  return Object.freeze({
    decision: 'ready_for_plan' as const,
    knownFactRefs,
    missingOptionalFacts: Object.freeze(missingOptional),
    writePermissionRequired: true,
  });
}

// ---------------------------------------------------------------------------
// AGW-05.4：按原批准与围栏派发 Core 动作及部分失败恢复
// ---------------------------------------------------------------------------

export type ApprovedCommitStep<Input> = Readonly<{
  stepId: string;
  capability: RuntimeCapabilityRef;
  input: Input;
  idempotencyKey: string;
  expectedRevision?: number;
  satisfiedCheckpoints: readonly CapabilityCheckpointEvidence[];
  approvalProof?: CapabilityApprovalProof;
  evidenceSnapshots?: readonly Pick<GuiBusinessObjectFingerprint, 'coreId' | 'resourceType' | 'resourceId' | 'revision' | 'stateHash'>[];
}>;

export type DispatchedStepRecord<Output> =
  | Readonly<{
      stepId: string;
      idempotencyKey: string;
      status: 'committed';
      reconcileRead: RuntimeCapabilityRef;
      output: Output;
      reusedExistingReceipt: boolean;
    }>
  | Readonly<{
      stepId: string;
      idempotencyKey: string;
      status: 'AI_RESULT_UNKNOWN';
      reconcileRead: RuntimeCapabilityRef;
      reason: string;
    }>
  | Readonly<{
      stepId: string;
      idempotencyKey: string;
      status: 'rejected';
      code: string;
      reason: string;
    }>
  | Readonly<{
      stepId: string;
      idempotencyKey: string;
      status: 'skipped_after_partial_failure';
      reason: string;
    }>;

export type BatchCommitDispatchReport<Output> = Readonly<{
  taskId: string;
  fencingToken: number;
  outcome: 'all_committed' | 'partial_with_unknown' | 'partial_with_failure' | 'halted_by_fence' | 'rejected';
  steps: readonly DispatchedStepRecord<Output>[];
  committedReceipts: readonly Readonly<{ stepId: string; idempotencyKey: string; output: Output }>[];
  unknownKeysRequiringReconcile: readonly Readonly<{ stepId: string; idempotencyKey: string; reconcileRead: RuntimeCapabilityRef }>[];
}>;

export interface CommitChannelAdapter {
  executeCommitPath<Input, Output>(
    request: Readonly<{
      capability: RuntimeCapabilityRef;
      input: Input;
      idempotencyKey: string;
      expectedRevision?: number;
      satisfiedCheckpoints: readonly CapabilityCheckpointEvidence[];
      approvalProof?: CapabilityApprovalProof;
      signal?: AbortSignal;
    }>,
    executor: (tx: object, args: Readonly<{
      input: Input;
      idempotencyKey: string;
      expectedRevision?: number;
      projectionPolicy: string;
      signal?: AbortSignal;
    }>) => Promise<Output>,
  ): Promise<CommitPathExecutionResult<Output>>;
}

/** Lookup of an existing Core operation, never a new execution record. The
 * producer binds the original Run/Step and payload as well as the scoped key. */
export type OriginalCommitOperationReference = Readonly<{
  tenantId: string;
  taskId: string;
  runId: string;
  stepId: string;
  capability: RuntimeCapabilityRef;
  idempotencyKey: string;
  payloadHash: string;
  expectedRevision?: number;
}>;

export type OriginalCommitOperationObservation<Output> = Readonly<{
  reference: OriginalCommitOperationReference;
  reconcileRead: RuntimeCapabilityRef;
}> & (
  | Readonly<{ status: 'dispatchable' }>
  | Readonly<{ status: 'committed'; reconcileRead: RuntimeCapabilityRef; output: Output }>
  | Readonly<{ status: 'AI_RESULT_UNKNOWN'; reconcileRead: RuntimeCapabilityRef; reason: string }>
);

/** An adapter to the original operation/receipt authority, not a store owned by
 * this coordinator. Missing rows, expired leases and timeouts cannot establish
 * dispatchable. The original Core still commits its idempotent operation and
 * receipt atomically; assertDispatchableIn must use that same transaction. */
export interface OriginalCommitOperationSource<Output> {
  read(reference: OriginalCommitOperationReference, signal?: AbortSignal): Promise<OriginalCommitOperationObservation<Output>>;
  assertCurrent(reference: OriginalCommitOperationReference, observation: OriginalCommitOperationObservation<Output>, signal?: AbortSignal): Promise<void>;
  assertDispatchableIn(tx: object, reference: OriginalCommitOperationReference,
    observation: OriginalCommitOperationObservation<Output>, signal?: AbortSignal): Promise<void>;
}

/** 创建受围栏与幂等收据保护的 Core 动作派发器（AGW-05.4）：
 * - 同一原幂等键已成功提交直接返回原收据，不重复执行；
 * - 同一原幂等键处于 AI_RESULT_UNKNOWN 时严禁换键重做或盲目重发，强制先走原键 reconcile；
 * - 每一步派发前均核对服务端接管围栏与审批/复权通道；
 * - 遇部分失败或超时立即止损并保留已完成收据。 */
export function createApprovedCommitDispatcher<Output = unknown>(ports: {
  channel: CommitChannelAdapter;
  fence: GuiTakeoverFenceCoordinator;
  originalOperations: OriginalCommitOperationSource<Output>;
}) {
  if (typeof ports.originalOperations?.read !== 'function'
    || typeof ports.originalOperations.assertCurrent !== 'function'
    || typeof ports.originalOperations.assertDispatchableIn !== 'function')
    throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '原操作及收据权威未接入，不能派发或以内存状态恢复');

  const readOriginal = async (reference: OriginalCommitOperationReference, signal?: AbortSignal) => {
    reference = structuredClone(reference);
    if (!reference || [reference.tenantId, reference.taskId, reference.runId, reference.stepId,
      reference.idempotencyKey, reference.capability?.id, reference.capability?.version]
      .some(value => typeof value !== 'string' || !value.trim() || value.length > 191)
      || !/^[a-f0-9]{64}$/u.test(reference.payloadHash))
      throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '原操作定位不完整');
    const observation = structuredClone(await ports.originalOperations.read(structuredClone(reference), signal));
    if (!observation || requestFingerprint(observation.reference) !== requestFingerprint(reference)
      || !['dispatchable', 'committed', 'AI_RESULT_UNKNOWN'].includes(observation.status)
      || [observation.reconcileRead?.id, observation.reconcileRead?.version]
        .some(value => typeof value !== 'string' || !value.trim() || value.length > 191))
      throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '原操作定位或收据不匹配');
    await ports.originalOperations.assertCurrent(structuredClone(reference), structuredClone(observation), signal);
    if (signal?.aborted) throw new CapabilityChannelError('AI_ACCESS_DENIED', '读取原操作已中止');
    return observation;
  };

  return Object.freeze({
    // Reconciliation changes only the original authority. There is no local
    // setter that can turn an unknown operation into permission to redispatch.
    getKeyState: readOriginal,

    async dispatchSteps<Input>(params: {
      tenantId: string;
      taskId: string;
      runId: string;
      expectedFencingToken: number;
      steps: readonly ApprovedCommitStep<Input>[];
      signal?: AbortSignal;
      executor: (
        tx: object,
        step: ApprovedCommitStep<Input>,
        args: Readonly<{
          input: Input;
          idempotencyKey: string;
          expectedRevision?: number;
          projectionPolicy: string;
          signal?: AbortSignal;
        }>,
      ) => Promise<Output>;
    }): Promise<BatchCommitDispatchReport<Output>> {
      params = { ...params, steps: structuredClone(params.steps) };
      if (!params.steps.length || params.steps.length > 1000 || typeof params.executor !== 'function'
        || new Set(params.steps.map(step => step.stepId)).size !== params.steps.length
        || new Set(params.steps.map(step => step.idempotencyKey)).size !== params.steps.length)
        throw new CapabilityChannelError('AI_IDEMPOTENCY_REQUIRED', '派发必须使用非空有界步骤及各自唯一的原操作键');
      const records: DispatchedStepRecord<Output>[] = [];
      const committedReceipts: { stepId: string; idempotencyKey: string; output: Output }[] = [];
      const unknownKeys: { stepId: string; idempotencyKey: string; reconcileRead: RuntimeCapabilityRef }[] = [];

      let haltedReason: string | null = null;
      let haltedByFence = false;
      let hadUnknown = false;
      let hadFailure = false;

      for (const step of params.steps) {
        if (haltedReason !== null) {
          records.push(Object.freeze({
            stepId: step.stepId,
            idempotencyKey: step.idempotencyKey,
            status: 'skipped_after_partial_failure' as const,
            reason: haltedReason,
          }));
          continue;
        }

        // 1. 核对服务端接管/暂停/取消围栏（含 fencingToken CAS）
        const fenceCheck = await ports.fence.assertDispatchAllowed({
          tenantId: params.tenantId,
          taskId: params.taskId,
          expectedFencingToken: params.expectedFencingToken,
        });
        if (!fenceCheck.allowed) {
          haltedByFence = true;
          haltedReason = `fence_blocked:${fenceCheck.code}`;
          records.push(Object.freeze({
            stepId: step.stepId,
            idempotencyKey: step.idempotencyKey,
            status: 'rejected' as const,
            code: fenceCheck.code,
            reason: fenceCheck.detail,
          }));
          continue;
        }

        // 1b. 核对 GUI 人工修改导致的业务对象新鲜度（若有绑定证据快照）
        if (step.evidenceSnapshots && step.evidenceSnapshots.length > 0) {
          const freshness = await ports.fence.assertEvidenceFreshForCommit({
            tenantId: params.tenantId,
            taskId: params.taskId,
            evidenceSnapshots: step.evidenceSnapshots,
          });
          if (!freshness.fresh) {
            haltedByFence = true;
            haltedReason = freshness.code;
            records.push(Object.freeze({
              stepId: step.stepId,
              idempotencyKey: step.idempotencyKey,
              status: 'rejected' as const,
              code: freshness.code,
              reason: freshness.detail,
            }));
            continue;
          }
        }

        // 2. 核对原幂等键状态：已成功复用原收据，unknown 强制先对账
        const reference: OriginalCommitOperationReference = {
          tenantId: params.tenantId, taskId: params.taskId, runId: params.runId,
          stepId: step.stepId, capability: step.capability, idempotencyKey: step.idempotencyKey,
          payloadHash: computeCanonicalPayloadHash(step.input),
          ...(step.expectedRevision === undefined ? {} : { expectedRevision: step.expectedRevision }),
        };
        let existing: OriginalCommitOperationObservation<Output>;
        try { existing = await readOriginal(reference, params.signal); }
        catch {
          hadFailure = true;
          haltedReason = 'AI_RECONCILE_UNAVAILABLE';
          records.push(Object.freeze({ stepId: step.stepId, idempotencyKey: step.idempotencyKey,
            status: 'rejected' as const, code: haltedReason, reason: '原操作当前状态无法核实，未派发新动作' }));
          continue;
        }
        if (existing.status === 'committed') {
          records.push(Object.freeze({
            stepId: step.stepId,
            idempotencyKey: step.idempotencyKey,
            status: 'committed' as const,
            reconcileRead: existing.reconcileRead,
            output: existing.output,
            reusedExistingReceipt: true,
          }));
          committedReceipts.push(Object.freeze({
            stepId: step.stepId,
            idempotencyKey: step.idempotencyKey,
            output: existing.output,
          }));
          continue;
        }
        if (existing.status === 'AI_RESULT_UNKNOWN') {
          hadUnknown = true;
          haltedReason = 'AI_UNKNOWN_RECONCILE_REQUIRED';
          records.push(Object.freeze({
            stepId: step.stepId,
            idempotencyKey: step.idempotencyKey,
            status: 'AI_RESULT_UNKNOWN' as const,
            reconcileRead: existing.reconcileRead,
            reason: '该原幂等键仍处于 AI_RESULT_UNKNOWN，禁止重复派发或换键重做，请先完成原键核对',
          }));
          unknownKeys.push(Object.freeze({
            stepId: step.stepId,
            idempotencyKey: step.idempotencyKey,
            reconcileRead: existing.reconcileRead,
          }));
          continue;
        }

        // 3. 经重型提交铁笼派发（审批、检查点、payloadHash、二次复权、事务边界）
        let executionEntered = false;
        try {
          const result = await ports.channel.executeCommitPath(
            {
              capability: step.capability,
              input: step.input,
              idempotencyKey: step.idempotencyKey,
              expectedRevision: step.expectedRevision,
              satisfiedCheckpoints: step.satisfiedCheckpoints,
              approvalProof: step.approvalProof,
              signal: params.signal,
            },
            async (tx, args) => {
              if (args.idempotencyKey !== reference.idempotencyKey
                || args.expectedRevision !== reference.expectedRevision
                || computeCanonicalPayloadHash(args.input) !== reference.payloadHash || params.signal?.aborted)
                throw new CapabilityChannelError('AI_REVISION_CONFLICT', '提交事务中的原操作载荷已变化');
              // The original operation authority locks and rechecks its own
              // Step/lease/key here; a prior read is never an execution grant.
              await ports.originalOperations.assertDispatchableIn(tx, structuredClone(reference), structuredClone(existing), params.signal);
              const liveFence = await ports.fence.assertDispatchAllowed({
                tenantId: params.tenantId,
                taskId: params.taskId,
                expectedFencingToken: params.expectedFencingToken,
              });
              if (!liveFence.allowed) {
                throw new CapabilityChannelError('AI_ACCESS_DENIED', `执行瞬间被接管围栏阻断: ${liveFence.code}`);
              }
              if (step.evidenceSnapshots?.length) {
                const fresh = await ports.fence.assertEvidenceFreshForCommit({ tenantId: params.tenantId,
                  taskId: params.taskId, evidenceSnapshots: step.evidenceSnapshots });
                if (!fresh.fresh) throw new CapabilityChannelError('AI_REVISION_CONFLICT', fresh.detail);
              }
              executionEntered = true;
              return params.executor(tx, structuredClone(step), args);
            },
          );

          executionEntered = executionEntered || result.status === 'committed' || result.status === 'AI_RESULT_UNKNOWN';
          if (result.idempotencyKey !== reference.idempotencyKey
            || requestFingerprint(result.capability) !== requestFingerprint(reference.capability)
            || requestFingerprint(result.reconcileRead) !== requestFingerprint(existing.reconcileRead))
            throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '提交回执与原派发定位不匹配');
          if (result.status === 'committed') {
            const receipt = await readOriginal(reference, params.signal);
            if (receipt.status !== 'committed'
              || requestFingerprint(receipt.output) !== requestFingerprint(result.output)
              || requestFingerprint(receipt.reconcileRead) !== requestFingerprint(result.reconcileRead))
              throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '提交返回值尚未与原收据核同');
            records.push(Object.freeze({
              stepId: step.stepId,
              idempotencyKey: step.idempotencyKey,
              status: 'committed' as const,
              reconcileRead: result.reconcileRead,
              output: receipt.output,
              reusedExistingReceipt: false,
            }));
            committedReceipts.push(Object.freeze({
              stepId: step.stepId,
              idempotencyKey: step.idempotencyKey,
              output: receipt.output,
            }));
          } else {
            hadUnknown = true;
            haltedReason = 'AI_RESULT_UNKNOWN';
            records.push(Object.freeze({
              stepId: step.stepId,
              idempotencyKey: step.idempotencyKey,
              status: 'AI_RESULT_UNKNOWN' as const,
              reconcileRead: result.reconcileRead,
              reason: result.reason,
            }));
            unknownKeys.push(Object.freeze({
              stepId: step.stepId,
              idempotencyKey: step.idempotencyKey,
              reconcileRead: result.reconcileRead,
            }));
          }
        } catch (error) {
          if (executionEntered) {
            // Once the original executor was entered, an exception or malformed
            // receipt cannot prove rollback. Only its original receipt can.
            hadUnknown = true;
            haltedReason = 'AI_RESULT_UNKNOWN';
            records.push(Object.freeze({ stepId: step.stepId, idempotencyKey: step.idempotencyKey,
              status: 'AI_RESULT_UNKNOWN' as const, reconcileRead: existing.reconcileRead,
              reason: '原执行已进入但结果未能核实，须按原操作读取收据' }));
            unknownKeys.push(Object.freeze({ stepId: step.stepId, idempotencyKey: step.idempotencyKey,
              reconcileRead: existing.reconcileRead }));
            continue;
          }
          hadFailure = true;
          const code = error instanceof CapabilityChannelError ? error.code : 'AI_COMMIT_FAILED';
          const reason = error instanceof Error ? error.message : 'Core 动作执行失败';
          haltedReason = code;
          records.push(Object.freeze({
            stepId: step.stepId,
            idempotencyKey: step.idempotencyKey,
            status: 'rejected' as const,
            code,
            reason,
          }));
        }
      }

      const outcome: BatchCommitDispatchReport<Output>['outcome'] =
        hadUnknown
          ? 'partial_with_unknown'
          : haltedByFence
            ? 'halted_by_fence'
            : hadFailure
              ? committedReceipts.length > 0
                ? 'partial_with_failure'
                : 'rejected'
              : 'all_committed';

      return Object.freeze({
        taskId: params.taskId,
        fencingToken: params.expectedFencingToken,
        outcome,
        steps: Object.freeze(records),
        committedReceipts: Object.freeze(committedReceipts),
        unknownKeysRequiringReconcile: Object.freeze(unknownKeys),
      });
    },
  });
}

// ---------------------------------------------------------------------------
// AGW-05.5：三轴交付核验与有依据交付说明生成
// ---------------------------------------------------------------------------

export type DeliveryCriterionKind =
  | 'analysis_artifact'
  | 'saved_draft'
  | 'todo_created'
  | 'business_commit'
  | 'external_terminal';

export type DeclaredDeliveryCriterion = Readonly<{
  criterionId: string;
  title: string;
  requiredKind: DeliveryCriterionKind;
}>;

export type ObservedDeliveryEvidence = Readonly<{
  criterionId: string;
  evidenceKind: DeliveryCriterionKind;
  evidenceRef: string;
  verificationState: 'verified' | 'unknown' | 'failed';
  summary: string;
}>;

export type LedgerSettlementEvidence = Readonly<{
  /** Gateway 财务单账（模型调用/额度），与任务步数/时长完全分账。 */
  gatewayFinancialStatus: 'settled' | 'not_applicable_zero_calls' | 'pending_unknown' | 'unsettled';
  gatewayLedgerRef?: string;
  /** Runner 任务累计资源账（steps/calls/ms/bytes），缺失绝不视作零消耗。 */
  taskResourceStatus: 'recorded' | 'missing';
  taskResourceSummary?: Readonly<{
    steps: number;
    calls: number;
    totalMs: number;
    outputBytes: number;
  }>;
}>;

export type CriterionVerificationItem = Readonly<{
  criterionId: string;
  title: string;
  requiredKind: DeliveryCriterionKind;
  status: 'satisfied' | 'pending_verification' | 'unsatisfied_kind_mismatch' | 'unsatisfied_missing' | 'failed';
  evidenceRef?: string;
  explanation: string;
}>;

export type ThreeAxisDeliveryVerificationReport = Readonly<{
  overallStatus: 'delivered_verified' | 'partially_delivered_pending_verification' | 'incomplete';
  axes: Readonly<{
    goalCriteria: Readonly<{
      satisfiedCount: number;
      totalCount: number;
      allSatisfied: boolean;
      items: readonly CriterionVerificationItem[];
    }>;
    businessCompletion: Readonly<{
      status: 'complete' | 'partial' | 'pending_unknown' | 'not_applicable';
      verifiedBusinessReceiptRefs: readonly string[];
    }>;
    ledgerSettlement: Readonly<{
      status: 'settled' | 'pending_unknown' | 'unsettled';
      gatewayFinancialStatus: LedgerSettlementEvidence['gatewayFinancialStatus'];
      taskResourceStatus: LedgerSettlementEvidence['taskResourceStatus'];
      gatewayLedgerRef?: string;
    }>;
  }>;
  unresolvedUnknownOperationKeys: readonly string[];
  pendingReasons: readonly string[];
  groundedDeliveryLines: readonly string[];
}>;

/** 三轴交付核验（AGW-05.5）：
 * 1. 每项完成条件必须匹配准确证据类型（例如 todo_created/saved_draft 绝不能冒充 business_commit 或 external_terminal）；
 * 2. 业务收据完成与 Gateway 财务账 + Task 资源账分别独立核验；
 * 3. 只要存在任一未核条件、unknown 操作或未结清账项，绝不宣称全部完成。 */
export function evaluateThreeAxisDeliveryVerification(input: {
  criteria: readonly DeclaredDeliveryCriterion[];
  evidences: readonly ObservedDeliveryEvidence[];
  ledger: LedgerSettlementEvidence;
  unresolvedUnknownOperationKeys?: readonly string[];
}): ThreeAxisDeliveryVerificationReport {
  const evidenceByCriterion = new Map<string, ObservedDeliveryEvidence>();
  for (const ev of input.evidences) {
    if (ev.criterionId.trim() && ev.evidenceRef.trim()) {
      evidenceByCriterion.set(ev.criterionId, ev);
    }
  }

  const items: CriterionVerificationItem[] = [];
  const pendingReasons: string[] = [];
  const groundedLines: string[] = [];
  const verifiedBusinessReceiptRefs: string[] = [];

  let businessTotal = 0;
  let businessSatisfied = 0;
  let businessUnknown = 0;

  for (const criterion of input.criteria) {
    const isBusinessAxis = criterion.requiredKind === 'business_commit' || criterion.requiredKind === 'external_terminal';
    if (isBusinessAxis) businessTotal += 1;

    const ev = evidenceByCriterion.get(criterion.criterionId);
    if (!ev) {
      items.push(Object.freeze({
        criterionId: criterion.criterionId,
        title: criterion.title,
        requiredKind: criterion.requiredKind,
        status: 'unsatisfied_missing' as const,
        explanation: `缺少「${criterion.title}」的对应实证来源（需要 ${criterion.requiredKind}）。`,
      }));
      pendingReasons.push(`条件 ${criterion.criterionId} 缺失实证来源`);
      continue;
    }

    if (ev.verificationState === 'unknown') {
      if (isBusinessAxis) businessUnknown += 1;
      items.push(Object.freeze({
        criterionId: criterion.criterionId,
        title: criterion.title,
        requiredKind: criterion.requiredKind,
        status: 'pending_verification' as const,
        evidenceRef: ev.evidenceRef,
        explanation: `「${criterion.title}」当前状态未知（来源 ${ev.evidenceRef}），需先核对原收据。`,
      }));
      pendingReasons.push(`条件 ${criterion.criterionId} 待核对 (${ev.evidenceRef})`);
      continue;
    }

    if (ev.verificationState === 'failed') {
      items.push(Object.freeze({
        criterionId: criterion.criterionId,
        title: criterion.title,
        requiredKind: criterion.requiredKind,
        status: 'failed' as const,
        evidenceRef: ev.evidenceRef,
        explanation: `「${criterion.title}」核验失败（来源 ${ev.evidenceRef}）：${ev.summary}`,
      }));
      pendingReasons.push(`条件 ${criterion.criterionId} 核验失败`);
      continue;
    }

    // 严格防止「创建待办 / 保存草稿 / 分析文本」冒充「正式业务提交 / 外部终态」
    if (ev.evidenceKind !== criterion.requiredKind) {
      items.push(Object.freeze({
        criterionId: criterion.criterionId,
        title: criterion.title,
        requiredKind: criterion.requiredKind,
        status: 'unsatisfied_kind_mismatch' as const,
        evidenceRef: ev.evidenceRef,
        explanation: `「${criterion.title}」要求 ${criterion.requiredKind}，但观察到的仅是 ${ev.evidenceKind}（来源 ${ev.evidenceRef}），不能认定为已完成。`,
      }));
      pendingReasons.push(`条件 ${criterion.criterionId} 证据类型不匹配 (${ev.evidenceKind} != ${criterion.requiredKind})`);
      continue;
    }

    if (isBusinessAxis) {
      businessSatisfied += 1;
      verifiedBusinessReceiptRefs.push(ev.evidenceRef);
    }
    items.push(Object.freeze({
      criterionId: criterion.criterionId,
      title: criterion.title,
      requiredKind: criterion.requiredKind,
      status: 'satisfied' as const,
      evidenceRef: ev.evidenceRef,
      explanation: `「${criterion.title}」已核实（${ev.evidenceKind} · 来源 ${ev.evidenceRef}）：${ev.summary}`,
    }));
    groundedLines.push(`[已核实] ${criterion.title}：${ev.summary}（来源：${ev.evidenceRef}）`);
  }

  const satisfiedCount = items.filter(item => item.status === 'satisfied').length;
  const allCriteriaSatisfied = input.criteria.length > 0 && satisfiedCount === input.criteria.length;

  const businessStatus: ThreeAxisDeliveryVerificationReport['axes']['businessCompletion']['status'] =
    businessTotal === 0
      ? 'not_applicable'
      : businessUnknown > 0
        ? 'pending_unknown'
        : businessSatisfied === businessTotal
          ? 'complete'
          : 'partial';

  const unknownOps = Object.freeze([...new Set((input.unresolvedUnknownOperationKeys ?? []).filter(k => k.trim()))]);
  if (unknownOps.length > 0) {
    pendingReasons.push(`仍有 ${unknownOps.length} 笔在途未知操作待对账 (${unknownOps.join(', ')})`);
  }

  const gatewayOk =
    input.ledger.gatewayFinancialStatus === 'settled'
    || input.ledger.gatewayFinancialStatus === 'not_applicable_zero_calls';
  const taskResourceOk = input.ledger.taskResourceStatus === 'recorded';

  let ledgerStatus: ThreeAxisDeliveryVerificationReport['axes']['ledgerSettlement']['status'];
  if (gatewayOk && taskResourceOk) {
    ledgerStatus = 'settled';
    const ledgerRefNote = input.ledger.gatewayLedgerRef ? `，财务账凭证 ${input.ledger.gatewayLedgerRef}` : '';
    const res = input.ledger.taskResourceSummary;
    const resNote = res ? `，任务资源 ${res.steps} 步 / ${res.calls} 次调用 / ${res.totalMs}ms` : '';
    groundedLines.push(`[已结清] 财务与任务资源账已核对${ledgerRefNote}${resNote}`);
  } else if (input.ledger.gatewayFinancialStatus === 'pending_unknown') {
    ledgerStatus = 'pending_unknown';
    pendingReasons.push('Gateway 财务账仍有未知预占未结清');
  } else {
    ledgerStatus = 'unsettled';
    if (!gatewayOk) pendingReasons.push(`Gateway 财务账未结清 (${input.ledger.gatewayFinancialStatus})`);
    if (!taskResourceOk) pendingReasons.push('Task 累计资源账缺失（缺失不视作零消耗）');
  }

  let overallStatus: ThreeAxisDeliveryVerificationReport['overallStatus'];
  if (
    allCriteriaSatisfied
    && (businessStatus === 'complete' || businessStatus === 'not_applicable')
    && ledgerStatus === 'settled'
    && unknownOps.length === 0
  ) {
    overallStatus = 'delivered_verified';
  } else if (
    satisfiedCount > 0
    || businessUnknown > 0
    || ledgerStatus === 'pending_unknown'
    || unknownOps.length > 0
  ) {
    overallStatus = 'partially_delivered_pending_verification';
  } else {
    overallStatus = 'incomplete';
  }

  return Object.freeze({
    overallStatus,
    axes: Object.freeze({
      goalCriteria: Object.freeze({
        satisfiedCount,
        totalCount: input.criteria.length,
        allSatisfied: allCriteriaSatisfied,
        items: Object.freeze(items),
      }),
      businessCompletion: Object.freeze({
        status: businessStatus,
        verifiedBusinessReceiptRefs: Object.freeze(verifiedBusinessReceiptRefs),
      }),
      ledgerSettlement: Object.freeze({
        status: ledgerStatus,
        gatewayFinancialStatus: input.ledger.gatewayFinancialStatus,
        taskResourceStatus: input.ledger.taskResourceStatus,
        gatewayLedgerRef: input.ledger.gatewayLedgerRef,
      }),
    }),
    unresolvedUnknownOperationKeys: unknownOps,
    pendingReasons: Object.freeze(pendingReasons),
    groundedDeliveryLines: Object.freeze(groundedLines),
  });
}

export {
  createPrismaOriginalCommitOperationSource,
  type CommitOperationPrismaReader,
  type CoreOriginalCommitReceiptObservation,
  type CoreOriginalCommitReceiptPort,
  type PrismaOriginalCommitOperationPorts,
} from './prisma-commit-operation-authority';
