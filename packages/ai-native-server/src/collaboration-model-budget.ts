/** Collaboration caps participate in the ORIGINAL Gateway financial ledger.
 * Root membership and original Run/Invocation anchors select usage; neither
 * cancellation nor expiry removes unknown holds. No second charge is written. */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { AiUsageAssociationDraft, AiUsageQuantityDraft } from '@rental-os/platform-contracts/ai-usage';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { isGatewayConfig } from '@rental-os/platform-server/ai-gateway';
import type { AiTaskTransactionBoundary } from './task-transactions';
import { consumeAiCollaborationResourceBudget } from './collaboration-resource-budget';
import { BudgetError } from './runtime/budget/budget.ports';
import { quantityAtoms, sameUnit } from './runtime/budget/budget-quantity';
import { readFinalGatewayUsage } from './runtime/task-unresolved-effects';

type Tx = Prisma.TransactionClient;
export type AiCollaborationModelBudgetInput = {
  scopeId: string; taskId: string; actorId: string; association: AiUsageAssociationDraft;
};
export interface AiCollaborationModelBudgetParticipant {
  lock(tx: Tx, input: AiCollaborationModelBudgetInput): Promise<void>;
  assert(tx: Tx, input: AiCollaborationModelBudgetInput, quantity: AiUsageQuantityDraft, phase: 'reserve' | 'dispatch'): Promise<void>;
}
const registered = new WeakMap<object, { db: object; boundary: object; participant: AiCollaborationModelBudgetParticipant }>();
const unavailable = () => new BudgetError('UNAVAILABLE');
export function consumeAiCollaborationModelBudget(token: object, db: object, boundary: object) {
  const selected = registered.get(token);
  if (!selected || selected.db !== db || selected.boundary !== boundary) throw unavailable();
  return selected.participant;
}
export function createPublicAiCollaborationModelBudget(input: {
  db: PrismaClient;
  transactions: AiTaskTransactionBoundary<Tx>;
  resourceBudget: object;
  readOriginalLimits(tx: Tx, root: Prisma.AiCollaborationGetPayload<{}>): Promise<{
    total: AiUsageQuantityDraft; professionals: AiUsageQuantityDraft;
    maximumReservations: number;
  }>;
}) {
  const resources = consumeAiCollaborationResourceBudget(input.resourceBudget, input.db, input.transactions);
  if (typeof input.readOriginalLimits !== 'function') throw unavailable();
  const participant: AiCollaborationModelBudgetParticipant = {
    async lock(tx, target) {
      await resources.lock(tx, target.scopeId, target.taskId);
      const { root } = resources.original(tx, target.scopeId, target.taskId);
      const association = target.association;
      const scope = await tx.aiScope.findUnique({ where: { id: target.scopeId } });
      if (!scope || scope.id !== target.scopeId || scope.kind !== 'TENANT' || scope.workspaceId !== null
        || association.scope.kind !== 'tenant' || association.scope.tenantId !== scope.tenantId
        || target.actorId !== root.ownerId) throw new BudgetError('FORBIDDEN');
      const invocation = await tx.aiGatewayInvocation.findUnique({ where: { scopeId_callId: {
        scopeId: target.scopeId, callId: association.requestId
      } } });
      if (!invocation || invocation.taskId !== target.taskId || invocation.scopeId !== target.scopeId
        || invocation.actorId !== target.actorId || invocation.callId !== association.requestId
        || invocation.callId !== association.idempotencyKey || invocation.runId !== association.runId
        || invocation.stepId !== association.stepId || invocation.actionId !== association.actionId
        || invocation.configurationHash !== requestFingerprint(association.config)
        || invocation.priceVersion !== association.priceVersion || invocation.sceneCode !== root.templateId) throw new BudgetError('FORBIDDEN');
    },
    async assert(tx, target, quantity, phase) {
      const { root, taskIds } = resources.original(tx, target.scopeId, target.taskId);
      const limits = await input.readOriginalLimits(tx, root);
      if (!limits || !sameUnit(limits.total, quantity) || !sameUnit(limits.professionals, quantity)
        || !Number.isSafeInteger(limits.maximumReservations) || limits.maximumReservations < 1 || limits.maximumReservations > 256)
        throw unavailable();
      const totalLimit = quantityAtoms(limits.total), professionalLimit = quantityAtoms(limits.professionals);
      if (totalLimit <= 0n || professionalLimit < 0n || professionalLimit >= totalLimit) throw unavailable();
      if (target.association.scope.kind !== 'tenant' || target.scopeId !== root.scopeId) throw unavailable();
      const { usage, count } = await readOriginalUsage(tx, root, taskIds, target.association.scope.tenantId,
        quantity, limits.maximumReservations, { phase, callId: target.association.requestId });
      let { total, professionals } = usage;
      if (phase === 'reserve') {
        if (count >= limits.maximumReservations) throw new BudgetError('EXHAUSTED');
        const add = quantityAtoms(quantity); total += add;
        if (target.taskId !== root.rootTaskId) professionals += add;
      }
      if (total > totalLimit || professionals > professionalLimit) throw new BudgetError('EXHAUSTED');
    }
  };
  const token = Object.freeze({});
  registered.set(token, { db: input.db, boundary: input.transactions, participant });
  return token;
}

type Root = Prisma.AiCollaborationGetPayload<{}>;

/** Admission and the member's view use the same original reservation and settlement evidence. */
async function readOriginalUsage(tx: Tx, root: Root, taskIds: readonly string[], tenantId: string,
  quantity: AiUsageQuantityDraft, maximumReservations: number, admission?: { phase: 'reserve' | 'dispatch'; callId: string }) {
  const runs = await tx.aiRun.findMany({ where: { scopeId: root.scopeId, taskId: { in: [...taskIds] } },
    select: { id: true, scopeId: true, taskId: true }, take: 801 });
  if (runs.length > 800 || runs.some(run => run.scopeId !== root.scopeId || !taskIds.includes(run.taskId))
    || taskIds.some(id => !runs.some(run => run.taskId === id))) throw unavailable();
  const reservations = await tx.aiBudgetReservation.findMany({ where: { OR: [
    { runId: { in: runs.map(run => run.id) } },
    { accountingReceipts: { some: { scopeId: root.scopeId, taskId: { in: [...taskIds] } } } }
  ] }, take: maximumReservations + 1 });
  if (reservations.length > maximumReservations) throw unavailable();
  // Invocation 登记先于预占。只允许正在首次预占的原调用暂缺账行，其他缺口不能算作可用余额。
  const invocations = await tx.aiGatewayInvocation.findMany({ where: { scopeId: root.scopeId, taskId: { in: [...taskIds] } },
    take: maximumReservations + 1 });
  const byCall = new Map(invocations.map(row => [row.callId, row]));
  if (byCall.size !== invocations.length) throw unavailable();
  if (admission?.phase === 'reserve' && !byCall.delete(admission.callId)) throw unavailable();
  if (admission?.phase === 'dispatch' && !byCall.has(admission.callId)) throw unavailable();
  if (byCall.size !== reservations.length) throw unavailable();
  let total = 0n, professionals = 0n, consumed = 0n, reserved = 0n, pending = 0n;
  const reported = { settledCalls: 0, inputTokens: 0, outputTokens: 0 };
  for (const row of reservations) {
    const run = runs.find(run => run.id === row.runId);
    const invocation = byCall.get(row.callId);
    if (!run || row.scopeId !== root.scopeId || row.scopeKind !== 'TENANT' || row.workspaceId !== null
      || row.tenantId !== tenantId
      || row.actorId !== root.ownerId || !invocation || invocation.taskId !== run.taskId || invocation.runId !== run.id
      || invocation.scopeId !== row.scopeId || invocation.actorId !== row.actorId || invocation.stepId !== row.stepId
      || invocation.actionId !== row.actionId || invocation.callId !== row.requestId || invocation.callId !== row.idempotencyKey
      || invocation.sceneCode !== root.templateId || row.sceneCode !== root.templateId
      || !isGatewayConfig(invocation.configuration) || !('tenantId' in invocation.configuration)
      || invocation.configuration.tenantId !== tenantId || invocation.configuration.configRevision !== row.configRevision
      || invocation.configurationHash !== row.configurationHash
      || invocation.configurationHash !== requestFingerprint(invocation.configuration)
      || invocation.priceVersion !== row.priceVersion) throw unavailable();
    byCall.delete(row.callId);
    if (admission?.phase === 'dispatch' && row.callId === admission.callId
      && (row.status !== 'reserved' || row.dispatchState !== 'not_dispatched'
        || quantityAtoms(storedQuantity(row, false)) !== quantityAtoms(quantity))) throw unavailable();
    let measured: AiUsageQuantityDraft;
    if (row.status === 'released' || row.status === 'settled') {
      const final = await readFinalGatewayUsage(tx, invocation, 'TENANT', tenantId, row);
      if (!final || final.status !== row.status) throw unavailable();
      if (final.status === 'released') continue;
      reported.settledCalls++;
      reported.inputTokens += final.inputTokens;
      reported.outputTokens += final.outputTokens;
      measured = storedQuantity(row, true);
    } else {
      if (row.status !== 'reserved' && row.status !== 'pending_reconciliation'
        || row.status === 'reserved' && !['not_dispatched', 'dispatched'].includes(row.dispatchState)
        || row.status === 'pending_reconciliation' && row.dispatchState !== 'unknown'
        || row.actualTokens !== null || row.actualCalls !== null || row.actualMoney !== null) throw unavailable();
      measured = storedQuantity(row, false);
    }
    if (!sameUnit(measured, quantity)) throw unavailable();
    const used = quantityAtoms(measured);
    total += used;
    if (row.status === 'settled') consumed += used;
    else if (row.status === 'reserved') reserved += used;
    else pending += used;
    if (run.taskId !== root.rootTaskId) professionals += used;
  }
  // Missing evidence and empty or unrepresentable totals must not display as zero tokens.
  const reportedUsage = reported.settledCalls && Number.isSafeInteger(reported.inputTokens) && Number.isSafeInteger(reported.outputTokens)
    ? reported : undefined;
  return { count: reservations.length, usage: { total, professionals, consumed, reserved, pending }, reportedUsage };
}

/** Called by an authorized root reader with the complete membership from the same transaction. */
export async function readAiCollaborationModelUsage(tx: Tx, root: Root, taskIds: readonly string[], tenantId: string,
  limits: { total: AiUsageQuantityDraft; professionals?: AiUsageQuantityDraft; maximumReservations: number }) {
  if (!taskIds.includes(root.rootTaskId) || taskIds.length > 7 || new Set(taskIds).size !== taskIds.length
    || !Number.isSafeInteger(limits.maximumReservations) || limits.maximumReservations < 1 || limits.maximumReservations > 256
    || limits.professionals && !sameUnit(limits.total, limits.professionals)) throw unavailable();
  // An incomplete budget projection must not hide a separately authorized Core
  // receipt. Admission still calls readOriginalUsage directly and fails closed.
  const original = await readOriginalUsage(tx, root, taskIds, tenantId, limits.total, limits.maximumReservations).catch(error => {
    if (error instanceof BudgetError && error.code === 'UNAVAILABLE') return null;
    throw error;
  });
  if (!original) return null;
  const { usage } = original;
  const format = (atoms: bigint): AiUsageQuantityDraft => {
    if (atoms < 0n) throw unavailable();
    if (limits.total.unit === 'money') {
      const amount = (atoms / 1000000n).toString() + '.' + (atoms % 1000000n).toString().padStart(6, '0');
      return { ...limits.total, amount };
    }
    if (atoms > BigInt(Number.MAX_SAFE_INTEGER)) throw unavailable();
    return { unit: limits.total.unit, value: Number(atoms) };
  };
  const limit = quantityAtoms(limits.total), professional = limits.professionals && quantityAtoms(limits.professionals);
  // Released reservations still count toward the Gateway's bound on original attempts.
  return { consumed: format(usage.consumed), reserved: format(usage.reserved), pending: format(usage.pending),
    ...(original.reportedUsage && { reportedUsage: original.reportedUsage }),
    ...(professional !== undefined && { professionalRemaining: format(professional > usage.professionals ? professional - usage.professionals : 0n),
      reservationsRemaining: limits.maximumReservations - original.count }),
    remaining: format(limit > usage.total ? limit - usage.total : 0n), limit: limits.total };
}

function storedQuantity(row: Prisma.AiBudgetReservationGetPayload<{}>, actual: boolean): AiUsageQuantityDraft {
  const tokens = actual ? row.actualTokens : row.reservedTokens;
  const calls = actual ? row.actualCalls : row.reservedCalls;
  const money = actual ? row.actualMoney : row.reservedMoney;
  if (row.unitKind === 'tokens' && tokens !== null && tokens >= 0n && tokens <= BigInt(Number.MAX_SAFE_INTEGER)
    && calls === null && money === null && row.moneyCurrency === null) return { unit: 'tokens', value: Number(tokens) };
  if (row.unitKind === 'calls' && calls !== null && Number.isSafeInteger(calls) && calls >= 0
    && tokens === null && money === null && row.moneyCurrency === null) return { unit: 'calls', value: calls };
  if (row.unitKind === 'money' && money?.isFinite() && !money.isNegative() && money.decimalPlaces() <= 6
    && tokens === null && calls === null && /^[A-Z]{3}$/u.test(row.moneyCurrency ?? ''))
    return { unit: 'money', amount: money.toFixed(6), currency: row.moneyCurrency!, scale: 6 };
  throw unavailable();
}
