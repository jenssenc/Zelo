/** Explicit reads of a saved quote proved by the original goal verification.
 * Admission, Task, original input/answer and receipt digest must still agree.
 * This view never prepares a quote, approves an order or retains quote bodies. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  validateAiSceneRequestReceiptDraft, validateAiSceneQuoteHttpResponse, type AiConversationTurnObservationDraft,
  type AiTaskSnapshotDraft, type AiCoreQuotePreviewResultDraft } from '@rental-os/shared';
import { isAiTaskGoalVerification, type AiGoalCriterionEvidenceDraft,
  type AiTaskGoalVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { useRentalAssistant } from '../host';
import { commandHash } from './budget-settings-session';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import { OriginalQuoteSummary } from './OriginalQuoteSummary';

type Evidence = Extract<AiGoalCriterionEvidenceDraft, { kind: 'original_input_core_receipt' }>;
type Props = { identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; snapshot: AiTaskSnapshotDraft;
  report: AiTaskGoalVerificationDraft; current(): boolean; onAccessDenied(): void; onAdmissionChanged?(): void;
  onReceiptUnavailable(evidence: Evidence): void };
type SavedQuote = { quote: NonNullable<AiCoreQuotePreviewResultDraft['quote']>; expired: boolean };
type View = { owner: string; result: SavedQuote | null; busy: boolean; error: boolean };
const emptyView = (owner: string): View => ({ owner, result: null, busy: false, error: false });

export function ConversationSavedQuote(props: Props) {
  const { report, turn, snapshot } = props;
  const evidence = useMemo(() => {
    if (!validateAiConversationTurnDraft(turn) || turn.material !== 'retained' || !turn.task || 'creation' in turn
      || turn.capabilityCode !== 'quote_clarification' || !isAiTaskGoalVerification(report, turn.task.taskId)) return [];
    const task = report.plans.task;
    if (snapshot.taskId !== task.taskId || snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion
      || task.revision !== snapshot.revision || task.cursor !== snapshot.cursor || task.status !== snapshot.status
      || task.sceneCode !== snapshot.sceneCode || task.sceneVersion !== snapshot.sceneVersion) return [];
    const unique = new Map<string, Evidence>();
    for (const criterion of report.criteria) {
      const item = criterion.evidence;
      if (criterion.state === 'verified' && item?.kind === 'original_input_core_receipt' && item.inputRef === turn.original.inputRef
        && item.resource.coreId === 'rental' && item.resource.resourceType === 'quote') unique.set(JSON.stringify(item), item);
    }
    return [...unique.values()];
  }, [report, turn, snapshot]);
  return <>{evidence.map(item => <SavedQuoteReceipt key={JSON.stringify(item)} {...props} evidence={item} />)}</>;
}

function SavedQuoteReceipt({ identity, conversationId, turn, snapshot, evidence, current,
  onAccessDenied, onAdmissionChanged, onReceiptUnavailable }: Props & { evidence: Evidence }) {
  const { aiConversationsApi, aiQuoteSelectionsApi, aiTaskCenterApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), session = currentSessionSignal();
  const { t, locale } = useAiManagementLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const actorOf = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user, epoch]);
  const actor = actorOf(auth), admissionOwner = JSON.stringify([identity, actor, conversationId, turn]);
  const taskBasis = taskCenterSnapshotKey(snapshot), owner = JSON.stringify([admissionOwner, taskBasis, evidence]);
  const scope = useRef({ owner, admissionOwner, current, onAccessDenied, onAdmissionChanged, onReceiptUnavailable });
  scope.current = { owner, admissionOwner, current, onAccessDenied, onAdmissionChanged, onReceiptUnavailable };
  const mounted = useRef(false), flight = useRef<AbortController | null>(null);
  const [view, setView] = useState(() => emptyView(owner));
  const owns = () => {
    const now = useAuthStore.getState();
    return scope.current.admissionOwner === admissionOwner && currentSessionEpoch() === epoch && currentSessionSignal() === session
      && !session.aborted && now.sessionVerified && !!now.token && !!now.user && !now.user.isSaasAdmin
      && !!now.tenant?.tenantId && !!now.currentWorkspaceId && actorOf(now) === actor;
  };
  const permitted = () => owns() && scope.current.owner === owner && !document.hidden && scope.current.current();
  const clear = () => { flight.current?.abort(); flight.current = null; setView(emptyView(owner)); };
  const allowed = permitted();
  useLayoutEffect(() => {
    mounted.current = true; clear();
    const revoke = () => { if (!permitted()) clear(); };
    const unsubscribe = useAuthStore.subscribe(revoke);
    session.addEventListener('abort', clear); document.addEventListener('visibilitychange', clear);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      unsubscribe(); session.removeEventListener('abort', clear); document.removeEventListener('visibilitychange', clear);
    };
  }, [owner, session, allowed]);

  const read = async () => {
    if (!mounted.current || !permitted() || flight.current || !turn.task) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, session]);
    flight.current = controller; setView({ ...emptyView(owner), busy: true });
    const active = () => mounted.current && flight.current === controller && !signal.aborted && permitted();
    const check = () => { if (!active()) throw Error('AI_SCOPE_CHANGED'); };
    let checkingTask = true, receiptChanged = false;
    const changed = (): never => { receiptChanged = true; throw Error('AI_REVISION_CONFLICT'); };
    const verify = async () => {
      checkingTask = true; check();
      const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
      const admission = await aiConversationsApi.admission(query, signal);
      const verified = validateAiConversationAdmissionDraft(admission, query);
      if (verified && !displaySame(admission.result, turn)) {
        if (mounted.current && owns()) { clear(); scope.current.onAdmissionChanged?.(); }
        throw Error('AI_REVISION_CONFLICT');
      }
      check();
      if (!verified) throw Error('AI_RESOURCE_UNAVAILABLE');
      const task = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(snapshot.taskId, signal), snapshot.taskId); check();
      if (taskCenterSnapshotKey(task) !== taskBasis) throw Error('AI_REVISION_CONFLICT');
    };
    try {
      await verify(); checkingTask = false;
      const source = evidence.source;
      let result: AiCoreQuotePreviewResultDraft;
      let original: import('@rental-os/shared').AiSceneRequestReceiptDraft;
      if (source.kind === 'original_answer') {
        const reference = { taskId: snapshot.taskId, requestId: source.requestId, expectedRevision: source.expectedRevision,
          submissionKey: source.submissionKey };
        const value = await aiConversationsApi.quoteReceipt({ original: turn.original, reference }, signal); check();
        if (!validateAiSceneQuoteHttpResponse('AiSceneModelQuoteReceiptResponseDraft', value) || !('result' in value)
          || value.receipt.taskId !== snapshot.taskId || value.receipt.requestId !== source.requestId
          || value.receipt.receiptId !== source.receiptId || value.receipt.runId !== source.runId) return changed();
        original = value.original; result = value.result;
      } else {
        const value = await aiQuoteSelectionsApi.originalQuoteReceipt(turn.original, signal); check();
        if (!validateAiSceneQuoteHttpResponse('AiOriginalQuoteReceiptResponseDraft', value)) return changed();
        original = value.original; result = value.result;
      }
      if (!validateAiSceneRequestReceiptDraft(original, turn.original, turn) || original.state === 'revoked'
        || original.revision !== evidence.inputRevision || original.contentHash !== evidence.inputHash
        || result.scope.tenantId !== auth.tenant?.tenantId || result.scope.workspaceId !== auth.currentWorkspaceId
        || !result.quote || result.quotePersistence !== 'saved' || !['quoted', 'expired'].includes(result.status)
        || result.quote.id !== evidence.resource.resourceId) return changed();
      const receiptHash = await commandHash({ original: { inputRef: original.inputRef, inputRevision: original.revision,
        inputHash: original.contentHash }, source, scope: result.scope, quote: result.quote, quotePersistence: result.quotePersistence });
      check(); if (receiptHash !== evidence.receiptHash) return changed();
      await verify(); check();
      setView({ owner, result: { quote: structuredClone(result.quote), expired: result.status === 'expired' }, busy: false, error: false });
    } catch (error) {
      // A quote read can have narrower access than its Task. Withdraw that
      // proof locally; an original Admission/Task refusal withdraws the turn.
      if (checkingTask && mounted.current && owns() && conversationReadAccessDenied(error, active())) {
        clear(); scope.current.onAccessDenied();
      } else if (active()) {
        setView({ ...emptyView(owner), error: true });
        if (receiptChanged || !checkingTask && conversationReceiptUnavailable(error)) scope.current.onReceiptUnavailable(evidence);
      }
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  if (!allowed) return null;
  const shown = view.owner === owner ? view : emptyView(owner);
  return <section aria-label={label('原保存报价', 'Original saved quote')} aria-busy={shown.busy} style={{ overflowWrap: 'anywhere' }}>
    <ActionButton variant="secondary" disabled={shown.busy} onAction={read}
      label={shown.result ? label('重读原保存报价', 'Read the original quote again') : label('查看原保存报价', 'View the original saved quote')} />
    {shown.busy && <p role="status">{label('正在核对原报价…', 'Checking the original quote…')}</p>}
    {shown.error && <Alert type="warning" title={label('原报价暂不可读取，请重新核对。', 'The original quote is unavailable. Read it again to verify access.')} />}
    {shown.result && <>
      {shown.result.expired && <p role="status">{label('原报价已过期，以下保留当时保存的内容。', 'The original quote has expired. Its saved contents are shown below.')}</p>}
      <OriginalQuoteSummary quote={shown.result.quote} />
    </>}
  </section>;
}
