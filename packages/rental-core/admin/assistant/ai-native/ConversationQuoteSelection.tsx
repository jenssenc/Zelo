import type { AiConversationsApi } from "../api/aiConversations";
import { useRentalAssistant } from "../host";
/** Human-selected original Core quotation. Separate original host start,
 * frozen approval and business-result reads retain their server boundaries.
 * A retained manual delegation key is input only, never a selected quotation.
 * Read failures keep that input editable until an original operation exists;
 * expiry disables confirmation while original receipt recovery stays available. */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AiConversationTurnObservationDraft, AiQuoteSelectionProofDraft } from '@rental-os/shared';


import { ActionButton, Alert, Button, ConfirmAction, Input } from "@rental-os/platform-admin/ui";
import { ConversationQuoteSelectionSession } from './conversation-quote-selection-session';
import type { ConfirmedQuoteSource, QuoteAnswerReference } from './conversation-quote-confirmation-session';
import { TaskOrderMaterialDetails } from './TaskHumanApproval';
import { QuoteReprepare } from './QuoteReprepare';
import { OriginalOrderReceiptLink } from './OriginalOrderReceiptLink';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { conversationReadAccessDenied } from './conversation-read-errors';
import { useOriginalExecutionConfirmation, useOriginalMaterialConfirmation } from './useOriginalExecutionConfirmation';
import { reviewDraftSignal, withdrawReviewDrafts } from './review-draft-lifetime';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import type { QuoteWorkbenchDestination, RememberQuoteGuiDeparture } from './quote-workbench-return';

const delegationDrafts = new WeakMap<AbortSignal, { owner: string; value: string }>();
const clearDelegationDraft = (event: Event) => {
  if (event.target instanceof AbortSignal) delegationDrafts.delete(event.target);
};
const retainedDelegationDraft = (signal: AbortSignal, owner: string) => {
  const draft = !signal.aborted && delegationDrafts.get(signal);
  return draft && draft.owner === owner ? draft.value : '';
};

const startReasons = {
  host_aborted: ['原宿主已中断。', 'The original host was interrupted.'],
  plan_unavailable: ['原执行计划不可用。', 'The original plan is unavailable.'],
  task_not_runnable: ['原任务当前不可运行。', 'The original task cannot run in its current state.'],
  lease_held: ['原运行租约仍被占用。', 'The original run lease is still held.'],
  recovery_lease_unavailable: ['未取得原恢复租约。', 'The original recovery lease is unavailable.'],
  confirmation_lease_unavailable: ['未取得原确认租约。', 'The original confirmation lease is unavailable.'],
} as const;

export function ConversationQuoteSelection({ identity, conversationId, turn, source, answer, current, onAccessDenied, quoteReturn, onOpenGui,
  onOpenOrderReceipt, receiptOnly = false, newWorkAllowed = true }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; source: ConfirmedQuoteSource | null;
  answer?: QuoteAnswerReference | null;
  current: () => boolean; onAccessDenied: () => void;
  quoteReturn?: QuoteWorkbenchDestination;
  onOpenGui?: RememberQuoteGuiDeparture;
  onOpenOrderReceipt?(destination: QuoteWorkbenchDestination, origin: Element): void;
  receiptOnly?: boolean;
  newWorkAllowed?: boolean;
}) {
  const { aiConversationsApi, aiQuoteSelectionsApi, useAuthStore, currentSessionEpoch, currentSessionSignal } = useRentalAssistant();

  const { t, locale } = useAiManagementLocale(), auth = useAuthStore(), epoch = currentSessionEpoch(), delegationHelpId = useId();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const authority = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, epoch]);
  const owner = JSON.stringify([identity, conversationId, turn, authority]);
  const sessionSignal = currentSessionSignal();
  const draftSignal = useMemo(() => turn.task ? reviewDraftSignal(sessionSignal, identity, turn.task.taskId) : sessionSignal,
    [sessionSignal, identity, turn.task?.taskId]);
  // Status polling can replace the observed turn without replacing its input.
  // Keep only this typed locator, scoped by the immutable admission material.
  const draftOwner = JSON.stringify([identity, conversationId, turn.admissionKey, turn.turnId, turn.task,
    turn.original, turn.requestHash, turn.capabilityCode, turn.capabilityVersion, turn.material, authority]);
  const retainable = !!turn.task && turn.material === 'retained' && !('creation' in turn);
  const [delegationDraft, setDelegationDraft] = useState(() => ({ owner: draftOwner,
    value: retainable ? retainedDelegationDraft(draftSignal, draftOwner) : '' }));
  const delegationKey = !draftSignal.aborted && delegationDraft.owner === draftOwner ? delegationDraft.value : '';
  const [retainedSelection, setRetainedSelection] = useState<{ owner: string; selection: AiQuoteSelectionProofDraft } | null>(null);
  const delegation = delegationKey ? { delegationKey, expectedRevision: 1 } : null;
  const validDelegation = /^[A-Za-z0-9_-]{1,128}$/u.test(delegationKey);
  const scope = useRef({ owner, source, answer, delegation, current, onAccessDenied, receiptOnly, newWorkAllowed });
  scope.current = { owner, source, answer, delegation, current, onAccessDenied, receiptOnly, newWorkAllowed };
  const mounted = useRef(false);
  const owns = () => {
    const now = useAuthStore.getState();
    return scope.current.owner === owner && !draftSignal.aborted && sessionSignal === currentSessionSignal()
      && !sessionSignal.aborted && epoch === currentSessionEpoch()
      && authority === JSON.stringify([now.tenant?.tenantId, now.currentWorkspaceId, now.user, currentSessionEpoch()]);
  };
  const active = () => owns() && !document.hidden && scope.current.current();
  const mayWrite = () => !scope.current.receiptOnly && scope.current.newWorkAllowed;
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* original locator must survive dispatch */ }
    return new ConversationQuoteSelectionSession(conversationId, turn,
      { ...aiQuoteSelectionsApi, admission: aiConversationsApi.admission }, active, () => scope.current.source, storage,
      `ai-conversation-quote-selection:${identity}:${conversationId}:${turn.admissionKey}`,
      () => scope.current.delegation, () => scope.current.answer?.runId, mayWrite);
  }, [owner, draftSignal]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const [, refreshExpiry] = useState(0);
  const delegationExpires = state.preparation && 'merchantDelegation' in state.preparation
    ? Date.parse(state.preparation.merchantDelegation.expiresAt) : Infinity;
  const selectionExpires = state.receipt ? Date.parse(state.receipt.expiresAt) : Infinity;
  const expires = Math.min(delegationExpires, selectionExpires), allowed = active();
  const expired = expires !== Infinity && (!Number.isFinite(expires) || expires <= Date.now());
  const materialCurrent = () => active() && (expires === Infinity || Number.isFinite(expires) && expires > Date.now());
  useEffect(() => {
    if (!allowed || !Number.isFinite(expires) || expires <= Date.now()) return;
    let timer: number;
    const check = () => {
      const remaining = expires - Date.now();
      if (remaining <= 0) { refreshExpiry(value => value + 1); return; }
      timer = window.setTimeout(check, Math.min(remaining + 1, 2_147_483_647));
    };
    check();
    return () => window.clearTimeout(timer);
  }, [allowed, expires]);
  const selectQuote = useOriginalExecutionConfirmation(state, session.snapshot, () => mayWrite() && materialCurrent());
  const reviewStart = useOriginalMaterialConfirmation(state, session.snapshot, () => active() && mayWrite() && !state.busy
    && materialCurrent() && !state.startRequested && state.receipt?.state === 'selected_not_approved');
  useEffect(() => { setRetainedSelection(null); }, [owner]);
  useEffect(() => {
    const saved = delegationDrafts.get(draftSignal);
    if (saved && (saved.owner !== draftOwner || !retainable)) delegationDrafts.delete(draftSignal);
    setDelegationDraft(previous => previous.owner === draftOwner && retainable ? previous
      : { owner: draftOwner, value: retainable ? retainedDelegationDraft(draftSignal, draftOwner) : '' });
    const revoke = () => {
      delegationDrafts.delete(draftSignal); session.retract(); setRetainedSelection(null);
      setDelegationDraft({ owner: draftOwner, value: '' });
    };
    draftSignal.addEventListener('abort', revoke);
    return () => draftSignal.removeEventListener('abort', revoke);
  }, [draftOwner, draftSignal, retainable, session]);
  useEffect(() => { mounted.current = true; session.activate(); return () => { mounted.current = false; session.dispose(); }; }, [session]);
  useLayoutEffect(() => { session.retract(); }, [session, JSON.stringify(source), JSON.stringify(answer), delegationKey]);
  useEffect(() => { const retract = () => session.retract(); document.addEventListener('visibilitychange', retract);
    return () => { document.removeEventListener('visibilitychange', retract); session.retract(); }; }, [session]);
  useLayoutEffect(() => { if (!allowed) session.retract(); }, [session, allowed]);
  const denyTurn = () => {
    if (turn.task) withdrawReviewDrafts(sessionSignal, identity, turn.task.taskId);
    delegationDrafts.delete(draftSignal);
    session.retract(); setRetainedSelection(null); setDelegationDraft({ owner: draftOwner, value: '' }); scope.current.onAccessDenied();
  };
  const run = async <T,>(action: () => Promise<T>): Promise<T> => {
    if (!mounted.current || !active()) throw Error('AI_SCOPE_CHANGED');
    try { return await action(); } catch (error) {
      if (conversationReadAccessDenied(error, active())) {
        if (delegationDrafts.get(draftSignal)?.owner === draftOwner) delegationDrafts.delete(draftSignal);
        if (mounted.current && owns()) denyTurn();
      }
      throw error;
    }
  };
  const receipt = state.receipt, result = state.result;
  const startReason = state.run?.kind === 'not_started' ? startReasons[state.run.reason] : null;
  const selection = receipt && !state.busy && state.startRequested ? { draftVersion: receipt.draftVersion, originalInputRef: receipt.originalInputRef,
    selectionId: receipt.selectionId, taskId: receipt.taskId, runId: receipt.runId, inputHash: receipt.inputHash } : null;
  const selectionKey = JSON.stringify(selection);
  useEffect(() => {
    if (selection && active()) setRetainedSelection(previous => previous?.owner === owner
      && JSON.stringify(previous.selection) === selectionKey ? previous : { owner, selection });
  }, [owner, selectionKey]);
  // Rereading the same receipt retracts its authority, not an in-memory editor.
  // A different original selection replaces the editor; no saved proof grants
  // commands while that receipt is unavailable or this pane is hidden.
  const editorSelection = selection ?? (retainedSelection?.owner === owner ? retainedSelection.selection : null);
  const editorCurrent = () => active() && !!selection && !session.snapshot().busy && session.snapshot().receipt === receipt;
  const returnStage = quoteReturn?.kind === 'reprepare' && quoteReturn.host === 'selection' ? quoteReturn.stage : undefined;
  const returnedOrder = quoteReturn?.kind === 'selected_order' ? quoteReturn : undefined;
  const readReturned = () => run(async () => {
    if (returnedOrder) await session.readResult(returnedOrder);
    else if (returnStage) await session.reconcile({ selection: returnStage.selection });
    else throw Error('AI_SCOPE_CHANGED');
  });
  const handledReturn = useRef<QuoteWorkbenchDestination | undefined>(undefined);
  useEffect(() => {
    if (!allowed || !state.locked || state.busy || !quoteReturn || (!returnedOrder && !returnStage) || handledReturn.current === quoteReturn) return;
    const frame = requestAnimationFrame(() => {
      if (!mounted.current || !active() || session.snapshot().busy) return;
      handledReturn.current = quoteReturn;
      void readReturned().catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [allowed, session, state.locked, state.busy, quoteReturn]);
  const stateLabels = { selected_not_approved: '已保存，待审核', expired: '已过期', superseded: '已被后续选单替代' } as const;
  return <section hidden={!allowed} inert={!allowed} aria-label={t('原报价选单与开单')} aria-busy={state.busy}>
    {receiptOnly && <ActionButton label={label('核对返回的原选单收据', 'Check the original selection receipt')}
      disabled={state.busy || !state.locked} onAction={readReturned} />}
    {receiptOnly && !state.locked && <p role="status">{label('原选单定位不可用，请通过当前任务收据核对。',
      'The original selection reference is unavailable. Check the receipts in the current task.')}</p>}
    {!receiptOnly && <>
    {!state.locked && <label>
      {locale === 'en-US' ? 'Original company delegation' : '原企业委托编号'}
      <Input value={delegationKey} maxLength={128} disabled={state.busy || !mayWrite()}
        aria-describedby={delegationKey ? delegationHelpId : undefined} aria-invalid={!!delegationKey && !validDelegation}
        status={delegationKey && !validDelegation ? 'error' : undefined}
        onChange={event => {
          if (!active() || !mayWrite() || state.busy || state.locked) return;
          const value = event.currentTarget.value.trim();
          setDelegationDraft({ owner: draftOwner, value });
          if (retainable && value) {
            delegationDrafts.set(draftSignal, { owner: draftOwner, value });
            draftSignal.addEventListener('abort', clearDelegationDraft, { once: true });
          } else if (delegationDrafts.get(draftSignal)?.owner === draftOwner) delegationDrafts.delete(draftSignal);
        }} />
    </label>}
    {delegationKey && !state.locked && <p id={delegationHelpId} className="muted">{!validDelegation
      ? label('委托编号只可包含英文字母、数字、连字符和下划线。', 'Use letters, numbers, hyphens and underscores in the delegation key.')
      : label('填写使用人已确认的原委托编号，服务端读取对应原报价及企业审批依据。',
        'Use the delegation already confirmed by the employee. The server reads its original quote and approval basis.')}</p>}
    <div className="panel-toolbar">
      <ActionButton label={delegationKey && !state.locked
        ? locale === 'en-US' ? 'Read original delegated quote' : '读取原企业委托报价'
        : t(state.locked ? '核对原选单收据' : '读取当前选单材料')}
        disabled={state.busy || !state.locked && (delegationKey ? !validDelegation : !source)}
        onAction={state.locked && returnStage ? readReturned : () => run(state.locked ? session.reconcile : session.inspect)} />
    {state.ready && <ConfirmAction label={t('选择这张原报价')} disabled={!allowed || !mayWrite() || state.busy || expired}
        prompt={t('确认下面的客户、租赁对象、租期、履约和服务，保存这张原报价的选单？此步不批准或创建订单。')}
        doneLabel={label('原选单已记录', 'Original quote selection recorded')}
        onStateChange={selectQuote.onStateChange}
        onConfirm={() => run(() => { selectQuote.requireCurrent(); return session.select(); })} />}
    </div>
    {expired && <Alert type="warning" title={label(state.receipt ? '原选单或报价已到期，请核对原选单收据。' : '原企业委托已到期，请重新读取原委托报价。',
      state.receipt ? 'The original selection or quote has expired. Verify its original receipt.' : 'The original delegation has expired. Read its quote again.')} />}
    {!source && !delegationKey && !state.locked && <p className="muted">{t('请先核对原 Core 报价收据，再读取选单材料。')}</p>}
    {state.preparation && 'merchantDelegation' in state.preparation && <p>{locale === 'en-US' ? 'Delegation expires' : '原委托有效期'} · {formatTimestamp(state.preparation.merchantDelegation.expiresAt).value}</p>}
    {state.preparation && <TaskOrderMaterialDetails order={state.preparation.material} />}
    {receipt && <>
      <p>{t('原选单状态')}: {t(stateLabels[receipt.state])} · {t('报价单号')}: {safeDisplayText(receipt.quoteId, 191)}</p>
      <p>{t('报价有效期')}: {formatTimestamp(receipt.expiresAt).value}</p>
      {!state.startRequested && receipt.state === 'selected_not_approved' && <ConfirmAction label={t('启动原选单审核')}
        prompt={t('启动这份已保存选单的原审核任务？仍需核对原提案、明确批准并继续 Core 执行。')}
        disabled={!allowed || !mayWrite() || state.busy || expired} doneLabel={label('原审核应答已核实', 'Original review response verified')}
        errorLabel={label('原审核待核对', 'Original review needs verification')}
        onStateChange={reviewStart.onStateChange}
        onConfirm={() => run(() => { reviewStart.requireCurrent(); return session.start(); })} />}
      <ActionButton label={t('核对原订单结果')} disabled={state.busy} onAction={() => run(session.readResult)} />
    </>}
    </>}
    {editorSelection && (!receiptOnly || returnStage?.kind === 'replacement_order') && <div hidden={!selection} inert={!selection}><QuoteReprepare
      key={JSON.stringify([owner, editorSelection])} selection={editorSelection}
      identity={identity} current={editorCurrent} onAccessDenied={onAccessDenied} workbenchTaskId={onOpenGui ? turn.task?.taskId : undefined}
      original={receiptOnly ? returnStage?.original : undefined} receiptOnly={receiptOnly} newWorkAllowed={mayWrite()}
      returnStage={returnStage && displaySame(returnStage.selection, editorSelection) ? returnStage : undefined}
      onOpenResult={onOpenOrderReceipt ? (stage, origin) => onOpenOrderReceipt({ kind: 'reprepare', host: 'selection', stage }, origin) : undefined}
      onOpenGui={onOpenGui ? stage => onOpenGui({ kind: 'reprepare', host: 'selection', stage }) : undefined} /></div>}
    {startReason && <Alert type="warning" title={label('原选单审核启动未完成', 'The original review did not start')}
      description={label(startReason[0], startReason[1])} />}
    {state.run?.kind === 'run_outcome' && state.run.outcome.status === 'failed' && <Alert type="warning"
      title={label('原选单审核运行失败', 'The original review run failed')}
      description={safeDisplayText(state.run.outcome.errorCode, 80)} />}
    {state.run?.kind === 'run_outcome' && state.run.outcome.status === 'unavailable' && <Alert type="warning"
      title={label('原选单审核当前不可继续', 'The original review cannot continue')} />}
    {result && (result.status === 'committed'
      ? <Alert type="success" title={t('原 Core 订单已确认提交')}
          description={`${safeDisplayText(result.order.id, 191)} · ${safeDisplayText(result.order.status, 80)}`} />
      : <Alert type="warning" title={t('原订单结果待核对，未观察到不代表未创建；不会重新开单。')} />)}
    {receipt && result?.status === 'committed' && <>
      <p className="muted">{t('订单收据不代表付款或履约已完成。')}</p>
      {!receiptOnly && selection && onOpenOrderReceipt && <Button htmlType="button" size="small" variant="outlined" disabled={state.busy}
        onClick={event => {
          if (session.isCurrentOrder(receipt, result))
            onOpenOrderReceipt({ kind: 'selected_order', selection, orderId: result.order.id }, event.currentTarget);
        }}>{label('在成果中查看原订单收据', 'View the original order receipt in Results')}</Button>}
      <OriginalOrderReceiptLink key={`${owner}:${receipt.selectionId}:${result.order.id}`} orderId={result.order.id} taskId={receipt.taskId} identity={identity}
        returnTo={onOpenGui && turn.task && selection ? { taskId: turn.task.taskId,
          remember: orderId => onOpenGui({ kind: 'selected_order', selection, orderId }) } : undefined}
        current={() => session.isCurrentOrder(receipt, result)} readOriginal={signal => session.readOrderForNavigation(receipt, result, signal, denied => {
          if (!mounted.current || !owns()) return;
          if (denied === 'turn') denyTurn();
          else setRetainedSelection(null);
        })} />
    </>}
    {state.feedback === 'unknown' && <Alert type="warning" title={t('原选单或执行应答待核对。保留原定位，只读取原收据，不换键重发。')} />}
    {state.feedback === 'conflict' && <Alert type="warning" title={label('原选单材料已变化，请重新读取后再选择。',
      'The original selection material changed. Read it again before choosing.')} />}
    {state.feedback === 'unavailable' && <Alert type="warning" title={label('当前选单材料暂不可读取，请重试读取。',
      'The selection material is unavailable. Try reading it again.')} />}
  </section>;
}
