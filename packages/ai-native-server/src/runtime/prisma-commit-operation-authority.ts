/** Prisma-backed original commit operation authority (AGW-04.2 / AGW-05.4).
 *
 * Responsibilities:
 * - Implements `OriginalCommitOperationSource` strictly over existing durable
 *   tables (`AiTask`, `AiRun`, `AiStep`, `AiApprovalConsumption`) and the
 *   business Core's own original receipt reader — ZERO second execution ledger.
 * - Reconciles committed receipts from the business Core authority before any
 *   new dispatch so duplicate writes/charges cannot re-run.
 * - Latches `AI_RESULT_UNKNOWN` whenever a Step or approval consumption has
 *   ambiguous durable effects (`UNKNOWN` or `RUNNING + POSSIBLE`) and the Core
 *   cannot prove non-execution.
 * - Re-verifies Task runnable state, Run lease & fencing token, Step identity,
 *   revision CAS, and Core non-commitment inside the caller's `Prisma.TransactionClient`.
 *
 * Non-responsibilities:
 * - Never executes business logic, never synthesizes receipts, and never turns
 *   a missing row, timeout, or expired lease into `dispatchable`. */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { CapabilityChannelError, type RuntimeCapabilityRef } from './capability-execution-channel';
import type {
  OriginalCommitOperationObservation,
  OriginalCommitOperationReference,
  OriginalCommitOperationSource,
} from './goal-delivery-coordinator';
import { aiTaskAccessFromContext } from './task-owner-access';

export type CommitOperationPrismaReader = Pick<
  Prisma.TransactionClient,
  'aiTask' | 'aiRun' | 'aiStep' | 'aiApprovalConsumption'
>;

export type CoreOriginalCommitReceiptObservation<Output> =
  | Readonly<{ state: 'committed'; output: Output }>
  | Readonly<{ state: 'not_found' }>
  | Readonly<{ state: 'ambiguous'; reason: string }>;

/** Port supplied by the owning business Core (e.g., Rental Core idempotency /
 * order / quote receipt reader). Uses the Core's own ledger and transaction. */
export interface CoreOriginalCommitReceiptPort<Output> {
  resolveReconcileRead(capability: RuntimeCapabilityRef): RuntimeCapabilityRef | null;
  readOriginalReceipt(
    reference: OriginalCommitOperationReference,
    signal?: AbortSignal,
  ): Promise<CoreOriginalCommitReceiptObservation<Output>>;
  assertNotCommittedInTransaction(
    tx: Prisma.TransactionClient,
    reference: OriginalCommitOperationReference,
    signal?: AbortSignal,
  ): Promise<void>;
}

export interface PrismaOriginalCommitOperationPorts<Output> {
  readonly db: CommitOperationPrismaReader & Partial<Pick<PrismaClient, '$transaction'>>;
  readonly resolveExecutionContext: (
    taskId: string,
    operation: 'read_step_terminal' | 'transition_task',
    tx?: Prisma.TransactionClient,
  ) => Promise<AiExecutionContext>;
  readonly coreReceipts: CoreOriginalCommitReceiptPort<Output>;
  readonly clock?: () => Date;
}

function isTransactionClient(candidate: object): candidate is Prisma.TransactionClient {
  return Boolean(
    candidate &&
      typeof candidate === 'object' &&
      !('$transaction' in candidate) &&
      typeof (candidate as Partial<CommitOperationPrismaReader>).aiTask?.findFirst === 'function' &&
      typeof (candidate as Partial<CommitOperationPrismaReader>).aiRun?.findFirst === 'function' &&
      typeof (candidate as Partial<CommitOperationPrismaReader>).aiStep?.findFirst === 'function',
  );
}

function contextIdentity({ requestId: _req, authorizedAt: _at, ...rest }: AiExecutionContext): string {
  return requestFingerprint(rest);
}

export function createPrismaOriginalCommitOperationSource<Output>(
  ports: PrismaOriginalCommitOperationPorts<Output>,
): OriginalCommitOperationSource<Output> {
  if (
    !ports?.db ||
    typeof ports.db.aiTask?.findFirst !== 'function' ||
    typeof ports.db.aiRun?.findFirst !== 'function' ||
    typeof ports.db.aiStep?.findFirst !== 'function' ||
    typeof ports.db.aiApprovalConsumption?.findFirst !== 'function' ||
    typeof ports.resolveExecutionContext !== 'function' ||
    typeof ports.coreReceipts?.resolveReconcileRead !== 'function' ||
    typeof ports.coreReceipts?.readOriginalReceipt !== 'function' ||
    typeof ports.coreReceipts?.assertNotCommittedInTransaction !== 'function'
  ) {
    throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '原操作 Prisma 仓储或 Core 收据读口未完整装配');
  }

  const now = () => ports.clock?.() ?? new Date();

  const requireReconcileCapability = (capability: RuntimeCapabilityRef): RuntimeCapabilityRef => {
    const reconcile = ports.coreReceipts.resolveReconcileRead(capability);
    if (!reconcile || !reconcile.id?.trim() || !reconcile.version?.trim()) {
      throw new CapabilityChannelError(
        'AI_RECONCILE_UNAVAILABLE',
        `写能力 ${capability.id}@${capability.version} 未登记原收据回查能力`,
      );
    }
    return Object.freeze({ id: reconcile.id, version: reconcile.version });
  };

  const inspectSnapshot = async (
    reader: CommitOperationPrismaReader,
    reference: OriginalCommitOperationReference,
    mode: 'read_step_terminal' | 'transition_task',
    tx?: Prisma.TransactionClient,
    signal?: AbortSignal,
  ) => {
    if (signal?.aborted) {
      throw new CapabilityChannelError('AI_ACCESS_DENIED', '原操作核验已中止');
    }
    const wall = now();
    const context = structuredClone(await ports.resolveExecutionContext(reference.taskId, mode, tx));
    const contextTenantId = 'tenantId' in context ? context.tenantId : undefined;
    if (contextTenantId !== reference.tenantId) {
      throw new CapabilityChannelError('AI_ACCESS_DENIED', '原操作租户范围与当前执行主体不一致');
    }
    const access = aiTaskAccessFromContext(context, reference.taskId, wall);
    const task = await reader.aiTask.findFirst({
      where: access.where,
      select: {
        id: true,
        scopeId: true,
        status: true,
        revision: true,
        cancelRequestedAt: true,
      },
    });
    if (!task || task.id !== reference.taskId) {
      throw new CapabilityChannelError('AI_ACCESS_DENIED', '未找到当前主体有权访问的原任务');
    }

    const run = await reader.aiRun.findFirst({
      where: { scopeId: task.scopeId, taskId: task.id, id: reference.runId },
      select: {
        id: true,
        status: true,
        revision: true,
        fencingToken: true,
        leaseOwnerId: true,
        leaseExpiresAt: true,
        actorKind: true,
        actorId: true,
      },
    });
    const step = await reader.aiStep.findFirst({
      where: {
        scopeId: task.scopeId,
        taskId: task.id,
        runId: reference.runId,
        id: reference.stepId,
      },
      select: {
        id: true,
        actionId: true,
        requestFingerprint: true,
        toolCode: true,
        toolVersion: true,
        status: true,
        effect: true,
        revision: true,
        resultRef: true,
      },
    });
    if (!run || !step || step.actionId !== reference.idempotencyKey) {
      throw new CapabilityChannelError('AI_RECONCILE_UNAVAILABLE', '原 Run/Step 与原操作幂等键绑定不匹配');
    }
    const consumption = await reader.aiApprovalConsumption.findFirst({
      where: {
        scopeId: task.scopeId,
        taskId: task.id,
        actionId: step.actionId,
      },
      select: {
        actionId: true,
        status: true,
        actionFingerprint: true,
      },
    });

    return { context, access, wall, task, run, step, consumption };
  };

  const source: OriginalCommitOperationSource<Output> = {
    async read(reference, signal) {
      const reconcileRead = requireReconcileCapability(reference.capability);
      const before = await inspectSnapshot(ports.db, reference, 'read_step_terminal', undefined, signal);
      const coreObservation = structuredClone(
        await ports.coreReceipts.readOriginalReceipt(structuredClone(reference), signal),
      );
      const after = await inspectSnapshot(ports.db, reference, 'read_step_terminal', undefined, signal);
      if (contextIdentity(before.context) !== contextIdentity(after.context)) {
        throw new CapabilityChannelError('AI_REVISION_CONFLICT', '读取原操作期间执行主体发生变化');
      }

      // 1. Business Core receipt is the single source of truth for committed business state.
      if (coreObservation.state === 'committed') {
        return Object.freeze({
          reference: structuredClone(reference),
          status: 'committed' as const,
          reconcileRead,
          output: coreObservation.output,
        });
      }
      if (coreObservation.state === 'ambiguous') {
        return Object.freeze({
          reference: structuredClone(reference),
          status: 'AI_RESULT_UNKNOWN' as const,
          reconcileRead,
          reason: coreObservation.reason || '业务 Core 原收据状态未决，禁止重复派发',
        });
      }

      // 2. Durable step / approval consumption ambiguity latches AI_RESULT_UNKNOWN.
      const { task, run, step, consumption, wall, access } = after;
      if (
        step.status === 'UNKNOWN' ||
        (step.status === 'RUNNING' && step.effect === 'POSSIBLE') ||
        step.effect === 'COMMITTED' ||
        step.status === 'SUCCEEDED' ||
        consumption?.status === 'UNKNOWN'
      ) {
        return Object.freeze({
          reference: structuredClone(reference),
          status: 'AI_RESULT_UNKNOWN' as const,
          reconcileRead,
          reason: '原步骤或批准消费存在未核清的持久副作用标记，须按原键核对业务收据',
        });
      }

      // 3. Only an actively leased, non-cancelled Run with a clean PENDING/NONE step is dispatchable.
      if (
        reference.expectedRevision !== undefined &&
        step.revision !== reference.expectedRevision
      ) {
        throw new CapabilityChannelError('AI_REVISION_CONFLICT', '原步骤修订已变化，禁止按旧修订派发');
      }
      const leaseValid =
        Boolean(run.leaseOwnerId) &&
        Boolean(run.leaseExpiresAt && run.leaseExpiresAt.getTime() > wall.getTime()) &&
        BigInt(run.fencingToken.toFixed(0)) > 0n &&
        run.actorKind === access.actorKind &&
        run.actorId === access.actorId;
      const stepClean =
        (step.status === 'PENDING' || step.status === 'RUNNING') &&
        step.effect === 'NONE' &&
        step.resultRef === null;
      const taskRunnable =
        task.status === 'RUNNING' &&
        task.cancelRequestedAt === null &&
        (run.status === 'QUEUED' || run.status === 'RUNNING');

      if (!leaseValid || !stepClean || !taskRunnable) {
        throw new CapabilityChannelError(
          'AI_ACCESS_DENIED',
          '原任务或租约当前不处于可派发状态（可能已暂停、取消、租约过期或终态）',
        );
      }

      return Object.freeze({
        reference: structuredClone(reference),
        status: 'dispatchable' as const,
        reconcileRead,
      });
    },

    async assertCurrent(reference, observation, signal) {
      if (signal?.aborted) {
        throw new CapabilityChannelError('AI_ACCESS_DENIED', '原操作复权已中止');
      }
      const current = await inspectSnapshot(ports.db, reference, 'read_step_terminal', undefined, signal);
      if (
        reference.expectedRevision !== undefined &&
        observation.status === 'dispatchable' &&
        current.step.revision !== reference.expectedRevision
      ) {
        throw new CapabilityChannelError('AI_REVISION_CONFLICT', '原步骤修订在复权时已变化');
      }
    },

    async assertDispatchableIn(tx, reference, observation, signal) {
      if (observation.status !== 'dispatchable' || !isTransactionClient(tx)) {
        throw new CapabilityChannelError('AI_ACCESS_DENIED', '提交必须在真实数据库事务内针对可派发原步骤执行');
      }
      const { task, run, step, consumption, wall, access } = await inspectSnapshot(
        tx,
        reference,
        'transition_task',
        tx,
        signal,
      );
      if (
        task.status !== 'RUNNING' ||
        task.cancelRequestedAt !== null ||
        (run.status !== 'QUEUED' && run.status !== 'RUNNING') ||
        !run.leaseOwnerId ||
        !run.leaseExpiresAt ||
        run.leaseExpiresAt.getTime() <= wall.getTime() ||
        BigInt(run.fencingToken.toFixed(0)) <= 0n ||
        run.actorKind !== access.actorKind ||
        run.actorId !== access.actorId
      ) {
        throw new CapabilityChannelError('AI_ACCESS_DENIED', '事务内复核发现任务或运行租约已失效');
      }
      if (
        (step.status !== 'PENDING' && step.status !== 'RUNNING') ||
        step.effect !== 'NONE' ||
        step.resultRef !== null ||
        consumption?.status === 'UNKNOWN' ||
        consumption?.status === 'COMMITTED' ||
        (reference.expectedRevision !== undefined && step.revision !== reference.expectedRevision)
      ) {
        throw new CapabilityChannelError('AI_REVISION_CONFLICT', '事务内复核发现步骤状态或批准消费已变化');
      }
      await ports.coreReceipts.assertNotCommittedInTransaction(tx, structuredClone(reference), signal);
    },
  };
  return Object.freeze(source);
}
