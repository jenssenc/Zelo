/** 销售助手持续委托服务。沿公共 DelegationMandateService 与 SystemParameterSet 原账管理本人有界委托，
 * 创建/恢复实时复核技能模板与权益，暂停/撤销与原键只读核对不依赖新派发资格，未观测原账保持 observed=false。 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AI_DELEGATION_MANDATE_VERSION, type AiDelegationMandateDraft } from '@rental-os/platform-contracts/ai-delegation-mandate';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { createDelegationMandateService, createPrismaDelegationMandateStore,
  readDelegationWakeupRecord, type DelegationManagementActor } from '@rental-os/ai-native-server/delegation';
import { createCrmAgentGoalAuthority } from '@rental-os/crm-core/collaboration';
import { CRM_CORE_ID, CRM_FOLLOWUP_PRESET, CRM_RENEWAL_PRESET, CRM_RENEWAL_READ, CrmCustomerNameSchema, CrmError, CrmRenewalMandateDraftSchema,
  type CrmCreateRenewalMandate, type CrmRenewalWatchPolicy } from '@rental-os/crm-core/contracts';
import type { CrmHttpApplication } from '@rental-os/crm-core/nest';

import { createRenewalWatch, readWatchCoverage, readWatchUsage, watchable, watchOccupancy, watchReceipt, watchRoleDigest, watchWakeups, watchRecordSelect,
  type RenewalWatchHost } from './renewal-watch';
import type { AiTaskTransactionBoundary } from '@rental-os/ai-native-server/task-transactions';
import { readWatchPolicyOn, watchCallLimit } from './renewal-watch-policy';

type Tx = Prisma.TransactionClient;
type Reader = NonNullable<CrmHttpApplication['renewalTasks']>;
type MandatesService = Pick<Reader, 'listMandates' | 'createMandate' | 'mandateCreation' | 'transitionMandate' | 'mandateOperation' | 'listWakeups' | 'wakeupReceipt'>;
type Principal = Parameters<Reader['listMandates']>[1];
const managedPreset = (id: string) => id === CRM_RENEWAL_PRESET.presetId || id === CRM_FOLLOWUP_PRESET.presetId;

const cursorSchema = z.object({
  id: z.string().min(1).max(191),
  revision: z.number().int().positive(),
  binding: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
type ProjectedWakeup = {
  wakeupId: string;
  eventKey: string;
  occurredAt: string;
  disposition: 'dispatched' | 'coalesced' | 'reconcile_required' | 'blocked_self_trigger';
  dispatchKey?: string;
  summary: string;
};
const conflict = () => new CrmError('state_conflict', '持续委托分页锚点或状态已变化，请刷新后重试');
const transactionOptions = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 } as const;
const creationId = (principal: Principal, operationId: string) =>
  'crm-mnd-' + hash([principal.tenantId, principal.subjectId, operationId]).slice(0, 28);

function decodeCursor(raw?: string | null) {
  if (!raw) return undefined;
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw conflict();
  }
}

function encodeCursor(next: z.infer<typeof cursorSchema> | null): string | null {
  return next ? Buffer.from(JSON.stringify(next), 'utf8').toString('base64url') : null;
}

function projectWakeupRow(row: Prisma.SystemParameterSetGetPayload<{ select: typeof watchRecordSelect }>, tenantId: string,
  mandateId: string, recovered?: ReadonlySet<string>): ProjectedWakeup | null {
  const record = readDelegationWakeupRecord(row, tenantId, mandateId);
  if (!record) return null;
  const { wakeupId, eventKey, dispatchKey, status } = record;
  const confirmed = status === 'unknown' && recovered?.has(wakeupId);
  const disposition = status !== 'unknown' ? status : !confirmed ? 'reconcile_required' : record.batchId ? 'coalesced' : 'dispatched';
  const summary = confirmed ? '已按原派发键核实本轮只读检查' : status === 'dispatched'
    ? '已派发一轮委托检查'
    : status === 'coalesced'
      ? '已合并入同窗口批次'
      : status === 'blocked_self_trigger'
        ? '已拦截自触发循环'
        : '派发结果未确认，须按原派发键核对';
  const occurredAt = record.occurredAt ? new Date(record.occurredAt).toISOString() : row.createdAt.toISOString();
  return { wakeupId, eventKey, occurredAt, disposition, dispatchKey,
    summary: record.occurredAt ? summary : summary + '（时间为记录入账时间）' };
}

type MandateItem = Awaited<ReturnType<Reader['listMandates']>>['items'][number];

/** 只在原委托读权内定位。合并事件常有相同入账时间，使用不可变的记录编号作次序。 */
export async function readWakeupPageOn(tx: Tx, mandate: AiDelegationMandateDraft, beforeEventKey?: string) {
  const where = watchWakeups(mandate);
  if (beforeEventKey) {
    const anchors = await tx.systemParameterSet.findMany({ where: { ...where, content: { path: ['eventKey'], equals: beforeEventKey } },
      select: watchRecordSelect, take: 2 });
    const [anchor] = anchors;
    if (anchors.length !== 1 || readDelegationWakeupRecord(anchor, mandate.tenantId, mandate.mandateId)?.eventKey !== beforeEventKey)
      throw conflict();
    where.OR = [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }];
  }
  const rows = await tx.systemParameterSet.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 11, select: watchRecordSelect });
  return { rows: rows.slice(0, 10), hasMore: rows.length > 10 };
}

async function readableObservation(tx: Tx, principal: Principal, mandate: AiDelegationMandateDraft,
  reader?: ReturnType<RenewalWatchHost['mapping']>) {
  if (!reader || principal.audience !== 'operator' || !mandate.target || !watchable(mandate)) return;
  const observation = await reader.readOn(tx, { ...principal, audience: principal.audience }, mandate.target.objectId).catch(() => undefined);
  const target = observation?.target.reference;
  if (target?.tenantId !== principal.tenantId || target.coreId !== CRM_CORE_ID || target.objectType !== 'customer'
    || target.objectId !== mandate.target.objectId || target.container) return;
  return observation;
}

/** 收据只证明一次巡检。当前成员失去客户或订单读权后，仍可停止委托，但隐藏对象和派生摘要。 */
async function projectMandateItem(tx: Tx, principal: Principal, mandate: AiDelegationMandateDraft, now: Date,
  reader: ReturnType<RenewalWatchHost['mapping']> | undefined, host: RenewalWatchHost | undefined,
  current: { templateDigest: string; rolePolicyDigest: string } | undefined,
  coverageSource: AiDelegationMandateDraft, policy: CrmRenewalWatchPolicy | null): Promise<MandateItem> {
  if (principal.audience !== 'operator') throw conflict();
  // 公共委托允许时区偏移。仅对外投影统一成 CRM 毫秒 UTC 格式，原定义和操作摘要仍用原值核验。
  const original = CrmRenewalMandateDraftSchema.parse({ ...mandate,
    validFrom: new Date(mandate.validFrom).toISOString(), expiresAt: new Date(mandate.expiresAt).toISOString(),
    createdAt: new Date(mandate.createdAt).toISOString(), updatedAt: new Date(mandate.updatedAt).toISOString(),
    revokedAt: mandate.revokedAt && new Date(mandate.revokedAt).toISOString() });
  const enabled = host?.enabled === true;
  const supported = watchable(mandate);
  const observation = await readableObservation(tx, principal, mandate, reader);
  if (!observation) delete original.target;
  const targetLabel = CrmCustomerNameSchema.safeParse(observation?.target.fields.name).data;
  const { rows, hasMore } = await readWakeupPageOn(tx, mandate);
  const usage = await readWatchUsage(tx, mandate, now);
  const recentWakeups = rows.map(row => projectWakeupRow(row, principal.tenantId, mandate.mandateId, usage.available ? usage.recovered : undefined))
    .filter((entry): entry is ProjectedWakeup => entry !== null);
  const slots = await watchOccupancy(tx, mandate);
  const coverage = await readWatchCoverage(tx, coverageSource, now, observation, host).catch(() => null);
  // 合并事件和首事件可以同毫秒入账。最近十条可能全是合并记录，单独按派发筛选最近一轮。
  const dispatched = await tx.systemParameterSet.findFirst({ where: { ...watchWakeups(mandate),
    content: { path: ['status'], equals: 'dispatched' } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: watchRecordSelect });
  const recovered = usage.available && usage.latestRecovered;
  const head = recovered && (!dispatched || recovered.createdAt > dispatched.createdAt) ? recovered : dispatched;
  const latest = head && readDelegationWakeupRecord(head, mandate.tenantId, mandate.mandateId);
  const lastRound = head && latest ? (await watchReceipt(tx, mandate, latest.eventKey, observation, head))?.round ?? null : null;
  const pending = coverage === null || rows.length !== recentWakeups.length
    || recentWakeups.some(item => item.disposition === 'reconcile_required') || !!head && !lastRound;
  const authorized = current?.templateDigest === mandate.presetRef.templateDigest
    && current.rolePolicyDigest === mandate.principal.rolePolicyDigest;
  const effectivePeriodCalls = policy ? watchCallLimit(policy, mandate) : 0;
  const canResume = enabled && authorized && supported && effectivePeriodCalls > 0
    && !!observation?.sources.length && usage.available && !pending;
  const trigger = mandate.triggerAllowlist[0];
  let waitState: MandateItem['waitState'] = 'stopped';
  let nextWakeupSummary = '已停止后续派发';
  if (pending) {
    waitState = 'unknown_reconcile_required';
    nextWakeupSummary = '原派发结果待核对';
  } else if (mandate.status === 'active') {
    if (!supported) nextWakeupSummary = '旧委托缺少已授权的巡检范围，请重新选择对象创建委托';
    else if (!enabled) nextWakeupSummary = '当前宿主未启用巡检';
    else if (!policy) nextWakeupSummary = '企业巡检限制暂时无法核对';
    else if (!effectivePeriodCalls) nextWakeupSummary = '企业已停用此触发方式或预算周期';
    else if (!authorized) nextWakeupSummary = '请核对当前岗位技能、成员授权和租户权益';
    else if (!observation?.sources.length) nextWakeupSummary = '请核对本人负责的客户、关联订单与读取权限';
    else if (slots.activeRunningCount) {
      waitState = 'running_round';
      nextWakeupSummary = '本轮检查正在运行';
    } else if (slots.waitingHumanOrExternalCount || !usage.available) {
      waitState = 'unknown_reconcile_required';
      nextWakeupSummary = '请核对原任务及用量记录';
    } else if (usage.periodCallsUsed >= effectivePeriodCalls) {
      if (Date.parse(usage.period.end) >= Date.parse(mandate.expiresAt)) {
        nextWakeupSummary = '本期次数已用完，委托将在下期开始前或开始时到期';
      } else {
        waitState = 'waiting_budget';
        nextWakeupSummary = coverage?.firstDeadline && coverage.firstDeadline <= usage.period.end
          ? '本期次数已用完，最早一笔待派发记录将在下期开始前或开始时过期'
          : '本期次数已用完，下期按仍有效的触发条件核对';
      }
    } else if (trigger.kind === 'domain_event') {
      waitState = 'waiting_event';
      nextWakeupSummary = coverage?.awaiting ? '关联订单已结算，等待本轮核对' : '关联租赁订单结算后核对';
    } else {
      waitState = 'waiting_schedule';
      nextWakeupSummary = coverage?.awaiting ? '已到计划时刻，等待本轮核对'
        : coverage && !coverage.nextAt ? '有效期内没有后续计划时刻' : '周一至周五 09:00（北京时间）核对';
    }
  }
  return { mandate: original, targetLabel, waitState, nextWakeupSummary, canResume, ...(coverage && { coverage }),
    activeRunningCount: slots.activeRunningCount, waitingCount: slots.waitingHumanOrExternalCount,
    lastRound, recentWakeups, hasMoreWakeups: hasMore, pendingUnknownOperation: null,
    budgetUsage: { observed: usage.available, ...(usage.available && { period: usage.period }),
      ...(supported && { effectivePeriodCalls: policy ? effectivePeriodCalls : null }),
      periodCallsUsed: usage.available ? usage.periodCallsUsed : null,
      periodInputTokensUsed: usage.available ? usage.periodInputTokensUsed : null,
      periodOutputTokensUsed: usage.available ? usage.periodOutputTokensUsed : null,
      periodMoneyMinorUnitsUsed: null, currencyCode: null } };
}

export function createRenewalMandates(input: {
  db: PrismaClient;
  watch?: RenewalWatchHost;
  transactions: AiTaskTransactionBoundary<Tx>;
  clock(): Date;
  crm: Parameters<typeof createCrmAgentGoalAuthority<Tx>>[0];
  assertDataAvailable(tx: Tx): Promise<void>;
  entitlementOn(tx: Tx, tenantId: string): Promise<number>;
  withMember<T>(request: Parameters<Reader['listMandates']>[0], principal: Principal, work: () => Promise<T>): Promise<T>;
}): MandatesService & { watch?: ReturnType<typeof createRenewalWatch> } {
  const { db, clock, crm, watch } = input;
  const members = createCrmAgentGoalAuthority(crm);
  const reader = watch?.mapping(crm.principals);
  const enabled = watch?.enabled === true;

  function storeFor(tenantId: string, held?: Tx) {
    return createPrismaDelegationMandateStore<Tx>({ tenantId,
      withTransaction: work => held ? work(held) : db.$transaction(work, transactionOptions) });
  }
  function delegationFor(tenantId: string, store = storeFor(tenantId),
    background?: { verify(mandate: AiDelegationMandateDraft): Promise<void>; effectivePeriodCalls: number }) {
    return createDelegationMandateService<Tx>({
      store,
      clock: () => clock().toISOString(),
      budgetUsage: {
        async readPeriodUsageIn(tx, { mandate, now }) {
          // 后台轮次与本次企业限制同在持有租户锁的事务里。仅复用限制，每次仍重读原账。
          const effectivePeriodCalls = background?.effectivePeriodCalls ?? watchCallLimit(await readWatchPolicyOn(tx, tenantId), mandate);
          const usage = await readWatchUsage(tx, mandate, new Date(now));
          return { ...usage, effectivePeriodCalls };
        }
      },
      authority: {
        async authorizeManagementIn(tx, request) {
          if (background || request.actor.audience !== 'operator' || request.actor.tenantId !== tenantId || request.tenantId !== tenantId) {
            return { allowed: false, reason: 'unauthorized' };
          }
          try {
            await input.assertDataAvailable(tx);
            const principal = { tenantId, subjectId: request.actor.subjectId, audience: 'operator' as const };
            const isStop = request.action === 'pause' || request.action === 'revoke';
            const lease = await members.human(tx, principal, isStop ? 'read' : 'run', isStop ? 'original_receipt' : 'business');
            await lease.revalidate();
            if (request.action === 'create') {
              const proposal = request.proposal;
              if (!proposal || proposal.scope.kind !== 'tenant' || proposal.scope.tenantId !== tenantId
                || proposal.principal.userId !== request.actor.subjectId || proposal.principal.audience !== 'operator'
                || !enabled || !watchable(proposal)) return { allowed: false, reason: 'unauthorized' };
            } else {
              if (!request.mandateId) return { allowed: false, reason: 'unauthorized' };
              const owned = await store.lockMandateIn(tx, tenantId, request.mandateId);
              if (!owned || owned.tenantId !== tenantId || owned.principal.userId !== request.actor.subjectId
                || owned.principal.audience !== request.actor.audience
                || owned.presetRef.coreId !== CRM_CORE_ID || !managedPreset(owned.presetRef.presetId)) {
                return { allowed: false, reason: 'unauthorized' };
              }
              if (request.action === 'resume') {
                await input.entitlementOn(tx, tenantId);
                if (!(await readWatchUsage(tx, owned, clock())).available) return { allowed: false, reason: 'unauthorized' };
              }
            }
            return { allowed: true };
          } catch {
            return { allowed: false, reason: 'unauthorized' };
          }
        },
        async verifyLivePrincipalIn(tx, request) {
          const { mandate, requiredCapabilities } = request;
          if (!enabled || !watch || !reader || mandate.tenantId !== tenantId || !watchable(mandate) || !mandate.target
            || requiredCapabilities.some(item => item.id !== CRM_RENEWAL_READ.id || item.version !== CRM_RENEWAL_READ.version)) {
            return { allowed: false, reason: 'policy_tightened' };
          }
          try {
            await input.assertDataAvailable(tx);
            await input.entitlementOn(tx, tenantId);
            if (background) {
              await background.verify(mandate);
            } else {
              const ceiling = watchCallLimit(await readWatchPolicyOn(tx, tenantId), mandate);
              // 创建时必须完全符合用户确认的预算。存量委托保留原定义，每轮取更低的当前上限。
              if (!ceiling || mandate.revision === 1 && ceiling < mandate.budget.period.maxCalls)
                return { allowed: false, reason: 'policy_tightened' };
              const principal = { tenantId, subjectId: mandate.principal.userId, audience: 'operator' as const };
              const lease = await crm.principals.lock(tx, principal, tenantId);
              const config = await watch.configuration(tx);
              const observation = await reader.readOn(tx, principal, mandate.target.objectId);
              const user = await lease.revalidate();
              if (mandate.presetRef.templateVersion !== config.templateVersion || mandate.presetRef.templateDigest !== config.templateDigest
                || mandate.principal.rolePolicyDigest !== watchRoleDigest(user)
                || !observation.sources.length || mandate.revision === 1 && observation.target.reference.revision !== mandate.target.revision)
                return { allowed: false, reason: 'policy_tightened' };
            }
            return { allowed: true, tenantActive: true };
          } catch {
            return { allowed: false, reason: 'principal_permission_revoked' };
          }
        },
        async verifyOriginalReceiptReadIn(tx, request) {
          const { actor, mandate } = request;
          if (background || actor.audience !== 'operator' || actor.tenantId !== tenantId || mandate.tenantId !== tenantId
            || mandate.scope.kind !== 'tenant' || mandate.presetRef.coreId !== CRM_CORE_ID
            || !managedPreset(mandate.presetRef.presetId)
            || actor.subjectId !== mandate.principal.userId || mandate.principal.audience !== actor.audience) {
            return { allowed: false, reason: 'unauthorized' };
          }
          try {
            await input.assertDataAvailable(tx);
            const lease = await members.human(tx, { tenantId, subjectId: actor.subjectId, audience: 'operator' }, 'read', 'original_receipt');
            await lease.revalidate();
            return { allowed: true };
          } catch {
            return { allowed: false, reason: 'unauthorized' };
          }
        },
      },
    });
  }

  function managementActor(principal: Principal): DelegationManagementActor {
    return { tenantId: principal.tenantId, subjectId: principal.subjectId, audience: 'operator' };
  }

  // 与巡检、暂停和撤销采用相同的锁序。收据核对只要求原读取资格。
  function readOperation(principal: Principal, mandateId: string, operationId: string) {
    return db.$transaction(async tx => {
      const lease = await crm.principals.lock(tx, principal, principal.tenantId);
      const service = delegationFor(principal.tenantId, storeFor(principal.tenantId, tx));
      const result = await service.readOriginalOperation(managementActor(principal), mandateId, operationId);
      await lease.revalidate();
      return result;
    }, transactionOptions);
  }

  return {
    watch: watch && createRenewalWatch({ db, clock, host: watch, transactions: input.transactions, access: crm.access,
      service: (tenantId, tx, verify, effectivePeriodCalls) =>
        delegationFor(tenantId, storeFor(tenantId, tx), { verify, effectivePeriodCalls }) }),
    listMandates(request, principal, query) {
      return input.withMember(request, principal, () => db.$transaction(async tx => {
        // 后台与前台按同一顺序锁定成员再读委托，避免查询与唤醒反向等待。
        const lease = await crm.principals.lock(tx, principal, principal.tenantId);
        const store = storeFor(principal.tenantId, tx);
        const service = delegationFor(principal.tenantId, store);
        const cursor = 'cursor' in query ? decodeCursor(query.cursor) : undefined;
        const page = await service.listOwnedMandates(managementActor(principal), {
          scope: { kind: 'tenant', tenantId: principal.tenantId }, coreId: CRM_CORE_ID,
          statusFilter: query.statusFilter, limit: 10, ...(cursor ? { cursor } : {}),
          ...('mandateId' in query && { mandateId: query.mandateId }),
        });
        let current: { templateDigest: string; rolePolicyDigest: string } | undefined;
        if (enabled && watch && lease.user.permissions.includes('crm:agent:run')) {
          try {
            const config = await watch.configuration(tx);
            await input.entitlementOn(tx, principal.tenantId);
            current = { templateDigest: config.templateDigest, rolePolicyDigest: watchRoleDigest(await lease.revalidate()) };
          } catch { /* 原收据和停止入口独立于当前派发资格。 */ }
        }
        // 限制无法解析时停新，保留原委托、控制和收据。不能将损坏的限制回退为模板上限。
        const watchPolicy = await readWatchPolicyOn(tx, principal.tenantId).catch(() => null);
        const watchEnabled = !!current && !!watchPolicy && (watchPolicy.limits.schedule || watchPolicy.limits.settlement)
          && Object.values(watchPolicy.limits.periodCalls).some(value => value > 0);
        const now = clock();
        const items: MandateItem[] = [];
        for (const item of page.items) {
          // 列表把自然到期和暂停后到期都投影为 expired。按原头判断最后一段是否曾生效，
          // 暂停期间不能生成应检次数，也不能从历史开通新派发。
          const source = item.status === 'expired' ? await store.lockMandateIn(tx, principal.tenantId, item.mandateId) : item;
          if (!source || source.revision !== item.revision || source.principal.userId !== principal.subjectId) throw conflict();
          items.push(await projectMandateItem(tx, principal, item, now, reader, watch, current, source, watchPolicy));
        }
        await lease.revalidate();
        return { items, nextCursor: encodeCursor(page.next), checkedAt: now.toISOString(), hostReady: true, watchEnabled,
          ...(watchPolicy && current && { watchPolicy }) };
      }, transactionOptions));
    },
    createMandate(request, principal, command: CrmCreateRenewalMandate) {
      return input.withMember(request, principal, () => db.$transaction(async tx => {
        if (!enabled || !watch) return { status: 'rejected' as const, reason: 'watch_unavailable' };
        const lease = await crm.principals.lock(tx, principal, principal.tenantId);
        const current = await lease.revalidate();
        const config = await watch.configuration(tx);
        const mandateId = creationId(principal, command.operationId);
        const store = storeFor(principal.tenantId, tx);
        // 生效时间由首次受理确定。同键比较沿用原值，其他字段仍由公共服务逐项核对。
        const existing = await store.lockMandateIn(tx, principal.tenantId, mandateId);
        if (!existing && Date.parse(command.expiresAt) <= clock().getTime())
          return { status: 'rejected' as const, reason: 'invalid_command' };
        const rolePolicyDigest = watchRoleDigest(current);
        const result = await delegationFor(principal.tenantId, store).createMandate(managementActor(principal), {
          contractVersion: AI_DELEGATION_MANDATE_VERSION,
          operationId: command.operationId,
          mandateId,
          scope: { kind: 'tenant', tenantId: principal.tenantId },
          target: { tenantId: principal.tenantId, coreId: CRM_CORE_ID, objectType: 'customer',
            objectId: command.target.objectId, revision: command.target.revision },
          title: command.title,
          purpose: command.purpose,
          principal: {
            userId: principal.subjectId,
            audience: 'operator',
            rolePolicyDigest,
            grantAuditRef: command.operationId.length <= 179 ? 'crm-mandate:' + command.operationId : 'crm-mandate:' + hash(command.operationId),
          },
          presetRef: {
            coreId: CRM_CORE_ID,
            presetId: CRM_RENEWAL_PRESET.presetId,
            templateVersion: config.templateVersion,
            templateDigest: config.templateDigest,
          },
          autonomyBoundary: 'read',
          allowedCapabilities: [CRM_RENEWAL_READ],
          triggerAllowlist: [command.trigger],
          budget: {
            periodWindow: command.periodWindow,
            perWakeup: {
              maxCalls: command.perWakeupCalls,
              maxInputTokens: command.perWakeupInputTokens,
              maxOutputTokens: command.perWakeupOutputTokens,
            },
            period: {
              maxCalls: command.periodCalls,
              maxInputTokens: command.periodInputTokens,
              maxOutputTokens: command.periodOutputTokens,
            },
          },
          concurrency: {
            maxActiveRuns: command.maxActiveRuns,
            maxTotalPendingTasks: command.maxTotalPendingTasks,
            coalesceWindowMs: command.coalesceWindowMs,
            maxCoalescedEventsPerBatch: command.maxCoalescedEventsPerBatch,
          },
          validFrom: existing?.validFrom ?? clock().toISOString(),
          expiresAt: command.expiresAt,
        });
        if (result.status !== 'ok') return { status: 'rejected' as const, reason: result.reason };
        await lease.revalidate();
        if (result.mandate.revision !== 1 || result.mandate.mandateId !== mandateId) throw conflict();
        return { status: 'ok' as const, mandateId, operationId: command.operationId, revision: 1 as const, replayed: result.replayed };
      }, transactionOptions));
    },
    mandateCreation(request, principal, operationId) {
      return input.withMember(request, principal, async () => {
        const mandateId = creationId(principal, operationId);
        const result = await readOperation(principal, mandateId, operationId);
        if (result.status !== 'observed' || result.action !== 'create' || result.revision !== 1
          || result.tenantId !== principal.tenantId || result.mandateId !== mandateId || result.operationId !== operationId)
          return { status: 'unknown' as const, operationId, retryable: false as const };
        return { status: 'ok' as const, mandateId, operationId, revision: 1 as const, replayed: true };
      });
    },
    transitionMandate(request, principal, mandateId, command) {
      return input.withMember(request, principal, async () => {
        const result = await delegationFor(principal.tenantId).transitionMandate(managementActor(principal), {
          contractVersion: AI_DELEGATION_MANDATE_VERSION,
          mandateId,
          operationId: command.operationId,
          expectedRevision: command.expectedRevision,
          action: command.action,
          reason: command.reason,
        });
        if (result.status === 'ok') {
          if (result.mandate.status === 'expired') return { status: 'unavailable' as const };
          return {
            status: 'observed' as const,
            tenantId: principal.tenantId,
            mandateId: result.mandate.mandateId,
            operationId: command.operationId,
            action: command.action,
            revision: result.mandate.revision,
            outcome: result.mandate.status,
          };
        }
        if (result.reason === 'idempotency_conflict') return { status: 'unavailable' as const };
        return {
          status: 'rejected' as const,
          tenantId: principal.tenantId,
          mandateId,
          operationId: command.operationId,
          action: command.action,
          expectedRevision: command.expectedRevision,
          reason: result.reason,
        };
      });
    },
    listWakeups(request, principal, mandateId, query) {
      return input.withMember(request, principal, () => db.$transaction(async tx => {
        const lease = await crm.principals.lock(tx, principal, principal.tenantId);
        const service = delegationFor(principal.tenantId, storeFor(principal.tenantId, tx));
        const access = await service.authorizeMandateReceiptReadIn(tx, { actor: managementActor(principal), mandateId });
        if (!access.allowed || !watchable(access.mandate) || access.mandate.revision !== query.revision) throw conflict();
        const { rows, hasMore } = await readWakeupPageOn(tx, access.mandate, query.beforeEventKey);
        const usage = rows.some(row => readDelegationWakeupRecord(row, principal.tenantId, mandateId)?.status === 'unknown')
          ? await readWatchUsage(tx, access.mandate, clock()) : undefined;
        const items = rows.map(row => {
          const item = projectWakeupRow(row, principal.tenantId, mandateId, usage?.available ? usage.recovered : undefined);
          if (!item) throw conflict();
          return item;
        });
        await lease.revalidate();
        return { mandateId, revision: access.mandate.revision, items, hasMore };
      }, transactionOptions));
    },
    wakeupReceipt(request, principal, mandateId, eventKey) {
      return input.withMember(request, principal, () => db.$transaction(async tx => {
        const lease = await crm.principals.lock(tx, principal, principal.tenantId);
        const service = delegationFor(principal.tenantId, storeFor(principal.tenantId, tx));
        const access = await service.authorizeMandateReceiptReadIn(tx, { actor: managementActor(principal), mandateId });
        const unknown = { status: 'unknown' as const, retryable: false as const };
        if (!access.allowed || !watchable(access.mandate)) return unknown;
        const observation = await readableObservation(tx, principal, access.mandate, reader);
        const receipt = await watchReceipt(tx, access.mandate, eventKey, observation);
        await lease.revalidate();
        if (!receipt) return unknown;
        return { status: 'observed' as const, mandateId, eventKey, ...receipt };
      }, transactionOptions));
    },
    mandateOperation(request, principal, mandateId, operationId) {
      return input.withMember(request, principal, async () => {
        const observed = await readOperation(principal, mandateId, operationId);
        if (observed.status === 'unavailable' || observed.status === 'not_observed') return observed;
        if (observed.action === 'create') return { status: 'unavailable' as const };
        if (observed.status === 'rejected') {
          return {
            status: 'rejected' as const,
            tenantId: observed.tenantId,
            mandateId: observed.mandateId,
            operationId: observed.operationId,
            action: observed.action,
            expectedRevision: observed.expectedRevision,
            reason: observed.reason,
          };
        }
        if (observed.outcome === 'expired') return { status: 'unavailable' as const };
        return {
          status: 'observed' as const,
          tenantId: observed.tenantId,
          mandateId: observed.mandateId,
          operationId: observed.operationId,
          action: observed.action,
          revision: observed.revision,
          outcome: observed.outcome,
        };
      });
    },
  };
}
