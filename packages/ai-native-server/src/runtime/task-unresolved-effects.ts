/** Conservative original-task hold shared by retention and conversation release.
 * A terminal task alone cannot prove its steps, approvals or model accounting
 * settled. Missing/oversized evidence keeps the hold; no records are changed. */
import type { Prisma } from '@prisma/client';
import { isGatewayConfig, modelUsageSchema } from '@rental-os/platform-server/ai-gateway';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
const terminal = ['SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'CANCELLED'] as const;
export async function aiTaskHasUnresolvedEffects(tx: Prisma.TransactionClient, scopeId: string, taskId: string,
  owner: { tenantId: string | null; workspaceId: string | null; kind?: 'TENANT' }): Promise<boolean> {
  return hasUnresolvedEffects(tx, scopeId, taskId, owner, 'terminal');
}

/** A newly authenticated original member may continue a waiting Task only
 * after all previous effects are settled. Unlike retention, this does not
 * require the Task itself to be terminal; it still rejects any held Run. */
export async function aiTaskHasUnsettledExecution(tx: Prisma.TransactionClient, scopeId: string, taskId: string,
  owner: { tenantId: string | null; workspaceId: string | null; kind?: 'TENANT' }): Promise<boolean> {
  return hasUnresolvedEffects(tx, scopeId, taskId, owner, 'continuation');
}

/** Recheck under the original lock before settling. A stop can race the gap between resuming
 * an approved proposal and admitting its Step. PENDING alone proves nothing.
 * Require an untouched registration and a released Run with all prior effects settled. */
export async function canSettlePendingCancellation(tx: Prisma.TransactionClient, scopeId: string, taskId: string,
  stepId: string, tenantId: string) {
  const pending = await tx.aiStep.findFirst({ where: { scopeId, taskId, id: stepId, revision: 1, status: 'PENDING',
    effect: 'NONE', resultRef: null, errorCode: null, executionCharges: { none: {} }, executionPhases: { none: {} },
    gatewayInvocations: { none: {} }, resultArtifacts: { none: {} },
    task: { status: 'CANCEL_REQUESTED', cancelRequestedAt: { not: null }, scopeKind: 'TENANT',
      executionBudget: { reservedSteps: 0n, reservedCalls: 0n, reservedActiveMs: 0n, reservedOutputBytes: 0n },
      scope: { tenantId, kind: 'TENANT', workspaceId: null } },
    run: { status: 'RUNNING', endedAt: null, leaseOwnerId: null, leaseExpiresAt: null } }, select: { id: true } });
  if (pending?.id !== stepId || await tx.aiApprovalConsumption.findFirst({ where: { scopeId, taskId }, select: { actionId: true } })) return false;
  return !await hasUnresolvedEffects(tx, scopeId, taskId, { kind: 'TENANT', tenantId, workspaceId: null }, 'stopping');
}

async function hasUnresolvedEffects(tx: Prisma.TransactionClient, scopeId: string, taskId: string,
  owner: { tenantId: string | null; workspaceId: string | null; kind?: 'TENANT' }, mode: 'terminal' | 'continuation' | 'stopping'): Promise<boolean> {
  const requireTerminal = mode === 'terminal';
  const platform = owner.tenantId === null && owner.workspaceId === null;
  const tenant = owner.kind === 'TENANT' && owner.tenantId !== null && owner.workspaceId === null;
  if (owner.kind === 'TENANT' && !tenant || !tenant && !platform && (owner.tenantId === null || owner.workspaceId === null)) return true;
  if (mode !== 'stopping' && await tx.aiTask.findFirst({ where: { id: taskId, scopeId,
    status: requireTerminal ? { notIn: [...terminal] } : { in: ['RUNNING', 'CANCEL_REQUESTED'] } }, select: { id: true } })) return true;
  if (await tx.aiStep.findFirst({ where: { taskId, scopeId, status: { in: ['RUNNING', 'UNKNOWN'] } }, select: { id: true } })
    || await tx.aiTaskExecutionCharge.findFirst({ where: { taskId, scopeId, status: { in: ['RESERVED', 'UNKNOWN'] } }, select: { chargeId: true } })
    || await tx.aiApprovalConsumption.findFirst({ where: { taskId, scopeId, status: { in: ['RESERVED', 'UNKNOWN'] } }, select: { actionId: true } })
    || await tx.aiStep.findFirst({ where: { taskId, scopeId, effect: 'POSSIBLE' }, select: { id: true } })) return true;
  // Resolve persisted associations, not guessed call prefixes. Reservations
  // created before an accounting link was acknowledged still hold the task.
  const runs = await tx.aiRun.findMany({ where: { taskId, scopeId }, select: { id: true }, orderBy: { id: 'asc' }, take: 101 });
  const invocations = await tx.aiGatewayInvocation.findMany({ where: { taskId, scopeId }, select: { callId: true }, orderBy: { id: 'asc' }, take: 201 });
  if (runs.length > 100 || invocations.length > 200) return true;
  const calls = invocations.map(row => row.callId);
  if (platform || tenant) {
    // A tenant-wide receipt has no workspace. Its tenant, scope kind and
    // original accounting association must still match on every row.
    const scopeKind = tenant ? 'TENANT' : 'PLATFORM', tenantId = owner.tenantId;
    if (await tx.aiBudgetReservation.findFirst({ where: { scopeId, scopeKind,
      status: { in: ['reserved', 'pending_reconciliation', 'unknown'] }, OR: [
        { runId: { in: runs.map(row => row.id) } }, { accountingReceipts: { some: { taskId, scopeId } } }
      ] }, select: { id: true } })) return true;
    const originalRuns = await tx.aiRun.findMany({ where: { taskId, scopeId }, take: 101 });
    if (originalRuns.length !== runs.length || originalRuns.some(run => requireTerminal && !terminal.includes(run.status as typeof terminal[number])
      || run.leaseOwnerId !== null || run.leaseExpiresAt !== null)) return true;
    for (const invocation of invocations) {
      const source = await tx.aiGatewayInvocation.findFirst({ where: { taskId, scopeId, callId: invocation.callId } });
      if (!source || !await readFinalGatewayUsage(tx, source, scopeKind, tenantId)) return true;
    }
    return false;
  }
  const businessOwner = { tenantId: owner.tenantId!, workspaceId: owner.workspaceId! };
  return Boolean(await tx.aiBudgetReservation.findFirst({ where: { scopeId, scopeKind: 'WORKSPACE',
    status: { in: ['reserved', 'pending_reconciliation'] }, OR: [
      { runId: { in: runs.map(row => row.id) } }, { accountingReceipts: { some: { taskId, scopeId } } }
    ] }, select: { id: true } })
    || calls.length && (await tx.aiInvocationAdmission.findFirst({ where: { ...businessOwner, callId: { in: calls },
      status: { notIn: ['completed', 'cancelled', 'revoked'] } }, select: { id: true } })
    // The original workspace usage contract persists `unknown`, unlike the
    // budget ledger's `pending_reconciliation`. Neither spelling proves settled.
    || await tx.aiUsageReservation.findFirst({ where: { ...businessOwner, callId: { in: calls },
      status: { in: ['reserved', 'unknown', 'pending_reconciliation'] } }, select: { id: true } })));
}

/** Verify the final Gateway receipt and ledger amount together. Reported tokens are
 * billing evidence, never a conversion of a call quota or a price estimate. */
export async function readFinalGatewayUsage(tx: Prisma.TransactionClient, source: Prisma.AiGatewayInvocationGetPayload<{}>,
  scopeKind: 'TENANT' | 'PLATFORM', tenantId: string | null, original?: Prisma.AiBudgetReservationGetPayload<{}>) {
  const { scopeId, taskId } = source;
  const tenant = scopeKind === 'TENANT';
  if (tenant !== (tenantId !== null)) return null;
  const receipt = await tx.aiGatewayAccountingReceipt.findUnique({ where: { invocationId: source.id } });
  if (!receipt || receipt.invocationId !== source.id || receipt.scopeKind !== scopeKind || receipt.scopeId !== scopeId
    || receipt.taskId !== taskId || receipt.tenantId !== tenantId || receipt.workspaceId !== null) return null;
  const reservation = original ?? await tx.aiBudgetReservation.findUnique({ where: { id: receipt.reservationId } });
  const admission = await tx.aiInvocationAdmission.findUnique({ where: { id: receipt.admissionId } });
  if (!isGatewayConfig(source.configuration) || (tenant ? !('tenantId' in source.configuration) || source.configuration.tenantId !== tenantId
    : 'tenantId' in source.configuration || source.configuration.configurationScope.kind !== 'platform')
    || requestFingerprint(source.configuration) !== source.configurationHash
    || !reservation || reservation.id !== receipt.reservationId || !admission || admission.id !== receipt.admissionId
    || reservation.scopeKind !== scopeKind || reservation.scopeId !== scopeId
    || reservation.tenantId !== tenantId || reservation.workspaceId !== null || admission.scopeKind !== scopeKind
    || admission.tenantId !== tenantId || admission.workspaceId !== null || admission.callId !== source.callId
    || admission.platformDedupKey !== (tenant ? null : source.callId) || reservation.callId !== source.callId
    || reservation.requestId !== source.callId || reservation.idempotencyKey !== source.callId
    || reservation.configurationHash !== source.configurationHash
    || reservation.configRevision !== source.configuration.configRevision || admission.profileId !== source.configuration.configId
    || reservation.runId !== source.runId || reservation.stepId !== source.stepId
    || reservation.actionId !== source.actionId || admission.actorId !== source.actorId
    || reservation.actorId !== source.actorId || receipt.dispatchToken !== admission.dispatchId
    || receipt.requestHash !== admission.requestHash || !['settled', 'released'].includes(reservation.status)
    || !['completed', 'cancelled', 'revoked'].includes(admission.status)
    || receipt.state === 'cancelled' && (reservation.status !== 'released' || reservation.dispatchState !== 'not_dispatched')
    || receipt.state !== 'cancelled' && (receipt.state !== 'dispatched' || reservation.status !== 'settled'
      || reservation.dispatchState !== 'completed' || admission.status !== 'completed' || receipt.inputTokens === null
      || receipt.outputTokens === null || !receipt.usageHash)) return null;
  const events = await tx.aiBudgetLedgerEntry.findMany({ where: { reservationId: reservation.id,
    kind: { in: ['settle', 'reconcile', 'release'] } }, take: 2 });
  const event = events[0];
  if (events.length !== 1 || event.scopeId !== scopeId || event.scopeKind !== scopeKind
    || event.tenantId !== tenantId || event.reservationId !== reservation.id || event.outputTokens !== null) return null;
  if (receipt.state === 'cancelled') {
    if (event.kind !== 'release' || event.evidenceHash !== null || event.inputTokens !== null || event.calls !== null
      || event.moneyAmount !== null || event.moneyCurrency !== null || receipt.usageHash !== null
      || receipt.inputTokens !== null || receipt.outputTokens !== null || receipt.usageDetails !== null
      || reservation.actualMoney !== null || reservation.actualTokens !== null || reservation.actualCalls !== null) return null;
    return { status: 'released' } as const;
  }
  const usage = modelUsageSchema.safeParse({ inputTokens: Number(receipt.inputTokens), outputTokens: Number(receipt.outputTokens),
    ...(receipt.usageDetails != null ? { billingDetails: receipt.usageDetails } : {}) });
  if (!usage.success || requestFingerprint({ receiptId: receipt.id, invocationId: source.id, admissionId: receipt.admissionId,
    reservationId: receipt.reservationId, dispatchToken: receipt.dispatchToken, requestHash: receipt.requestHash,
    usage: usage.data }) !== receipt.usageHash || !['settle', 'reconcile'].includes(event.kind)
    || reservation.priceVersion !== source.priceVersion || event.reason !== null) return null;
  let quantity: object;
  if (reservation.unitKind === 'tokens') {
    if (reservation.actualTokens === null || reservation.actualTokens !== receipt.inputTokens! + receipt.outputTokens!
      || reservation.actualTokens > BigInt(Number.MAX_SAFE_INTEGER) || reservation.actualMoney !== null
      || reservation.actualCalls !== null || event.inputTokens !== reservation.actualTokens || event.calls !== null
      || event.moneyAmount !== null || event.moneyCurrency !== null) return null;
    quantity = { unit: 'tokens', value: Number(reservation.actualTokens) };
  } else if (reservation.unitKind === 'calls') {
    if (reservation.actualCalls !== 1 || reservation.actualTokens !== null || reservation.actualMoney !== null
      || event.calls !== 1 || event.inputTokens !== null || event.moneyAmount !== null || event.moneyCurrency !== null) return null;
    quantity = { unit: 'calls', value: 1 };
  } else if (reservation.unitKind === 'money') {
    const money = reservation.actualMoney;
    if (!money || !money.isFinite() || money.isNegative() || money.decimalPlaces() > 6
      || !/^[A-Z]{3}$/u.test(reservation.moneyCurrency ?? '') || reservation.actualTokens !== null || reservation.actualCalls !== null
      || !event.moneyAmount?.equals(money) || event.moneyCurrency !== reservation.moneyCurrency
      || event.inputTokens !== null || event.calls !== null) return null;
    quantity = { unit: 'money', amount: money.toFixed(6), currency: reservation.moneyCurrency, scale: 6 };
  } else return null;
  // Compare the original stored quantity and settlement evidence. This
  // does not price usage again or mutate the financial ledger.
  if (event.evidenceHash !== requestFingerprint({ usageHash: receipt.usageHash, priceVersion: source.priceVersion, quantity })) return null;
  return { status: 'settled', inputTokens: usage.data.inputTokens, outputTokens: usage.data.outputTokens } as const;
}
