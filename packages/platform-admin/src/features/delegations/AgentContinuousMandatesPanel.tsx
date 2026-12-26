/** Continuous delegated goals & event-wakeup workbench panel (AGW-07.3).
 * Enforces identity/scope cancellation fences, keeps single-round status distinct
 * from long-lived mandate status, never coerces missing budget ledgers to zero,
 * and locks unknown control operations to their original operationId for reconciliation. */
import { useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { corePageText } from '@rental-os/core-contracts';
import { usePlatformApplication } from '../../application-context';
import { useCoreSession } from '../../core/useCoreSession';
import {
  ActionButton,
  Alert,
  Button,
  ConfirmAction,
  DataTableStatus,
  Drawer,
  EmptyScene,
  Form,
  Input,
  QueryState,
  Segmented,
  Select,
  type DataTableStatusTone
} from '../../components/ui';
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from '../../operation-reference';
import { useLocale } from '../../app/locale';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, mandateTargetPage } from '../workbench/agent-task-sources';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useAgentTaskReadExpiry } from '../workbench/useAgentTaskReadExpiry';
import type {
  AgentContinuousMandateItem,
  AgentContinuousMandatesSource,
  AgentMandateCreateInput,
  AgentMandateWatchLimits,
  AgentMandateWaitState,
  MandateLocator
} from './mandate-types';
import { validateAiDelegationMandateDraft } from '@rental-os/platform-contracts';
import { mandateNotice, mandateStatusBucket } from './mandate-types';
import { AgentMandateDetailDrawer } from './AgentMandateDetailDrawer';
import styles from './AgentContinuousMandates.module.css';

type StatusFilter = 'all' | 'active_waiting' | 'paused' | 'ended';

function createOperationId(action: string, mandateId: string): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `mnd_${action}_${mandateId.slice(0, 24)}_${random}`;
}

function waitStateBadge(waitState: AgentMandateWaitState, label: (zh: string, en: string) => string): { text: string; tone: DataTableStatusTone } {
  switch (waitState) {
    case 'running_round': return { text: label('本轮执行中', 'Round running'), tone: 'active' };
    case 'waiting_event': return { text: label('等待业务事件', 'Waiting for event'), tone: 'info' };
    case 'waiting_schedule': return { text: label('等待定时窗口', 'Waiting for schedule'), tone: 'info' };
    case 'waiting_budget': return { text: label('等待下一预算周期', 'Waiting for the next budget period'), tone: 'warning' };
    case 'waiting_human_approval': return { text: label('等待人工审批介入', 'Awaiting human approval'), tone: 'warning' };
    case 'waiting_external_receipt': return { text: label('等待外部回执', 'Awaiting external receipt'), tone: 'warning' };
    case 'unknown_reconcile_required': return { text: label('存在未知操作待核对', 'Unknown · reconcile required'), tone: 'warning' };
    case 'stopped': return { text: label('已停止新派发', 'New dispatch stopped'), tone: 'neutral' };
  }
}

function mandateStatusBadge(status: AgentContinuousMandateItem['mandate']['status'], label: (zh: string, en: string) => string): { text: string; tone: DataTableStatusTone } {
  switch (status) {
    case 'active': return { text: label('委托生效中', 'Mandate active'), tone: 'success' };
    case 'paused': return { text: label('已暂停', 'Paused'), tone: 'warning' };
    case 'revoked': return { text: label('已撤销（终态）', 'Revoked (final)'), tone: 'error' };
    case 'expired': return { text: label('已到期（终态）', 'Expired (final)'), tone: 'neutral' };
  }
}

function budgetBar(used: number | null, max: number): number | null {
  if (used === null || !Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(max) || max <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((used / max) * 100)));
}

function formatBudgetSummary(item: AgentContinuousMandateItem, label: (zh: string, en: string) => string): string {
  const { budgetUsage, mandate } = item;
  if (!budgetUsage.observed) return label('原账暂不可观察（不等于 0）', 'Ledger unavailable (not zero)');
  const limit = mandate.budget.period;
  const fraction = (used: number | null, max: number) => used !== null && Number.isSafeInteger(used) && used >= 0
    ? used + '/' + max : label('未观察', 'N/A');
  const parts = [
    label('调用', 'Calls') + ' ' + fraction(budgetUsage.periodCallsUsed, limit.maxCalls),
    label('输入 token', 'Input tokens') + ' ' + fraction(budgetUsage.periodInputTokensUsed, limit.maxInputTokens),
    label('输出 token', 'Output tokens') + ' ' + fraction(budgetUsage.periodOutputTokensUsed, limit.maxOutputTokens)
  ];
  if (limit.maxMoneyMinorUnits !== undefined && limit.currencyCode) {
    parts.push(budgetUsage.currencyCode === limit.currencyCode
      ? label('金额', 'Money') + ' ' + fraction(budgetUsage.periodMoneyMinorUnitsUsed, limit.maxMoneyMinorUnits)
        + ' ' + limit.currencyCode + label('（最小货币单位）', ' (minor units)')
      : label('金额未核实', 'Amount unverified'));
  }
  return parts.join(' · ');
}

type Pending = NonNullable<AgentContinuousMandateItem['pendingUnknownOperation']>;
type ListedMandate = AgentContinuousMandateItem & { controlBlocked?: boolean };
type Page = { filter: StatusFilter; cursors: readonly string[]; originalId?: string };

// 只持久化本人原操作的定位。刷新、跨页及重新登录后仍须经服务端读权核对。
function storage() {
  try { return window.localStorage; } catch { return undefined; }
}
function operationReference(key: string) {
  return readSettingsReference(storage(), key, value => {
    if (!value || typeof value !== 'object' || !('operationId' in value) || typeof value.operationId !== 'string'
      || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/.test(value.operationId)) return null;
    if (Object.keys(value).length === 1) return { operationId: value.operationId };
    if (Object.keys(value).length !== 4 || !('expectedRevision' in value) || typeof value.expectedRevision !== 'number'
      || !Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 1
      || !('submittedAt' in value) || typeof value.submittedAt !== 'string' || !Number.isFinite(Date.parse(value.submittedAt))
      || !('action' in value) || !['pause', 'resume', 'revoke'].includes(String(value.action))) return null;
    return value as Pending;
  });
}
function controlReference(key: string) {
  const { pending, blocked } = operationReference(key);
  if (blocked || pending && !('action' in pending)) return { blocked: true, pending: null };
  return { blocked: false, pending: pending as Pending | null };
}

export interface AgentContinuousMandatesPanelProps {
  role?: import('../workbench/agent-capabilities').AssistantProfile;
  /** 消息中心只显示本页提醒摘要。打开原委托后才重新读取并提供操作。 */
  onOpenUpdates?(target?: MandateLocator): void;
  initial?: MandateLocator;
  identityKey: string;
  subjectId: string;
  sessionSignal: AbortSignal;
  tenantId: string;
  coreId: string;
  container?: { type: string; id: string };
  source: AgentContinuousMandatesSource;
  current(): boolean;
}

export function AgentContinuousMandatesPanel(props: AgentContinuousMandatesPanelProps) {
  const [bound, setBound] = useState({ source: props.source, signal: props.sessionSignal, revision: 0 });
  if (bound.source !== props.source || bound.signal !== props.sessionSignal) {
    setBound({ source: props.source, signal: props.sessionSignal, revision: bound.revision + 1 });
    return null;
  }
  return <MandateList key={JSON.stringify([props.identityKey, props.tenantId, props.subjectId, props.coreId, props.container, bound.revision])} {...props} />;
}

function MandateList({ role, identityKey, source, sessionSignal, tenantId, subjectId, coreId, container, current,
  onOpenUpdates, initial }: AgentContinuousMandatesPanelProps) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const [page, setPage] = useState<Page>(() => ({ filter: 'all', cursors: [], originalId: source.readMandate ? initial?.mandateId : undefined }));
  const { filter, cursors, originalId } = page;
  const openAfterRead = useRef<MandateLocator | undefined>(initial);
  const [next, setNext] = useState<string | null>(null);
  const [items, setItems] = useState<readonly ListedMandate[]>([]);
  const [visibleUntil, setVisibleUntil] = useState(Infinity);
  const [hostReady, setHostReady] = useState(true);
  const [watchEnabled, setWatchEnabled] = useState(false);
  const [watchLimits, setWatchLimits] = useState<AgentMandateWatchLimits>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createOpId, setCreateOpId] = useState(() => createOperationId('create', coreId));
  const [createError, setCreateError] = useState<string | null>(null);
  const flight = useRef<AbortController | null>(null);
  const live = useRef<readonly AgentContinuousMandateItem[]>([]);
  const scope = JSON.stringify(['agent-mandate', tenantId, subjectId, coreId, container?.type, container?.id]);
  const keyFor = (id: string) => scope + ':control:' + id;
  const creationKey = scope + ':create';
  const [creation, setCreation] = useState(() => operationReference(creationKey));
  const reload = () => setPage({ filter, cursors: [], originalId });
  const showOriginal = (mandateId: string, created = false) => {
    if (!source.readMandate) {
      setPage({ filter: created ? 'all' : filter, cursors: [] });
      return;
    }
    openAfterRead.current = created ? { mandateId, revision: 1 } : undefined;
    setPage({ filter: 'all', cursors: [], originalId: mandateId });
  };
  useAgentTaskReadExpiry(visibleUntil, () => {
    live.current = [];
    setItems([]);
    setSelectedId(null);
    setWatchEnabled(false);
    setWatchLimits(undefined);
    setCreateOpen(false);
  });

  useLayoutEffect(() => {
    const withdraw = () => {
      live.current = [];
      setItems([]);
      setSelectedId(null);
      setCreateOpen(false);
      setWatchEnabled(false);
    };
    const refresh = () => {
      // A control request may still commit while hidden. Remove the old object
      // projection immediately and recover the operation by its original key.
      if (document.hidden || sessionSignal.aborted) withdraw();
      if (sessionSignal.aborted || flight.current) return;
      setCreation(operationReference(creationKey));
      setPage(previous => ({ ...previous }));
    };
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(scope + ':')) refresh();
    };
    window.addEventListener('storage', changed);
    sessionSignal.addEventListener('abort', withdraw);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('storage', changed);
      sessionSignal.removeEventListener('abort', withdraw);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [scope, creationKey, sessionSignal]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([sessionSignal, controller.signal]);
    const valid = () => !signal.aborted && !document.hidden && current();
    setBusy(false);
    setLoading(true);
    setError(null);
    setHostReady(true);
    setWatchEnabled(false);
    setCreateOpen(false);
    setSelectedId(null);
    setNext(null);
    setVisibleUntil(Infinity);
    setItems([]);
    live.current = [];
    async function load() {
      if (!valid()) return;
      try {
        const started = performance.now();
        let until = started + AGENT_TASK_METADATA_READ_WINDOW_MS;
        const result = originalId && source.readMandate ? await source.readMandate({ mandateId: originalId, signal })
          : await source.list({ statusFilter: filter, cursor: cursors.at(-1), signal });
        if (!valid()) return;
        if (until <= performance.now()) throw Error('AI_SCOPE_CHANGED');
        if (result.hostReady !== true) { setHostReady(false); return; }
        const checked = result.checkedAt === undefined ? undefined : Date.parse(result.checkedAt);
        if (checked !== undefined && !Number.isFinite(checked)) throw Error('Invalid mandate read time');
        const seen = new Set<string>();
        if (!Array.isArray(result.items)) throw new Error('Invalid mandate page');
        if (originalId && (result.items.length !== 1 || result.items[0].mandate.mandateId !== originalId
          || result.nextCursor !== null)) throw Error('AI_RESULT_UNKNOWN');
        if (result.nextCursor !== null && (!result.nextCursor || typeof result.nextCursor !== 'string'
          || cursors.includes(result.nextCursor))) throw new Error('Invalid mandate cursor');
        const rows = result.items.map((item: AgentContinuousMandateItem) => {
          const { mandate } = item;
          if (!validateAiDelegationMandateDraft(mandate) || mandate.tenantId !== tenantId
            || mandate.principal.userId !== subjectId || mandate.principal.audience !== 'operator'
            || !Number.isSafeInteger(item.activeRunningCount) || item.activeRunningCount < 0
            || !Number.isSafeInteger(item.waitingCount) || item.waitingCount < 0
            || !Number.isSafeInteger(item.waitingCount + item.activeRunningCount)
            || !waitStateBadge(item.waitState, label) || !item.budgetUsage || !Array.isArray(item.recentWakeups)
            || mandate.presetRef.coreId !== coreId || seen.has(mandate.mandateId)
            || item.targetLabel !== undefined && (!mandate.target || typeof item.targetLabel !== 'string' || !item.targetLabel.trim())
            || (filter !== 'all' && mandateStatusBucket(mandate.status) !== filter)
            || (mandate.scope.kind === 'tenant' ? !!container : mandate.scope.coreId !== coreId
              || mandate.scope.containerType !== container?.type || mandate.scope.containerId !== container?.id)) {
            throw new Error('Invalid mandate scope');
          }
          seen.add(mandate.mandateId);
          // 用服务端观察时刻计算本地剩余时间，避免跨期仍展示上期额度或已到期的操作。
          if (checked !== undefined) {
            const period = item.budgetUsage.period;
            const deadline = item.coverage?.firstDeadline;
            if (deadline) {
              if (!item.coverage?.awaiting || !(Date.parse(deadline) > checked && Date.parse(deadline) <= Date.parse(mandate.expiresAt)))
                throw Error('Invalid trigger deadline');
              until = Math.min(until, started + (Date.parse(deadline) - checked));
            }
            if (period) {
              if (!item.budgetUsage.observed || !(Date.parse(period.start) <= checked && checked < Date.parse(period.end)))
                throw Error('Invalid mandate budget period');
              until = Math.min(until, started + (Date.parse(period.end) - checked));
            }
            if (mandate.status === 'active' || mandate.status === 'paused')
              until = Math.min(until, started + (Date.parse(mandate.expiresAt) - checked));
          }
          // A damaged local reference blocks only this mandate's controls. The
          // server still owns the read permission and the original receipts.
          const local = controlReference(keyFor(mandate.mandateId));
          if (local.blocked) return { ...item, controlBlocked: true };
          const original = local.pending ?? item.pendingUnknownOperation;
          if (!original) return item;
          if (!original.operationId || !Number.isSafeInteger(original.expectedRevision) || original.expectedRevision < 1
            || !['pause', 'resume', 'revoke'].includes(original.action)) throw new Error('Invalid mandate operation');
          return { ...item, waitState: 'unknown_reconcile_required' as const, pendingUnknownOperation: original };
        });
        if (!valid()) return;
        if (!Number.isFinite(until) || until <= performance.now()) throw Error('AI_SCOPE_CHANGED');
        setWatchLimits(result.watchLimits);
        setWatchEnabled(result.watchEnabled === true);
        setVisibleUntil(until);
        live.current = rows;
        setItems(rows);
        setNext(result.nextCursor);
        if (originalId && openAfterRead.current?.mandateId === originalId) {
          if (openAfterRead.current.revision === rows[0].mandate.revision) setSelectedId(originalId);
          else setNotice(label('委托版本已变化，请核对当前状态。', 'The mandate changed. Review the current status.'));
        }
        openAfterRead.current = undefined;
      } catch (cause) {
        if (valid()) setError(cause ?? new Error('Mandate list unavailable'));
      } finally {
        if (valid()) setLoading(false);
      }
    }
    // The parent commits the captured scope binding in its own layout effect.
    queueMicrotask(() => void load());
    return () => {
      controller.abort();
      live.current = [];
      flight.current?.abort();
      flight.current = null;
    };
  }, [page, source, sessionSignal, tenantId, subjectId, coreId, container, current]);

  async function operate(key: string, work: (signal: AbortSignal) => Promise<void>) {
    if (flight.current || sessionSignal.aborted || !current() || document.hidden) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, sessionSignal]);
    flight.current = controller;
    setBusy(true);
    setNotice(null);
    try {
      if (!navigator.locks) throw Error('AI_SETTINGS_REFERENCE_UNAVAILABLE');
      await navigator.locks.request(key, { ifAvailable: true }, async lock => {
        if (!lock || signal.aborted || !current() || document.hidden) throw Error('AI_SCOPE_CHANGED');
        await work(signal);
      });
    } finally {
      if (flight.current === controller) {
        flight.current = null;
        setBusy(false);
        setCreation(operationReference(creationKey));
      }
    }
  }

  async function control(item: ListedMandate, action?: Pending['action']) {
    const { mandateId, status, revision } = item.mandate;
    const key = keyFor(mandateId);
    try {
      await operate(key, async signal => {
        if (!live.current.includes(item) || performance.now() >= visibleUntil) throw Error('AI_SCOPE_CHANGED');
        const local = controlReference(key);
        if (local.blocked || item.controlBlocked) throw Error('AI_SETTINGS_REFERENCE_UNAVAILABLE');
        const previous = local.pending ?? item.pendingUnknownOperation;
        if (action && (previous || action === 'resume' && (item.canResume === false || item.waitState === 'unknown_reconcile_required')
          || (status !== 'active' && status !== 'paused') || action === 'pause' && status !== 'active'
          || action === 'resume' && status !== 'paused')) throw Error('AI_REVISION_CONFLICT');
        const operation = action ? { operationId: createOperationId(action, mandateId), expectedRevision: revision,
          action, submittedAt: new Date().toISOString() } : previous;
        if (!operation || !action && operation.operationId !== item.pendingUnknownOperation?.operationId) throw Error('AI_SCOPE_CHANGED');
        const { operationId, expectedRevision } = operation;
        if (action) retainSettingsReference(storage(), key, operation);
        const result = action
          ? await source.transition({ mandateId, operationId, expectedRevision, action, signal,
            reason: action === 'pause' ? 'Paused by operator in workbench'
              : action === 'resume' ? 'Resumed by operator in workbench' : 'Revoked by operator in workbench' })
          : await source.reconcileOperation({ mandateId, operationId, signal });
        if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
        if ((result.status !== 'observed' && result.status !== 'rejected') || result.operationId !== operationId
          || result.mandateId !== mandateId || result.tenantId !== tenantId || result.action !== operation.action
          || (result.status === 'rejected' ? result.expectedRevision !== expectedRevision
            : result.revision !== expectedRevision + 1 || result.outcome !== (
              operation.action === 'pause' ? 'paused' : operation.action === 'resume' ? 'active' : 'revoked')))
          throw Error('AI_RESULT_UNKNOWN');
        clearSettingsReference(storage(), key, operation);
        if (result.status === 'rejected') setNotice(label('操作被拒绝，请查看最新委托状态。', 'Request rejected. Check the current mandate.'));
        showOriginal(mandateId);
        if (result.status === 'rejected') throw Error('AI_REQUEST_REJECTED');
      });
    } catch (cause) {
      if (!sessionSignal.aborted && current() && !flight.current && !(cause instanceof Error && cause.message === 'AI_REQUEST_REJECTED')) {
        setNotice(label('操作尚未核实，请检查原操作或浏览器存储权限。', 'Check the original operation and browser storage access.'));
        showOriginal(mandateId);
      }
      throw cause;
    }
  }

  async function createOrCheck(input?: AgentMandateCreateInput) {
    setCreateError(null);
    try {
      await operate(creationKey, async signal => {
        const { pending, blocked } = operationReference(creationKey);
        const operationId = input?.operationId ?? pending?.operationId;
        if (blocked || input && source.readWatch && (!watchEnabled || performance.now() >= visibleUntil)
          || !source.create || !source.reconcileCreation || !operationId
          || (input ? !!pending || input.operationId !== createOpId : operationId !== creation.pending?.operationId))
          throw Error('AI_SETTINGS_REFERENCE_UNAVAILABLE');
        const reference = { operationId };
        if (input) retainSettingsReference(storage(), creationKey, reference);
        const result = input ? await source.create({ ...input, signal }) : await source.reconcileCreation({ operationId, signal });
        if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
        if (result.status === 'rejected') {
          if (result.reason === 'idempotency_conflict' || result.reason === 'already_exists') throw Error('AI_RESULT_UNKNOWN');
          clearSettingsReference(storage(), creationKey, reference);
          setCreateError(label('创建被拒绝，请核对范围、权限、期限和预算。', 'Check scope, permissions, expiry and limits.'));
          throw Error('AI_REQUEST_REJECTED');
        }
        if (result.status !== 'ok' || result.operationId !== operationId || result.revision !== 1 || !result.mandateId)
          throw Error('AI_RESULT_UNKNOWN');
        clearSettingsReference(storage(), creationKey, reference);
        setCreateOpen(false);
        showOriginal(result.mandateId, true);
      });
    } catch (cause) {
      if (!sessionSignal.aborted && current() && !flight.current && !(cause instanceof Error && cause.message === 'AI_REQUEST_REJECTED')) {
        if (operationReference(creationKey).pending) setCreateOpen(false);
        else setCreateError(label('浏览器未能锁定本次操作，请检查存储权限。', 'Check browser storage and lock availability.'));
      }
      throw cause;
    }
  }

  const expired = performance.now() >= visibleUntil;
  const preset = source.readWatch?.preset;
  const canCreateHere = !role || !!preset && role.skills.some(skill => skill.coreId === preset.coreId
    && skill.id === preset.presetId && skill.configuration?.templateVersion === preset.templateVersion);
  const visible = role ? items.filter(({ mandate: { presetRef } }) => role.skills.some(skill =>
    skill.coreId === presetRef.coreId && skill.id === presetRef.presetId
    && skill.configuration?.templateVersion === presetRef.templateVersion
    && skill.configuration.templateDigest === presetRef.templateDigest)) : items;
  const selectedItem = expired ? null : visible.find(entry => entry.mandate.mandateId === selectedId) ?? null;
  const pager = (next || cursors.length > 0) && !expired && <div className={styles.actions}>
    <ActionButton variant="secondary" disabled={busy || loading || !cursors.length}
      label={label('上一页', 'Previous')} onAction={async () => {
        if (!flight.current && current() && live.current === items && performance.now() < visibleUntil)
          setPage({ filter, cursors: cursors.slice(0, -1) });
      }} />
    <span className={styles.meta}>{label('第 ' + (cursors.length + 1) + ' 页', 'Page ' + (cursors.length + 1))}</span>
    <ActionButton variant="secondary" disabled={busy || loading || !next}
      label={label('下一页', 'Next')} onAction={async () => {
        if (!flight.current && next && current() && live.current === items && performance.now() < visibleUntil)
          setPage({ filter, cursors: [...cursors, next] });
      }} />
  </div>;

  if (onOpenUpdates) {
    if (loading) return null;
    const open = (item?: ListedMandate) => {
      if (sessionSignal.aborted || document.hidden || !current()) return;
      if (!item) return onOpenUpdates();
      if (source.readMandate && live.current.includes(item) && performance.now() < visibleUntil) {
        const { mandateId, revision } = item.mandate;
        onOpenUpdates({ mandateId, revision });
      }
    };
    const showAll = <Button onClick={() => open()}>{label('查看委托动态', 'View mandate updates')}</Button>;
    if (error || !hostReady) return <Alert type="warning" title={label('暂时无法核对持续委托', 'Mandates could not be verified')} action={showAll} />;
    if (expired) return <Button onClick={() => {
      if (!sessionSignal.aborted && !document.hidden && current()) setPage({ ...page });
    }}>{label('重新核对委托动态', 'Refresh mandate updates')}</Button>;
    const notices = visible.flatMap(item => {
      const reason = item.controlBlocked ? 'storage' as const : mandateNotice(item);
      return reason ? [{ reason, item } as const] : [];
    });
    const needsAttention = notices.length > 0 || !!creation.pending || creation.blocked;
    if (!needsAttention && !pager) return null;
    const reasons = {
      storage: label('请检查浏览器存储后核对原操作', 'Check browser storage for the original operation'),
      reconcile: label('原操作或结果待核对', 'Check original operations or results'),
      approval: label('等待审批', 'Approval needed'),
      coverage: label('触发记录或来源待核对', 'Check triggers or sources'),
      budget: label('下期额度生效前将错过派发', 'Dispatch due before the next budget period'),
      stopped: label('新派发已停止', 'Dispatch stopped'),
      result: label('上轮检查有跟进事项', 'Follow-up from the last check'),
    };
    const description = new Set(notices.map(({ reason }) => reasons[reason]));
    if (creation.pending) description.add(label('创建结果待核对', 'Check original creation'));
    if (creation.blocked) description.add(reasons.storage);
    return <Alert type={needsAttention ? 'warning' : 'info'} title={needsAttention
      ? label('本页有持续委托需要核对', 'Mandates on this page need attention')
      : label('本页暂无委托提醒', 'No mandate alerts on this page')}
      description={[...description].join(' · ')} action={<div className={styles.actions}>
        {source.readMandate && notices.length > 0 && <Button onClick={() => open(notices[0].item)}>{notices.length === 1
          ? label('核对原委托', 'Review mandate') : label('核对本页首项', 'Review first item')}</Button>}
        {showAll}{pager}
      </div>} />;
  }

  return (
    <section className={styles.panel} aria-label={label('持续目标与长期委托', 'Continuous delegated goals')}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarInfo}>
          <h3 className={styles.heading}>{label('持续目标与事件委托', 'Continuous goals & event mandates')}</h3>
          <p className={styles.meta}>
            {label(
            '查看我的委托、下次触发条件和用量。完成一轮工作后，委托仍可能继续。',
            'Review your instructions, triggers and usage. A delegation may continue after a round ends.'
            )}
          </p>
        </div>
        <div className={styles.toolbarControls}>
          {source.create && source.readWatch && canCreateHere && (
            <Button
              type="primary"
              disabled={busy || loading || expired || !!error || !hostReady || !watchEnabled || !!creation.pending || creation.blocked}
              onClick={() => {
                setCreateError(null);
                setCreateOpId(createOperationId('create', coreId));
                setCreateOpen(true);
              }}
            >
              {label('新建持续委托', 'New mandate')}
            </Button>
          )}
          {originalId ? <Button disabled={busy} onClick={() => setPage({ filter: 'all', cursors: [] })}>
            {label('返回全部委托', 'All mandates')}
          </Button> : <Segmented
            aria-label={label('委托状态筛选', 'Filter mandates by status')}
            value={filter}
            disabled={busy}
            onChange={value => { if (!flight.current) setPage({ filter: value as StatusFilter, cursors: [] }); }}
            options={[
              { value: 'all', label: label('全部', 'All') },
              { value: 'active_waiting', label: label('运行与等待中', 'Active & waiting') },
              { value: 'paused', label: label('已暂停', 'Paused') },
              { value: 'ended', label: label('已结束或撤销', 'Ended / revoked') }
            ]}
          />}
          <ActionButton
            variant="secondary"
            disabled={busy || loading}
            label={label('刷新委托', 'Refresh')}
            onAction={async () => { if (!flight.current) reload(); }}
          />
        </div>
      </div>

      {source.readWatch && !watchEnabled && !loading && !error && hostReady && (
        <Alert type="info" title={watchLimits
          ? label('企业已停用可选的触发方式或预算周期。已有委托仍可查看、暂停或撤销。', 'No trigger or budget period is enabled. You can still review, pause or revoke mandates.')
          : label('当前无法新建巡检，请核对后台开关、岗位授权和企业权益。已有委托仍可查看、暂停或撤销。', 'Check the background service, role and subscription. You can still review, pause or revoke existing mandates.')} />
      )}
      {source.create && creation.blocked && <Alert type="warning" title={label('无法读取原操作，请检查浏览器存储。', 'Check browser storage to recover the original operation.')} />}
      {source.create && creation.pending && <Alert type="warning" title={label('创建结果待核对', 'Creation unconfirmed')}
        description={creation.pending.operationId} action={<ActionButton disabled={busy} variant="secondary"
          label={label('核对原创建结果', 'Check original creation')} onAction={() => createOrCheck()} />} />}
      {notice && <Alert type="warning" title={notice} />}

      {!hostReady ? (
        <EmptyScene
          scene="empty"
          title={label('当前业务宿主尚未接通持续事件委托服务', 'Continuous event delegation is not enabled on this host')}
          description={label(
            '现在无法查看或变更委托。请联系管理员确认服务状态。',
            'Mandates cannot be viewed or changed right now. Ask your administrator to check the service.'
          )}
        />
      ) : (
        <QueryState loading={loading} error={error} onRetry={reload} transitionKey={`${identityKey}:${filter}`}>
          {expired ? <Alert type="info" title={label('委托状态已过期，请刷新核对。', 'Refresh to check the latest status.')} /> : visible.length === 0 ? (
            <EmptyScene
              scene="empty"
              title={originalId ? label('当前岗位无法显示这条委托', 'Unavailable in this role')
                : label('本页没有匹配的持续委托', 'No matching mandates on this page')}
              description={originalId ? label('请到「我的工作」中核对本人委托。', 'Check your mandates in My work.') : label(
                '可切换筛选条件，查看其他状态的委托。',
                'Change the filter to see mandates in other states.'
              )}
            />
          ) : (
            <div className={styles.cardList}>
              {visible.map(item => {
                const status = mandateStatusBadge(item.mandate.status, label);
                const wait = waitStateBadge(item.waitState, label);
                const { coverage } = item;
                const ceiling = item.budgetUsage.effectivePeriodCalls;
                const controlLocked = Boolean(item.pendingUnknownOperation) || busy || item.controlBlocked;
                return (
                  <article key={JSON.stringify([item.mandate.mandateId, item.mandate.revision])} className={styles.mandateCard}>
                    <div className={styles.rowBetween}>
                      <div className={styles.cardTitleGroup}>
                        <strong className={styles.itemPrimary}>{item.mandate.title}</strong>
                        {item.targetLabel && <span>{item.targetLabel} · {item.mandate.target?.objectId}</span>}
                        <span className={styles.meta}>
                          {item.mandate.presetRef.coreId}/{item.mandate.presetRef.presetId}@{item.mandate.presetRef.templateVersion}
                          {' · '}
                          {item.mandate.scope.kind === 'tenant'
                            ? label('租户范围', 'Tenant scope')
                            : `${item.mandate.scope.containerType}:${item.mandate.scope.containerId}`}
                        </span>
                      </div>
                      <div className={styles.badges}>
                        <DataTableStatus variant="soft" tone={status.tone}>{status.text}</DataTableStatus>
                        <DataTableStatus variant="soft" tone={wait.tone}>{wait.text}</DataTableStatus>
                        {item.mandate.status === 'active' && item.lastRound?.review === 'result' &&
                          <DataTableStatus variant="soft" tone="warning">{label('上轮有跟进事项', 'Review last round')}</DataTableStatus>}
                      </div>
                    </div>

                    <div className={styles.mandateSplit}>
                      <dl className={styles.factsGrid}>
                        <div>
                          <dt>{label('上次执行结果', 'Last round')}</dt>
                          <dd>
                            {item.lastRound
                              ? [item.lastRound.finishedAt && new Date(item.lastRound.finishedAt).toLocaleString(locale), item.lastRound.receiptSummary].filter(Boolean).join(' · ')
                              : label('暂无可核对的执行结果', 'No verified round result available')}
                          </dd>
                        </div>
                        <div>
                          <dt>{label('下次触发条件', 'Next trigger')}</dt>
                          <dd>{item.nextWakeupSummary}</dd>
                          {coverage?.nextAt && item.waitState === 'waiting_schedule' && <dd>
                            {new Date(coverage.nextAt).toLocaleString(locale)}</dd>}
                          {item.waitState === 'waiting_budget' && item.budgetUsage.period && <dd>
                            {label('下期开始', 'Next period')} · {new Date(item.budgetUsage.period.end).toLocaleString(locale)}</dd>}
                        </div>
                        <div>
                          <dt>{label('执行中 / 并发上限', 'Running / concurrency')}</dt>
                          <dd>{`${item.activeRunningCount} / ${item.mandate.concurrency.maxActiveRuns}`}</dd>
                        </div>
                        <div>
                          <dt>{label('等待处理', 'Waiting')}</dt>
                          <dd>{`${item.waitingCount} ${label('项', 'items')}`}</dd>
                          {!!coverage?.awaiting && <dd>{label('待派发触发记录', 'Triggers awaiting dispatch')} · {coverage.awaiting}</dd>}
                          {!!coverage?.interrupted && <dd>{label('派发前已暂停或撤销', 'Paused or revoked before dispatch')} · {coverage.interrupted}</dd>}
                          {coverage?.firstDeadline && <dd>{label('最早派发截止', 'Earliest dispatch deadline')} · {new Date(coverage.firstDeadline).toLocaleString(locale)}</dd>}
                        </div>
                      </dl>

                      <div className={styles.budgetPanel}>
                        <span className={styles.budgetHeading}>{label('本期用量与上限', 'Usage and limits this period')}</span>
                        {ceiling === null && <p className={styles.meta}>{label('企业上限待核对，以下为委托原额度。', 'Tenant limit unavailable. Showing original limits.')}</p>}
                        {ceiling != null && ceiling < item.mandate.budget.period.maxCalls && <p className={styles.meta}>
                          {label('企业限制生效，本期原上限为 ', 'Tenant limit applied. Original period limit was ')}{item.mandate.budget.period.maxCalls}
                        </p>}
                        {!item.budgetUsage.observed ? (
                          <p className={styles.meta}>{formatBudgetSummary(item, label)}</p>
                        ) : (
                          <div className={styles.meterList}>
                            {[
                              { key: 'calls', label: label('调用次数', 'Calls'), used: item.budgetUsage.periodCallsUsed, max: ceiling ?? item.mandate.budget.period.maxCalls, unit: label('次', ''), tone: 'accent' as const },
                              { key: 'in', label: label('输入', 'Input'), used: item.budgetUsage.periodInputTokensUsed, max: item.mandate.budget.period.maxInputTokens, unit: 'tokens', tone: 'violet' as const },
                              { key: 'out', label: label('输出', 'Output'), used: item.budgetUsage.periodOutputTokensUsed, max: item.mandate.budget.period.maxOutputTokens, unit: 'tokens', tone: 'success' as const },
                              ...(item.mandate.budget.period.maxMoneyMinorUnits !== undefined && item.mandate.budget.period.currencyCode && item.budgetUsage.currencyCode === item.mandate.budget.period.currencyCode
                                ? [{ key: 'money', label: label('费用', 'Money'), used: item.budgetUsage.periodMoneyMinorUnitsUsed, max: item.mandate.budget.period.maxMoneyMinorUnits, unit: item.mandate.budget.period.currencyCode, tone: 'warning' as const }]
                                : []),
                            ].filter(meter => meter.key === 'calls' || meter.max > 0 || meter.used !== 0).map(meter => {
                              const pct = budgetBar(meter.used, meter.max);
                              return (
                                <div key={meter.key} className={styles.meterRow}>
                                  <div className={styles.meterLabel}>
                                    <span>{meter.label}</span>
                                    <strong>{meter.used !== null ? `${meter.used} / ${meter.max}${meter.unit ? ` ${meter.unit}` : ''}` : label('未观察', 'N/A')}</strong>
                                  </div>
                                  <span className={styles.meterTrack} aria-hidden="true">
                                    <span className={styles.meterFill} data-tone={meter.tone} style={{ width: `${pct ?? 0}%` }} />
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    {item.controlBlocked && <Alert type="warning" title={label('本条委托的原操作定位不可读，请检查浏览器存储后刷新。',
                      'The original operation reference is unavailable. Check browser storage and refresh.')} />}
                    {coverage && (coverage.missed > 0 || coverage.unverified > 0 || coverage.partial || coverage.historyTruncated) && (
                      <Alert type="warning" title={label('巡检覆盖有缺口', 'Incomplete watch coverage')}
                        description={[
                          coverage.missed > 0 && label('已过窗口未见派发 ' + coverage.missed + ' 次', coverage.missed + ' missed dispatches'),
                          coverage.unverified > 0 && label('待核对 ' + coverage.unverified + ' 项', coverage.unverified + ' unverified triggers'),
                          coverage.partial && label('仅覆盖当前可见范围', 'Limited to visible sources'),
                          coverage.historyTruncated && label('仅核对近期生效记录', 'Limited to recent active periods'),
                        ].filter(Boolean).join(' · ')} />
                    )}
                    <div className={styles.actions}>
                      <ActionButton
                        variant="secondary"
                        label={label('查看详情', 'Details')}
                        onAction={async () => {
                          if (document.hidden || !current() || !live.current.includes(item) || performance.now() >= visibleUntil)
                            throw Error('AI_SCOPE_CHANGED');
                          setSelectedId(item.mandate.mandateId);
                        }}
                      />
                      {item.mandate.status === 'active' && (
                        <ActionButton
                          variant="secondary"
                          disabled={controlLocked}
                          label={label('暂停', 'Pause')}
                          onAction={() => control(item, 'pause')}
                        />
                      )}
                      {item.mandate.status === 'paused' && (
                        <ActionButton
                          variant="primary"
                          disabled={controlLocked || item.canResume === false || item.waitState === 'unknown_reconcile_required'}
                          label={label('恢复', 'Resume')}
                          onAction={() => control(item, 'resume')}
                        />
                      )}
                      {(item.mandate.status === 'active' || item.mandate.status === 'paused') && (
                        <ConfirmAction
                          label={label('撤销', 'Revoke')}
                          confirmLabel={label('确认撤销', 'Confirm revoke')}
                          tone="danger"
                          disabled={controlLocked}
                          onConfirm={() => control(item, 'revoke')}
                        />
                      )}
                      {item.pendingUnknownOperation && (
                        <ActionButton
                          variant="secondary"
                          label={label('核对原操作键', 'Reconcile key')}
                          disabled={busy || item.controlBlocked}
                          onAction={() => control(item)}
                        />
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {pager}
        </QueryState>
      )}

      <AgentMandateDetailDrawer
        busy={busy}
        controlBlocked={selectedItem?.controlBlocked}
        targetAction={selectedItem?.mandate.target && source.readWatch?.targetPage && <MandateTargetAction
          item={selectedItem} source={source} sessionSignal={sessionSignal} busy={busy}
          current={() => current() && live.current.includes(selectedItem) && performance.now() < visibleUntil}
          withdraw={() => {
            setSelectedId(null);
            setNotice(label('请重新核对委托对象和业务页面权限。', 'Check the mandate target and business page access again.'));
            reload();
          }} />}
        readWakeup={source.readWakeup}
        listWakeups={source.listWakeups}
        sessionSignal={sessionSignal}
        current={() => !!selectedItem && current() && live.current.includes(selectedItem) && performance.now() < visibleUntil}
        item={selectedItem}
        open={Boolean(selectedItem)}
        onClose={() => setSelectedId(null)}
        onTransition={async action => {
          if (selectedItem) await control(selectedItem, action);
        }}
        onReconcile={async () => { if (selectedItem) await control(selectedItem); }}
      />
      {source.create && source.readWatch && canCreateHere && (
        <CreateMandateDrawer
          key={createOpId}
          open={createOpen && !creation.pending && !creation.blocked}
          operationId={createOpId}
          busy={busy}
          error={createError}
          watch={source.readWatch}
          limits={watchLimits}
          sessionSignal={sessionSignal}
          onClose={() => { if (!busy) setCreateOpen(false); }}
          onSubmit={createOrCheck}
        />
      )}
    </section>
  );
}

type CreateDraft = {
  title: string;
  purpose: string;
  triggerIndex: number;
  objectId: string;
  periodWindow: AgentMandateCreateInput['periodWindow'];
  periodCalls: number;
  expiresLocal: string;
};

function MandateTargetAction({ item, source, sessionSignal, current, busy, withdraw }: {
  item: AgentContinuousMandateItem; source: AgentContinuousMandatesSource; sessionSignal: AbortSignal;
  current(): boolean; busy: boolean; withdraw(): void;
}) {
  const { locale } = useLocale(), navigate = useNavigate(), options = usePlatformApplication(), cores = useCoreSession();
  const { mandate } = item;
  const scope = cores.data?.cores.find(entry => entry.core.id === mandate.presetRef.coreId)?.core.scope;
  const resolve = (value: typeof mandate) => mandateTargetPage(source, value, options, scope, cores.canAccess);
  const link = resolve(mandate);
  const flight = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => flight.current?.abort(), [item, source, sessionSignal, busy, link?.page, link?.path]);
  if (!link) return null;
  const title = corePageText(link.page.definition.title, locale);
  return <ActionButton variant="secondary" label={locale === 'en-US' ? 'Open ' + title : '查看' + title} disabled={busy}
    onAction={async () => {
      if (!source.readMandate || busy || !current() || document.hidden || sessionSignal.aborted) return;
      flight.current?.abort();
      const controller = new AbortController();
      flight.current = controller;
      const signal = AbortSignal.any([controller.signal, sessionSignal]);
      try {
        const result = await source.readMandate({ mandateId: mandate.mandateId, signal });
        if (signal.aborted || document.hidden || !current()) return;
        const latest = result.items[0]?.mandate;
        if (!result.hostReady || result.nextCursor !== null || result.items.length !== 1 || !validateAiDelegationMandateDraft(latest)
          || latest.mandateId !== mandate.mandateId || latest.tenantId !== mandate.tenantId || latest.revision !== mandate.revision
          || latest.principal.userId !== mandate.principal.userId || latest.principal.audience !== 'operator'
          || latest.presetRef.templateDigest !== mandate.presetRef.templateDigest || latest.target?.revision !== mandate.target?.revision)
          throw Error('AI_SCOPE_CHANGED');
        const checked = resolve(latest);
        if (checked?.page !== link.page || checked.path !== link.path) throw Error('AI_SCOPE_CHANGED');
        navigate(checked.path);
      } catch {
        if (!signal.aborted && current() && !document.hidden) withdraw();
      }
    }} />;
}

function defaultExpiryLocal(): string {
  const target = new Date(Date.now() + 30 * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T18:00`;
}

function CreateMandateDrawer({
  open,
  operationId,
  busy,
  error,
  watch,
  limits,
  sessionSignal,
  onClose,
  onSubmit
}: {
  open: boolean;
  operationId: string;
  busy: boolean;
  error: string | null;
  watch: AgentContinuousMandatesSource['readWatch'];
  limits?: AgentMandateWatchLimits;
  sessionSignal: AbortSignal;
  onClose(): void;
  onSubmit(input: AgentMandateCreateInput): Promise<void>;
}) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const [form] = Form.useForm<CreateDraft>();
  const triggers = (watch?.triggers ?? []).filter(item => !limits || limits.triggerKinds.includes(item.value.kind));
  const periods = [
    { value: 'hourly', label: label('每小时', 'Hourly') },
    { value: 'daily', label: label('每天', 'Daily') },
    { value: 'weekly', label: label('每周', 'Weekly') },
    { value: 'monthly', label: label('每月', 'Monthly') },
  ] as const;
  const choices = periods.filter(item => !limits || limits.periodCalls[item.value] > 0);
  const initialPeriod = choices.find(item => item.value === 'daily')?.value ?? choices[0]?.value;
  const period = Form.useWatch('periodWindow', form) ?? initialPeriod;
  const maxCalls = limits ? limits.periodCalls[period] : 200;
  const [term, setTerm] = useState('');
  const [validUntil, setValidUntil] = useState(Infinity);
  const [page, setPage] = useState<Awaited<ReturnType<NonNullable<typeof watch>['targets']>>>();
  const [searchError, setSearchError] = useState(false);
  const [searching, setSearching] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const [reviewRevision, setReviewRevision] = useState(0);
  const reviewed = useRef<string | null>(null);
  const withdraw = () => {
    reviewed.current = null;
    setReviewRevision(previous => previous + 1);
  };
  const reset = () => {
    withdraw();
    flight.current?.abort();
    flight.current = null;
    setValidUntil(Infinity);
    setSearching(false);
    setSearchError(false);
    setPage(undefined);
    form.resetFields(['objectId']);
  };
  useAgentTaskReadExpiry(validUntil, reset);
  useLayoutEffect(() => {
    if (!open) return;
    const hide = () => { if (document.hidden) reset(); };
    document.addEventListener('visibilitychange', hide);
    return () => { reviewed.current = null; flight.current?.abort(); document.removeEventListener('visibilitychange', hide); };
  }, [open, sessionSignal, watch]);
  async function search(offset = 0) {
    if (!watch || !open || sessionSignal.aborted || document.hidden) return;
    reset();
    const controller = new AbortController();
    flight.current = controller;
    const signal = AbortSignal.any([sessionSignal, controller.signal]);
    setSearching(true);
    try {
      const until = performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
      const result = await watch.targets({ search: term, offset, signal });
      if (signal.aborted || document.hidden) return;
      if (until <= performance.now()) throw Error('AI_SCOPE_CHANGED');
      setValidUntil(until);
      setPage(result);
    } catch (cause) {
      if (!signal.aborted) { setSearchError(true); throw cause; }
    } finally {
      if (controller === flight.current) setSearching(false);
    }
  }
  const numEvent = (event: ChangeEvent<HTMLInputElement>) => event.target.value === '' ? undefined : Number(event.target.value);

  const handleConfirm = async () => {
    const lookup = flight.current;
    const snapshot = reviewed.current;
    const values = await form.validateFields();
    if (busy || !snapshot || snapshot !== reviewed.current || snapshot !== JSON.stringify(values)
      || snapshot !== JSON.stringify(form.getFieldsValue())) throw Error('AI_SCOPE_CHANGED');
    const parsedExpiry = new Date(values.expiresLocal);
    if (!Number.isFinite(parsedExpiry.getTime()) || parsedExpiry.getTime() <= Date.now()) {
      throw new Error(label('请选择有效的未来到期时间', 'Choose a valid future expiry time'));
    }
    const target = page?.items.find(item => item.objectId === values.objectId);
    const trigger = triggers[values.triggerIndex]?.value;
    if (!lookup || lookup !== flight.current || lookup.signal.aborted || !target || !trigger || searching
      || !choices.some(item => item.value === values.periodWindow) || values.periodCalls > (limits?.periodCalls[values.periodWindow] ?? 200)
      || validUntil <= performance.now() || sessionSignal.aborted || !open || document.hidden)
      throw Error('AI_SCOPE_CHANGED');
    // 同一确认只消费一次。明确拒绝后重新核对，失联时由原操作号恢复。
    reviewed.current = null;
    await onSubmit({
      operationId,
      target: { objectId: target.objectId, revision: target.revision },
      title: values.title.trim(),
      purpose: values.purpose.trim(),
      trigger,
      periodWindow: values.periodWindow,
      perWakeupCalls: 1,
      periodCalls: values.periodCalls,
      perWakeupInputTokens: 0,
      periodInputTokens: 0,
      perWakeupOutputTokens: 0,
      periodOutputTokens: 0,
      maxActiveRuns: 1,
      maxTotalPendingTasks: 1,
      coalesceWindowMs: trigger.kind === 'domain_event' ? 60000 : 0,
      maxCoalescedEventsPerBatch: trigger.kind === 'domain_event' ? 10 : 1,
      expiresAt: parsedExpiry.toISOString(),
    });
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      destroyOnHidden
      width={560}
      title={label('新建持续委托', 'New continuous mandate')}
    >
      <div className={styles.drawerBody}>
        <Alert type="info" title={label('每轮只读核对一次，每次最多一轮。分析与业务操作需另行交办。',
          'One read-only check per round, one round at a time. Analysis and business actions need a separate request.')} />
        {error && <Alert type="warning" title={error} />}
        <Form
          form={form}
          onValuesChange={withdraw}
          layout="vertical"
          initialValues={{
            title: watch && label(...watch.title),
            purpose: watch && label(...watch.purpose),
            triggerIndex: 0,
            periodWindow: initialPeriod,
            periodCalls: Math.min(10, limits?.periodCalls[initialPeriod] ?? 200),
            expiresLocal: defaultExpiryLocal(),
          }}
        >
          <Form.Item name="title" label={label('委托名称', 'Title')} rules={[{ required: true, whitespace: true, max: 160 }]}>
            <Input maxLength={160} disabled={busy} />
          </Form.Item>
          <Form.Item name="purpose" label={label('核对内容', 'Goal & boundary')} rules={[{ required: true, whitespace: true, max: 500 }]}>
            <Input.TextArea rows={3} maxLength={500} readOnly />
          </Form.Item>
          <div className={styles.actions}>
            <Input value={term} maxLength={160} disabled={busy} aria-label={label('搜索授权对象', 'Find a target')}
              placeholder={watch && label(...watch.targetLabel)} onChange={event => { reset(); setTerm(event.target.value); }} />
            <ActionButton variant="secondary" label={label('查找', 'Search')} disabled={busy || searching} onAction={() => search()} />
            {page?.nextOffset != null && <ActionButton variant="secondary" label={label('下一页', 'Next')}
              disabled={busy || searching} onAction={() => search(page.nextOffset ?? 0)} />}
          </div>
          {searchError && <Alert type="warning" title={label('无法读取对象，请重新查找。', 'Target lookup failed. Search again.')} />}
          {page && !page.items.length && <p role="status">{label('本页没有可选对象', 'No eligible targets on this page')}</p>}
          <Form.Item name="objectId" label={watch && label(...watch.targetLabel)} rules={[{ required: true }]}>
            <Select<string> disabled={busy || searching || !page?.items.length}
              options={page?.items.map(item => ({ value: item.objectId, label: item.label })) ?? []} />
          </Form.Item>
          <Form.Item name="triggerIndex" label={label('触发条件', 'Trigger')} rules={[{ required: true }]}>
            <Select<number> disabled={busy} options={triggers.map((item, value) => ({ value, label: label(...item.label) }))} />
          </Form.Item>
          <Form.Item name="expiresLocal" label={label('委托到期时间', 'Expires at') + ' · ' + Intl.DateTimeFormat().resolvedOptions().timeZone} rules={[{ required: true }]}>
            <Input type="datetime-local" disabled={busy} />
          </Form.Item>
          <Form.Item name="periodWindow" label={label('预算统计周期', 'Budget window')} rules={[{ required: true }]}>
            <Select<AgentMandateCreateInput['periodWindow']> disabled={busy} options={choices} />
          </Form.Item>
          <Form.Item name="periodCalls" label={label('周期调用上限', 'Period calls') + ' · 1–' + maxCalls} dependencies={['periodWindow']}
            getValueFromEvent={numEvent} rules={[{ required: true, type: 'integer', min: 1, max: maxCalls }]}>
            <Input type="number" min={1} max={maxCalls} step={1} disabled={busy} />
          </Form.Item>
          <p className={styles.meta}>{label('按北京时间统计次数。同一批次最多合并 10 条业务事件。', 'Limits use China time. Up to 10 events per batch.')}</p>
          <div className={styles.actions}>
            <Button disabled={busy} onClick={onClose}>{label('取消', 'Cancel')}</Button>
            <ConfirmAction
              key={reviewRevision}
              label={label('确认创建委托', 'Create mandate')}
              onStateChange={state => {
                if (state === 'confirming') reviewed.current = JSON.stringify(form.getFieldsValue());
                if (state === 'idle') reviewed.current = null;
                if (state === 'error') withdraw();
              }}
              prompt={label('按以上触发条件、有效期限和独立预算上限创建持续委托？', 'Create this mandate with the specified trigger, expiry and separate limits?')}
              disabled={busy || searching || !page?.items.length}
              onConfirm={handleConfirm}
            />
          </div>
        </Form>
      </div>
    </Drawer>
  );
}
