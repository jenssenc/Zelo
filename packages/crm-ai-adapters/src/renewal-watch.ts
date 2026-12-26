/** 销售助手只读巡检。计划使用北京时间，事件只认原结算收据。
 * 每轮只执行一次登记的订单核对。分析和待办仍由成员在原工作台交办、审批。 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_DELEGATION_MANDATE_VERSION, validateAiDelegationMandateDraft,
  type AiDelegationMandateDraft as Mandate, type AiWakeupTriggerEnvelopeDraft as Envelope } from '@rental-os/platform-contracts/ai-delegation-mandate';
import type { PlatformPrincipalAuthority, PlatformPrincipalLease } from '@rental-os/platform-server/principal';
import { dueAutomationSchedule, previewAutomationSchedule } from '@rental-os/platform-server/automation';
import { createAiEventWakeupBridge, createPrismaDelegationMandateStore, createPrismaDelegationWakeupStore,
  runDelegatedReadOn, readDelegationWakeupRecord, readDelegationActivePeriodsOn,
  type DelegationMandateService } from '@rental-os/ai-native-server/delegation';
import type { AiTaskTransactionBoundary } from '@rental-os/ai-native-server/task-transactions';
import { CRM_RENEWAL_PRESET, CRM_RENEWAL_READ, CRM_RENEWAL_WATCH_TRIGGERS } from '@rental-os/crm-core/contracts';
import { createCrmAgentGoalAuthority, type createCrmRenewalMappingReader } from '@rental-os/crm-core/collaboration';
import { readWatchPolicyOn, watchCallLimit } from './renewal-watch-policy';

type Tx = Prisma.TransactionClient;
type Actor = PlatformPrincipalLease['principal'];
type Reader = ReturnType<typeof createCrmRenewalMappingReader<Tx>>;
type Observation = Awaited<ReturnType<Reader['readOn']>>;
type Event = Pick<Prisma.AutomationEventGetPayload<{}>, 'id' | 'tenantId' | 'envelope' | 'occurredAt' | 'receiptReference'>;
export type RenewalWatchHost = {
  enabled: boolean;
  lock(tx: Tx, principal: Actor): Promise<PlatformPrincipalLease>;
  configuration(tx: Tx, lease?: PlatformPrincipalLease): Promise<{ templateVersion: string; templateDigest: string; configurationRevision: number }>;
  mapping(principals: Pick<PlatformPrincipalAuthority<Tx>, 'lock'>): Reader;
  verifyEvent(tx: Tx, row: Event): Promise<{ workspaceId?: string; orderId: string }>;
};
const scene = { code: 'crm.renewal.watch', version: '1' };
const day = 86400000, offset = 8 * 3600000;
const scanIntervalMs = 60000, scanPageSize = 20, roundTimeoutMs = 10000;
const denied = () => Error('AI_RENEWAL_WATCH_UNAVAILABLE');
export const watchRoleDigest = (user: PlatformPrincipalLease['user']) => hash({
  tenantId: user.tenantId, userId: user.id, permissions: [...user.permissions].sort(), dataScope: user.dataScope,
});
const subject = (m: Mandate): Actor => ({ tenantId: m.tenantId, subjectId: m.principal.userId, audience: 'operator' });
export const watchable = (m: Pick<Mandate, 'triggerAllowlist' | 'scope' | 'target' | 'presetRef' | 'principal' | 'autonomyBoundary' | 'allowedCapabilities'>) =>
  m.scope.kind === 'tenant' && m.principal.audience === 'operator' && m.target?.tenantId === m.scope.tenantId
  && m.target.coreId === 'crm' && m.target.objectType === 'customer' && !m.target.container && !!m.target.revision
  && m.autonomyBoundary === 'read' && m.presetRef.coreId === 'crm' && m.presetRef.presetId === CRM_RENEWAL_PRESET.presetId
  && m.allowedCapabilities.length === 1 && m.allowedCapabilities[0].id === CRM_RENEWAL_READ.id
  && m.allowedCapabilities[0].version === CRM_RENEWAL_READ.version
  && m.presetRef.templateVersion === CRM_RENEWAL_PRESET.templateVersion && m.triggerAllowlist.length === 1
  && CRM_RENEWAL_WATCH_TRIGGERS.some(trigger => hash(trigger) === hash(m.triggerAllowlist[0]));

function periodStart(window: Mandate['budget']['periodWindow'], now: Date) {
  const local = new Date(now.getTime() + offset);
  local.setUTCMinutes(0, 0, 0);
  if (window !== 'hourly') local.setUTCHours(0);
  if (window === 'weekly') local.setUTCDate(local.getUTCDate() - (local.getUTCDay() + 6) % 7);
  if (window === 'monthly') local.setUTCDate(1);
  return new Date(local.getTime() - offset);
}

// 只读投影与扣减沿用同一个北京时间窗口。跨月不能按固定天数折算。
function periodEnd(window: Mandate['budget']['periodWindow'], start: Date) {
  const next = new Date(start.getTime() + offset);
  if (window === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1);
  else if (window === 'hourly') next.setUTCHours(next.getUTCHours() + 1);
  else next.setUTCDate(next.getUTCDate() + (window === 'weekly' ? 7 : 1));
  return new Date(next.getTime() - offset);
}

const activeSince = (m: Mandate) => Math.max(Date.parse(m.updatedAt), Date.parse(m.validFrom));
function calendar(m: Mandate, startsAt = activeSince(m)) {
  return { kind: 'daily', timeZone: 'Asia/Shanghai', weekdays: [1, 2, 3, 4, 5], localTime: '09:00',
    startsAt: new Date(startsAt).toISOString(), endsAt: new Date(m.expiresAt).toISOString(),
    catchUp: 'latest', catchUpHours: 15, catchUpLimit: 1, missingTime: 'skip', repeatedTime: 'earlier', overlap: 'queue_one' };
}

function schedule(m: Mandate, now: Date): Envelope | undefined {
  const trigger = m.triggerAllowlist[0];
  if (trigger.kind !== 'schedule' || trigger.scheduleId !== 'weekday-09-00') return;
  const [due] = dueAutomationSchedule(calendar(m), new Date(activeSince(m) - 1).toISOString(), now.toISOString()).occurrences;
  if (!due) return;
  const eventKey = trigger.scheduleId + ':' + due.localDate;
  return { contractVersion: AI_DELEGATION_MANDATE_VERSION, tenantId: m.tenantId, trigger,
    eventKey, occurredAt: due.at, causalityChain: [{ origin: 'schedule', eventId: eventKey }] };
}

const watchTasks = (m: Mandate) => ({ policyId: m.mandateId, ownerId: m.principal.userId,
  ownerKind: 'AUTOMATION', audience: 'AUTOMATION', scopeKind: 'TENANT',
  scope: { kind: 'TENANT', tenantId: m.tenantId, workspaceId: null } } as const);
export const watchWakeups = (m: Mandate): Prisma.SystemParameterSetWhereInput => ({ tenantId: m.tenantId,
  module: { startsWith: 'ai-delegation-wakeup:' }, status: 'EFFECTIVE', AND: [
    { content: { path: ['schema'], equals: 'delegation-wakeup-1' } },
    { content: { path: ['mandateId'], equals: m.mandateId } },
  ] });

export const watchRecordSelect = { id: true, module: true, versionNo: true, content: true, createdAt: true } as const;
const roundSelect = {
  id: true, sceneCode: true, sceneVersion: true, status: true, inputRef: true, traceId: true, creationKey: true, inputHash: true,
  createdAt: true, inputRevision: true, policyRevision: true, policyExpiresAt: true,
  runs: { take: 2, select: { id: true, status: true, actorKind: true, actorId: true, sequence: true, endedAt: true,
    leaseOwnerId: true, leaseExpiresAt: true, _count: { select: { gatewayInvocations: true } } } },
  steps: { take: 2, select: { runId: true, sequence: true, inputRef: true, toolCode: true, toolVersion: true,
    status: true, effect: true, requestFingerprint: true, resultRef: true } }
} satisfies Prisma.AiTaskSelect;

type RoundTask = Prisma.AiTaskGetPayload<{ select: typeof roundSelect }>;
type WatchRow = Prisma.SystemParameterSetGetPayload<{ select: typeof watchRecordSelect }>;
function verifiedRound(task: RoundTask, m: Mandate, wakeupId: string) {
  const [run] = task.runs, [step] = task.steps;
  if (task.sceneCode !== scene.code || task.sceneVersion !== scene.version || task.status !== 'SUCCEEDED'
    || !wakeupId || task.inputRef !== wakeupId || task.traceId !== wakeupId || !task.inputHash || task.policyRevision !== task.inputRevision
    || !task.policyRevision || task.policyRevision > m.revision || task.policyExpiresAt?.getTime() !== Date.parse(m.expiresAt)
    || task.runs.length !== 1 || run.sequence !== 1 || run.status !== 'SUCCEEDED' || !run.endedAt
    || run.leaseOwnerId !== null || run.leaseExpiresAt !== null || run.actorKind !== 'AUTOMATION'
    || run.actorId !== m.principal.userId || run._count.gatewayInvocations !== 0
    || task.steps.length !== 1 || step.runId !== run.id || step.sequence !== 1 || step.inputRef !== wakeupId
    || step.toolCode !== CRM_RENEWAL_READ.id || step.toolVersion !== CRM_RENEWAL_READ.version
    || step.requestFingerprint !== task.inputHash || step.status !== 'SUCCEEDED' || step.effect !== 'NONE'
    || !step.resultRef || !/^[a-f0-9]{64}$/.test(step.resultRef)) return null;
  return { runId: run.id, finishedAt: run.endedAt.toISOString(), resultHash: step.resultRef };
}

/** 一个原 Task 对应一次能力调用。只有全部原 Step 和派发能互证、无模型调用，才可认定零 token。 */
export async function readWatchUsage(tx: Tx, m: Mandate, now: Date) {
  const unavailable = { available: false } as const;
  if (!watchable(m) || m.budget.period.maxCalls > 200 || m.budget.perWakeup.maxCalls !== 1
    || [m.budget.period, m.budget.perWakeup].some(limit => limit.maxMoneyMinorUnits !== undefined
      || limit.maxInputTokens !== 0 || limit.maxOutputTokens !== 0)) return unavailable;
  const start = periodStart(m.budget.periodWindow, now);
  // 失联记录保留原值。即使已经跨期，也必须能逐键核实同一笔只读执行，才允许继续使用额度。
  const unknown = await tx.systemParameterSet.findMany({ where: { ...watchWakeups(m), content: { path: ['status'], equals: 'unknown' } },
    select: watchRecordSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 201 });
  if (unknown.length > 200) return unavailable;
  const recovered = new Set<string>();
  let latestRecovered: WatchRow | undefined;
  const originals = new Map<string, { wakeupId: string; createdAt: Date }>();
  if (unknown.length) {
    const verified = await originalRounds(tx, m, unknown).catch(() => undefined);
    if (!verified) return unavailable;
    for (const [index, { record, round }] of verified.entries()) {
      if (record.status !== 'unknown' || !round) return unavailable;
      recovered.add(record.wakeupId);
      // 同窗口事件保留独立回执，只按第一条事件的派发键计一次。
      if (record.batchId) continue;
      const row = unknown[index];
      latestRecovered ??= row;
      if (row.createdAt >= start) originals.set(record.dispatchKey, { wakeupId: record.wakeupId, createdAt: row.createdAt });
    }
  }
  const tasks = await tx.aiTask.findMany({ where: { ...watchTasks(m), createdAt: { gte: start } }, take: 201, select: roundSelect });
  const dispatches = await tx.systemParameterSet.findMany({ where: { ...watchWakeups(m), createdAt: { gte: start },
    content: { path: ['status'], equals: 'dispatched' } }, select: watchRecordSelect, take: 201 });
  if (tasks.length > 200 || dispatches.length + originals.size !== tasks.length) return unavailable;
  for (const row of dispatches) {
    const record = readDelegationWakeupRecord(row, m.tenantId, m.mandateId);
    if (!record || record.status !== 'dispatched' || originals.has(record.dispatchKey)) return unavailable;
    originals.set(record.dispatchKey, { wakeupId: record.wakeupId, createdAt: row.createdAt });
  }
  for (const task of tasks) {
    if (!task.creationKey) return unavailable;
    const original = originals.get(task.creationKey);
    // 两者均使用同一 PostgreSQL 事务的 CURRENT_TIMESTAMP，防止跨批次借用旧收据。
    if (!original || original.createdAt.getTime() !== task.createdAt.getTime()
      || !verifiedRound(task, m, original.wakeupId)) return unavailable;
    originals.delete(task.creationKey);
  }
  return { available: true, readWithoutModel: true, recovered, latestRecovered,
    periodCallsUsed: tasks.length, periodInputTokensUsed: 0, periodOutputTokensUsed: 0,
    period: { start: start.toISOString(), end: periodEnd(m.budget.periodWindow, start).toISOString() } } as const;
}

export async function watchOccupancy(tx: Tx, mandate: Mandate) {
  const rows = await tx.aiTask.groupBy({ by: ['status'], where: { ...watchTasks(mandate),
    status: { in: ['QUEUED', 'RUNNING', 'CANCEL_REQUESTED', 'WAITING_INPUT', 'WAITING_CONFIRMATION', 'WAITING_EXTERNAL'] } }, _count: true });
  let activeRunningCount = 0, waitingHumanOrExternalCount = 0;
  for (const row of rows) {
    if (row.status.startsWith('WAITING_')) waitingHumanOrExternalCount += row._count;
    else activeRunningCount += row._count;
  }
  return { activeRunningCount, waitingHumanOrExternalCount };
}

// 按原订单的完成时刻限定事件范围，历史结算或其他版本不会挤占本次窗口。
async function settlementWindow(tx: Tx, m: Mandate, observation: Observation, now: Date, host: RenewalWatchHost,
  eligible = (at: number) => at >= activeSince(m)) {
  const trigger = m.triggerAllowlist[0];
  if (trigger.kind !== 'domain_event') throw denied();
  const completed = observation.sources.filter(({ source }) => {
    const at = source.fields.completedAt;
    return source.fields.status === 'completed' && typeof at === 'string'
      && eligible(Date.parse(at)) && Date.parse(at) <= now.getTime();
  });
  const matches: { row: Event & { replayUntil: Date }; source: Observation['sources'][number]['source'] }[] = [];
  if (!completed.length) return { matches, unverified: 0 };
  const rows = await tx.automationEvent.findMany({ where: { tenantId: m.tenantId, coreId: trigger.coreId,
    eventType: trigger.eventType, eventVersion: trigger.eventVersion, state: 'recorded', handoff: 'original_receipt',
    OR: completed.map(({ source }) => ({ AND: [
      { occurredAt: new Date(String(source.fields.completedAt)) },
      { envelope: { path: ['object', 'objectId'], equals: source.reference.objectId } },
      { envelope: { path: ['object', 'container', 'id'], equals: source.reference.container!.id } }
    ] })) }, take: 11, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: {
      id: true, tenantId: true, envelope: true, occurredAt: true, receiptReference: true, fingerprint: true, replayUntil: true } });
  if (rows.length > completed.length) throw denied();
  // 触发和覆盖检查共用原收据验证。重复事件不能替另一张订单抵消一次缺检。
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.receiptReference || hash(row.envelope) !== row.fingerprint) continue;
    const ref = await host.verifyEvent(tx, row);
    const source = completed.find(item => item.source.reference.objectId === ref.orderId
      && item.source.reference.container?.id === ref.workspaceId && item.source.fields.completedAt === row.occurredAt.toISOString());
    const key = JSON.stringify([ref.workspaceId, ref.orderId]);
    if (!source || seen.has(key)) throw denied();
    seen.add(key);
    matches.push({ row, source: source.source });
  }
  return { matches, unverified: completed.length - matches.length };
}

// 只在原受权对象窗口内确认具体事件。键、时间、因果链和结算收据全部取自原事件。
async function settlements(tx: Tx, host: RenewalWatchHost, m: Mandate, observation: Observation, now: Date) {
  const trigger = m.triggerAllowlist[0];
  const { matches } = await settlementWindow(tx, m, observation, now, host);
  const result: { envelope: Envelope; replayUntil: Date }[] = [];
  for (const { row, source } of matches) {
    if (row.replayUntil <= now) continue;
    result.push({ replayUntil: row.replayUntil, envelope: { contractVersion: AI_DELEGATION_MANDATE_VERSION, tenantId: m.tenantId, eventKey: row.id,
      occurredAt: row.occurredAt.toISOString(), trigger, sourceRef: source.reference,
      causalityChain: [{ origin: 'external_event', eventId: row.id }] } });
  }
  return result;
}

/** 候选来自按发生时间、原事件键排序的有界窗口。按原顺序分批后优先核对最早到期的整批，
 * 未选批次仍在原事件源里，不能因为等待合并而错过另一个窗口的重放期限。 */
export function nextWatchBatch(m: Mandate, events: readonly Envelope[], deadlines: ReadonlyMap<string, Date>, now: Date) {
  const { coalesceWindowMs, maxCoalescedEventsPerBatch } = m.concurrency;
  const expires = Date.parse(m.expiresAt);
  const batches: { first: Envelope; related: Envelope[]; windowEnd: number; deadline: number }[] = [];
  for (const event of events) {
    if (event.trigger.kind === 'schedule') return { first: event, related: [] };
    const deadline = Math.min(expires, deadlines.get(event.eventKey)?.getTime() ?? 0);
    if (!(deadline > now.getTime())) continue;
    const at = Date.parse(event.occurredAt);
    const batch = batches.at(-1);
    if (!batch || at >= batch.windowEnd || batch.related.length + 1 >= maxCoalescedEventsPerBatch) {
      batches.push({ first: event, related: [], windowEnd: at + coalesceWindowMs, deadline });
    } else {
      batch.related.push(event);
      batch.deadline = Math.min(batch.deadline, deadline);
    }
  }
  // 已闭合的批次可立即派发。同一截止时刻优先较早的原事件。
  return batches.filter(batch => batch.related.length + 1 === maxCoalescedEventsPerBatch
    || batch.windowEnd <= now.getTime() || now.getTime() + scanIntervalMs + roundTimeoutMs >= batch.deadline)
    .sort((a, b) => a.deadline - b.deadline)[0];
}

async function watchRows(tx: Tx, m: Mandate, keys: string[]) {
  if (!keys.length) return [];
  return tx.systemParameterSet.findMany({ where: { ...watchWakeups(m),
    OR: keys.map(key => ({ content: { path: ['eventKey'], equals: key } })) },
    take: keys.length + 1, select: watchRecordSelect });
}

/** 在已核权的委托快照中，按原事件、同一批次和同事务原任务核对。一个合并批次只读一次任务。 */
async function originalRounds(tx: Tx, m: Mandate, rows: WatchRow[]) {
  const byEvent = new Map<string, { record: NonNullable<ReturnType<typeof readDelegationWakeupRecord>>; createdAt: Date }>();
  const collect = (row: WatchRow) => {
    const record = readDelegationWakeupRecord(row, m.tenantId, m.mandateId);
    if (!record || byEvent.has(record.eventKey)) throw denied();
    byEvent.set(record.eventKey, { record, createdAt: row.createdAt });
    return record;
  };
  const requested = rows.map(collect);
  // 首事件可能已移出本次获权的订单范围。只查询原批次凭据，不返回其业务信息。
  const missing = new Set(requested.flatMap(row => row.batchId && !byEvent.has(row.batchId) ? [row.batchId] : []));
  for (const row of await watchRows(tx, m, [...missing])) collect(row);
  const keys = [...new Set(requested.map(row => row.dispatchKey))];
  const tasks = keys.length ? await tx.aiTask.findMany({ where: { ...watchTasks(m), archivedAt: null,
    creationKey: { in: keys } }, select: roundSelect, take: keys.length + 1 }) : [];
  const byDispatch = new Map(tasks.map(task => [task.creationKey, task]));
  if (tasks.length !== byDispatch.size || tasks.length > keys.length) throw denied();
  return requested.map(record => {
    const first = byEvent.get(record.batchId ?? record.eventKey);
    const task = byDispatch.get(record.dispatchKey);
    if (!first || first.record.batchId || first.record.dispatchKey !== record.dispatchKey
      || first.record.status !== 'dispatched' && first.record.status !== 'unknown'
      || !task || task.createdAt.getTime() !== first.createdAt.getTime()) return { record };
    if (record.batchId) {
      const start = Date.parse(first.record.occurredAt ?? ''), at = Date.parse(record.occurredAt ?? '');
      if (m.triggerAllowlist[0].kind !== 'domain_event' || m.concurrency.maxCoalescedEventsPerBatch < 2
        || !(at >= start && at < start + m.concurrency.coalesceWindowMs)
        || byEvent.get(record.eventKey)!.createdAt.getTime() !== first.createdAt.getTime()
        || (record.status === 'coalesced' ? first.record.status !== 'dispatched' : first.record.status !== 'unknown')) return { record };
    }
    const proof = verifiedRound(task, m, first.record.wakeupId);
    return { record, round: proof ? { task, proof } : undefined };
  });
}

/** 只比对触发、原派发和已结束的核对步骤，不补跑。时刻表最多回看七天，
 * 订单事件只看当前获权的显式关系。暂停和撤销不抹去先前的漏检。 */
export async function readWatchCoverage(tx: Tx, m: Mandate, now: Date, observation?: Observation, host?: RenewalWatchHost) {
  const trigger = m.triggerAllowlist[0];
  if (!watchable(m)) return;
  const { periods, truncated } = await readDelegationActivePeriodsOn(tx, m);
  const last = periods.at(-1);
  if (!last) return;
  const expires = Date.parse(m.expiresAt);
  const through = new Date(Math.min(now.getTime(), last.end - 1));
  const since = trigger.kind === 'schedule' ? Math.max(periods[0].start, through.getTime() - 7 * day) : periods[0].start;
  if (through.getTime() < since) return;
  const activeAt = (at: number) => periods.find(period => period.start <= at && at < period.end);
  const from = new Date(since).toISOString();
  const coverage = { from, through: through.toISOString(), nextAt: null as string | null, firstDeadline: null as string | null,
    awaiting: 0, missed: 0, interrupted: 0, unverified: 0, firstGapAt: null as string | null,
    partial: observation?.mappingCoverage !== 'complete', historyTruncated: truncated && since === periods[0].start };
  const expected = new Map<string, { at: string; deadline: number; period: typeof last }>();
  if (trigger.kind === 'schedule') {
    const timetable = calendar(m, since);
    if (m.status === 'active' && now.getTime() < expires) {
      const next = previewAutomationSchedule(calendar(m), coverage.through, new Date(now.getTime() + 7 * day).toISOString(), 1);
      coverage.nextAt = next.occurrences[0]?.at ?? null;
    }
    const recent = previewAutomationSchedule(timetable, new Date(since - 1).toISOString(), coverage.through);
    for (const slot of recent.occurrences) {
      const at = Date.parse(slot.at), period = activeAt(at);
      if (!period) continue;
      const key = trigger.scheduleId + ':' + slot.localDate;
      expected.set(key, { at: slot.at, deadline: at + timetable.catchUpHours * 3600000, period });
    }
  } else {
    if (!observation?.sources.length || !host) return;
    const { matches, unverified } = await settlementWindow(tx, m, observation, through, host, at => !!activeAt(at));
    coverage.unverified = unverified;
    for (const { row } of matches) {
      const period = activeAt(row.occurredAt.getTime());
      if (!period) throw denied();
      expected.set(row.id, { at: row.occurredAt.toISOString(), deadline: row.replayUntil.getTime(), period });
    }
  }
  if (!expected.size) return coverage;
  const records = await watchRows(tx, m, [...expected.keys()]);
  for (const { record, round } of await originalRounds(tx, m, records)) {
    const slot = expected.get(record.eventKey)!;
    if (!slot) throw denied();
    if (!round || round.task.policyRevision !== slot.period.revision
      || Date.parse(record.occurredAt ?? '') !== Date.parse(slot.at)) coverage.unverified++;
    expected.delete(record.eventKey);
  }
  for (const slot of expected.values()) {
    // 成员在补检窗口关闭前主动停止，与到期仍未派发分开。恢复只处理恢复时刻后的事件。
    if (slot.period.end < expires && slot.period.end < slot.deadline) {
      coverage.interrupted++;
    } else if (slot.deadline > now.getTime() && slot.period.end > now.getTime()) {
      coverage.awaiting++;
      const deadline = new Date(Math.min(slot.deadline, expires)).toISOString();
      if (!coverage.firstDeadline || deadline < coverage.firstDeadline) coverage.firstDeadline = deadline;
    } else {
      coverage.missed++;
      coverage.firstGapAt ??= slot.at;
    }
  }
  return coverage;
}

function summary(observation: Observation, at: Date) {
  const until = at.getTime() + 7 * day;
  const due = observation.sources.filter(({ source }) => {
    const end = source.fields.endAt;
    return typeof end === 'string' && Date.parse(end) >= at.getTime() && Date.parse(end) < until;
  });
  return { observationHash: observation.hash, count: observation.sources.length, due: due.length,
    partial: observation.mappingCoverage === 'partial' };
}

export async function watchReceipt(tx: Tx, m: Mandate, eventKey: string, observation?: Observation, known?: WatchRow) {
  const rows = known ? [known] : await watchRows(tx, m, [eventKey]);
  if (rows.length !== 1) return null;
  const [{ record, round }] = await originalRounds(tx, m, rows);
  if (!round || record.eventKey !== eventKey) return null;
  const { task, proof } = round;
  const result = observation && summary(observation, task.createdAt);
  const verified = result && hash(result) === proof.resultHash;
  const receiptSummary = verified ? '核对 ' + result.count + ' 条已关联订单，检查时起 7 天内约定到期的有 '
    + result.due + ' 条' + (result.partial ? '（仅部分可见）' : '') : '原核对已结束，当前客户或关联订单依据需重新核实';
  // 消息中心只消费类别。原依据已变化时不再传递上轮是否有临期订单。
  const review = !verified ? 'sources_changed' as const : result.due > 0 ? 'result' as const : undefined;
  return { wakeupId: record.wakeupId, dispatchKey: record.dispatchKey,
    round: { taskId: task.id, runId: proof.runId, finishedAt: proof.finishedAt, roundStatus: 'succeeded' as const,
      receiptSummary, ...(review && { review }) } };
}

export function createRenewalWatch(input: {
  db: PrismaClient; clock(): Date; host: RenewalWatchHost; transactions: AiTaskTransactionBoundary<Tx>;
  access: Parameters<typeof createCrmAgentGoalAuthority<Tx>>[0]['access'];
  service(tenantId: string, tx: Tx, verify: (m: Mandate) => Promise<void>, effectivePeriodCalls: number): DelegationMandateService<Tx>;
}) {
  const { db, clock, host, transactions } = input;
  let after = '', stopped = false, timer: ReturnType<typeof setInterval> | undefined, active: Promise<void> | undefined;
  let lastScanAt: string | null = null, sourceUnavailable = false;
  async function check(tenantId: string, mandateId: string, principal: Actor) {
    await db.$transaction(async tx => {
      const signed = await host.lock(tx, principal);
      const store = createPrismaDelegationMandateStore<Tx>({ tenantId, withTransaction: work => work(tx) });
      const mandate = await store.lockMandateIn(tx, tenantId, mandateId);
      const now = clock();
      if (!mandate || !watchable(mandate) || mandate.status !== 'active' || mandate.principal.userId !== principal.subjectId
        || now.getTime() >= Date.parse(mandate.expiresAt) || Date.parse(mandate.validFrom) > now.getTime()) return;
      const scheduled = schedule(mandate, now);
      if (mandate.triggerAllowlist[0].kind === 'schedule' && !scheduled) return;
      // 在读取客户和订单前先核企业开关。派发门禁仍需在原事务内核算实际用量。
      const effectivePeriodCalls = watchCallLimit(await readWatchPolicyOn(tx, tenantId), mandate);
      if (!effectivePeriodCalls) return;
      const principals: Pick<PlatformPrincipalAuthority<Tx>, 'lock'> = { async lock(native, actor, tenant, member) {
        if (native !== tx || tenant !== tenantId || member || actor.subjectId !== principal.subjectId
          || actor.tenantId !== tenantId || actor.audience !== 'operator') throw denied();
        return signed;
      } };
      const verify = async (m: Mandate) => {
        if (stopped || hash(m) !== hash(mandate)) throw denied();
        const current = await signed.revalidate();
        if (m.principal.rolePolicyDigest !== watchRoleDigest(current)) throw denied();
        const config = await host.configuration(tx, signed);
        if (m.presetRef.templateDigest !== config.templateDigest || m.presetRef.templateVersion !== config.templateVersion) throw denied();
        const access = await createCrmAgentGoalAuthority({ principals, access: input.access }).human(tx, principal, 'run');
        await access.revalidate();
      };
      const mandates = input.service(tenantId, tx, verify, effectivePeriodCalls);
      const mapping = host.mapping(principals);
      const confirmed = new Map<string, Envelope>();
      const deadlines = new Map<string, Date>();
      // 等待锁、核对用量或读取原订单期间可能跨过补检或事件重放截止时间。
      const open = (event: Envelope, at: Date) => event.trigger.kind === 'schedule'
        ? schedule(mandate, at)?.eventKey === event.eventKey
        : (deadlines.get(event.eventKey)?.getTime() ?? 0) > at.getTime();
      const wakeups = createPrismaDelegationWakeupStore<Tx>({ tenantId, withTransaction: work => work(tx), sources: {
        async listCandidateMandatesIn() { return [mandate]; },
        async verifyTriggerIn(native, m, event) {
          const trusted = confirmed.get(event.eventKey);
          if (native !== tx || !trusted || hash(event) !== hash(trusted) || m.revision !== mandate.revision || !open(trusted, clock())) return 'unavailable';
          return 'current';
        },
        readSlotOccupancyIn: native => watchOccupancy(native, mandate),
        // 本轮按原事件时间一次核对闭合批次。迟到事件重新核验，不能追加到已交付的历史结果。
        async findOpenCoalesceBatchIn() { return null; },
        async appendToCoalesceBatchIn() { throw denied(); }
      } });
      if (scheduled && await wakeups.findWakeupByEventKeyIn(tx, tenantId, mandateId, scheduled.eventKey)) return;
      await verify(mandate);
      const original = await mapping.readOn(tx, principal, mandate.target!.objectId);
      if (!original.sources.length) return;
      if (scheduled) confirmed.set(scheduled.eventKey, scheduled);
      else for (const { envelope, replayUntil } of await settlements(tx, host, mandate, original, now)) {
        if (await wakeups.findWakeupByEventKeyIn(tx, tenantId, mandateId, envelope.eventKey)) continue;
        confirmed.set(envelope.eventKey, envelope);
        deadlines.set(envelope.eventKey, replayUntil);
      }
      const batch = nextWatchBatch(mandate, [...confirmed.values()], deadlines, clock());
      if (!batch) return;
      const { first, related } = batch;
      const bridge = createAiEventWakeupBridge({ mandates, store: wakeups, clock: () => clock().toISOString(), dispatcher: {
        async dispatchWakeupRunIn(native, request) {
          const { dispatchKey, wakeupId, eventKeys, nextCausalityChain, wakeupLimit } = request;
          if (wakeupLimit.maxCalls !== 1 || wakeupLimit.maxInputTokens !== 0 || wakeupLimit.maxOutputTokens !== 0
            || wakeupLimit.maxMoneyMinorUnits !== undefined) throw denied();
          const events = eventKeys.map(key => confirmed.get(key));
          if (events.some(event => !event)) throw denied();
          const inputHash = hash({ target: mandate.target, observation: original.hash, events, nextCausalityChain });
          const result = await runDelegatedReadOn(native, { db, transactions, clock, scene, mandate, capability: CRM_RENEWAL_READ,
            dispatchKey, wakeupId, inputHash,
            async authorizeOn() {
              if (stopped) throw denied();
              const user = await signed.revalidate();
              return { permissions: user.permissions.filter(p => p === 'crm:agent:run' || p === 'crm:agent:read'),
                dataScope: user.dataScope, locationScope: { mode: 'selected', locationIds: [] } };
            },
            async readOn(database) {
              const current = await mapping.revalidateOn(database, principal, original);
              const task = await database.aiTask.findFirstOrThrow({ where: { ...watchTasks(mandate), creationKey: dispatchKey,
                inputRef: wakeupId, inputHash }, select: { createdAt: true } });
              // 两张原表均以 PostgreSQL 的事务开始时间入账。锁等待跨期时回滚，留待下次按原事件核对。
              if (periodStart(mandate.budget.periodWindow, task.createdAt).getTime()
                !== periodStart(mandate.budget.periodWindow, now).getTime()) throw denied();
              return { resultHash: hash(summary(current, task.createdAt)) };
            }
          });
          await verify(mandate);
          return result;
        }
      } });
      const [outcome] = await bridge.handleTrigger(first, related);
      if (outcome?.disposition === 'dispatched') {
        const receipt = await watchReceipt(tx, mandate, first.eventKey, original);
        const finished = clock();
        if (!receipt || receipt.dispatchKey !== outcome.dispatchKey || receipt.wakeupId !== outcome.wakeupId
          || receipt.round.taskId !== outcome.taskId || receipt.round.runId !== outcome.runId
          || !open(first, finished) || related.some(event => !open(event, finished))
          || finished < now || now < periodStart(mandate.budget.periodWindow, finished)
          || finished.getTime() >= Date.parse(mandate.expiresAt) || stopped) throw denied();
      }
    }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: roundTimeoutMs });
  }
  async function tick() {
    // 存量委托允许带时区偏移。分页前按实际时刻筛选，单条时间损坏也不能阻断其他租户的巡检。
    const at = clock().toISOString();
    const rows = await db.$queryRaw<{ id: string; tenantId: string; content: Prisma.JsonValue }[]>
      `SELECT "id", "tenantId", "content" FROM "SystemParameterSet"
       WHERE "id" > ${after} AND "status" = 'effective' AND "module" LIKE 'ai-delegation-head:%'
         AND "content"->>'schema' = 'delegation-head-1'
         AND "content"#>>'{mandate,presetRef,coreId}' = 'crm'
         AND "content"#>>'{mandate,presetRef,presetId}' = ${CRM_RENEWAL_PRESET.presetId}
         AND "content"#>>'{mandate,status}' = 'active'
         AND CASE WHEN pg_input_is_valid("content"#>>'{mandate,validFrom}', 'timestamptz')
                   AND pg_input_is_valid("content"#>>'{mandate,expiresAt}', 'timestamptz')
              THEN ("content"#>>'{mandate,validFrom}')::timestamptz <= ${at}::timestamptz
               AND ("content"#>>'{mandate,expiresAt}')::timestamptz > ${at}::timestamptz ELSE false END
       ORDER BY "id" LIMIT ${scanPageSize + 1}`;
    // 只记录本进程对委托源的观察，不用扫描成功推断某个租户或用户已办理。
    lastScanAt = clock().toISOString();
    sourceUnavailable = false;
    for (const row of rows.slice(0, scanPageSize)) {
      if (stopped) return;
      after = row.id;
      const m = (row.content as Prisma.JsonObject)?.mandate;
      if (!validateAiDelegationMandateDraft(m) || m.tenantId !== row.tenantId || !watchable(m)) continue;
      try {
        if (m.triggerAllowlist[0].kind === 'schedule' && !schedule(m, clock())) continue;
        await check(row.tenantId, m.mandateId, subject(m));
      }
      catch { console.warn('crm_renewal_watch_round_unavailable'); }
    }
    // 多看一条判断是否还需续页，整页恰好是末页时下一轮直接从头扫描。
    if (rows.length <= scanPageSize) after = '';
  }
  return {
    watchStatus() {
      if (!host.enabled) return { state: 'disabled', lastScanAt } as const;
      if (stopped) return { state: 'stopped', lastScanAt } as const;
      if (sourceUnavailable) return { state: 'unavailable', lastScanAt } as const;
      return { state: lastScanAt ? 'observed' : 'starting', lastScanAt } as const;
    },
    onApplicationBootstrap() {
      if (!host.enabled || stopped || timer) return;
      const start = () => {
        if (!active && !stopped) active = tick().catch(() => {
          sourceUnavailable = true;
          console.warn('crm_renewal_watch_source_unavailable');
        })
          .finally(() => { active = undefined; });
      };
      timer = setInterval(start, scanIntervalMs);
      timer.unref();
      start();
    },
    async onModuleDestroy() {
      stopped = true;
      if (timer) clearInterval(timer);
      await active;
    }
  };
}
