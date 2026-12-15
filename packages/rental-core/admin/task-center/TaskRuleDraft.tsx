import { useRentalTaskCenter } from "./runtime";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { AI_TASK_RULE_DRAFT_FIELDS, type AiTaskRuleDraftReference, type AiTaskRuleDraftOperationResponse } from '@rental-os/shared';
import { useNavigate } from "../assistant/host";
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button, Checkbox, ConfirmAction, Input, Select } from '@rental-os/platform-admin/ui';
import { createTaskRuleDraftSession, taskRuleDraftStore, createTaskRuleDraftPreparationSession, taskRuleDraftPreparationStore } from './task-rule-draft-session';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { RuleDraftDifferences, useRuleDraftLocale } from './TaskRuleDraftView';
import { reviewDraftSignal, withdrawReviewDrafts } from '../assistant/ai-native/review-draft-lifetime';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useOriginalMaterialConfirmation } from '../assistant/ai-native/useOriginalExecutionConfirmation';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../assistant/agent-task-source';
import styles from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css';

export type TaskRuleDraftProps = { taskId: string; identity: string; current(): boolean; onAccessDenied(): void;
  onPrepared?(reference: AiTaskRuleDraftReference): void; onCommitted?(value: AiTaskRuleDraftOperationResponse): void };
export function TaskRuleDraft(props: TaskRuleDraftProps) {
  const [prepared, setPrepared] = useState<{ identity: string; originalTaskId: string; taskId: string } | null>(null);
  const taskId = prepared?.identity === props.identity && prepared.originalTaskId === props.taskId ? prepared.taskId : props.taskId;
  return <section className={styles.stack}>
    <RuleDraftConsumer {...props} taskId={taskId} preparationTaskId={props.taskId} identity={`${props.identity}:${taskId}`}
      onPrepared={reference => { if (props.current()) {
      props.onPrepared?.(reference); setPrepared({ identity: props.identity, originalTaskId: props.taskId, taskId: reference.taskId });
    } }} />
  </section>;
}

function RuleDraftConsumer({ taskId, preparationTaskId, identity, current, onAccessDenied, onCommitted, onPrepared }:
  TaskRuleDraftProps & { preparationTaskId: string }) {
  const { useAuthStore, currentSessionEpoch, currentSessionSignal, aiTaskRuleDraftApi, APP_ROUTES, canAccessRoute } = useRentalTaskCenter();

  const { t, locale } = useRuleDraftLocale(), auth = useAuthStore(), [, changed] = useReducer(n => n + 1, 0), reasonId = useId();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();
  const receiptFlight = useRef<AiTaskRuleDraftOperationResponse | null>(null);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptChanged, setReceiptChanged] = useState<AiTaskRuleDraftOperationResponse | null>(null);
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
    let storage: Storage | undefined; try { if (typeof window !== 'undefined') storage = window.localStorage; } catch { /* Reads remain possible; preserve-before-save will refuse dispatch. */ }
    return createTaskRuleDraftSession({ taskId, current: active, api: aiTaskRuleDraftApi,
      store: taskRuleDraftStore(`rental-os-rule-draft:${stableOwner}`, storage), changed, draftScope: { signal: draftSignal, owner: binding } });
  }, [binding, draftSignal]);
  useEffect(() => { mounted.current = true; session.activate(); receiptFlight.current = null; setReceiptBusy(false); setReceiptChanged(null);
    const clear = () => { receiptFlight.current = null; setReceiptBusy(false); setReceiptChanged(null); session.clear(); }, withdraw = () => session.withdrawDraft();
    document.addEventListener('visibilitychange', clear); draftSignal.addEventListener('abort', withdraw);
    return () => { mounted.current = false; receiptFlight.current = null; if (!owns()) session.withdrawDraft(); document.removeEventListener('visibilitychange', clear);
      draftSignal.removeEventListener('abort', withdraw); session.dispose(); }; }, [session, draftSignal]);
  const saveConfirmation = useOriginalMaterialConfirmation(session.view, () => session.view, () => active()
    && useAuthStore.getState().hasPermission('rental-os:rules:manage') && !!session.view.review && session.view.saveEnabled && !session.view.busy);
  if (!active()) return null;
  const data = session.view, reason = data.reason, canManage = auth.hasPermission('rental-os:rules:manage');
  const action = (work: () => Promise<void>) => async () => { try { await work();
    if (active() && session.view.operation?.operation.state === 'committed') onCommitted?.(session.view.operation);
  } catch (error) {
    if (conversationReadAccessDenied(error, false)) withdraw();
    throw error;
  } };
  const inspect = (reference: AiTaskRuleDraftReference) => action(() => session.review(reference, reason));
  const committed = data.operation?.operation.state === 'committed' ? data.operation.operation : null;
  const rejected = data.operation?.operation.state === 'rejected_no_commit'
    ? { reference: data.operation.reference, operation: data.operation.operation } : null;
  const openCommitted = async () => {
    const original = session.view.operation, route = APP_ROUTES.rentalSettings;
    const sourceCurrent = owner.current.current;
    const available = () => active() && sourceCurrent() && useAuthStore.getState().hasPermission('rental-os:rules:manage')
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
    } catch (error) {
      if (conversationReadAccessDenied(error, false)) withdraw();
      throw error;
    } finally {
      if (receiptFlight.current === original) {
        receiptFlight.current = null;
        if (mounted.current && owns()) setReceiptBusy(false);
      }
    }
  };
  return <section className={styles.stack} aria-label={t('规则业务草稿')}>
    {!data.pending && !data.locatorInvalid && onPrepared && <RulePreparation key={rejected ? JSON.stringify(rejected.reference) : 'preparation'}
      taskId={preparationTaskId} identity={identity} current={active} onAccessDenied={withdraw} onPrepared={onPrepared}
      rejected={rejected?.reference} parentDraftSignal={draftSignal} />}
    <p className={styles.help}>{t('核对原提案后保存业务草稿。保存不会发布或替换当前生效规则。')}</p>
    {data.draftChanged && <Alert type="warning" title={label('原提案已变化，请重新核对。',
      'The original proposal changed. Review it again.')}
      description={label('同一原目标的人工原因仍保留；保存前须重新审阅当前差异。',
        'Your reason is retained for the same original target. Review the current differences before saving.')} />}
    {data.locatorInvalid && <Alert type="warning" title={t('原保存定位不可用，不能再次保存。')}
      description={t('可读取原提案及原业务收据；定位缺失不证明未保存。')} />}
    {data.pending && <Alert type="warning" title={t(data.busy === 'save' ? '正在保存原业务草稿。' : '原保存结果待核对。')}
      description={t('只读取原操作；未观察到结果也不代表未保存，不自动重试。')} />}
    {data.pending ? <ActionButton label={t('核对原保存结果')} disabled={!!data.busy} onAction={action(() => session.operation(data.pending!))} />
      : <ActionButton label={t('读取规则提案')} disabled={!!data.busy} onAction={action(() => session.list())} />}
    {!data.pending && data.loaded && data.items.length === 0 && <p className={styles.help}>{t('本任务没有已保存的规则提案，请继续原开业提案流程。')}</p>}
    {rejected && !data.pending && <section className={styles.section}>
      <Alert type="warning" title={t('原草稿保存因版本冲突未提交。')}
        description={t('请读取当前字段，核对新差异并准备新的 AI 提案。')} />
      <p>{t('原拒绝记录')} {rejected.operation.receiptId} · {formatTimestamp(rejected.operation.recordedAt).value}</p>
      <p>{label('保留的人工原因', 'Retained change reason')} · {reason}</p>
    </section>}
    {!data.pending && !rejected && data.items.length > 0 && <div className={styles.field}>
      <label htmlFor={reasonId}>{t('变更原因')}</label><Input.TextArea id={reasonId} value={reason} maxLength={500} disabled={!!data.busy}
        onChange={event => session.editReason(event.target.value)} />
      <Button disabled={!!data.busy} onClick={() => { if (active()) session.discardReason(); }}>
        {label('重置变更原因', 'Reset change reason')}</Button>
      {data.items.map(item => <div key={item.reference.stepId} className={styles.section}>
        <h3>{t('原规则版本')} {item.target.version}</h3>
        <ActionButton label={t('核对业务草稿')} disabled={!canManage || !!data.busy || !reason.trim()}
          onAction={inspect(item.reference)} />
        {data.locatorInvalid && <ActionButton label={t('核对原保存结果')} disabled={!!data.busy}
          onAction={action(() => session.operation(item.reference))} />}
      </div>)}
    </div>}
    {data.operation?.operation.state === 'committed' && <ActionButton label={t('核对原保存结果')}
      disabled={!!data.busy || receiptBusy} onAction={action(() => session.operation(data.operation!.reference))} />}
    {!data.pending && data.review && <section className={styles.section}>
      <p>{t(data.review.mode === 'restore_to_new_draft' ? '将保留原规则，生成新的业务草稿。' : '将保存原规则的业务草稿。')}
        {' '}{t('草稿版本')} {data.review.resultVersion}</p>
      <RuleDraftDifferences review={data.review} translate={t} />
      <ConfirmAction label={t('保存业务草稿')} prompt={t('确认保存这份业务草稿？不会发布当前规则。')} confirmLabel={t('确认保存草稿')}
        disabled={!canManage || !data.saveEnabled || !!data.busy}
        onStateChange={saveConfirmation.onStateChange}
        onConfirm={action(async () => { saveConfirmation.requireCurrent(); await session.save(); })} />
      {!data.saveEnabled && <p className={styles.help}>{t('当前未开放新草稿保存，仍可核对原操作。')}</p>}
    </section>}
    {committed && <section className={styles.section}>
      <Alert type="success" title={t('原业务草稿已保存。')} description={t('这是保存时的原收据；发布需继续原规则流程。')} />
      <p>{t('草稿版本')} {committed.draft.version} · {formatTimestamp(committed.committedAt).value}</p>
      <RuleDraftDifferences review={committed} translate={t} />
      {receiptChanged !== data.operation && canManage && APP_ROUTES.rentalSettings && canAccessRoute(APP_ROUTES.rentalSettings) && <ActionButton
        label={label('在原配置页查看规则草稿', 'View rule draft in original settings')}
        disabled={!!data.busy || receiptBusy} onAction={openCommitted} />}
      {receiptChanged !== null && receiptChanged === data.operation && <Alert type="warning"
        title={label('原保存收据已变化，请重新核对原保存结果。', 'The original save receipt changed. Check the original save result again.')} />}
    </section>}
    {data.operation?.operation.state === 'not_observed' && <Alert type="warning" title={t('未观察到原操作。')}
      description={t('保留原定位并继续核对，不能据此重发保存。')} />}
    {!!data.error && <Alert type="warning" title={t(data.pending ? '保存未能确认，请核对原结果。' : '当前规则草稿不可读取，请核对权限或重新读取。')} />}
  </section>;
}

const preparationLabels: Record<typeof AI_TASK_RULE_DRAFT_FIELDS[number], string> = {
  'fulfillment.pickupInspectionRequired': '交付检查', 'fulfillment.returnInspectionRequired': '归还检查',
  'fulfillment.evidenceRequired': '履约凭证', 'fulfillment.allowDifferentReturnLocation': '异地归还',
  'damage.manualReviewRequired': '损坏人工审核', 'cancellation.weatherExceptionEnabled': '天气例外'
};
function RulePreparation({ taskId, identity, current, onAccessDenied, onPrepared, rejected, parentDraftSignal }:
  TaskRuleDraftProps & { onPrepared(reference: AiTaskRuleDraftReference): void; rejected?: AiTaskRuleDraftReference; parentDraftSignal: AbortSignal }) {
  const { useAuthStore, currentSessionEpoch, currentSessionSignal, APP_ROUTES, canAccessRoute, aiTaskRuleDraftApi } = useRentalTaskCenter();

  const auth = useAuthStore(), { t, locale } = useRuleDraftLocale(), navigate = useNavigate(), [, changed] = useReducer(n => n + 1, 0);
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const taskNavigation = useAgentTaskNavigation();
  const epoch = currentSessionEpoch(), stable = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id, taskId]);
  const mounted = useRef(true);
  const binding = JSON.stringify([identity, stable, auth.user, epoch, rejected]), owner = useRef({ binding, current }); owner.current = { binding, current };
  const memberSignal = currentSessionSignal(), draftSignal = parentDraftSignal;
  const owns = () => owner.current.binding === binding && epoch === currentSessionEpoch() && currentSessionSignal() === memberSignal && !memberSignal.aborted;
  const active = () => mounted.current && owns() && !draftSignal.aborted && !document.hidden && owner.current.current();
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.localStorage; } catch { /* Preserve-before-dispatch refuses a preparation without a locator. */ }
    return createTaskRuleDraftPreparationSession({ taskId, tenantId: auth.tenant?.tenantId ?? '', workspaceId: auth.currentWorkspaceId ?? '',
      current: active, changed, api: aiTaskRuleDraftApi, store: taskRuleDraftPreparationStore(`rental-os-rule-preparation:${stable}`, storage), rejected,
      draftScope: { signal: draftSignal, owner: binding } });
  }, [binding, draftSignal]);
  useEffect(() => { mounted.current = true; session.activate(); const clear = () => session.clear(), withdraw = () => session.withdrawDraft();
    document.addEventListener('visibilitychange', clear); draftSignal.addEventListener('abort', withdraw);
    return () => { mounted.current = false; if (!owns()) session.withdrawDraft(); document.removeEventListener('visibilitychange', clear);
      draftSignal.removeEventListener('abort', withdraw); session.dispose(); }; }, [session, draftSignal]);
  const preparationConfirmation = useOriginalMaterialConfirmation(session.view, () => session.view, () => active()
    && useAuthStore.getState().hasPermission('rental-os:rules:manage') && !!session.view.preview && !session.view.busy && !session.view.invalid);
  if (!active() || !auth.hasPermission('rental-os:rules:manage')) return null;
  const data = session.view, saved = data.operation?.operation.state === 'ai_proposal_saved' ? data.operation.operation : null;
  const action = (work: () => Promise<void>) => async () => {
    try { await work(); const value = session.view.operation?.operation;
      if (active() && value?.state === 'ai_proposal_saved') onPrepared(value.proposal.reference);
    } catch (error) {
      if (owns() && conversationReadAccessDenied(error, false)) {
        session.withdrawDraft(); onAccessDenied();
      }
      throw error;
    }
  };
  return <section className={styles.stack} aria-label={t('新的规则准备')} aria-busy={!!data.busy}>
    <p>{t('明确发起关联的新规则准备。原诊断保持不变；本步只保存 AI 提案，Core 草稿与发布另行确认。')}</p>
    <div className={styles.toolbar}>
      {rejected && data.pending && saved && saved.proposal.reference.taskId === rejected.taskId
        && saved.proposal.reference.runId === rejected.runId && saved.proposal.reference.stepId === rejected.stepId && <ActionButton
        label={t('读取当前字段并重新准备')} disabled={!!data.busy || data.invalid} onAction={action(() => session.read())} />}
      {data.pending ? <ActionButton label={t('核对原规则准备结果')} disabled={!!data.busy} onAction={action(() => session.operation())} />
        : <ActionButton label={t(rejected ? '读取当前字段并重新准备' : '读取原规则字段')}
          disabled={!!data.busy || data.invalid} onAction={action(() => session.read())} />}
      <Button disabled={!!data.busy || !APP_ROUTES.rentalSettings || !canAccessRoute(APP_ROUTES.rentalSettings)}
        onClick={() => { const route = APP_ROUTES.rentalSettings;
          if (active() && useAuthStore.getState().hasPermission('rental-os:rules:manage') && route && canAccessRoute(route)) {
            navigate(route.path, { state: taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId }) });
          }
        }}>{t('原规则配置页')}</Button>
    </div>
    {data.invalid && <Alert type="warning" title={t('原准备定位不可读取，不能重新发起。')} />}
    {data.draftChanged && <Alert type="warning" title={label('原规则依据已变化，请核对当前版本与人工改动。',
      'The original rule changed. Review the current revision and your edits.')}
      description={label('同一原目标的人工改动仍保留，差异预览和保存确认须重新取得。',
        'Edits for the same original target are retained. Obtain a new difference preview and save confirmation.')} />}
    {data.preparation?.hasMore && <p>{t('仅提供最新20个原规则版本，请在原配置页核对其他版本。')}</p>}
    {data.preparation && !data.pending && <>
      {!data.preparation.targets.length ? <p>{t('尚无原规则版本，请先在原规则页创建。')}</p> : <Select aria-label={t('选择原规则版本')}
        value={data.targetId ?? undefined} disabled={!!data.busy} placeholder={t('选择原规则版本')}
        options={data.preparation.targets.map(target => ({ value: target.id, label: `${target.version} · ${t(target.status)}` }))}
        onChange={value => session.select(String(value))} />}
      {data.values && <>
        <div className={styles.stack}>{AI_TASK_RULE_DRAFT_FIELDS.map(field => <Checkbox key={field} checked={data.values![field]} disabled={!!data.busy}
          onChange={event => session.edit(field, event.target.checked)}>{t(preparationLabels[field])}</Checkbox>)}</div>
        <ActionButton label={t('预览原规则差异')} disabled={!!data.busy} onAction={action(() => session.preview())} />
        <Button disabled={!!data.busy} onClick={() => { if (active()) session.discardEdits(); }}>
          {label('重置本地改动', 'Reset local edits')}</Button>
      </>}
    </>}
    {data.preview && !data.pending && <>
      <RuleDraftDifferences review={{ changes: data.preview.changes, normalizations: [] }} translate={t} />
      <p>{t('本步是 AI 提案预览；业务草稿保存时由 Core 重新校验。')}</p>
      {data.preview.status === 'no_change' ? <p>{t('所选字段没有差异，不创建新准备。')}</p> : <ConfirmAction label={t('明确保存新的 AI 规则提案')}
        prompt={t('按以上原版本和差异发起关联的新规则准备？只保存 AI 提案，不保存或发布 Core 规则。')}
        disabled={!!data.busy || data.invalid} onStateChange={preparationConfirmation.onStateChange}
        onConfirm={action(async () => { preparationConfirmation.requireCurrent(); await session.prepare(crypto.randomUUID()); })} />}
    </>}
    {saved && <Alert type="success" title={t('新的 AI 规则提案已保存。')} description={t('下方按新任务核对 Core 草稿，发布仍走原规则流程。')} />}
    {data.operation?.operation.state === 'linked_request_recorded' && <Alert type="warning" title={t('关联规则请求已记录，AI 提案尚未确认。')}
      description={t('只核对原准备操作，不换键创建任务或重放未知保存。')} />}
    {data.operation?.operation.state === 'not_observed' && <p>{t('未观察到原准备，不证明没有提交；继续核对原操作。')}</p>}
    {!!data.error && <Alert type="warning" title={t(data.pending ? '规则准备结果未确认，请核对原操作。' : '当前原规则准备不可用，请核对权限、发布政策与版本。')} />}
  </section>;
}
