/** Explicit reads of a saved quote proved by the original goal verification.
 * Admission, Task, original input/answer and receipt digest must still agree.
 * Explicit copy repeats that same read before copying the displayed summary. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  validateAiSceneRequestReceiptDraft, validateAiSceneQuoteHttpResponse, type AiConversationTurnObservationDraft,
  type AiTaskSnapshotDraft, type AiCoreQuotePreviewResultDraft } from '@rental-os/shared';
import { isAiTaskGoalVerification, type AiGoalCriterionEvidenceDraft,
  type AiTaskGoalVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { isTransientRefreshError } from '@rental-os/platform-admin/runtime';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { useRentalAssistant } from '../host';
import { commandHash } from './budget-settings-session';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import { OriginalQuoteSummary, originalQuoteSummaryContent } from './OriginalQuoteSummary';
import type { ConversationPlanInputReceiptReference } from './ConversationTaskPlan';

type Evidence = Extract<AiGoalCriterionEvidenceDraft, { kind: 'original_input_core_receipt' }>;
type LinkedOrderReceipt = { key: string; orderId: string; stepSequence: number; open(origin: Element): void };
export type ConversationSavedQuoteNavigation = { reference: ConversationPlanInputReceiptReference; origin: Element;
  current(): boolean; focusCurrent(): boolean };
type Props = { identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; snapshot: AiTaskSnapshotDraft;
  report: AiTaskGoalVerificationDraft; current(): boolean; onAccessDenied(): void; onAdmissionChanged?(): void;
  onReceiptUnavailable(evidence: Evidence): void; linkedOrderReceipts?(quoteId: string): LinkedOrderReceipt[];
  navigation?: ConversationSavedQuoteNavigation };
type SavedQuote = { quote: NonNullable<AiCoreQuotePreviewResultDraft['quote']>; expired: boolean };
type View = { owner: string; result: SavedQuote | null; busy: boolean; error: boolean; copyError: boolean };
const emptyView = (owner: string): View => ({ owner, result: null, busy: false, error: false, copyError: false });
const startedNavigations = new WeakSet<ConversationSavedQuoteNavigation>();

export function matchesSavedQuoteEvidence(report: AiTaskGoalVerificationDraft, reference: ConversationPlanInputReceiptReference) {
  return report.state === 'observed' && displaySame(report.plans.task, reference.task)
    && report.criteria.some(item => item.criterionId === reference.criterionId && item.state === 'verified'
      && item.evidence?.kind === 'original_input_core_receipt' && displaySame(item.evidence, reference.evidence));
}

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
  const navigation = props.navigation && matchesSavedQuoteEvidence(report, props.navigation.reference) ? props.navigation : undefined;
  return <>{evidence.map(item => <SavedQuoteReceipt key={JSON.stringify(item)} {...props} evidence={item}
    navigation={navigation && displaySame(item, navigation.reference.evidence) ? navigation : undefined} />)}</>;
}

function SavedQuoteReceipt({ identity, conversationId, turn, snapshot, evidence, current,
  onAccessDenied, onAdmissionChanged, onReceiptUnavailable, linkedOrderReceipts, navigation }: Props & { evidence: Evidence }) {
  const { aiConversationsApi, aiQuoteSelectionsApi, aiTaskCenterApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), session = currentSessionSignal();
  const { t, locale } = useAiManagementLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const actorOf = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user, epoch]);
  const actor = actorOf(auth), admissionOwner = JSON.stringify([identity, actor, conversationId, turn]);
  const taskBasis = taskCenterSnapshotKey(snapshot), owner = JSON.stringify([admissionOwner, taskBasis, evidence]);
  const scope = useRef({ owner, admissionOwner, current, onAccessDenied, onAdmissionChanged, onReceiptUnavailable, navigation });
  scope.current = { owner, admissionOwner, current, onAccessDenied, onAdmissionChanged, onReceiptUnavailable, navigation };
  const mounted = useRef(false), flight = useRef<AbortController | null>(null);
  const section = useRef<HTMLElement>(null);
  const [view, setView] = useState(() => emptyView(owner));
  const latest = useRef(view); latest.current = view;
  const publish = (value: View) => { latest.current = value; setView(value); };
  const owns = () => {
    const now = useAuthStore.getState();
    return scope.current.admissionOwner === admissionOwner && currentSessionEpoch() === epoch && currentSessionSignal() === session
      && !session.aborted && now.sessionVerified && !!now.token && !!now.user && !now.user.isSaasAdmin
      && !!now.tenant?.tenantId && !!now.currentWorkspaceId && actorOf(now) === actor;
  };
  const permitted = () => owns() && scope.current.owner === owner && !document.hidden && scope.current.current();
  const clear = () => { flight.current?.abort(); flight.current = null; publish(emptyView(owner)); };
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

  const read = async (copyFrom?: SavedQuote) => {
    if (!mounted.current || !permitted() || flight.current || !turn.task) throw Error('AI_SCOPE_CHANGED');
    if (copyFrom && (latest.current.owner !== owner || latest.current.result !== copyFrom)) throw Error('AI_SCOPE_CHANGED');
    if (copyFrom && !navigator.clipboard?.writeText) throw Error('AI_CLIPBOARD_UNAVAILABLE');
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, session]);
    flight.current = controller; publish({ ...emptyView(owner), result: copyFrom ?? null, busy: true });
    const active = () => mounted.current && flight.current === controller && !signal.aborted && permitted();
    const check = () => { if (!active()) throw Error('AI_SCOPE_CHANGED'); };
    let checkingTask = true, receiptChanged = false;
    let copiedQuote: SavedQuote | null = null;
    const changed = (): never => { receiptChanged = true; throw Error('AI_REVISION_CONFLICT'); };
    const verify = async () => {
      checkingTask = true; check();
      const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
      const admission = await aiConversationsApi.admission(query, signal);
      const verified = validateAiConversationAdmissionDraft(admission, query);
      if (verified && admission.result && !displaySame(admission.result, turn)) {
        if (mounted.current && owns()) { clear(); scope.current.onAdmissionChanged?.(); }
        throw Error('AI_REVISION_CONFLICT');
      }
      check();
      if (!verified) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!admission.result) throw Error('AI_RESULT_UNKNOWN');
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
      const verified = { quote: structuredClone(result.quote), expired: result.status === 'expired' };
      if (copyFrom) {
        if (!displaySame(verified.quote, copyFrom.quote)) return changed();
        // Expiry changes presentation, while the original saved receipt and
        // quote body remain the evidence. Include its freshly read status.
        copiedQuote = verified;
        const content = originalQuoteSummaryContent(verified.quote, t);
        const text = [verified.expired ? label('原报价已过期', 'The original quote has expired') : '',
          ...content.fields.map(([name, value]) => `${name} ${value}`),
          ...content.charges.map(line => [line.name, line.amount, line.sourceVersion].filter(Boolean).join(' · ')), content.note].filter(Boolean).join('\n');
        await navigator.clipboard.writeText(text); check();
        publish({ ...emptyView(owner), result: verified });
      } else publish({ ...emptyView(owner), result: verified });
    } catch (error) {
      // A quote read can have narrower access than its Task. Withdraw that
      // proof locally; an original Admission/Task refusal withdraws the turn.
      if (checkingTask && mounted.current && owns() && conversationReadAccessDenied(error, active())) {
        clear(); scope.current.onAccessDenied();
      } else if (active()) {
        const unavailable = receiptChanged || conversationReceiptUnavailable(error);
        if (copyFrom && (copiedQuote || !unavailable && isTransientRefreshError(error)))
          publish({ ...emptyView(owner), result: copiedQuote ?? copyFrom, copyError: true });
        else {
          publish({ ...emptyView(owner), error: true });
          if (receiptChanged || !checkingTask && unavailable) scope.current.onReceiptUnavailable(evidence);
        }
      }
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  useLayoutEffect(() => {
    if (!allowed || !navigation || startedNavigations.has(navigation)) return;
    const request = requestAnimationFrame(() => {
      if (!mounted.current || !permitted() || flight.current || scope.current.navigation !== navigation
        || !navigation.current() || startedNavigations.has(navigation)) return;
      startedNavigations.add(navigation);
      void read().then(() => {
        const region = section.current;
        if (!region?.isConnected || region.closest('[hidden], [inert]') || !mounted.current || !permitted()
          || latest.current.owner !== owner || !latest.current.result || scope.current.navigation !== navigation
          || !navigation.current() || !navigation.focusCurrent()) return;
        const doc = region.ownerDocument;
        if (doc.activeElement === navigation.origin || doc.activeElement === doc.body) {
          region.focus({ preventScroll: true }); region.scrollIntoView({ block: 'nearest' });
        }
      }).catch(() => undefined);
    });
    return () => cancelAnimationFrame(request);
  }, [allowed, navigation, owner]);
  if (!allowed) return null;
  const shown = view.owner === owner ? view : emptyView(owner);
  const relatedOrders = shown.result && !shown.busy ? linkedOrderReceipts?.(shown.result.quote.id) : undefined;
  return <section ref={section} tabIndex={navigation ? -1 : undefined} aria-label={label('原保存报价', 'Original saved quote')}
    aria-busy={shown.busy} style={{ overflowWrap: 'anywhere' }}>
    <ActionButton variant="secondary" disabled={shown.busy} onAction={() => read()}
      label={shown.result ? label('重读原保存报价', 'Read the original quote again') : label('查看原保存报价', 'View the original saved quote')} />
    {shown.busy && <p role="status">{label('正在核对原报价…', 'Checking the original quote…')}</p>}
    {shown.error && <Alert type="warning" title={label('原报价暂不可读取，请重新核对。', 'The original quote is unavailable. Read it again to verify access.')} />}
    {shown.result && <>
      {shown.result.expired && <p role="status">{label('原报价已过期，以下保留当时保存的内容。', 'The original quote has expired. Its saved contents are shown below.')}</p>}
      <OriginalQuoteSummary quote={shown.result.quote} />
      <dl>
        <dt>{label('原报价依据', 'Original quote source')}</dt>
        <dd>{evidence.source.kind === 'original_answer' ? label('原补充回答收据', 'Original clarification receipt')
          : label('原受理请求收据', 'Original admitted request receipt')}</dd>
        <dt>{label('原输入修订', 'Original input revision')}</dt><dd>{evidence.inputRevision}</dd>
        {evidence.source.kind === 'original_answer' && <>
          <dt>{label('回答对应的原运行', 'Original run for the answer')}</dt><dd>{evidence.source.runId}</dd>
        </>}
      </dl>
      <ActionButton type="button" variant="secondary" disabled={shown.busy}
        label={label('复制原保存报价', 'Copy original saved quote')}
        pendingLabel={label('正在核对并复制', 'Checking and copying')}
        successLabel={label('已复制原保存报价', 'Original saved quote copied')}
        onAction={() => read(shown.result!)} onActionError={() => {
          if (mounted.current && permitted() && latest.current.owner === owner && latest.current.result === shown.result)
            publish({ ...latest.current, copyError: true });
        }} />
      {shown.copyError && <p role="status">{label('未能复制，请重新核对原报价或检查浏览器权限。',
        'Could not copy. Check the original quote and browser permission.')}</p>}
      {relatedOrders?.map(order => <Button key={order.key} htmlType="button" size="small" variant="outlined" onClick={event => {
        if (mounted.current && permitted() && !flight.current && latest.current.result === shown.result) order.open(event.currentTarget);
      }}>{label('查看关联原订单收据', 'View linked original order receipt')} · {order.orderId} · {label('动作', 'Action')} {order.stepSequence}</Button>)}
    </>}
  </section>;
}
