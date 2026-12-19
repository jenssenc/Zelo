import { useRentalTaskCenter } from "./runtime";
/** Existing Task detail -> original calendar proposal -> reviewed Core draft.
 * Only the original save receipt reports completion; unknown is read only. */
import { useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import type { AiTaskCalendarDraftReviewResponse, AiTaskCalendarDraftOperationResponse, AiTaskCalendarDraftPreparationReference } from '@rental-os/shared';
import { ActionButton, Alert, Button, Checkbox, ConfirmAction, Input } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { createTaskCalendarDraftSession, taskCalendarDraftStore } from './task-calendar-draft-session';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { CalendarDraftPreparation, useCalendarDraftLocale } from './CalendarDraftPreparation';
import { reviewDraftSignal, withdrawReviewDrafts } from '../assistant/ai-native/review-draft-lifetime';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useOriginalMaterialConfirmation } from '../assistant/ai-native/useOriginalExecutionConfirmation';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { useNavigate } from '../assistant/host';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../assistant/agent-task-source';
import styles from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css';

function CalendarDifferences({ value }: { value: Pick<AiTaskCalendarDraftReviewResponse, 'before' | 'after'> }) {
  const { t } = useAiManagementLocale();
  const labels: Record<string, string> = { open: '营业', limited: '限定营业', closed: '不营业', self_service: '自助服务',
    week_rule: '每周模板', official_cn: '官方日历', tenant_override: '人工覆盖', workday: '工作日', weekend: '休息日',
    statutory_holiday: '法定节假日', makeup_workday: '调休工作日', tenant_special: '自定义日期' };
  const text = (value: string | number | boolean | undefined, field: string) => value === undefined ? t('未单独声明')
    : typeof value === 'boolean' ? t(value ? '是' : '否') : typeof value === 'string' ? (['businessStatus','source','dayType'].includes(field) ? t(labels[value] ?? value) : value) : String(value);
  const hours = (hourValue: typeof value.before.hours, kind: 'windows' | 'pickup' | 'return' | 'delivery') => hourValue?.[kind] === undefined
    ? t(kind === 'windows' ? '未单独声明' : '沿用营业时段') : hourValue[kind]!.length === 0 ? t('不提供') : hourValue[kind]!.map(row => `${row.start}–${row.end}`).join('、');
  return <dl className={styles.stack}>
    {([['name','日期名称'],['businessStatus','营业状态'],['closed','停止营业'],['source','来源'],['dayType','日期类型'],
      ['pricingMultiplier','原价格倍率'],['pricingOverrideRef','原特殊价格引用']] as const).map(([key,label]) => <div key={key}>
      <dt>{t(label)}</dt><dd>{text(value.before[key],key)} → {text(value.after[key],key)}</dd></div>)}
    {(['windows','pickup','return','delivery'] as const).map((kind,index) => <div key={kind}><dt>{t(['营业时段','领取时段','归还时段','配送时段'][index])}</dt>
      <dd>{hours(value.before.hours,kind)} → {hours(value.after.hours,kind)}</dd></div>)}
  </dl>;
}

export function TaskCalendarDraft({ taskId, identity, current, onAccessDenied, allowPreparation = true, onCommitted,
  preparationTaskId = taskId, onPrepared }: {
  taskId: string; identity: string; current(): boolean; onAccessDenied(): void; allowPreparation?: boolean;
  preparationTaskId?: string;
  onPrepared?(taskId: string, reference: AiTaskCalendarDraftPreparationReference): void;
  onCommitted?(receipt: AiTaskCalendarDraftOperationResponse): Promise<void>;
}) {
  const { useAuthStore, currentSessionEpoch, currentSessionSignal, aiTaskCalendarDraftApi, APP_ROUTES, canAccessRoute } = useRentalTaskCenter();

  const { t, locale } = useCalendarDraftLocale(), auth = useAuthStore(), [, changed] = useReducer(n => n + 1, 0), reasonId = useId();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();
  const receiptFlight = useRef<AiTaskCalendarDraftOperationResponse | null>(null);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptChanged, setReceiptChanged] = useState<AiTaskCalendarDraftOperationResponse | null>(null);
  const [preparationBinding, setPreparationBinding] = useState<string>(), [prepared, setPrepared] = useState<{ binding: string; taskId: string }>();
  const stableOwner = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id, taskId]);
  const epoch = currentSessionEpoch(), binding = JSON.stringify([identity, taskId, stableOwner, auth.user, epoch]);
  const memberSignal = currentSessionSignal(), draftSignal = reviewDraftSignal(memberSignal, identity, taskId);
  const mounted = useRef(true);
  const owner = useRef({ binding, current }); owner.current = { binding, current };
  const owns = () => owner.current.binding === binding && epoch === currentSessionEpoch() && currentSessionSignal() === memberSignal && !memberSignal.aborted;
  const active = () => mounted.current && owns() && !draftSignal.aborted && !document.hidden && owner.current.current();
  const withdraw = () => {
    if (!owns()) return;
    const notify = mounted.current && owner.current.current();
    withdrawReviewDrafts(memberSignal, identity, taskId);
    if (notify) onAccessDenied();
  };
  const session = useMemo(() => {
    let storage: Storage | undefined; try { if (typeof window !== 'undefined') storage = window.localStorage; } catch { /* Preserve-before-save refuses unavailable storage. */ }
    return createTaskCalendarDraftSession({ taskId, current: active, api: aiTaskCalendarDraftApi,
      store: taskCalendarDraftStore(`rental-os-calendar-draft:${stableOwner}`, storage), changed,
      draftScope: { signal: draftSignal, owner: binding } });
  }, [binding, draftSignal]);
  useEffect(() => { mounted.current = true; session.activate(); receiptFlight.current = null; setReceiptBusy(false); setReceiptChanged(null);
    const clear = () => { receiptFlight.current = null; setReceiptBusy(false); setReceiptChanged(null); session.clear(); }, withdraw = () => session.withdrawDraft();
    document.addEventListener('visibilitychange', clear); draftSignal.addEventListener('abort', withdraw);
    return () => { mounted.current = false; receiptFlight.current = null; if (!owns()) session.withdrawDraft(); document.removeEventListener('visibilitychange', clear);
      draftSignal.removeEventListener('abort', withdraw); session.dispose(); }; }, [session, draftSignal]);
  const saveConfirmation = useOriginalMaterialConfirmation(session.view, () => session.view, () => active()
    && useAuthStore.getState().hasPermission('rental-os:calendar:edit') && !!session.view.review && session.view.saveEnabled && !session.view.busy);
  if (!active()) return null;
  const data = session.view, reason = data.reason, overrideConfirmed = data.overrideConfirmed, canManage = auth.hasPermission('rental-os:calendar:edit');
  const action = (work: () => Promise<void>) => async () => { try { await work(); } catch (error) {
    if (conversationReadAccessDenied(error, false)) withdraw();
    throw error;
  } };
  const committed = data.operation?.operation.state === 'committed' ? data.operation.operation : null;
  const rejected = data.operation?.operation.state === 'rejected_no_commit'
    ? { reference: data.operation.reference, operation: data.operation.operation } : null;
  const openCommitted = action(async () => {
    const original = session.view.operation, route = APP_ROUTES.rentalSettings, sourceCurrent = owner.current.current;
    const available = () => active() && sourceCurrent() && useAuthStore.getState().hasPermission('rental-os:calendar:edit')
      && !!route && canAccessRoute(route);
    if (!available() || !route || receiptFlight.current || session.view.busy
      || original !== data.operation || original?.operation.state !== 'committed') throw Error('AI_SCOPE_CHANGED');
    receiptFlight.current = original; setReceiptBusy(true); setReceiptChanged(null);
    try {
      await session.operation(original.reference);
      const latest = session.view.operation;
      if (!available() || receiptFlight.current !== original) throw Error('AI_SCOPE_CHANGED');
      if (!latest || !displaySame(latest.reference, original.reference) || !displaySame(latest.operation, original.operation)) {
        setReceiptChanged(latest); throw Error('AI_REVISION_CONFLICT');
      }
      await navigate(route.path, { state: taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId }) });
    } finally {
      if (receiptFlight.current === original) {
        receiptFlight.current = null;
        if (mounted.current && owns()) setReceiptBusy(false);
      }
    }
  });
  return <section className={styles.stack} aria-label={t('日历业务草稿')}>
    <p className={styles.help}>{t('核对日期与差异后保存原日历草稿。发布需继续原日历流程。')}</p>
    {data.draftChanged && <Alert type="warning" title={label('原提案已变化，请重新核对。',
      'The original proposal changed. Review it again.')}
      description={label('同一原目标的人工原因仍保留；覆盖确认和保存材料须重新审阅。',
        'Your reason is retained for the same original target. Review the override confirmation and save material again.')} />}
    {data.locatorInvalid && <Alert type="warning" title={t('原保存定位不可用，不能再次保存。')} description={t('可读取原提案及原业务收据；定位缺失不证明未保存。')} />}
    {data.pending && <Alert type="warning" title={t('原保存结果待核对。')} description={t('只读取原操作；未观察到结果也不代表未保存，不自动重试。')} />}
    {data.pending ? <ActionButton label={t('核对原保存结果')} disabled={!!data.busy} onAction={action(() => session.operation(data.pending!))} />
      : <ActionButton label={t('读取日历提案')} disabled={!!data.busy} onAction={action(() => session.list())} />}
    {!data.pending && data.loaded && data.items.length === 0 && <p>{t('本任务没有已保存的日历提案。')}</p>}
    {rejected && !data.pending && <section className={styles.section}>
      <Alert type="warning" title={t('原草稿保存因版本冲突未提交。')}
        description={t('请读取当前字段，核对新差异并准备新的 AI 提案。')} />
      <p>{t('原拒绝记录')} {rejected.operation.receiptId} · {formatTimestamp(rejected.operation.recordedAt).value}</p>
      {reason && <p>{label('保留的人工原因', 'Retained override reason')} · {reason}</p>}
    </section>}
    {(allowPreparation || rejected) && canManage && !data.pending && !data.locatorInvalid && <ActionButton
      label={t('准备日历提案')} disabled={!!data.busy}
      onAction={action(async () => { if (rejected) await session.list(); if (active()) setPreparationBinding(binding); })} />}
    {(allowPreparation || rejected) && !data.pending && !data.locatorInvalid && preparationBinding === binding && <CalendarDraftPreparation
      key={rejected ? JSON.stringify(rejected.reference) : 'preparation'} taskId={preparationTaskId} identity={binding} current={active}
      rejected={rejected?.reference} date={rejected ? data.items.find(item => item.reference.stepId === rejected.reference.stepId
        && item.reference.runId === rejected.reference.runId)?.target.date : undefined}
      parentDraftSignal={draftSignal} onAccessDenied={withdraw} onPrepared={(nextTaskId, reference) => { if (active()) {
        onPrepared?.(nextTaskId, reference); setPrepared({ binding, taskId: nextTaskId });
      } }} />}
    {prepared?.binding === binding && <TaskCalendarDraft key={`${binding}:${prepared.taskId}`} taskId={prepared.taskId} identity={binding}
      current={active} onAccessDenied={withdraw} allowPreparation={false} onCommitted={onCommitted}
      preparationTaskId={preparationTaskId} onPrepared={onPrepared} />}
    {!data.pending && !rejected && data.items.length > 0 && <div className={styles.stack}>
      <div className={styles.field}><label htmlFor={reasonId}>{t('覆盖原因')}</label>
        <Input.TextArea id={reasonId} value={reason} maxLength={1000} disabled={!!data.busy} onChange={event => session.editReason(event.target.value)} /></div>
      <Button disabled={!!data.busy} onClick={() => { if (active()) session.discardReason(); }}>
        {label('清空覆盖原因', 'Clear override reason')}</Button>
      {data.items.some(item => item.overrideRequired) && <Checkbox checked={overrideConfirmed} disabled={!!data.busy}
        onChange={event => session.confirmOverride(event.target.checked)}>{t('确认覆盖已有人工设置')}</Checkbox>}
      {data.items.map(item => <section className={styles.section} key={`${item.reference.runId}:${item.reference.stepId}`}>
        <h3>{item.target.date} · {t('原日历版本')} {item.target.version}</h3>
        <ActionButton label={t('核对日历草稿')} disabled={!canManage || !!data.busy || !reason.trim() || (item.overrideRequired && !overrideConfirmed)}
          onAction={action(() => session.review(item.reference, reason, item.overrideRequired && overrideConfirmed))} />
        <ActionButton label={t('核对原保存结果')} disabled={!!data.busy} onAction={action(() => session.operation(item.reference))} />
      </section>)}
    </div>}
    {!data.pending && data.review && <section className={styles.section}>
      <h3>{data.review.target.date} · {t('草稿版本')} {data.review.target.version}</h3>
      <CalendarDifferences value={data.review} />{data.review.overrideRequired && <p>{t('原覆盖原因')}：{data.review.existingOverrideReason ?? t('未记录')}</p>}<p>{t('覆盖原因')}：{data.review.overrideReason}</p>
      <ConfirmAction label={t('保存日历草稿')} prompt={t('确认保存本次复核的日历草稿？发布需继续原日历流程。')} confirmLabel={t('确认保存草稿')}
        disabled={!canManage || !data.saveEnabled || !!data.busy} onStateChange={saveConfirmation.onStateChange}
        onConfirm={action(async () => { saveConfirmation.requireCurrent(); await session.save(); })} />
      {!data.saveEnabled && <p>{t('当前未开放新草稿保存，仍可核对原操作。')}</p>}
    </section>}
    {committed && <section className={styles.section}>
      <Alert type="success" title={t('原日历草稿已保存。')} description={t('这是保存时的原收据；发布需继续原日历流程。')} />
      <p>{committed.target.date} · {committed.target.version} · {formatTimestamp(committed.committedAt).value}</p>
      <CalendarDifferences value={committed} /><p>{t('覆盖原因')}：{committed.overrideReason}</p>
      {receiptChanged !== data.operation && canManage && APP_ROUTES.rentalSettings && canAccessRoute(APP_ROUTES.rentalSettings) && <ActionButton
        label={label('在原配置页查看日历草稿', 'View calendar draft in original settings')}
        disabled={!!data.busy || receiptBusy} onAction={openCommitted} />}
      {receiptChanged !== null && receiptChanged === data.operation && <Alert type="warning"
        title={label('原保存收据已变化，请重新核对原保存结果。', 'The original save receipt changed. Check the original save result again.')}
        action={<ActionButton label={t('核对原保存结果')} disabled={!!data.busy || receiptBusy}
          onAction={action(() => session.operation(data.operation!.reference))} />} />}
      {onCommitted && <ActionButton label={t('完成本次修改')} disabled={!!data.busy}
        onAction={action(async () => {
          if (!active() || data.operation?.operation.state !== 'committed') throw Error('AI_SCOPE_CHANGED');
          await onCommitted(data.operation);
        })} />}
    </section>}
    {data.operation?.operation.state === 'not_observed' && <Alert type="warning" title={t('未观察到原操作。')} description={t('保留原定位并继续核对，不能据此重发保存。')} />}
    {!!data.error && <Alert type="warning" title={t(data.pending ? '保存未能确认，请核对原结果。' : '当前日历草稿不可核对，请重新读取提案或核对权限。')} />}
  </section>;
}
