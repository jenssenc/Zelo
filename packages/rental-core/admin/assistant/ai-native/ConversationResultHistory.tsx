/** Browse a revalidated page of original turns. GUI return retains only the
 * selected lookup positions in session memory, never bodies or read authority.
 * Selecting a result leaves current input, approvals and execution alone. */
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  type AiSceneCode, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { useAgentTaskNavigation, type AgentTaskPlanProps } from '@rental-os/platform-admin/core';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import type { AiConversationsApi } from '../api/aiConversations';
import type { NativeReplyReference } from '../ai-operator/native-session';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';
import { useRentalAssistant } from '../host';
import { originalTaskDetailState } from '../../task-center/original-task-detail-location';
import { taskListScope } from '../../task-center/task-list-location';
import { ConversationBusinessResults, type ConversationReceiptNavigation } from './ConversationBusinessResults';
import type { ConversationSavedQuoteNavigation } from './ConversationSavedQuote';
import { ConversationOrderHandoff } from './ConversationOrderHandoff';
import { ConversationOriginalFiles } from './ConversationOriginalFiles';
import { ConversationResult } from './ConversationResult';
import { ConversationModelRecord, type ConversationModelRecordHandle, type SavedResult } from './ConversationModelRecord';
import { ConversationTaskPlan, conversationPlanResultTarget, conversationPlanSavedQuoteMatches } from './ConversationTaskPlan';
import type { TaskHumanStep, TaskOrderReceipt } from './TaskHumanApproval';
import { ConversationTurnPageUnavailable } from './conversation-history-reader';
import { conversationReadAccessDenied } from './conversation-read-errors';
import { forgetWorkbenchGuiReturn, pendingWorkbenchGuiReturn, rememberWorkbenchGuiReturn, workbenchTurnAnchor, type OriginalOrderWorkbenchDestination,
  type QuoteWorkbenchDestination } from './quote-workbench-return';
import type { OrderTaskReturn } from './RegisteredOrderActions';

type Page = Awaited<ReturnType<AiConversationsApi['detail']>>;
type Turn = Page['turns']['items'][number];
type TurnLocation = Omit<NativeReplyReference, 'conversationId'>;
type View = { owner: string; page: Page | null; busy: boolean; error: 'read' | 'page-unavailable' | 'result' | 'changed' | null };
type ReturnedReceipt = Extract<QuoteWorkbenchDestination, { kind: 'step_order' }>;
type Navigation = { owner: string; beforeId?: string; previous: Array<string | undefined>; selected: TurnLocation | null;
  receiptsOnly: boolean; planOpen: boolean; modelsOpen: boolean; modelSelection: SavedResult | null; returnedReceipt: ReturnedReceipt | null;
  returnedOrder?: OriginalOrderWorkbenchDestination };
type HistoryPlanTarget = { kind: 'model'; reference: SavedResult } | { kind: 'receipt'; step: TaskHumanStep };
type HistoryPlanDestination = { target: HistoryPlanTarget; origin: Element; current(): boolean };
const emptyView = (owner: string): View => ({ owner, page: null, busy: false, error: null });
const firstPage = (owner: string): Navigation => ({ owner, previous: [], selected: null, receiptsOnly: false,
  planOpen: false, modelsOpen: false, modelSelection: null, returnedReceipt: null });
const historyPositions = new WeakMap<AbortSignal, Map<string, Navigation>>();
const clearHistoryPositions = (event: Event) => {
  if (event.target instanceof AbortSignal) historyPositions.delete(event.target);
};
const readHistoryPosition = (session: AbortSignal, owner: string): Navigation => {
  const retained = !session.aborted && historyPositions.get(session)?.get(owner);
  return retained ? structuredClone(retained) : firstPage(owner);
};
function retainHistoryPosition(session: AbortSignal, navigation: Navigation) {
  if (session.aborted) return;
  let positions = historyPositions.get(session);
  if (!navigation.beforeId && !navigation.previous.length && !navigation.selected) {
    positions?.delete(navigation.owner); return;
  }
  if (!positions) {
    positions = new Map(); historyPositions.set(session, positions);
    session.addEventListener('abort', clearHistoryPositions, { once: true });
  }
  positions.set(navigation.owner, structuredClone(navigation));
}
const locateTurn = (turn: Turn): TurnLocation | null => turn.task ? {
  admissionKey: turn.admissionKey, turnId: turn.turnId, taskId: turn.task.taskId, runId: turn.task.runId,
  capabilityVersion: turn.capabilityVersion, requestHash: turn.requestHash, inputRef: turn.original.inputRef,
} : null;
const matchesTurn = (turn: Turn, location: TurnLocation | null) => !!location && !!turn.task
  && turn.admissionKey === location.admissionKey && turn.turnId === location.turnId
  && turn.task.taskId === location.taskId && turn.task.runId === location.runId
  && turn.capabilityVersion === location.capabilityVersion && turn.requestHash === location.requestHash && turn.original.inputRef === location.inputRef;

export function ConversationResultHistory({ identity, conversationId, capabilityCode, selectedAdmission, visible, current,
  onAccessDenied, onOriginalUnavailable, onOpenReply }: {
  identity: string; conversationId: string; capabilityCode: AiSceneCode; selectedAdmission: string;
  visible: boolean; current(): boolean; onAccessDenied(): void; onOriginalUnavailable(): void;
  onOpenReply?(reference: NativeReplyReference, current: () => boolean): Promise<void>;
}) {
  const assistant = useRentalAssistant(), { aiConversationsApi, currentSessionEpoch, currentSessionSignal } = assistant;
  const taskNavigation = useAgentTaskNavigation();
  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const session = currentSessionSignal(), epoch = currentSessionEpoch();
  const owner = JSON.stringify([identity, conversationId, capabilityCode, selectedAdmission, epoch]);
  const scope = useRef({ owner, session, visible, current, onAccessDenied });
  scope.current = { owner, session, visible, current, onAccessDenied };
  const flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const [view, setView] = useState(() => emptyView(owner));
  const [navigation, setNavigation] = useState(() => readHistoryPosition(session, owner));
  const [receiptDestination, setReceiptDestination] = useState<{ owner: string; admissionKey: string; navigation: ConversationReceiptNavigation;
    revision: number; observationKey: string; current(): boolean } | null>(null);
  const [quoteDestination, setQuoteDestination] = useState<{ owner: string; admissionKey: string; navigation: ConversationSavedQuoteNavigation;
    revision: number; observationKey: string } | null>(null);
  const [planDestination, setPlanDestination] = useState<HistoryPlanDestination | null>(null);
  const navigationIntent = useRef(0);
  const historyReadButton = useRef<Element | null>(null);
  const returnedOrderRegion = useRef<HTMLDivElement>(null), returnFocusInteraction = useRef(0);
  const returnedGuiFocus = useRef<{ view: View; target: ReturnedReceipt | OriginalOrderWorkbenchDestination;
    intent: number; origin: Element } | null>(null);
  const [, cancelNavigation] = useReducer(value => value + 1, 0);
  const planId = useId(), modelsId = useId();
  const pageLocation = navigation.owner === owner ? navigation : firstPage(owner);
  const selectedPage = useRef({ view, navigation }); selectedPage.current = { view, navigation };
  const publish = (next: View) => { selectedPage.current.view = next; setView(next); };
  const move = (next: Navigation) => {
    selectedPage.current.navigation = next; setNavigation(next);
    if (owns() && next.owner === owner) retainHistoryPosition(session, next);
  };
  const owns = () => mounted.current && scope.current.owner === owner && scope.current.session === session
    && currentSessionEpoch() === epoch && currentSessionSignal() === session && !session.aborted;
  const active = () => owns() && scope.current.visible && !document.hidden && scope.current.current();
  const forgetOrderReturn = ({ selected, returnedOrder }: Navigation) => {
    if (!selected || !returnedOrder) return;
    const pending = pendingWorkbenchGuiReturn(session, conversationId, selected.admissionKey, selected.taskId);
    if (pending?.exactRoute && pending.anchor.turnId === selected.turnId && displaySame(pending.destination, returnedOrder))
      forgetWorkbenchGuiReturn(session, pending);
  };
  const abortRead = () => { flight.current?.abort(); };
  const clear = () => {
    abortRead(); navigationIntent.current++; returnedGuiFocus.current = null;
    setReceiptDestination(null); setQuoteDestination(null); setPlanDestination(null); publish(emptyView(owner));
  };
  const revoke = () => {
    forgetOrderReturn(selectedPage.current.navigation);
    historyPositions.get(session)?.delete(owner); clear(); move(firstPage(owner));
  };
  useLayoutEffect(() => {
    mounted.current = true; clear(); move(readHistoryPosition(session, owner));
    session.addEventListener('abort', revoke);
    document.addEventListener('visibilitychange', clear);
    return () => {
      mounted.current = false; abortRead(); session.removeEventListener('abort', revoke);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [owner, session]);
  useLayoutEffect(() => {
    clear();
    if (!visible) return;
    const cancelReturnFocus = () => { returnFocusInteraction.current++; returnedGuiFocus.current = null; };
    document.addEventListener('pointerdown', cancelReturnFocus, true);
    document.addEventListener('keydown', cancelReturnFocus, true);
    document.addEventListener('wheel', cancelReturnFocus, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', cancelReturnFocus, true);
      document.removeEventListener('keydown', cancelReturnFocus, true);
      document.removeEventListener('wheel', cancelReturnFocus, true);
    };
  }, [owner, session, visible]);

  const read = async (target: Navigation = pageLocation, origin?: Element | null) => {
    if (!active() || flight.current && !flight.current.signal.aborted || target.owner !== owner) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([controller.signal, session]);
    const ownsRead = () => flight.current === controller && !signal.aborted && active();
    const intent = ++navigationIntent.current;
    const interaction = returnFocusInteraction.current;
    returnedGuiFocus.current = null; setReceiptDestination(null); setQuoteDestination(null);
    // Only lookup positions survive folding or a failed read. Every return
    // revalidates the original page and selected turn before showing any body.
    move(target);
    publish({ ...emptyView(owner), busy: true });
    try {
      const page = await aiConversationsApi.detail({ draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, limit: 20,
        ...(target.beforeId ? { beforeId: target.beforeId } : {}) }, capabilityCode, signal);
      if (!ownsRead()) throw Error('AI_SCOPE_CHANGED');
      const selectedTurn = page.turns.items.find(turn => turn.admissionKey !== selectedAdmission && matchesTurn(turn, target.selected));
      const selected = selectedTurn ? target.selected : null, retained = selectedTurn?.material === 'retained';
      const returnedOrder = retained ? target.returnedOrder : undefined;
      if (!retained) forgetOrderReturn(target);
      move({ ...target, selected, receiptsOnly: !!selected && target.receiptsOnly, planOpen: retained && target.planOpen,
        modelsOpen: retained && target.modelsOpen, modelSelection: retained ? target.modelSelection : null,
        returnedReceipt: selected ? target.returnedReceipt : null, returnedOrder });
      const next = { ...emptyView(owner), page };
      const returnTarget = target.returnedReceipt ?? returnedOrder;
      if (selected && returnTarget && origin?.isConnected && navigationIntent.current === intent
        && returnFocusInteraction.current === interaction)
        returnedGuiFocus.current = { view: next, target: returnTarget, intent, origin };
      publish(next);
    } catch (error) {
      const reading = ownsRead();
      const sameRead = owns() && flight.current === controller;
      const status = (error as { response?: { status?: number } } | null)?.response?.status;
      // A refusal from the original head can outlast a fold. A newer read
      // or a change of owner ends this request's claim to the surface.
      if (sameRead && conversationReadAccessDenied(error, reading)) {
        revoke(); scope.current.onAccessDenied();
      } else if (sameRead && (status === 404 || status === 410)) {
        // The detail reader wraps a page-only refusal. A raw missing response
        // here belongs to the original conversation read.
        revoke(); onOriginalUnavailable();
      } else if (reading && error instanceof ConversationTurnPageUnavailable) {
        forgetOrderReturn(target);
        move({ ...target, selected: null, receiptsOnly: false, planOpen: false, modelsOpen: false,
          modelSelection: null, returnedReceipt: null, returnedOrder: undefined });
        publish({ ...emptyView(owner), error: 'page-unavailable' });
      } else if (reading) publish({ ...emptyView(owner), error: 'read' });
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };

  const shown = view.owner === owner && active() ? view : emptyView(owner);
  const currentAdmission = shown.page?.conversation.currentTurn?.admissionKey;
  const location = pageLocation.selected;
  const selected = shown.page?.turns.items.find(turn => matchesTurn(turn, location));
  const pageCurrent = () => active() && !flight.current && selectedPage.current.view === view;
  // Expanding another read-only section or choosing a model version is not a
  // new historical turn. Page/turn changes still invalidate every old reader.
  const selectionCurrent = () => pageCurrent() && !!selected && selectedPage.current.navigation.owner === owner
    && matchesTurn(selected, selectedPage.current.navigation.selected);
  const openReply = async () => {
    if (!onOpenReply || !location || selected?.material !== 'retained' || !selectionCurrent()) throw Error('AI_SCOPE_CHANGED');
    const intent = ++navigationIntent.current;
    await onOpenReply({ conversationId, ...location }, () => selectionCurrent() && navigationIntent.current === intent);
  };
  const mayFocusReturned = (target: HTMLElement, expected: ReturnedReceipt | OriginalOrderWorkbenchDestination | null) => {
    const focus = returnedGuiFocus.current, doc = target.ownerDocument;
    return !!focus && focus.view === view && focus.target === expected && focus.intent === navigationIntent.current
      && selectionCurrent() && focus.origin.isConnected && focus.origin.ownerDocument === doc
      && (doc.activeElement === focus.origin || doc.activeElement === doc.body);
  };
  const returnedOrder = pageLocation.returnedOrder, historyOrderReturn = returnedOrder && selected?.material === 'retained'
    && selected.task?.runId === returnedOrder.runId && selected.original.inputRef === returnedOrder.inputRef ? returnedOrder : undefined;
  useLayoutEffect(() => {
    if (!historyOrderReturn || !visible) return;
    const frame = requestAnimationFrame(() => {
      const target = returnedOrderRegion.current;
      if (!target?.isConnected || target.closest('[hidden], [inert]') || !mayFocusReturned(target, historyOrderReturn)) return;
      returnedGuiFocus.current = null;
      target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [historyOrderReturn, view, visible]);
  const rememberHistoryVisit = (next: Navigation) => {
    const previous = selectedPage.current.navigation;
    move(next);
    const retained = historyPositions.get(session)?.get(owner);
    return () => {
      if (owns() && selectedPage.current.navigation === next) move(previous);
      else if (currentSessionSignal() === session && currentSessionEpoch() === epoch && retained
        && historyPositions.get(session)?.get(owner) === retained) retainHistoryPosition(session, previous);
    };
  };
  const rememberOrder = (destination: OriginalOrderWorkbenchDestination) => {
    const anchor = workbenchTurnAnchor(conversationId, selected ?? undefined);
    if (!selectionCurrent() || !anchor || anchor.runId !== destination.runId || anchor.originalInputRef !== destination.inputRef)
      throw Error('AI_SCOPE_CHANGED');
    const recorded = rememberWorkbenchGuiReturn(session, { exactRoute: true, destination, anchor });
    if (!recorded) throw Error('AI_SCOPE_CHANGED');
    const restore = rememberHistoryVisit({ ...selectedPage.current.navigation, returnedReceipt: null, returnedOrder: destination });
    return () => {
      forgetWorkbenchGuiReturn(session, recorded);
      restore();
    };
  };
  const orderReturn = ({ taskId, runId, stepId }: Pick<TaskHumanStep, 'taskId' | 'runId' | 'stepId'>,
    receipt: TaskOrderReceipt): OrderTaskReturn | undefined => {
    if (selected?.task?.taskId !== taskId || !selectionCurrent()
      || !taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId })) return;
    return { taskId, presentation: () => {
      if (!selectionCurrent()) throw Error('AI_SCOPE_CHANGED');
      const state = originalTaskDetailState(taskListScope(assistant, 'owner'), taskId, { receipt: { runId, stepId } });
      if (!state) throw Error('AI_SCOPE_CHANGED');
      return state;
    }, remember: orderId => {
      // The order link has just checked this Step's same committed order. Store
      // its locator with the verified turn for a browser history return.
      if (!selectionCurrent() || orderId !== receipt.order.id) throw Error('AI_SCOPE_CHANGED');
      return rememberHistoryVisit({ ...selectedPage.current.navigation, returnedOrder: undefined,
        returnedReceipt: { kind: 'step_order', runId, stepId, orderId, quoteId: receipt.order.quoteId } });
    } };
  };
  const selectOtherReceipt = ({ runId, stepId }: Pick<TaskHumanStep, 'runId' | 'stepId'>) => {
    const navigation = selectedPage.current.navigation, returned = navigation.returnedReceipt;
    if (selectionCurrent() && returned && (returned.runId !== runId || returned.stepId !== stepId))
      move({ ...navigation, returnedReceipt: null });
  };
  const checkReceiptAccess = () => {
    if (!selectionCurrent() || !location) return;
    // The result port can refuse its own source. Withdraw the old view while
    // the original page reauthorizes the locator, then let the receipt read
    // check its own Admission, Task and Core permissions.
    void read({ ...pageLocation, receiptsOnly: true }).catch(() => undefined);
  };
  const withdrawSelection = (error: 'result' | 'changed') => {
    if (!selectionCurrent()) return;
    forgetOrderReturn(pageLocation);
    navigationIntent.current++; setReceiptDestination(null); setQuoteDestination(null);
    if (error === 'result') move({ ...pageLocation, selected: null, receiptsOnly: false, planOpen: false, modelsOpen: false,
      modelSelection: null, returnedReceipt: null, returnedOrder: undefined });
    else if (pageLocation.returnedOrder) move({ ...pageLocation, returnedOrder: undefined });
    publish({ ...emptyView(owner), error });
  };
  const selectTurn = (target: TurnLocation) => {
    if (!pageCurrent() || shown.page?.turns.items.some(turn => matchesTurn(turn, target) && turn.admissionKey !== selectedAdmission) !== true) return;
    const sameTurn = !!selected && matchesTurn(selected, target);
    if (!sameTurn) { navigationIntent.current++; setReceiptDestination(null); setQuoteDestination(null); }
    move({ ...selectedPage.current.navigation, selected: target,
      receiptsOnly: sameTurn && pageLocation.receiptsOnly, planOpen: sameTurn && pageLocation.planOpen, modelsOpen: sameTurn && pageLocation.modelsOpen,
      modelSelection: sameTurn ? pageLocation.modelSelection : null, returnedReceipt: sameTurn ? pageLocation.returnedReceipt : null,
      returnedOrder: sameTurn ? pageLocation.returnedOrder : undefined });
  };
  const receiptTarget = receiptDestination?.owner === owner && receiptDestination.admissionKey === selected?.admissionKey
    && selectionCurrent() ? receiptDestination : null;
  const quoteTarget = quoteDestination?.owner === owner && quoteDestination.admissionKey === selected?.admissionKey
    && selectionCurrent() && quoteDestination.navigation.current() ? quoteDestination : null;
  const openSelectedPlan = (target: HistoryPlanTarget, origin: Element) => {
    if (!selectionCurrent() || !selected?.task || selected.material !== 'retained' || !origin.isConnected
      || target.kind === 'receipt' && target.step.taskId !== selected.task.taskId) return;
    const intent = ++navigationIntent.current;
    setPlanDestination({ target, origin, current: () => navigationIntent.current === intent && selectionCurrent()
      && selectedPage.current.navigation.planOpen });
    move({ ...selectedPage.current.navigation, planOpen: true });
  };
  // A later interaction cancels pending focus, not the Task basis already
  // adopted by the original receipt reader. Clearing that basis would discard
  // the body when the destination itself receives focus.
  const preserveInteraction = () => { navigationIntent.current++; cancelNavigation(); };
  if (!visible) return null;
  return <section aria-label={label('历史轮次成果', 'Results from previous turns')} aria-busy={shown.busy}
    onPointerDownCapture={preserveInteraction} onKeyDownCapture={preserveInteraction} onFocusCapture={preserveInteraction}>
    <div className="panel-toolbar">
      <ActionButton variant="secondary" disabled={shown.busy} onClickCapture={event => { historyReadButton.current = event.currentTarget; }}
        onAction={() => { const origin = historyReadButton.current; historyReadButton.current = null; return read(pageLocation, origin); }}
        label={shown.page || pageLocation.beforeId || pageLocation.selected || shown.error
          ? label('重读当前历史页', 'Read this history page again') : label('查看历史轮次成果', 'Browse results from previous turns')} />
      {pageLocation.beforeId && <ActionButton variant="secondary" disabled={shown.busy} onAction={() => read(firstPage(owner))}
        label={label('返回轮次首页', 'Return to the first page')} />}
      {pageLocation.previous.length > 0 && <ActionButton variant="secondary" disabled={shown.busy}
        label={label('查看较新轮次', 'Read newer turns')}
        onAction={() => read({ ...firstPage(owner), beforeId: pageLocation.previous.at(-1), previous: pageLocation.previous.slice(0, -1) })} />}
      {shown.page?.turns.nextBeforeId && <ActionButton variant="secondary" disabled={shown.busy}
        label={label('查看更早轮次', 'Read earlier turns')}
        onAction={() => read({ ...firstPage(owner), beforeId: shown.page!.turns.nextBeforeId!, previous: [...pageLocation.previous, pageLocation.beforeId] })} />}
    </div>
    {!shown.page && !shown.busy && !shown.error && pageLocation.selected && <p className="operator-caption" role="status">
      {label('已保留历史成果位置。重读当前历史页后恢复所选轮次，材料仍须重新核对。',
        'Your history position is retained. Read this history page again to restore the selected turn and recheck its material.')}
    </p>}
    {shown.error && <Alert type="warning" title={shown.error === 'result'
      ? label('该轮次成果已不可读取，请重新查看原轮次。', 'This result is no longer available. Read the original turns again.')
      : shown.error === 'changed' ? label('原轮次已变化，旧材料已撤下。请重读当前历史页。', 'The original turn changed. Read this history page again for current material.')
        : shown.error === 'page-unavailable' ? label('此历史页已不可读取，请核对历史页。', 'This history page is unavailable. Check the turn pages again.')
        : label('历史轮次暂时无法读取，请重新核对。', 'Previous turns could not be read. Try reading them again.')} />}
    {shown.page && (shown.page.turns.items.length ? <ul className="agent-original-record">
      {shown.page.turns.items.map(turn => {
        const viewing = turn.admissionKey === selectedAdmission;
        const target = locateTurn(turn);
        const status = turn.admissionKey === currentAdmission ? label('当前轮次', 'Current turn') : label('历史轮次', 'Previous turn');
        const note = turn.material === 'erased' ? label('原正文已清理', 'Original content was erased')
          : !turn.task ? label('尚无可读取的原任务定位', 'No readable original task is linked')
            : viewing ? label('正在查看此轮次', 'Already viewing this turn') : null;
        return <li key={turn.admissionKey}>
          <p>{status} · <time dateTime={turn.createdAt}>{formatTimestamp(turn.createdAt).value}</time>
            {' · '}{safeDisplayText(turn.turnId, 191)}</p>
          {note && <p className="operator-caption">{note}</p>}
          {target && !viewing && <Button size="small" aria-pressed={matchesTurn(turn, location)}
            onClick={() => selectTurn(target)}>
            {turn.material === 'retained' ? label('核对该轮次成果', 'Read this turn’s result')
              : label('核对原业务收据', 'Check original business receipts')}</Button>}
        </li>;
      })}
    </ul> : <p role="status">{label('本页没有可显示的原轮次。', 'This page contains no original turns.')}</p>)}
    {selected && <div key={selected.admissionKey}>
      {selected.material === 'retained' && selected.task && <>
        <div className="panel-toolbar">
        {onOpenReply && <ActionButton type="button" variant="secondary" onAction={openReply}
          label={label('在对话中核对该轮原回复', 'Check this turn’s original reply in the conversation')}
          successLabel={label('已请求打开原轮次', 'Original turn requested')} />}
        <Button size="small" aria-expanded={pageLocation.planOpen} aria-controls={planId}
          onClick={() => { if (selectionCurrent()) move({ ...pageLocation, planOpen: !pageLocation.planOpen }); }}>
          {pageLocation.planOpen ? label('收起该轮次计划', 'Hide this turn’s plan') : label('查看该轮次计划', 'View this turn’s plan')}</Button>
        <Button size="small" aria-expanded={pageLocation.modelsOpen} aria-controls={modelsId}
          onClick={() => { if (selectionCurrent()) move({ ...pageLocation, modelsOpen: !pageLocation.modelsOpen }); }}>
          {pageLocation.modelsOpen ? label('收起模型版本与调用', 'Hide model versions and calls')
            : label('查看该轮模型版本与调用', 'View this turn’s model versions and calls')}</Button>
        </div>
        <HistoricalTaskMaterials identity={identity} conversationId={conversationId} turn={selected}
          planId={planId} modelsId={modelsId} planOpen={pageLocation.planOpen} modelsOpen={pageLocation.modelsOpen}
           planDestination={planDestination?.current() ? planDestination : undefined}
           onOpenModelPlan={(reference, origin) => openSelectedPlan({ kind: 'model', reference }, origin)}
          modelSelection={pageLocation.modelSelection} onModelSelection={reference => {
            const previous = selectedPage.current.navigation.modelSelection;
            if (selectionCurrent() && (previous?.runId !== reference.runId || previous.resultId !== reference.resultId))
              move({ ...selectedPage.current.navigation, modelSelection: reference });
          }} beginNavigation={() => {
            const intent = ++navigationIntent.current;
            return () => intent === navigationIntent.current && selectionCurrent();
          }} onModelOpen={reference => {
            if (!selectionCurrent()) throw Error('AI_SCOPE_CHANGED');
            move({ ...selectedPage.current.navigation, modelsOpen: true, modelSelection: reference });
          }} onReceiptOpen={(navigation, snapshot, current) => {
            if (!selectionCurrent() || !current()) throw Error('AI_SCOPE_CHANGED');
             selectOtherReceipt(navigation);
            setQuoteDestination(null);
            setReceiptDestination({ owner, admissionKey: selected.admissionKey, navigation, revision: snapshot.revision,
              observationKey: taskCenterSnapshotKey(snapshot), current });
          }} onQuoteOpen={(navigation, snapshot) => {
            if (!selectionCurrent() || !navigation.current()) return;
            setReceiptDestination(null);
            setQuoteDestination({ owner, admissionKey: selected.admissionKey, navigation, revision: snapshot.revision,
              observationKey: taskCenterSnapshotKey(snapshot) });
          }} current={selectionCurrent} onAccessDenied={() => withdrawSelection('result')}
          onAdmissionChanged={() => withdrawSelection('changed')} />
      </>}
      {selected.material === 'retained' && <ConversationOriginalFiles identity={identity}
        conversationId={conversationId} turn={selected} visible={visible} current={selectionCurrent}
        onAccessDenied={() => withdrawSelection('result')} onAdmissionChanged={() => withdrawSelection('changed')} />}
      {selected.material === 'retained' && (pageLocation.receiptsOnly
        ? <Alert type="warning" title={label('此轮模型结果不可读取，可核对原业务收据。', 'The model result is unavailable. You can check the original business receipts.')}
          action={<Button size="small" variant="outlined" onClick={() => {
            if (selectionCurrent()) void read({ ...pageLocation, receiptsOnly: false }).catch(() => undefined);
          }}>{label('重新核对模型结果', 'Check the model result again')}</Button>} />
        : <ConversationResult identity={identity} conversationId={conversationId} turn={selected}
          current={selectionCurrent} autoRead readOnly view="results"
           onOpenPlan={(reference, origin) => openSelectedPlan({ kind: 'model', reference }, origin)}
          onAccessDenied={checkReceiptAccess} onAdmissionChanged={() => withdrawSelection('changed')} />)}
      {selected.task && <ConversationBusinessResults identity={identity}
        conversationId={conversationId} turn={selected} current={selectionCurrent} onAccessDenied={() => withdrawSelection('result')}
        onAdmissionChanged={() => withdrawSelection('changed')}
        revision={quoteTarget?.revision ?? receiptTarget?.revision} observationKey={quoteTarget?.observationKey ?? receiptTarget?.observationKey}
        receiptNavigation={receiptTarget?.current() ? receiptTarget.navigation : undefined}
         quoteNavigation={quoteTarget?.navigation}
         returnedReceipt={pageLocation.returnedReceipt ?? undefined}
         returnFocusCurrent={target => mayFocusReturned(target, pageLocation.returnedReceipt)}
         orderReturn={orderReturn} onReceiptSelectionChange={selectOtherReceipt}
         onOpenPlan={selected.material === 'retained' ? (step, origin) => openSelectedPlan({ kind: 'receipt', step }, origin) : undefined}
        autoRead={selected.material === 'erased' || !!receiptTarget}
        verifyDeliverable={selected.material === 'retained' && Boolean(selected.quoteDeliverable || shown.page?.conversation.capabilityBinding)} />}
      {selected.admissionKey !== selectedAdmission && selected.material === 'retained' && selected.capabilityCode === 'order_explanation'
        && <div ref={returnedOrderRegion} tabIndex={historyOrderReturn ? -1 : undefined}
          role={historyOrderReturn ? 'group' : undefined} aria-label={historyOrderReturn ? label('原订单办理', 'Original order actions') : undefined}>
          <ConversationOrderHandoff identity={identity} conversationId={conversationId} turn={selected} current={selectionCurrent} readOnly
            readOnReturn={historyOrderReturn} onOpenGui={rememberOrder}
            onAccessDenied={() => withdrawSelection('result')} onAdmissionChanged={() => withdrawSelection('changed')} />
        </div>}
    </div>}
  </section>;
}

/** A historical page supplies a locator, not a Task snapshot. Resolve the
 * original Task explicitly before using the same plan/result/diagnosis readers. */
function HistoricalTaskMaterials({ identity, conversationId, turn, planId, modelsId, planOpen, modelsOpen,
  modelSelection, onModelSelection, beginNavigation, onModelOpen, onReceiptOpen, current, onAccessDenied, onAdmissionChanged,
  planDestination, onOpenModelPlan, onQuoteOpen }: {
  identity: string; conversationId: string; turn: Turn; planId: string; modelsId: string; planOpen: boolean; modelsOpen: boolean;
  modelSelection: SavedResult | null; onModelSelection(reference: SavedResult): void; current(): boolean;
  beginNavigation(): () => boolean; onModelOpen(reference: SavedResult): void;
  onReceiptOpen(navigation: ConversationReceiptNavigation, snapshot: AiTaskSnapshotDraft, current: () => boolean): void;
  onQuoteOpen(navigation: ConversationSavedQuoteNavigation, snapshot: AiTaskSnapshotDraft): void;
  onAccessDenied(): void; onAdmissionChanged(): void;
  planDestination?: HistoryPlanDestination;
  onOpenModelPlan(reference: SavedResult, origin: Element): void;
}) {
  const open = planOpen || modelsOpen;
  const { aiConversationsApi, aiTaskCenterApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), session = currentSessionSignal(), epoch = currentSessionEpoch();
  const { locale, t } = useAiManagementLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const actorKey = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user, epoch]);
  const actor = actorKey(auth), owner = JSON.stringify([identity, actor, conversationId, turn]);
  type TaskView = { owner: string; snapshot: AiTaskSnapshotDraft | null; busy: boolean; error: boolean };
  const empty = (): TaskView => ({ owner, snapshot: null, busy: false, error: false });
  const [view, setView] = useState<TaskView>(empty), mounted = useRef(false), flight = useRef<AbortController | null>(null);
  const modelRecord = useRef<ConversationModelRecordHandle>(null);
  const [modelDestination, setModelDestination] = useState<{ owner: string; reference: SavedResult; origin: Element | null;
    current(): boolean } | null>(null);
  const scope = useRef({ owner, open, planOpen, current, onAccessDenied, onAdmissionChanged });
  scope.current = { owner, open, planOpen, current, onAccessDenied, onAdmissionChanged };
  const latest = useRef(view); latest.current = view;
  const publish = (next: TaskView) => { latest.current = next; setView(next); };
  const owns = () => {
    const now = useAuthStore.getState();
    return mounted.current && scope.current.owner === owner && currentSessionSignal() === session && !session.aborted
      && currentSessionEpoch() === epoch && now.sessionVerified && !!now.token && !!now.user && !now.user.isSaasAdmin
      && !!now.tenant?.tenantId && !!now.currentWorkspaceId && actorKey(now) === actor;
  };
  const active = () => owns() && scope.current.open && !document.hidden && scope.current.current();
  const clear = () => { flight.current?.abort(); flight.current = null; setModelDestination(null); publish(empty()); };
  useLayoutEffect(() => {
    mounted.current = true; clear();
    const revoke = () => { if (!owns()) clear(); };
    const unsubscribe = useAuthStore.subscribe(revoke);
    session.addEventListener('abort', clear); document.addEventListener('visibilitychange', clear);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      unsubscribe(); session.removeEventListener('abort', clear); document.removeEventListener('visibilitychange', clear);
    };
  }, [owner, session]);
  useLayoutEffect(() => { if (!open) clear(); }, [open, owner]);
  const read = async () => {
    if (!active() || flight.current || !validateAiConversationTurnDraft(turn) || turn.material !== 'retained' || !turn.task)
      throw Error('AI_SCOPE_CHANGED');
    const taskId = turn.task.taskId, controller = new AbortController(), signal = AbortSignal.any([controller.signal, session]);
    flight.current = controller; publish({ ...empty(), busy: true });
    const reading = () => flight.current === controller && !signal.aborted && active();
    const check = () => { if (!reading()) throw Error('AI_SCOPE_CHANGED'); };
    const admission = async () => {
      check(); const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
      const value = await aiConversationsApi.admission(query, signal);
      const verified = validateAiConversationAdmissionDraft(value, query);
      if (verified && value.result && !displaySame(value.result, turn)) {
        if (owns()) { clear(); scope.current.onAdmissionChanged(); }
        throw Error('AI_REVISION_CONFLICT');
      }
      check(); if (!verified) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!value.result) throw Error('AI_RESULT_UNKNOWN');
    };
    try {
      await admission();
      const snapshot = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId, signal), taskId); check();
      if (snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion) throw Error('AI_REVISION_CONFLICT');
      await admission();
      const after = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId, signal), taskId); check();
      if (taskCenterSnapshotKey(after) !== taskCenterSnapshotKey(snapshot)) throw Error('AI_REVISION_CONFLICT');
      publish({ ...empty(), snapshot: after });
    } catch (error) {
      if (owns() && conversationReadAccessDenied(error, reading())) { clear(); scope.current.onAccessDenied(); }
      else if (reading()) publish({ ...empty(), error: true });
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  const latestRead = useRef(read); latestRead.current = read;
  useEffect(() => { if (open && active()) void latestRead.current().catch(() => undefined); }, [owner, session, open]);
  const shown = view.owner === owner && active() ? view : empty();
  const taskCurrent = () => active() && !!shown.snapshot && latest.current.snapshot === shown.snapshot;
  const planFocus = useMemo<AgentTaskPlanProps['stepFocus']>(() => {
    const snapshot = shown.snapshot;
    if (!snapshot || !planDestination || !planDestination.current()) return;
    const { target } = planDestination;
    const candidates = snapshot.steps.filter(step => target.kind === 'model'
      ? step.kind === 'model' && step.runId === target.reference.runId && step.resultId === target.reference.resultId
      : step.kind === 'confirmation' && snapshot.taskId === target.step.taskId && step.runId === target.step.runId
        && step.stepId === target.step.stepId && step.revision === target.step.revision);
    if (candidates.length !== 1) return;
    const [step] = candidates;
    return { taskId: snapshot.taskId, runId: step.runId, stepId: step.stepId, stepRevision: step.revision, origin: planDestination.origin,
      current: () => taskCurrent() && planDestination.current() };
  }, [planDestination, shown.snapshot]);
  const hasModels = shown.snapshot?.steps.some(step => step.kind === 'model' && (step.resultId || step.status === 'failed' || step.status === 'unknown'));
  const resultNavigation: NonNullable<AgentTaskPlanProps['resultNavigation']> = {
    canOpen: reference => taskCurrent() && scope.current.planOpen && !!conversationPlanResultTarget(shown.snapshot!, turn, reference),
    open: async (reference, origin, sourceCurrent) => {
      if (!taskCurrent() || !scope.current.planOpen || !sourceCurrent()) throw Error('AI_SCOPE_CHANGED');
      const target = conversationPlanResultTarget(shown.snapshot!, turn, reference);
      if (!target) throw Error('AI_REVISION_CONFLICT');
      const intentCurrent = beginNavigation();
      const navigationCurrent = () => intentCurrent() && sourceCurrent() && taskCurrent() && scope.current.planOpen;
      if (target.kind === 'model') {
        if (!modelRecord.current) throw Error('AI_RESOURCE_UNAVAILABLE');
        await modelRecord.current.readResult(target.reference, navigationCurrent, target.evidence);
        if (!navigationCurrent()) throw Error('AI_SCOPE_CHANGED');
        onModelOpen(target.reference);
        setModelDestination({ owner, reference: target.reference, origin, current: navigationCurrent });
      } else {
        if (!origin?.isConnected || !navigationCurrent()) throw Error('AI_SCOPE_CHANGED');
        onReceiptOpen({ taskId: reference.task.taskId, ...target.step, evidence: target.evidence, origin, current: navigationCurrent }, shown.snapshot!, navigationCurrent);
      }
    },
  };
  const inputReceiptNavigation: NonNullable<AgentTaskPlanProps['inputReceiptNavigation']> = {
    actionLabel: () => ['查看原保存报价', 'View the original saved quote'],
    canOpen: reference => taskCurrent() && scope.current.planOpen && conversationPlanSavedQuoteMatches(shown.snapshot ?? undefined, turn, reference),
    open: (reference, origin) => {
      const snapshot = shown.snapshot;
      if (!snapshot || !origin.isConnected || !inputReceiptNavigation.canOpen(reference)) return;
      const basis = taskCenterSnapshotKey(snapshot), focusCurrent = beginNavigation();
      // The quote reader verifies its own source. Folding the read-only plan
      // does not end the selected turn; a newly observed Task basis can.
      const current = () => {
        const observed = latest.current.snapshot;
        return owns() && !document.hidden && scope.current.current()
          && (!observed || taskCenterSnapshotKey(observed) === basis);
      };
      onQuoteOpen({ reference, origin, focusCurrent, current }, snapshot);
    },
  };
  return <section aria-label={label('历史轮次任务材料', 'Original task materials for this historical turn')} aria-busy={shown.busy}>
    {shown.busy && <p className="operator-caption" role="status">{label('正在核对该轮原任务…', 'Checking this turn’s original task…')}</p>}
    {shown.error && <Alert type="warning" title={label('该轮任务暂不可核实，原计划和模型版本未显示。', 'This task could not be verified; its plan and model versions are withheld.')}
      action={<ActionButton variant="secondary" disabled={!active() || shown.busy} onAction={read}
        label={label('重读该轮任务', 'Read this turn’s task again')} successLabel={label('任务定位已核实', 'Task location verified')} />} />}
    <div id={planId} hidden={!planOpen} inert={!planOpen}>
      {planOpen && shown.snapshot && planDestination?.current() && !planFocus && <p className="operator-caption" role="status">
        {label('当前原任务未登记这个成果的步骤。可继续查看已保存的计划。',
          'This result’s step is absent from the current task snapshot. You can still view the saved plan.')}</p>}
      <ConversationTaskPlan identity={identity} conversationId={conversationId} turn={turn} taskSnapshot={shown.snapshot ?? undefined}
        current={() => taskCurrent() && planOpen}
        onAccessDenied={onAccessDenied} onAdmissionChanged={onAdmissionChanged} autoRead={planOpen && !!shown.snapshot}
         resultNavigation={resultNavigation} inputReceiptNavigation={inputReceiptNavigation} stepFocus={planFocus} />
    </div>
    <div id={modelsId} hidden={!modelsOpen} inert={!modelsOpen}>
      {shown.snapshot && <ConversationModelRecord ref={modelRecord} identity={identity} conversationId={conversationId} turn={turn} snapshot={shown.snapshot}
        visible={open} presentationVisible={modelsOpen} current={taskCurrent} selectedResult={modelSelection} onSelectedResultChange={onModelSelection}
         onOpenPlan={onOpenModelPlan}
        focusResult={modelDestination?.owner === owner && modelDestination.current() ? modelDestination : undefined}
        onAccessDenied={onAccessDenied} onAdmissionChanged={onAdmissionChanged} />}
      {modelsOpen && shown.snapshot && !hasModels && <p className="operator-caption" role="status">
        {label('该轮尚无可定位的模型结果或失败调用记录。', 'This turn has no registered model result or failed call to inspect.')}</p>}
    </div>
  </section>;
}
