/** Continuous delegated goals & event-wakeup workbench panel (AGW-07.3).
 * Enforces identity/scope cancellation fences, keeps single-round status distinct
 * from long-lived mandate status, never coerces missing budget ledgers to zero,
 * and locks unknown control operations to their original operationId for reconciliation. */
import { useLayoutEffect, useRef, useState } from 'react';
import {
  ActionButton,
  Alert,
  ConfirmAction,
  DataTableStatus,
  EmptyScene,
  QueryState,
  Segmented,
  type DataTableStatusTone
} from '../../components/ui';
import { useLocale } from '../../app/locale';
import type {
  AgentContinuousMandateItem,
  AgentContinuousMandatesSource,
  AgentMandateWaitState
} from './mandate-types';
import { validateAiDelegationMandateDraft } from '@rental-os/platform-contracts';
import { mandateStatusBucket } from './mandate-types';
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
type Page = { filter: StatusFilter; cursors: readonly string[] };

// Only locators survive navigation. Never cache the mandate, its authority, or the list.
const sessions = new WeakMap<AbortSignal, Map<string, Pending>>();
function operations(signal: AbortSignal) {
  const existing = sessions.get(signal);
  if (existing) return existing;
  const entries = new Map<string, Pending>();
  if (!signal.aborted) {
    sessions.set(signal, entries);
    signal.addEventListener('abort', () => { entries.clear(); sessions.delete(signal); }, { once: true });
  }
  return entries;
}

export interface AgentContinuousMandatesPanelProps {
  role?: import('../workbench/agent-capabilities').AssistantProfile;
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

function MandateList({ role, identityKey, source, sessionSignal, tenantId, subjectId, coreId, container, current }: AgentContinuousMandatesPanelProps) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const [page, setPage] = useState<Page>({ filter: 'all', cursors: [] });
  const { filter, cursors } = page;
  const [next, setNext] = useState<string | null>(null);
  const [items, setItems] = useState<readonly AgentContinuousMandateItem[]>([]);
  const [hostReady, setHostReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const live = useRef<readonly AgentContinuousMandateItem[]>([]);
  const pending = operations(sessionSignal);
  const keyFor = (id: string) => JSON.stringify([tenantId, subjectId, coreId, container?.type, container?.id, id]);
  const reload = () => setPage({ filter, cursors: [] });

  useLayoutEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([sessionSignal, controller.signal]);
    const valid = () => !signal.aborted && current();
    setBusy(false);
    setLoading(true);
    setError(null);
    setHostReady(true);
    setSelectedId(null);
    setNext(null);
    setItems([]);
    live.current = [];
    async function load() {
      if (!valid()) return;
      try {
        const result = await source.list({ statusFilter: filter, cursor: cursors.at(-1), signal });
        if (!valid()) return;
        if (result.hostReady !== true) { setHostReady(false); return; }
        const seen = new Set<string>();
        if (!Array.isArray(result.items)) throw new Error('Invalid mandate page');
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
            || (filter !== 'all' && mandateStatusBucket(mandate.status) !== filter)
            || (mandate.scope.kind === 'tenant' ? !!container : mandate.scope.coreId !== coreId
              || mandate.scope.containerType !== container?.type || mandate.scope.containerId !== container?.id)) {
            throw new Error('Invalid mandate scope');
          }
          seen.add(mandate.mandateId);
          const original = pending.get(keyFor(mandate.mandateId)) ?? item.pendingUnknownOperation;
          if (!original) return item;
          if (!original.operationId || !Number.isSafeInteger(original.expectedRevision) || original.expectedRevision < 1
            || !['pause', 'resume', 'revoke'].includes(original.action)) throw new Error('Invalid mandate operation');
          return { ...item, waitState: 'unknown_reconcile_required' as const, pendingUnknownOperation: original };
        });
        if (!valid()) return;
        live.current = rows;
        setItems(rows);
        setNext(result.nextCursor);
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

  async function control(item: AgentContinuousMandateItem, action?: Pending['action']) {
    if (flight.current || sessionSignal.aborted || !current() || !live.current.includes(item)) return;
    const { mandateId, status, revision } = item.mandate;
    const key = keyFor(mandateId);
    const previous = pending.get(key) ?? item.pendingUnknownOperation;
    if (action && (previous || item.waitState === 'unknown_reconcile_required'
      || (status !== 'active' && status !== 'paused') || (action === 'pause' && status !== 'active')
      || (action === 'resume' && status !== 'paused'))) return;
    const operation = action ? { operationId: createOperationId(action, mandateId), expectedRevision: revision,
      action, submittedAt: new Date().toISOString() } : previous;
    if (!operation) return;
    const { operationId, expectedRevision } = operation;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, sessionSignal]);
    const valid = () => !signal.aborted && flight.current === controller && current();
    flight.current = controller;
    pending.set(key, operation);
    setBusy(true);
    setNotice(null);
    try {
      const result = action
        ? await source.transition({ mandateId, operationId, expectedRevision, action, signal,
          reason: action === 'pause' ? 'Paused by operator in workbench'
            : action === 'resume' ? 'Resumed by operator in workbench' : 'Revoked by operator in workbench' })
        : await source.reconcileOperation({ mandateId, operationId, signal });
      if (!valid()) return;
      if ((result.status === 'observed' || result.status === 'rejected') && result.operationId === operationId
        && result.mandateId === mandateId && result.tenantId === tenantId && result.action === operation.action
        && (result.status === 'rejected' ? result.expectedRevision === expectedRevision
          : result.revision === expectedRevision + 1 && result.outcome === (
            operation.action === 'pause' ? 'paused' : operation.action === 'resume' ? 'active' : 'revoked'))) {
        pending.delete(key);
        live.current = [];
        setNotice(result.status === 'rejected' ? label('操作被拒绝，请查看最新委托状态。', 'Request rejected. Check the current mandate.') : null);
        reload();
        return;
      }
    } catch {
      // A disconnected mutation or a failed receipt read cannot establish rejection.
    } finally {
      if (valid()) {
        flight.current = null;
        setBusy(false);
        if (pending.get(key) === operation) {
          const rows = live.current.map(row => row === item
            ? { ...row, pendingUnknownOperation: operation, waitState: 'unknown_reconcile_required' as const } : row);
          live.current = rows;
          setItems(rows);
          setNotice(label('结果尚未确认，请核对原操作。', 'Outcome unconfirmed. Check the original operation.'));
        }
      }
    }
  }

  const visible = role ? items.filter(({ mandate: { presetRef } }) => role.skills.some(skill =>
    skill.coreId === presetRef.coreId && skill.id === presetRef.presetId
    && skill.configuration?.templateVersion === presetRef.templateVersion
    && skill.configuration.templateDigest === presetRef.templateDigest)) : items;
  const selectedItem = visible.find(entry => entry.mandate.mandateId === selectedId) ?? null;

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
          <Segmented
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
          />
          <ActionButton
            variant="secondary"
            disabled={busy || loading}
            label={label('刷新委托', 'Refresh')}
            onAction={async () => { if (!flight.current) reload(); }}
          />
        </div>
      </div>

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
          {visible.length === 0 ? (
            <EmptyScene
              scene="empty"
              title={label('本页没有匹配的持续委托', 'No matching mandates on this page')}
              description={label(
                '可切换筛选条件，查看其他状态的委托。',
                'Change the filter to see mandates in other states.'
              )}
            />
          ) : (
            <div className={styles.cardList}>
              {visible.map(item => {
                const status = mandateStatusBadge(item.mandate.status, label);
                const wait = waitStateBadge(item.waitState, label);
                const lockedByUnknown = Boolean(item.pendingUnknownOperation) || busy || item.waitState === 'unknown_reconcile_required';
                return (
                  <article key={item.mandate.mandateId} className={styles.mandateCard}>
                    <div className={styles.rowBetween}>
                      <div className={styles.cardTitleGroup}>
                        <strong className={styles.itemPrimary}>{item.mandate.title}</strong>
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
                      </div>
                    </div>

                    <div className={styles.mandateSplit}>
                      <dl className={styles.factsGrid}>
                        <div>
                          <dt>{label('上次执行结果', 'Last round')}</dt>
                          <dd>
                            {item.lastRound
                              ? `${item.lastRound.roundStatus} · ${item.lastRound.receiptSummary}`
                              : label('暂无可核对的执行结果', 'No verified round result available')}
                          </dd>
                        </div>
                        <div>
                          <dt>{label('下次触发条件', 'Next trigger')}</dt>
                          <dd>{item.nextWakeupSummary}</dd>
                        </div>
                        <div>
                          <dt>{label('执行中 / 并发上限', 'Running / concurrency')}</dt>
                          <dd>{`${item.activeRunningCount} / ${item.mandate.concurrency.maxActiveRuns}`}</dd>
                        </div>
                        <div>
                          <dt>{label('等待处理', 'Waiting')}</dt>
                          <dd>{`${item.waitingCount} ${label('项', 'items')}`}</dd>
                        </div>
                      </dl>

                      <div className={styles.budgetPanel}>
                        <span className={styles.budgetHeading}>{label('本期用量与上限', 'Usage and limits this period')}</span>
                        {!item.budgetUsage.observed ? (
                          <p className={styles.meta}>{formatBudgetSummary(item, label)}</p>
                        ) : (
                          <div className={styles.meterList}>
                            {[
                              { key: 'calls', label: label('调用次数', 'Calls'), used: item.budgetUsage.periodCallsUsed, max: item.mandate.budget.period.maxCalls, unit: label('次', ''), tone: 'accent' as const },
                              { key: 'in', label: label('输入', 'Input'), used: item.budgetUsage.periodInputTokensUsed, max: item.mandate.budget.period.maxInputTokens, unit: 'tokens', tone: 'violet' as const },
                              { key: 'out', label: label('输出', 'Output'), used: item.budgetUsage.periodOutputTokensUsed, max: item.mandate.budget.period.maxOutputTokens, unit: 'tokens', tone: 'success' as const },
                              ...(item.mandate.budget.period.maxMoneyMinorUnits !== undefined && item.mandate.budget.period.currencyCode && item.budgetUsage.currencyCode === item.mandate.budget.period.currencyCode
                                ? [{ key: 'money', label: label('费用', 'Money'), used: item.budgetUsage.periodMoneyMinorUnitsUsed, max: item.mandate.budget.period.maxMoneyMinorUnits, unit: item.mandate.budget.period.currencyCode, tone: 'warning' as const }]
                                : []),
                            ].map(meter => {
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

                    <div className={styles.actions}>
                      <ActionButton
                        variant="secondary"
                        label={label('查看详情', 'Details')}
                        onAction={async () => setSelectedId(item.mandate.mandateId)}
                      />
                      {item.mandate.status === 'active' && (
                        <ActionButton
                          variant="secondary"
                          disabled={lockedByUnknown}
                          label={label('暂停', 'Pause')}
                          onAction={() => control(item, 'pause')}
                        />
                      )}
                      {item.mandate.status === 'paused' && (
                        <ActionButton
                          variant="primary"
                          disabled={lockedByUnknown}
                          label={label('恢复', 'Resume')}
                          onAction={() => control(item, 'resume')}
                        />
                      )}
                      {(item.mandate.status === 'active' || item.mandate.status === 'paused') && (
                        <ConfirmAction
                          label={label('撤销', 'Revoke')}
                          confirmLabel={label('确认撤销', 'Confirm revoke')}
                          tone="danger"
                          disabled={lockedByUnknown}
                          onConfirm={() => control(item, 'revoke')}
                        />
                      )}
                      {item.pendingUnknownOperation && (
                        <ActionButton
                          variant="secondary"
                          label={label('核对原操作键', 'Reconcile key')}
                          disabled={busy}
                          onAction={() => control(item)}
                        />
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {(next || cursors.length > 0) && <div className={styles.actions}>
            <ActionButton variant="secondary" disabled={busy || loading || !cursors.length}
              label={label('上一页', 'Previous')} onAction={async () => { if (!flight.current) setPage({ filter, cursors: cursors.slice(0, -1) }); }} />
            <ActionButton variant="secondary" disabled={busy || loading || !next}
              label={label('下一页', 'Next')} onAction={async () => { if (!flight.current && next) setPage({ filter, cursors: [...cursors, next] }); }} />
          </div>}
        </QueryState>
      )}

      <AgentMandateDetailDrawer
        busy={busy}
        item={selectedItem}
        open={Boolean(selectedItem)}
        onClose={() => setSelectedId(null)}
        onTransition={async action => {
          if (selectedItem) await control(selectedItem, action);
        }}
        onReconcile={async () => { if (selectedItem) await control(selectedItem); }}
      />
    </section>
  );
}
