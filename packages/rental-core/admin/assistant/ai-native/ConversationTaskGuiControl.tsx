/** Current Task control resolves against the original fence. Business pages
 * remain independent and every explicit command retains its own receipt. */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ActionButton, Alert, Button, ConfirmAction, Input } from '@rental-os/platform-admin/ui';
import type { AiTaskGuiControlObservation, AiTaskGuiControlState } from '@rental-os/platform-contracts/ai-task-control-fence';
import type { AiTaskSnapshotDraft } from '@rental-os/shared';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { taskCenterSnapshotKey, taskCenterSnapshotTerminal } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { canChangeTaskGuiControl, type TaskGuiControlAction, type TaskGuiControlSession, type TaskGuiControlView } from './task-gui-control-session';
import { useOriginalMaterialConfirmation } from './useOriginalExecutionConfirmation';

type Label = (zh: string, en: string) => string;
type Review = { observation: AiTaskGuiControlObservation | null; reason: string; taskBasis: string };
const retainedReasons = new WeakMap<AbortSignal, string>();
const controlLabels: Record<AiTaskGuiControlState, [string, string]> = {
  active: ['控制未暂停', 'Control is active'], paused: ['已暂停', 'Paused'],
  taken_over_by_human: ['人工接管', 'Human takeover'], cancelled: ['已取消', 'Cancelled'],
};
const actionLabels: Record<TaskGuiControlAction, [string, string]> = {
  human_takeover: ['接管原任务', 'Take over original task'], pause: ['暂停推进', 'Pause task'], resume: ['继续 Agent 推进', 'Resume Agent work'],
};
const stepGroups = [
  { status: 'pending', zh: '待执行', en: 'Queued' },
  { status: 'running', zh: '执行中', en: 'In progress' },
  { status: 'unknown', zh: '待核对', en: 'Unverified' },
] as const;
const prompts: Record<TaskGuiControlAction, [string, string]> = {
  human_takeover: ['确定接管原任务？系统将停止新派发；已发工作仍需读取原收据。',
    'Take over this task? New dispatches will stop. Check existing work through its original receipts.'],
  pause: ['确定暂停原任务？暂停后可继续核对已发工作。', 'Pause this task? You can still check work already dispatched.'],
  resume: ['请确认上列对象和修订已核对，再继续原任务。服务端会重新检查当前权限和原依据。',
    'Confirm the listed business objects and revisions. The server checks access and original evidence again before resuming.'],
};
const feedback: Record<NonNullable<TaskGuiControlView['feedback']>, [string, string]> = {
  AI_ACCESS_DENIED: ['当前任务控制不可读取或办理。', 'Task control is unavailable for your current access.'],
  AI_REVISION_CONFLICT: ['控制状态或业务材料已变化，请重新核对。', 'Task control or business material changed. Check the current version again.'],
  AI_TASK_CANCELLED_TERMINAL: ['原任务已取消。可核对原结果。', 'The original task was cancelled. You can check existing results.'],
  AI_UNRESOLVED_UNKNOWN_BLOCKS_RESUME: ['原操作仍待核对，请先在记录区处理。', 'An original operation needs verification before resuming. Check it in Activity.'],
  AI_BUSINESS_OBJECT_STALE_ON_RESUME: ['业务对象修订已变化，请重读后再核对。', 'A business object revision changed. Re-read it before confirming.'],
  unknown: ['尚未核实原控制操作，请核对同一操作回执。', 'The control operation is unverified. Check its original receipt.'],
  recorded: ['原控制操作已登记。', 'The original control operation was recorded.'],
  status_pending: ['原操作已核实，当前控制状态尚待重读。', 'The operation was verified. The current control status needs another read.'],
  unavailable: ['控制状态暂不可核实。请重新读取原任务控制。', 'Task control status is unverified. Read the original control again.'],
};

function ControlConfirm({ action, review, currentReview, session, allowed, displayCurrent, clearReason, label }: {
  action: TaskGuiControlAction; review: Review; currentReview(): Review; session: TaskGuiControlSession;
  allowed(): boolean; displayCurrent(): boolean; clearReason(): void; label: Label;
}) {
  const ready = () => allowed() && session.snapshot().pending === null && !session.snapshot().busy
    && session.snapshot().observation === review.observation && canChangeTaskGuiControl(review.observation, action)
    && (action === 'resume' || review.reason.trim().length > 0);
  const confirmation = useOriginalMaterialConfirmation(review, currentReview, ready);
  return <ConfirmAction label={label(...actionLabels[action])} prompt={label(...prompts[action])} disabled={!ready()}
    doneLabel={label('原操作已核实', 'Original operation verified')} onStateChange={confirmation.onStateChange}
    onConfirm={async () => {
      confirmation.requireCurrent();
      if (!review.observation) throw Error('AI_SCOPE_CHANGED');
      await session.command(action, review.observation, review.reason, displayCurrent, () => allowed() && currentReview() === review);
      if (displayCurrent() && action !== 'resume') clearReason();
    }} />;
}

export function ConversationTaskGuiControl({ session, view, snapshot, draftSignal, current, readOnly, originalReplyPending, onOpenRecovery }: {
  session: TaskGuiControlSession; view: TaskGuiControlView; snapshot: AiTaskSnapshotDraft;
  draftSignal: AbortSignal; current(): boolean; readOnly: boolean; originalReplyPending: boolean;
  onOpenRecovery?(origin: Element): void;
}) {
  const { t, locale } = useAiManagementLocale(), reasonId = useId();
  const label: Label = (zh, en) => locale === 'en-US' ? en : t(zh);
  const [draft, setDraft] = useState(() => ({ signal: draftSignal, value: retainedReasons.get(draftSignal) ?? '' }));
  const reason = draftSignal.aborted ? '' : draft.signal === draftSignal ? draft.value : retainedReasons.get(draftSignal) ?? '';
  const mutable = !readOnly && !taskCenterSnapshotTerminal(snapshot) && snapshot.status !== 'cancel_requested';
  const stepNeedsVerification = snapshot.steps.some(step => step.status === 'unknown');
  const taskBasis = taskCenterSnapshotKey(snapshot);
  const resumeBlocked = originalReplyPending || stepNeedsVerification;
  const now = useRef({ session, current, draftSignal, mutable, resumeBlocked });
  now.current = { session, current, draftSignal, mutable, resumeBlocked };
  const allowed = () => !draftSignal.aborted && now.current.draftSignal === draftSignal && now.current.session === session
    && now.current.current() && session.active() && snapshot.taskId === session.taskId;
  const setReason = (value: string) => {
    if (!allowed()) return;
    if (value) retainedReasons.set(draftSignal, value); else retainedReasons.delete(draftSignal);
    setDraft({ signal: draftSignal, value });
  };
  const review = useMemo(() => ({ observation: view.observation, reason, taskBasis }), [view.observation, reason, taskBasis]);
  const latest = useRef(review); latest.current = review;
  useEffect(() => {
    if (view.feedback === 'AI_ACCESS_DENIED') { retainedReasons.delete(draftSignal); setDraft({ signal: draftSignal, value: '' }); }
  }, [view.feedback, draftSignal]);
  if (!allowed()) return null;
  const { observation, busy, pending } = view, fence = observation?.fence;
  const actions: TaskGuiControlAction[] = ['human_takeover', 'pause', 'resume'];
  const canConfirm = (action: TaskGuiControlAction) => now.current.mutable && (action !== 'resume' || !now.current.resumeBlocked);
  const eligible = actions.filter(action => canConfirm(action) && canChangeTaskGuiControl(observation, action));
  const showReason = eligible.some(action => action !== 'resume');
  const recoveryNeeded = stepNeedsVerification || Boolean(fence?.inFlightUnknownKeys.length)
    || view.feedback === 'AI_UNRESOLVED_UNKNOWN_BLOCKS_RESUME';
  return <section aria-label={label('人工接管与推进控制', 'Human takeover and task control')} aria-busy={Boolean(busy)}>
    <h3>{label('人工接管与推进控制', 'Human takeover and task control')}</h3>
    <p role="status">{fence ? `${label(...controlLabels[fence.controlState])} · ${label('控制修订', 'Control revision')} ${fence.controlRevision}`
      : label('控制状态待核对', 'Control status needs verification')}</p>
    <div role="group" aria-label={label('原步骤状态', 'Registered step states')}>
      {stepGroups.map(group => {
        const steps = snapshot.steps.filter(step => step.status === group.status);
        const title = `${label(group.zh, group.en)} · ${steps.length}`;
        return steps.length ? <details key={group.status}><summary>{title}</summary>
          <ul>{steps.map(step => <li key={JSON.stringify([step.runId, step.stepId])} style={{ overflowWrap: 'anywhere' }}>
            {label('运行', 'Run')} {safeDisplayText(step.runId, 191)} · {label('步骤', 'Step')} {safeDisplayText(step.stepId, 191)} ·
            {' '}{label('修订', 'Revision')} {step.revision}
          </li>)}</ul>
        </details> : <p key={group.status}>{title}</p>;
      })}
    </div>
    {fence && !fence.newDispatchPermitted && <p>{label('新派发已停止。已发出的操作可在原记录与收据中核对。',
      'New dispatches are stopped. Check work already sent through its original record and receipts.')}</p>}
    {resumeBlocked && canChangeTaskGuiControl(observation, 'resume') && <p role="status">
      {originalReplyPending
        ? label('本次原回复仍在接收。核实已发请求后再继续推进。', 'The original reply is still being received. Verify the submitted request before resuming.')
        : label('原步骤仍有待核对结果。请先在记录区核对。', 'An original step still needs verification. Check its record before resuming.')}
    </p>}
    {fence && fence.inFlightUnknownKeys.length > 0 && <Alert type="warning"
      title={label(`${fence.inFlightUnknownKeys.length} 个在途操作待核实，核对后可重新读取继续资格。`,
        `${fence.inFlightUnknownKeys.length} in-flight operations need verification. Check them before reading resume availability.`)} />}
    {fence && fence.observedBusinessObjects.length > 0 && <section aria-label={label('原业务对象修订', 'Original business object revisions')}>
      <h4>{label('续接时核对的业务对象', 'Business objects to verify before resuming')}</h4>
      <ul>{fence.observedBusinessObjects.map(object => <li key={JSON.stringify([object.coreId, object.resourceType, object.resourceId])}
        style={{ overflowWrap: 'anywhere' }}>{safeDisplayText(object.coreId, 191)} · {safeDisplayText(object.resourceType, 191)} ·
        {' '}{safeDisplayText(object.resourceId, 191)} · {label('修订', 'Revision')} {object.revision}</li>)}</ul>
    </section>}
    {showReason && <div><label htmlFor={reasonId}>{label('接管或暂停原因', 'Reason for taking over or pausing')}</label>
      <Input id={reasonId} value={reason} maxLength={240} disabled={!!busy || pending !== null}
        onChange={event => setReason(event.currentTarget.value)} /></div>}
    <div className="panel-toolbar">
      <ActionButton variant="secondary" label={label('读取当前控制状态', 'Read current control status')} disabled={!!busy}
        onAction={async () => { if (allowed()) await session.read(); else throw Error('AI_SCOPE_CHANGED'); }} />
      {recoveryNeeded && onOpenRecovery && <Button htmlType="button" size="small" variant="outlined" onClick={event => {
        if (allowed()) onOpenRecovery(event.currentTarget);
      }}>{label('查看原步骤与恢复', 'View original steps and recovery')}</Button>}
      {pending && pending !== 'unreadable' && <ActionButton variant="secondary"
        label={label('核对原控制操作', 'Check the original control operation')} disabled={!!busy}
        onAction={async () => { await session.readOperation(allowed); if (allowed()) setReason(''); }} />}
      {eligible.map(action => <ControlConfirm key={action} action={action} review={review} currentReview={() => latest.current}
        session={session} label={label} allowed={() => allowed() && canConfirm(action)}
        displayCurrent={allowed} clearReason={() => setReason('')} />)}
    </div>
    {pending === 'unreadable' && <Alert type="warning" title={label('原控制操作定位不可读取，请在原任务核对。',
      'The original control reference could not be read. Verify it in the original task.')} />}
    {view.feedback && <p role="status">{label(...feedback[view.feedback])}</p>}
  </section>;
}
