/** 销售助手持续委托服务。沿公共 DelegationMandateService 与 SystemParameterSet 原账管理本人有界委托，
 * 创建/恢复实时复核技能模板与权益，暂停/撤销与原键只读核对不依赖新派发资格，未观测原账保持 observed=false。 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AI_DELEGATION_MANDATE_VERSION, type AiDelegationMandateDraft } from '@rental-os/platform-contracts/ai-delegation-mandate';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { createDelegationMandateService, createPrismaDelegationMandateStore, type DelegationManagementActor } from '@rental-os/ai-native-server/delegation';
import { createCrmAgentGoalAuthority } from '@rental-os/crm-core/collaboration';
import { CRM_CORE_ID, CRM_FOLLOWUP_PRESET, CRM_FOLLOWUP_RECEIPT, CRM_RENEWAL_READ, CrmError,
  type CrmCreateRenewalMandate } from '@rental-os/crm-core/contracts';
import type { CrmHttpApplication } from '@rental-os/crm-core/nest';

type Tx = Prisma.TransactionClient;
type Reader = NonNullable<CrmHttpApplication['renewalTasks']>;
type MandatesService = Pick<Reader, 'listMandates' | 'createMandate' | 'transitionMandate' | 'mandateOperation'>;
type Principal = Parameters<Reader['listMandates']>[1];
type Configuration = { templateVersion: string; templateDigest: string; configurationRevision: number };

const cursorSchema = z.object({
  id: z.string().min(1).max(191),
  revision: z.number().int().positive(),
  binding: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const wakeupRowSchema = z.object({
  schema: z.literal('delegation-wakeup-1'),
  tenantId: z.string().min(1).max(191),
  mandateId: z.string().min(1).max(191),
  eventKey: z.string().min(1).max(191),
  wakeupId: z.string().min(1).max(191),
  dispatchKey: z.string().min(1).max(191),
  batchId: z.string().min(1).max(191).optional(),
  status: z.enum(['dispatched', 'coalesced', 'unknown', 'blocked_self_trigger']),
}).strict();
type ProjectedWakeup = {
  wakeupId: string;
  eventKey: string;
  occurredAt: string;
  disposition: 'dispatched' | 'coalesced' | 'reconcile_required' | 'blocked_self_trigger';
  dispatchKey?: string;
  summary: string;
};
const allowedCapabilities = [CRM_RENEWAL_READ, CRM_FOLLOWUP_RECEIPT] as const;
const allowedKeys = new Set(allowedCapabilities.map(item => `${item.id}@${item.version}`));
const conflict = () => new CrmError('state_conflict', '持续委托分页锚点或状态已变化，请刷新后重试');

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

function projectWakeupRow(row: { content: unknown; createdAt: Date }, tenantId: string, mandateId: string): ProjectedWakeup | null {
  const parsed = wakeupRowSchema.safeParse(row.content);
  if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.mandateId !== mandateId) return null;
  const { wakeupId, eventKey, dispatchKey, status } = parsed.data;
  const disposition = status === 'unknown' ? ('reconcile_required' as const) : status;
  const summary = status === 'dispatched'
    ? '已派发一轮委托检查'
    : status === 'coalesced'
      ? '已合并入同窗口批次'
      : status === 'blocked_self_trigger'
        ? '已拦截自触发循环'
        : '派发结果未确认，须按原派发键核对';
  return { wakeupId, eventKey, occurredAt: row.createdAt.toISOString(), disposition, dispatchKey, summary };
}

function projectMandateItem(mandate: AiDelegationMandateDraft, nowMs: number, recentWakeups: ProjectedWakeup[]) {
  const stopped = mandate.status !== 'active' || Date.parse(mandate.expiresAt) <= nowMs;
  const needsReconcile = recentWakeups.some(item => item.disposition === 'reconcile_required');
  const first = mandate.triggerAllowlist[0];
  const waitState = needsReconcile
    ? ('unknown_reconcile_required' as const)
    : stopped
      ? ('stopped' as const)
      : mandate.triggerAllowlist.some(item => item.kind === 'domain_event')
        ? ('waiting_event' as const)
        : ('waiting_schedule' as const);
  const nextWakeupSummary = needsReconcile
    ? '存在未确认唤醒派发，请先核对原派发键'
    : stopped
      ? '已停止后续派发'
      : first?.kind === 'domain_event'
        ? `等待事件：${first.coreId}.${first.eventType}@v${first.eventVersion}`
        : first?.kind === 'schedule'
          ? `定时窗口：${first.scheduleId}`
          : '等待下一次触发窗口';
  return {
    mandate: {
      ...mandate,
      allowedCapabilities: [...mandate.allowedCapabilities],
      triggerAllowlist: mandate.triggerAllowlist.map(item => ({ ...item })),
    },
    waitState,
    nextWakeupSummary,
    activeRunningCount: 0,
    waitingCount: 0,
    lastRound: null,
    budgetUsage: {
      observed: false,
      periodCallsUsed: null,
      periodInputTokensUsed: null,
      periodOutputTokensUsed: null,
      periodMoneyMinorUnitsUsed: null,
      currencyCode: null,
    },
    recentWakeups,
    pendingUnknownOperation: null,
  };
}

export function createRenewalMandates(input: {
  db: PrismaClient;
  clock(): Date;
  crm: Parameters<typeof createCrmAgentGoalAuthority<Tx>>[0];
  assertDataAvailable(tx: Tx): Promise<void>;
  configurationOn(tx: Tx): Promise<Configuration>;
  entitlementOn(tx: Tx, tenantId: string): Promise<number>;
  withMember<T>(request: Parameters<Reader['listMandates']>[0], principal: Principal,
    work: (bound: { identities: { resolve(): Promise<{ actor: { kind: 'user'; userId: string }; scope: { kind: 'tenant'; tenantId: string }; access: { permissions: readonly string[]; dataScope: string } }> } }) => Promise<T>): Promise<T>;
}): MandatesService {
  const { db, clock, crm } = input;
  const members = createCrmAgentGoalAuthority(crm);

  function delegationFor(tenantId: string) {
    const store = createPrismaDelegationMandateStore<Tx>({
      tenantId,
      withTransaction: work => db.$transaction(work, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 }),
    });
    return createDelegationMandateService<Tx>({
      store,
      clock: () => clock().toISOString(),
      budgetUsage: {
        // 独立续租持续委托账本尚未产出周期实耗前保持 fail-closed，绝不将缺失账本冒充为 0。
        async readPeriodUsageIn() { return { available: false }; }
      },
      authority: {
        async authorizeManagementIn(tx, request) {
          if (request.actor.audience !== 'operator' || request.actor.tenantId !== tenantId || request.tenantId !== tenantId) {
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
                || proposal.autonomyBoundary !== 'draft'
                || proposal.presetRef.coreId !== CRM_CORE_ID || proposal.presetRef.presetId !== CRM_FOLLOWUP_PRESET.presetId) {
                return { allowed: false, reason: 'unauthorized' };
              }
              const config = await input.configurationOn(tx);
              if (proposal.presetRef.templateVersion !== config.templateVersion
                || proposal.presetRef.templateDigest !== config.templateDigest) {
                return { allowed: false, reason: 'policy_tightened' };
              }
              await input.entitlementOn(tx, tenantId);
            } else {
              if (!request.mandateId) return { allowed: false, reason: 'unauthorized' };
              const owned = await store.lockMandateIn(tx, tenantId, request.mandateId);
              if (!owned || owned.tenantId !== tenantId || owned.principal.userId !== request.actor.subjectId
                || owned.principal.audience !== request.actor.audience
                || owned.presetRef.coreId !== CRM_CORE_ID || owned.presetRef.presetId !== CRM_FOLLOWUP_PRESET.presetId) {
                return { allowed: false, reason: 'unauthorized' };
              }
              if (request.action === 'resume') {
                await input.entitlementOn(tx, tenantId);
              }
            }
            return { allowed: true };
          } catch {
            return { allowed: false, reason: 'unauthorized' };
          }
        },
        async verifyLivePrincipalIn(tx, request) {
          const { mandate, requiredCapabilities } = request;
          if (mandate.tenantId !== tenantId || mandate.principal.audience !== 'operator'
            || mandate.autonomyBoundary !== 'draft'
            || requiredCapabilities.some(item => !allowedKeys.has(`${item.id}@${item.version}`))) {
            return { allowed: false, reason: 'policy_tightened' };
          }
          try {
            await input.assertDataAvailable(tx);
            const lease = await members.human(tx, { tenantId, subjectId: mandate.principal.userId, audience: 'operator' }, 'run');
            await lease.revalidate();
            const config = await input.configurationOn(tx);
            if (mandate.presetRef.coreId !== CRM_CORE_ID || mandate.presetRef.presetId !== CRM_FOLLOWUP_PRESET.presetId
              || mandate.presetRef.templateVersion !== config.templateVersion
              || mandate.presetRef.templateDigest !== config.templateDigest) {
              return { allowed: false, reason: 'policy_tightened' };
            }
            await input.entitlementOn(tx, tenantId);
            return { allowed: true, tenantActive: true };
          } catch {
            return { allowed: false, reason: 'principal_permission_revoked' };
          }
        },
        async verifyOriginalReceiptReadIn(tx, request) {
          const { actor, mandate } = request;
          if (actor.audience !== 'operator' || actor.tenantId !== tenantId || mandate.tenantId !== tenantId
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

  return {
    listMandates(request, principal, query) {
      return input.withMember(request, principal, async () => {
        const service = delegationFor(principal.tenantId);
        const cursor = decodeCursor(query.cursor);
        const page = await service.listOwnedMandates(managementActor(principal), {
          scope: { kind: 'tenant', tenantId: principal.tenantId },
          coreId: CRM_CORE_ID,
          statusFilter: query.statusFilter,
          limit: 10,
          ...(cursor ? { cursor } : {}),
        });
        const nowMs = clock().getTime();
        const wakeupsByMandate = new Map<string, ProjectedWakeup[]>();
        if (page.items.length > 0) {
          await db.$transaction(async tx => {
            for (const item of page.items) {
              const rows = await tx.systemParameterSet.findMany({
                where: {
                  tenantId: principal.tenantId,
                  status: 'EFFECTIVE',
                  module: { startsWith: 'ai-delegation-wakeup:' },
                  AND: [
                    { content: { path: ['schema'], equals: 'delegation-wakeup-1' } },
                    { content: { path: ['mandateId'], equals: item.mandateId } },
                  ],
                },
                orderBy: { createdAt: 'desc' },
                take: 10,
                select: { content: true, createdAt: true },
              });
              const projected = rows
                .map(row => projectWakeupRow(row, principal.tenantId, item.mandateId))
                .filter((entry): entry is ProjectedWakeup => entry !== null);
              wakeupsByMandate.set(item.mandateId, projected);
            }
          }, { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 });
        }
        return {
          items: page.items.map(item => projectMandateItem(item, nowMs, wakeupsByMandate.get(item.mandateId) ?? [])),
          nextCursor: encodeCursor(page.next),
          hostReady: true,
        };
      });
    },
    createMandate(request, principal, command: CrmCreateRenewalMandate) {
      return input.withMember(request, principal, async bound => {
        const current = await bound.identities.resolve();
        const config = await db.$transaction(tx => input.configurationOn(tx), { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 });
        const mandateId = 'crm-mnd-' + hash([principal.tenantId, principal.subjectId, command.operationId]).slice(0, 28);
        const rolePolicyDigest = hash({ tenantId: current.scope.tenantId, userId: current.actor.userId,
          permissions: [...current.access.permissions].sort(), dataScope: current.access.dataScope });
        const result = await delegationFor(principal.tenantId).createMandate(managementActor(principal), {
          contractVersion: AI_DELEGATION_MANDATE_VERSION,
          operationId: command.operationId,
          mandateId,
          scope: { kind: 'tenant', tenantId: principal.tenantId },
          title: command.title,
          purpose: command.purpose,
          principal: {
            userId: principal.subjectId,
            audience: 'operator',
            rolePolicyDigest,
            grantAuditRef: 'crm-mandate:' + command.operationId,
          },
          presetRef: {
            coreId: CRM_CORE_ID,
            presetId: CRM_FOLLOWUP_PRESET.presetId,
            templateVersion: config.templateVersion,
            templateDigest: config.templateDigest,
          },
          autonomyBoundary: 'draft',
          allowedCapabilities: allowedCapabilities.map(item => ({ id: item.id, version: item.version })),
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
          validFrom: clock().toISOString(),
          expiresAt: command.expiresAt,
        });
        if (result.status !== 'ok') return { status: 'rejected' as const, reason: result.reason };
        return { status: 'ok' as const, mandateId: result.mandate.mandateId, operationId: command.operationId,
          revision: result.mandate.revision, replayed: result.replayed };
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
    mandateOperation(request, principal, mandateId, operationId) {
      return input.withMember(request, principal, async () => {
        const observed = await delegationFor(principal.tenantId).readOriginalOperation(managementActor(principal), mandateId, operationId);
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
