/** The original Task event reader supplies this history. GUI return retains
 * only its cursor stack in the original task's memory lifetime. Every page
 * rereads its Admission and Task before displaying any event or result link. */
import { useLayoutEffect, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, AI_TASK_OBSERVATION_DRAFT_SCHEMAS, validateAiConversationAdmissionDraft,
  type AiConversationTurnObservationDraft, type AiTaskEventDraft, type AiTaskEventPageDraft, type AiTaskEventResetDraft,
  type AiTaskSnapshotDraft, type AiStepStatusDraft } from '@rental-os/shared';
import { validateAiLeafSchemaValue } from '@rental-os/platform-contracts/ai-gateway';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { validateTaskCenterSnapshotProgress } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useRentalAssistant } from '../host';
import { conversationReadAccessDenied } from './conversation-read-errors';
import { reviewDraftSignal } from './review-draft-lifetime';

type EventResponse = AiTaskEventPageDraft | AiTaskEventResetDraft;
export type ActivityReceiptStep = Pick<Extract<AiTaskEventDraft, { type: 'step.changed' }>['data'], 'runId' | 'stepId' | 'stepRevision'>;
type ActivityPlanStep = Pick<AiTaskSnapshotDraft['steps'][number], 'runId' | 'stepId' | 'revision'> & { taskId: string };
type EventPage = { state: 'page'; value: AiTaskEventPageDraft };
type View = EventPage | { state: 'reset'; reason: AiTaskEventResetDraft['reason'] };
type Navigation = { owner: string; after: string; previous: string[] };
const firstPage = (owner: string): Navigation => ({ owner, after: '0', previous: [] });
const eventPositions = new WeakMap<AbortSignal, Map<string, Navigation>>();
const clearEventPositions = (event: Event) => {
  if (event.target instanceof AbortSignal) eventPositions.delete(event.target);
};
const readEventPosition = (signal: AbortSignal, owner: string) => {
  const value = !signal.aborted && eventPositions.get(signal)?.get(owner);
  return value ? structuredClone(value) : firstPage(owner);
};
function retainEventPosition(signal: AbortSignal, navigation: Navigation) {
  if (signal.aborted) return;
  let positions = eventPositions.get(signal);
  if (navigation.after === '0' && navigation.previous.length === 0) { positions?.delete(navigation.owner); return; }
  if (!positions) {
    positions = new Map(); eventPositions.set(signal, positions);
    signal.addEventListener('abort', clearEventPositions, { once: true });
  }
  positions.set(navigation.owner, structuredClone(navigation));
}
type Label = (zh: string, en: string) => string;
type TaskStatusLabel = (status: AiTaskSnapshotDraft['status']) => string;
const stepLabels: Record<AiStepStatusDraft, [string, string]> = {
  pending: ['待执行', 'Pending'], running: ['执行中', 'Running'], succeeded: ['步骤成功', 'Step succeeded'],
  failed: ['步骤失败', 'Step failed'], unknown: ['结果待核对', 'Outcome unknown'], cancelled: ['步骤已取消', 'Step cancelled'],
};

function validatePage(value: EventResponse, task: AiTaskSnapshotDraft, after: string) {
  const schemas = AI_TASK_OBSERVATION_DRAFT_SCHEMAS;
  if (!validateAiLeafSchemaValue(schemas.AiTaskEventsObservationDraft, value, schemas) || value.taskId !== task.taskId)
    throw Error('AI_RESOURCE_UNAVAILABLE');
  if ('status' in value) return value;
  if (value.events.length > 50 || value.hasMore && value.events.length === 0) throw Error('AI_RESOURCE_UNAVAILABLE');
  const limit = BigInt(task.cursor);
  let cursor = BigInt(after), revision = 0;
  for (const event of value.events) {
    if (event.taskId !== task.taskId) throw Error('AI_RESOURCE_UNAVAILABLE');
    const next = BigInt(event.cursor);
    if (next <= cursor || next > limit || event.taskRevision < revision || event.taskRevision > task.revision)
      throw Error('AI_REVISION_CONFLICT');
    if (event.type === 'access.revoked') throw Error(event.data.code);
    cursor = next; revision = event.taskRevision;
  }
  if (value.nextCursor !== cursor.toString() || value.hasMore && cursor >= limit) throw Error('AI_RESOURCE_UNAVAILABLE');
  return value;
}

function eventLine(event: AiTaskEventDraft, label: Label, describeTaskStatus: TaskStatusLabel): { title: string; detail?: string } {
  const ref = (value: string) => safeDisplayText(value, 191);
  switch (event.type) {
    case 'task.transition': return { title: label('任务状态变化', 'Task state changed'),
      detail: `${describeTaskStatus(event.data.from)} → ${describeTaskStatus(event.data.to)}` };
    case 'step.registered': return { title: label(`已登记步骤 ${event.data.sequence}`, `Step ${event.data.sequence} registered`),
      detail: `${ref(event.data.runId)} · ${ref(event.data.stepId)}` };
    case 'step.changed': return { title: label(...stepLabels[event.data.status]), detail: `${ref(event.data.runId)} · ${ref(event.data.stepId)}` };
    case 'task.output_ready': return { title: label('原结果已登记', 'Original result registered'), detail: ref(event.data.resultId) };
    case 'task.input_refreshed': return { title: label('补充问题已更新', 'Input request updated'),
      detail: `${ref(event.data.requestId)} · ${event.data.previousRevision} → ${event.data.revision}` };
    default: return { title: label('任务记录不可读取', 'Task record unavailable') };
  }
}

function activityPlanStep(event: AiTaskEventDraft, snapshot: AiTaskSnapshotDraft): ActivityPlanStep | null {
  if (event.taskId !== snapshot.taskId || event.type !== 'step.registered' && event.type !== 'step.changed') return null;
  const { runId, stepId, stepRevision } = event.data;
  const step = snapshot.steps.find(row => row.runId === runId && row.stepId === stepId && row.revision === stepRevision);
  if (!step || (event.type === 'step.registered' ? step.sequence !== event.data.sequence : step.status !== event.data.status)) return null;
  return { taskId: snapshot.taskId, runId, stepId, revision: stepRevision };
}

export function ConversationTaskActivity({ identity, conversationId, turn, snapshot, current, onAccessDenied, onAdmissionChanged, describeTaskStatus,
  canOpenResult, onOpenResult, canOpenReceipt, onOpenReceipt, onOpenPlan, visible = true }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; snapshot: AiTaskSnapshotDraft;
  current(): boolean; onAccessDenied(): void; onAdmissionChanged(): void; describeTaskStatus: TaskStatusLabel;
  canOpenResult(resultId: string): boolean; onOpenResult(resultId: string, origin: Element | null): Promise<void>;
  canOpenReceipt(step: ActivityReceiptStep): boolean; onOpenReceipt(step: ActivityReceiptStep, origin: Element): void;
  onOpenPlan?(step: ActivityPlanStep, origin: Element): void;
  visible?: boolean;
}) {
  const { aiConversationsApi, aiTaskCenterApi, currentSessionSignal, currentSessionEpoch } = useRentalAssistant();
  const { locale, t } = useAiManagementLocale();
  const label: Label = (zh, en) => locale === 'en-US' ? en : t(zh);
  const session = currentSessionSignal(), epoch = currentSessionEpoch();
  const owner = JSON.stringify([identity, conversationId, turn, epoch]);
  const positionSignal = turn.task ? reviewDraftSignal(session, identity, turn.task.taskId) : session;
  const live = useRef({ owner, current, snapshot, onAccessDenied, onAdmissionChanged, visible });
  live.current = { owner, current, snapshot, onAccessDenied, onAdmissionChanged, visible };
  const [view, setView] = useState<{ owner: string; value: View | null }>({ owner, value: null });
  const [navigation, setNavigation] = useState(() => readEventPosition(positionSignal, owner));
  const pageLocation = navigation.owner === owner ? navigation : firstPage(owner);
  const [busy, setBusy] = useState(false), [failedPage, setFailedPage] = useState<Navigation | null>(null);
  const mounted = useRef(false), flight = useRef<AbortController | null>(null);
  const eventList = useRef<HTMLOListElement>(null);
  const owns = () => mounted.current && live.current.owner === owner && !session.aborted && !positionSignal.aborted
    && currentSessionSignal() === session && currentSessionEpoch() === epoch;
  const active = () => owns() && live.current.visible && !document.hidden && live.current.current();
  const abortRead = () => { flight.current?.abort(); flight.current = null; };
  const clear = () => { abortRead(); setView({ owner, value: null }); setBusy(false); setFailedPage(null); };
  const locate = (next: Navigation) => { retainEventPosition(positionSignal, next); setNavigation(next); };
  const revoke = () => { clear(); eventPositions.get(positionSignal)?.delete(owner); setNavigation(firstPage(owner)); };
  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) clear(); };
    mounted.current = true; clear(); setNavigation(readEventPosition(positionSignal, owner));
    document.addEventListener('visibilitychange', hide); session.addEventListener('abort', revoke);
    positionSignal.addEventListener('abort', revoke);
    return () => {
      mounted.current = false; abortRead();
      document.removeEventListener('visibilitychange', hide); session.removeEventListener('abort', revoke);
      positionSignal.removeEventListener('abort', revoke);
    };
  }, [owner, session, positionSignal]);
  useLayoutEffect(() => { clear(); }, [owner, session, visible]);

  const read = async (after = '0', previous: string[] = []) => {
    const taskId = turn.task?.taskId;
    if (!taskId || !active() || flight.current) throw Error('AI_SCOPE_CHANGED');
    const destination = { owner, after, previous };
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([session, controller.signal]);
    const ownsRead = () => flight.current === controller && !signal.aborted && active();
    const check = () => { if (!ownsRead()) throw Error('AI_SCOPE_CHANGED'); };
    const verifyAdmission = async () => {
      const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
      const value = await aiConversationsApi.admission(query, signal);
      const verified = validateAiConversationAdmissionDraft(value, query);
      // A verified source change still withdraws this turn after a fold. Only
      // publication of a readable page depends on the presentation lifetime.
      if (verified && value.result && !displaySame(value.result, turn)) {
        if (owns()) {
          revoke();
          live.current.onAdmissionChanged();
        }
        throw Error('AI_REVISION_CONFLICT');
      }
      check();
      if (!verified) throw Error('AI_REVISION_CONFLICT');
      if (!value.result) throw Error('AI_RESULT_UNKNOWN');
    };
    const readSnapshot = async (baseline: AiTaskSnapshotDraft) => {
      const value = await aiTaskCenterApi.snapshot(taskId, signal); check();
      const checked = validateTaskCenterSnapshotProgress(value, baseline);
      if (checked.taskId !== taskId || checked.sceneCode !== turn.capabilityCode || checked.sceneVersion !== turn.capabilityVersion)
        throw Error('AI_REVISION_CONFLICT');
      return checked;
    };
    // Commit the cursor only after the original page has been verified. A
    // failed or interrupted request must not become the GUI return position.
    setView({ owner, value: null }); setBusy(true); setFailedPage(null);
    try {
      await verifyAdmission();
      const before = await readSnapshot(live.current.snapshot);
      const value = await aiTaskCenterApi.events(taskId, after, signal); check();
      await verifyAdmission();
      const latest = await readSnapshot(before);
      const page = validatePage(value, latest, after);
      locate('status' in page ? firstPage(owner) : destination);
      setView({ owner, value: 'status' in page ? { state: 'reset', reason: page.reason }
        : { state: 'page', value: page } });
    } catch (error) {
      const reading = ownsRead();
      if (!session.aborted && currentSessionSignal() === session && currentSessionEpoch() === epoch
        && conversationReadAccessDenied(error, false)) eventPositions.get(positionSignal)?.delete(owner);
      if (owns() && conversationReadAccessDenied(error, reading)) {
        revoke(); live.current.onAccessDenied();
      } else if (reading) setFailedPage(destination);
      throw error;
    } finally { if (flight.current === controller) { flight.current = null; if (mounted.current) setBusy(false); } }
  };

  const shown = view.owner === owner && active() ? view.value : null;
  const heading = label('原任务事件', 'Original task events');
  const page = shown?.state === 'page' ? shown : null, prior = pageLocation.previous.at(-1);
  const next = page && (page.value.hasMore || BigInt(snapshot.cursor) > BigInt(page.value.nextCursor));
  const failed = failedPage?.owner === owner && active() ? failedPage : null;
  return <section hidden={!visible} inert={!visible} aria-label={heading} aria-busy={busy} style={{ overflowWrap: 'anywhere' }}>
    <h4>{heading}</h4>
    <div className="panel-toolbar">
      <ActionButton variant="secondary" label={shown || pageLocation.after !== '0'
        ? label('重读当前记录页', 'Read this event page again') : label('读取原任务事件', 'Read task events')}
        disabled={busy} onAction={() => read(pageLocation.after, pageLocation.previous)} />
      {pageLocation.after !== '0' && <ActionButton variant="secondary" label={label('返回记录首页', 'Return to the first page')}
        disabled={busy} onAction={() => read()} />}
      {prior !== undefined && <ActionButton variant="secondary" label={label('上一页', 'Previous page')} disabled={busy}
        onAction={() => read(prior, pageLocation.previous.slice(0, -1))} />}
      {page && next && <ActionButton variant="secondary" label={label('读取后续记录', 'Read later events')} disabled={busy}
        onAction={() => read(page.value.nextCursor, [...pageLocation.previous, pageLocation.after])} />}
    </div>
    {!shown && !busy && pageLocation.after !== '0' && <p className="operator-caption" role="status">{label(
      '已保留记录页位置，重新读取后继续查看。', 'The event page position is retained. Read it again to continue.')}</p>}
    {failed && <Alert type="warning" title={label('原任务事件暂时无法读取。', 'The original task events could not be read.')}
      action={failed.after !== pageLocation.after ? <ActionButton variant="secondary" disabled={busy}
        label={label('重试本次翻页', 'Retry requested page')} onAction={() => read(failed.after, failed.previous)} /> : undefined} />}
    {shown?.state === 'reset' && <p role="status">{shown.reason === 'cursor_expired'
      ? label('这段原历史已无法续读。当前状态可在上方核对。', 'This part of the event history is unavailable. Check the current state above.')
      : label('当前版本无法读取该任务的事件。', 'This version cannot read the task events.')}</p>}
    {page && (page.value.events.length ? <ol ref={eventList} className="agent-original-record">{page.value.events.map(event => {
      const item = eventLine(event, label, describeTaskStatus);
      const receiptStep = event.type === 'step.changed' && event.data.status !== 'pending' && event.data.status !== 'running'
        ? event.data : null;
      return <li key={event.cursor}><strong>{item.title}</strong>
        <p className="muted"><time dateTime={event.occurredAt}>{formatTimestamp(event.occurredAt).value}</time>
          {' · '}{label('任务修订', 'Task revision')} {event.taskRevision}{item.detail && <> · {item.detail}</>}</p>
        {event.type === 'task.output_ready' && canOpenResult(event.data.resultId) && <ActionButton variant="secondary"
          label={label('查看原结果', 'Open original result')} successLabel={label('已定位原结果', 'Original result found')}
          onAction={() => {
            const focus = eventList.current?.ownerDocument.activeElement ?? null;
            return onOpenResult(event.data.resultId, eventList.current?.contains(focus) ? focus : null);
          }} />}
        {receiptStep && canOpenReceipt(receiptStep) && <Button htmlType="button" size="small" variant="outlined"
          onClick={click => onOpenReceipt(receiptStep, click.currentTarget)}>
          {label('核对原业务收据', 'Verify original business receipt')}
        </Button>}
        {onOpenPlan && activityPlanStep(event, snapshot) && <Button htmlType="button" size="small" variant="outlined"
          onClick={click => {
            if (!active() || flight.current) return;
            const target = activityPlanStep(event, live.current.snapshot);
            if (target) onOpenPlan(target, click.currentTarget);
          }}>{label('在原计划中定位', 'Locate in the original plan')}</Button>}
      </li>;
    })}</ol> : <p role="status">{label('本页未读到原事件。', 'No original events were read on this page.')}</p>)}
  </section>;
}
