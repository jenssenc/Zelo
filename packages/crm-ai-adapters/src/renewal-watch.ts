/** 销售助手只读巡检。计划使用北京时间，事件只认原结算收据。
 * 每轮只执行一次登记的订单核对。分析和待办仍由成员在原工作台交办、审批。 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_DELEGATION_MANDATE_VERSION, validateAiDelegationMandateDraft,
  type AiDelegationMandateDraft as Mandate, type AiWakeupTriggerEnvelopeDraft as Envelope } from '@rental-os/platform-contracts/ai-delegation-mandate';
import type { PlatformPrincipalAuthority, PlatformPrincipalLease } from '@rental-os/platform-server/principal';
import { dueAutomationSchedule } from '@rental-os/platform-server/automation';
import { createAiEventWakeupBridge, createPrismaDelegationMandateStore, createPrismaDelegationWakeupStore,
  runDelegatedReadOn, readDelegationWakeupRecord, type DelegationMandateService } from '@rental-os/ai-native-server/delegation';
import type { AiTaskTransactionBoundary } from '@rental-os/ai-native-server/task-transactions';
import { CRM_RENEWAL_PRESET, CRM_RENEWAL_READ, CRM_RENEWAL_WATCH_TRIGGERS } from '@rental-os/crm-core/contracts';
import { createCrmAgentGoalAuthority, type createCrmRenewalMappingReader } from '@rental-os/crm-core/collaboration';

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

function schedule(m: Mandate, now: Date): Envelope | undefined {
  const trigger = m.triggerAllowlist[0];
  if (trigger.kind !== 'schedule' || trigger.scheduleId !== 'weekday-09-00') return;
  const startsAt = new Date(Math.max(Date.parse(m.updatedAt), Date.parse(m.validFrom))).toISOString();
  const [due] = dueAutomationSchedule({ kind: 'daily', timeZone: 'Asia/Shanghai', weekdays: [1, 2, 3, 4, 5],
    localTime: '09:00', startsAt, endsAt: new Date(m.expiresAt).toISOString(), catchUp: 'latest', catchUpHours: 15,
    catchUpLimit: 1, missingTime: 'skip', repeatedTime: 'earlier', overlap: 'queue_one' },
  new Date(Date.parse(startsAt) - 1).toISOString(), now.toISOString()).occurrences;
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
  id: true, sceneCode: true, sceneVersion: true, status: true, inputRef: true, creationKey: true, inputHash: true,
  createdAt: true, inputRevision: true, policyRevision: true, policyExpiresAt: true,
  runs: { take: 2, select: { id: true, status: true, actorKind: true, actorId: true, sequence: true, endedAt: true,
    leaseOwnerId: true, leaseExpiresAt: true, _count: { select: { gatewayInvocations: true } } } },
  steps: { take: 2, select: { runId: true, sequence: true, inputRef: true, toolCode: true, toolVersion: true,
    status: true, effect: true, requestFingerprint: true, resultRef: true } }
} satisfies Prisma.AiTaskSelect;

function verifiedRound(task: Prisma.AiTaskGetPayload<{ select: typeof roundSelect }>, m: Mandate, wakeupId?: string) {
  const [run] = task.runs, [step] = task.steps;
  if (task.sceneCode !== scene.code || task.sceneVersion !== scene.version || task.status !== 'SUCCEEDED'
    || !wakeupId || task.inputRef !== wakeupId || !task.inputHash || task.policyRevision !== task.inputRevision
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
  const unresolved = await tx.systemParameterSet.findFirst({ where: { ...watchWakeups(m), content: { path: ['status'], equals: 'unknown' } }, select: { id: true } });
  if (unresolved) return unavailable;
  const tasks = await tx.aiTask.findMany({ where: { ...watchTasks(m), createdAt: { gte: start } }, take: 201, select: roundSelect });
  const dispatches = await tx.systemParameterSet.findMany({ where: { ...watchWakeups(m), createdAt: { gte: start },
    content: { path: ['status'], equals: 'dispatched' } }, select: watchRecordSelect, take: 201 });
  if (tasks.length > 200 || dispatches.length !== tasks.length) return unavailable;
  const originals = new Map<string, string>();
  for (const row of dispatches) {
    const record = readDelegationWakeupRecord(row, m.tenantId, m.mandateId);
    if (!record || record.status !== 'dispatched' || originals.has(record.dispatchKey)) return unavailable;
    originals.set(record.dispatchKey, record.wakeupId);
  }
  for (const task of tasks) {
    if (!task.creationKey || !verifiedRound(task, m, originals.get(task.creationKey))) return unavailable;
    originals.delete(task.creationKey);
  }
  return { available: true, readWithoutModel: true, periodCallsUsed: tasks.length, periodInputTokensUsed: 0, periodOutputTokensUsed: 0 } as const;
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

// 只在原受权对象窗口内确认具体事件。键、时间、因果链和结算收据全部取自原事件。
async function settlements(tx: Tx, host: RenewalWatchHost, m: Mandate, observation: Observation, now: Date) {
  const trigger = m.triggerAllowlist[0];
  if (trigger.kind !== 'domain_event') return [];
  const completed = observation.sources.filter(item => item.source.fields.status === 'completed');
  if (!completed.length) return [];
  const start = new Date(Math.max(Date.parse(m.validFrom), Date.parse(m.updatedAt)));
  const rows = await tx.automationEvent.findMany({ where: { tenantId: m.tenantId, coreId: trigger.coreId,
    eventType: trigger.eventType, eventVersion: trigger.eventVersion, state: 'recorded', handoff: 'original_receipt',
    occurredAt: { gte: start, lte: now }, replayUntil: { gt: now },
    OR: completed.map(({ source }) => ({ AND: [
      { envelope: { path: ['object', 'objectId'], equals: source.reference.objectId } },
      { envelope: { path: ['object', 'container', 'id'], equals: source.reference.container!.id } }
    ] })) }, take: 11, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] });
  if (rows.length > 10) throw denied();
  const result: Envelope[] = [];
  for (const row of rows) {
    if (!row.receiptReference || hash(row.envelope) !== row.fingerprint) throw denied();
    const ref = await host.verifyEvent(tx, row);
    const source = completed.find(item => item.source.reference.objectId === ref.orderId
      && item.source.reference.container?.id === ref.workspaceId && item.source.fields.completedAt === row.occurredAt.toISOString());
    if (!source) throw denied();
    result.push({ contractVersion: AI_DELEGATION_MANDATE_VERSION, tenantId: m.tenantId, eventKey: row.id,
      occurredAt: row.occurredAt.toISOString(), trigger, sourceRef: source.source.reference,
      causalityChain: [{ origin: 'external_event', eventId: row.id }] });
  }
  return result;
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

export async function watchResult(tx: Tx, m: Mandate, dispatchKey: string, wakeupId: string, observation?: Observation) {
  const row = await tx.aiTask.findFirst({ where: { ...watchTasks(m), inputRef: wakeupId, creationKey: dispatchKey,
    archivedAt: null }, select: roundSelect });
  if (!row) return null;
  const proof = verifiedRound(row, m, wakeupId);
  if (!proof) return null;
  let receiptSummary = '原核对已结束，当前客户或关联订单依据需重新核实';
  if (observation) {
    const result = summary(observation, row.createdAt);
    if (hash(result) === proof.resultHash) receiptSummary = '核对 ' + result.count + ' 条已关联订单，约定结束日在未来 7 天内的有 '
      + result.due + ' 条' + (result.partial ? '（仅部分可见）' : '');
  }
  return { taskId: row.id, runId: proof.runId, finishedAt: proof.finishedAt, roundStatus: 'succeeded' as const, receiptSummary };
}

export function createRenewalWatch(input: {
  db: PrismaClient; clock(): Date; host: RenewalWatchHost; transactions: AiTaskTransactionBoundary<Tx>;
  access: Parameters<typeof createCrmAgentGoalAuthority<Tx>>[0]['access'];
  service(tenantId: string, tx: Tx, verify: (m: Mandate) => Promise<void>): DelegationMandateService<Tx>;
}) {
  const { db, clock, host, transactions } = input;
  let after = '', stopped = false, timer: ReturnType<typeof setInterval> | undefined, active: Promise<void> | undefined;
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
      const mandates = input.service(tenantId, tx, verify);
      const mapping = host.mapping(principals);
      const confirmed = new Map<string, Envelope>();
      const wakeups = createPrismaDelegationWakeupStore<Tx>({ tenantId, withTransaction: work => work(tx), sources: {
        async listCandidateMandatesIn() { return [mandate]; },
        async verifyTriggerIn(native, m, event) {
          const trusted = confirmed.get(event.eventKey);
          if (native !== tx || !trusted || hash(event) !== hash(trusted) || m.revision !== mandate.revision) return 'unavailable';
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
      const events = scheduled ? [scheduled] : await settlements(tx, host, mandate, original, now);
      for (const event of events) {
        if (!await wakeups.findWakeupByEventKeyIn(tx, tenantId, mandateId, event.eventKey)) confirmed.set(event.eventKey, event);
      }
      const [first, ...rest] = confirmed.values();
      if (!first) return;
      // 每笔事务只提交一个批次，其余原事件仍留在可靠事件源。窗口从首个未处理事件算起。
      const { coalesceWindowMs, maxCoalescedEventsPerBatch } = mandate.concurrency;
      const windowEnd = Date.parse(first.occurredAt) + coalesceWindowMs;
      const related = first.trigger.kind === 'domain_event'
        ? rest.filter(event => Date.parse(event.occurredAt) < windowEnd).slice(0, maxCoalescedEventsPerBatch - 1) : [];
      if (first.trigger.kind === 'domain_event' && related.length + 1 < maxCoalescedEventsPerBatch
        && now.getTime() < Math.min(windowEnd, Date.parse(mandate.expiresAt) - 60000)) return;
      const bridge = createAiEventWakeupBridge({ mandates, store: wakeups, clock: () => clock().toISOString(), dispatcher: {
        async dispatchWakeupRunIn(native, request) {
          const { dispatchKey, wakeupId, eventKeys, nextCausalityChain } = request;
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
        const receipt = await watchResult(tx, mandate, outcome.dispatchKey, outcome.wakeupId, original);
        const finished = clock();
        if (!receipt || receipt.taskId !== outcome.taskId || receipt.runId !== outcome.runId
          || now < periodStart(mandate.budget.periodWindow, finished)
          || finished.getTime() >= Date.parse(mandate.expiresAt) || stopped) throw denied();
      }
    }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 10000 });
  }
  async function tick() {
    const rows = await db.systemParameterSet.findMany({ where: { id: { gt: after }, status: 'EFFECTIVE',
      module: { startsWith: 'ai-delegation-head:' }, AND: [
        { content: { path: ['mandate', 'presetRef', 'coreId'], equals: 'crm' } },
        { content: { path: ['mandate', 'presetRef', 'presetId'], equals: CRM_RENEWAL_PRESET.presetId } },
        { content: { path: ['mandate', 'status'], equals: 'active' } },
        { content: { path: ['mandate', 'expiresAt'], gt: clock().toISOString() } }
      ] }, select: { id: true, tenantId: true, content: true }, orderBy: { id: 'asc' }, take: 20 });
    for (const row of rows) {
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
    if (rows.length < 20) after = '';
  }
  return {
    onApplicationBootstrap() {
      if (!host.enabled || stopped || timer) return;
      const start = () => {
        if (!active && !stopped) active = tick().catch(() => { console.warn('crm_renewal_watch_source_unavailable'); })
          .finally(() => { active = undefined; });
      };
      timer = setInterval(start, 60000);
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
