import { useRentalAssistant } from "../host";
/** Typed order/setup/quote request admission and a separate unsent local draft.
 * Editing never prepares or sends; the original journal keeps only keys/hashes.
 * Unsent inputs survive hiding within the original session and turn. Source
 * withdrawal clears their memory; restoring text never restores send authority.
 * Copilot's current order remains a locator for original Guard checks. */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, AI_QUOTE_GOAL_LIMITS, validateAiConversationObservationDraft,
  type AiConversationObservationDraft, type AiConversationTurnObservationDraft, type AiSceneCode, type AiSceneQuoteCandidate } from '@rental-os/shared';


import { ActionButton, Alert, Button, ConfirmAction, Input, Select } from "@rental-os/platform-admin/ui";
import { ConversationAdmissionSession, withdrawConversationUnsentAdmission,
  type ConversationAdmissionUnsent } from './conversation-admission-session';
import { ConversationClosure } from './ConversationClosure';
import { ConversationTaskCreation } from './ConversationTaskCreation';
import { QuoteCandidateFields } from './QuoteCandidateFields';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { conversationReadAccessDenied } from './conversation-read-errors';

type Question = 'status' | 'fees' | 'payments' | 'next_steps';
type InputDraft = { orderId: string; question: Question; sections: string[];
  quoteMode: 'goal' | 'conditions'; quoteGoalText: string; quoteCandidate: AiSceneQuoteCandidate };
type LocalDraft = { owner: string; revision: number; value: InputDraft };
type DraftBasis = { key: string; turn: AiConversationTurnObservationDraft | null };
type DraftMemory = { scope: string; conversation: string; draft: LocalDraft; basis: DraftBasis; conflicts?: string[];
  reviewed?: { revision: number; reference: NonNullable<ReturnType<ConversationAdmissionSession['draftReference']>>;
    unsent?: ConversationAdmissionUnsent } };
const admissionDrafts = new WeakMap<AbortSignal, Map<string, DraftMemory>>();
const draftWithdrawals = new WeakMap<AbortSignal, Map<string, Set<() => void>>>();
const deniedConversations = new WeakMap<AbortSignal, Set<string>>();
const unloadWarnings = new WeakMap<AbortSignal, (event: BeforeUnloadEvent) => void>();
const conversationDraftKey = (identity: string, conversationId: string, capabilityCode?: AiSceneCode) =>
  JSON.stringify([identity, conversationId, capabilityCode]);
/** Clear only this original conversation's presentation memory, including
 * unmounted editors. This notification grants no reading or sending authority. */
export function withdrawConversationAdmissionDrafts(signal: AbortSignal, identity: string, conversationId: string, capabilityCode?: AiSceneCode) {
  const key = conversationDraftKey(identity, conversationId, capabilityCode), memory = admissionDrafts.get(signal);
  memory?.forEach((saved, entry) => { if (saved.conversation === key) {
    withdrawConversationUnsentAdmission(saved.reviewed?.unsent); memory.delete(entry);
  } });
  const denied = deniedConversations.get(signal) ?? new Set<string>();
  denied.add(key); deniedConversations.set(signal, denied);
  draftWithdrawals.get(signal)?.get(key)?.forEach(listener => listener());
}
export function conversationAdmissionDraftDenied(signal: AbortSignal, identity: string, conversationId: string, capabilityCode?: AiSceneCode): boolean {
  return deniedConversations.get(signal)?.has(conversationDraftKey(identity, conversationId, capabilityCode)) ?? false;
}
/** Only a successful original detail read may clear the presentation refusal. */
export function acknowledgeConversationDraftRead(signal: AbortSignal, identity: string, conversationId: string,
  capabilityCode: AiSceneCode, observation: AiConversationObservationDraft) {
  if (signal.aborted || !validateAiConversationObservationDraft(observation, { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId })
    || observation.capabilityCode !== capabilityCode) throw Error('AI_SCOPE_CHANGED');
  deniedConversations.get(signal)?.delete(conversationDraftKey(identity, conversationId, capabilityCode));
}
export function subscribeConversationDraftWithdrawal(signal: AbortSignal, identity: string, conversationId: string,
  capabilityCode: AiSceneCode | undefined, listener: () => void): () => void {
  const scopes = draftWithdrawals.get(signal) ?? new Map<string, Set<() => void>>();
  draftWithdrawals.set(signal, scopes);
  const key = conversationDraftKey(identity, conversationId, capabilityCode);
  const listeners = scopes.get(key) ?? new Set<() => void>();
  scopes.set(key, listeners);
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) scopes.delete(key); };
}
const clearSessionDrafts = (event: Event) => {
  if (!(event.target instanceof AbortSignal)) return;
  const signal = event.target, warning = unloadWarnings.get(signal);
  if (warning) window.removeEventListener('beforeunload', warning);
  admissionDrafts.get(signal)?.forEach(saved => withdrawConversationUnsentAdmission(saved.reviewed?.unsent));
  unloadWarnings.delete(signal); admissionDrafts.delete(signal); deniedConversations.delete(signal);
};
function rememberDraft(signal: AbortSignal, scope: string, conversation: string, draft: LocalDraft, basis: DraftBasis) {
  if (signal.aborted) return;
  let memory = admissionDrafts.get(signal);
  if (!memory) {
    memory = new Map(); admissionDrafts.set(signal, memory);
    signal.addEventListener('abort', clearSessionDrafts, { once: true });
    const warning = (event: BeforeUnloadEvent) => {
      if (signal.aborted || ![...(admissionDrafts.get(signal)?.values() ?? [])].some(saved => hasInput(saved.draft))) return;
      event.preventDefault(); event.returnValue = '';
    };
    unloadWarnings.set(signal, warning); window.addEventListener('beforeunload', warning);
  }
  memory.set(draft.owner, { ...memory.get(draft.owner), scope, conversation, draft: structuredClone(draft), basis: structuredClone(basis) });
}
function forgetDrafts(signal: AbortSignal, scope: string) {
  const memory = admissionDrafts.get(signal);
  memory?.forEach((saved, key) => { if (saved.scope === scope) {
    withdrawConversationUnsentAdmission(saved.reviewed?.unsent); memory.delete(key);
  } });
}
function turnDraftKey(turn: AiConversationTurnObservationDraft): string {
  return JSON.stringify([turn.capabilityVersion, turn.admissionKey, turn.turnId, turn.original, turn.requestHash, turn.task]);
}
const emptyDraft = (owner: string, revision = 0): LocalDraft => ({ owner, revision, value: {
  orderId: '', question: 'status', sections: [], quoteMode: 'conditions', quoteGoalText: '',
  quoteCandidate: { customerType: 'personal', items: [{ quantity: 1 }] }
} });
const hasInput = (draft: LocalDraft) => !displaySame(draft.value, emptyDraft(draft.owner).value);
function bindDraft(signal: AbortSignal, scope: string, sourceKey: string, targetKey: string, basis: DraftBasis) {
  const memory = admissionDrafts.get(signal), source = memory?.get(sourceKey);
  if (!source || source.scope !== scope || sourceKey === targetKey) return;
  const target = memory!.get(targetKey);
  if (target) {
    target.conflicts = [...new Set([...(target.conflicts ?? []), sourceKey])];
  } else {
    memory!.set(targetKey, { scope, conversation: source.conversation, basis: structuredClone(basis), draft: { ...source.draft, owner: targetKey },
      ...(source.conflicts?.length ? { conflicts: [...source.conflicts] } : {}) });
    memory!.delete(sourceKey);
  }
}
const localEnglish: Record<string, string> = {
  '未发送草稿': 'Unsent draft',
  '当前输入在本次会话内保留；核对并完成原轮次后，再明确发送。': 'This input is retained in the current session. Check and complete the current turn before explicitly sending it.',
  '清空未发送输入': 'Clear unsent input',
  '清空这份未发送输入？原受理与操作定位继续保留。': 'Clear this unsent input? Original admission and operation references are retained.',
  '原定位已有另一份输入，当前输入仍保留在原位置。': 'The original destination has another draft. This input remains at its original location.',
  '清空当前输入后可恢复保留的另一份输入。': 'Clear the current input to restore the other retained draft.',
  '恢复保留输入': 'Restore retained input',
  '已核对的原发送内容': 'Reviewed original request',
  '重新核对保留的请求': 'Review retained request',
  '这份请求尚未发出。重新读取原会话并核对同一修订后，可再次审阅原发送内容。': 'This request has not been sent. Read the original conversation and verify the same revision to review the retained request.',
  '已核对的请求仅在本次登录内存中保留。离开后须重新核对；刷新浏览器后沿原键读取。': 'The reviewed request is retained only in this sign-in session memory. Review it again after returning. After a browser reload, read the original key.',
  '报价输入方式': 'Quote input',
  '描述租赁目标': 'Describe rental goal',
  '填写结构化条件': 'Enter rental conditions',
  '租赁目标': 'Rental goal',
  '例如：周五晚上租两套摄影设备，客户和取还地点待确认。': 'For example: rent two camera kits on Friday evening; the customer and pickup/return locations need confirmation.',
  '目标受理后还需核对客户、商品、数量和时间；不会自动选择或批准建单。': 'After admission, the customer, products, quantities and times still need review. No choices or order approval are made automatically.',
  '核对租赁目标': 'Review rental goal',
  '已核对的租赁目标': 'Reviewed rental goal',
  '将这份租赁目标交原场景受理？不会创建报价、订单或支付。': 'Submit this rental goal to the original scene? This does not create a quote, order or payment.',
  '原请求因模型选择失效被拒绝。请返回 Agent 刷新模型列表后重新选择，草稿仍保留。': 'The admission was rejected because its model selection changed. Return to Agent, refresh and choose explicitly; the draft is retained.',
  '取消未发送请求': 'Cancel unsent request',
  '取消这份尚未发送的请求？人工输入仍保留，重新核对当前会话后可再次审阅。': 'Cancel this undispatched request? Your input is retained and can be reviewed after checking the current conversation.',
  '清空这份未发送输入？已发出的原操作仍按原键核对。': 'Clear this unsent input? Dispatched operations retain their original recovery keys.'
};
export const ConversationOrderContext = createContext<{ orderId: string; current(): boolean } | null>(null);
// Existing tenantReadiness section keys, not checks, routes or write authority.
// The original service must still accept each selected key under current access.
const openingSections = [
  ['workspace_profile', '空间资料'], ['accounts_roles', '账号与角色'], ['fulfillment_network', '履约网络'],
  ['business_rule', '营业规则'], ['business_calendar', '营业日历'], ['item_groups', '商品组'],
  ['pricing_groups_rates', '计价组与费率'], ['price_version', '价格版本'], ['membership_base', '会员基础'],
] as const;
export function ConversationAdmission({ conversationId, identity, capabilityCode, observation, current, onChanged, draftAccessDenied = false }: {
  conversationId: string; identity: string; capabilityCode?: AiSceneCode; observation: AiConversationObservationDraft | null;
  current: () => boolean; onChanged: () => void; draftAccessDenied?: boolean;
}) {
  const { aiConversationsApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  const locale = useAiManagementLocale();
  const t = (text: string) => locale.locale === 'en-US' && localEnglish[text] ? localEnglish[text] : locale.t(text);
  const source = useContext(ConversationOrderContext);
  const sourceOrderId = source?.orderId;
  const capability = capabilityCode ?? observation?.capabilityCode;
  const draftConversation = conversationDraftKey(identity, conversationId, capability);
  const epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const auth = useAuthStore();
  const actorKey = (state: typeof auth) => JSON.stringify([state.tenant?.tenantId, state.currentWorkspaceId, state.user,
    Boolean(state.token), state.sessionVerified, currentSessionEpoch()]);
  const actor = actorKey(auth), owner = JSON.stringify([identity, conversationId, capability, sourceOrderId, actor]);
  const lastBasis = useRef<(DraftBasis & { owner: string }) | null>(null);
  const verified = observation && validateAiConversationObservationDraft(observation, { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId })
    && observation.status === 'active' && observation.capabilityCode === capability ? observation : null;
  const basis = verified ? { owner, key: verified.currentTurn ? turnDraftKey(verified.currentTurn) : JSON.stringify(['empty', verified.revision]),
    turn: verified.currentTurn } : lastBasis.current?.owner === owner ? lastBasis.current : { owner, key: 'unlocated', turn: null };
  const draftOwner = JSON.stringify([owner, basis.key]);
  const [draft, setDraft] = useState(() => structuredClone(admissionDrafts.get(signal)?.get(draftOwner)?.draft ?? emptyDraft(draftOwner)));
  const [draftConflict, setDraftConflict] = useState<{ target: string; source: string } | null>(null);
  const denied = useRef<{ owner: string; observation: AiConversationObservationDraft | null } | null>(null);
  const localDraft = useRef(draft), mounted = useRef(false), lifecycle = useRef(0), previousOwner = useRef(draftOwner);
  const clearConfirmation = useRef<LocalDraft | null>(null);
  const discardConfirmation = useRef<ConversationAdmissionUnsent | null>(null);
  if (previousOwner.current !== draftOwner) { previousOwner.current = draftOwner; lifecycle.current++; clearConfirmation.current = null; }
  const generation = lifecycle.current;
  const scope = useRef({ owner, conversationId, identity, capability, observation, current, onChanged, source, draftOwner, draftAccessDenied });
  scope.current = { owner, conversationId, identity, capability, observation, current, onChanged, source, draftOwner, draftAccessDenied };
  const active = () => mounted.current && currentSessionEpoch() === epoch && !signal.aborted
    && currentSessionSignal() === signal && actorKey(useAuthStore.getState()) === actor && !scope.current.draftAccessDenied
    && denied.current?.owner !== owner
    && !conversationAdmissionDraftDenied(signal, identity, conversationId, capability)
    && scope.current.identity === identity && scope.current.conversationId === conversationId
    && scope.current.capability === capability && scope.current.source?.orderId === sourceOrderId
    && (!scope.current.source || scope.current.source.current()) && !document.hidden && scope.current.current();
  const clearDraft = () => {
    if (localDraft.current.owner !== draftOwner) return;
    const next = emptyDraft(draftOwner, localDraft.current.revision + 1); localDraft.current = next;
    const saved = admissionDrafts.get(signal)?.get(draftOwner);
    withdrawConversationUnsentAdmission(saved?.reviewed?.unsent);
    if (saved?.conflicts?.length) {
      rememberDraft(signal, owner, draftConversation, next, basis); delete admissionDrafts.get(signal)?.get(draftOwner)?.reviewed;
    }
    else admissionDrafts.get(signal)?.delete(draftOwner);
    setDraft(next);
  };
  useLayoutEffect(() => {
    const previous = lastBasis.current, currentDraft = localDraft.current;
    const memory = admissionDrafts.get(signal);
    const canBind = previous?.owner === owner && previous.key === 'unlocated' && verified?.currentTurn === null;
    if (canBind) bindDraft(signal, owner, currentDraft.owner, draftOwner, basis);
    // Creation can finish while the GUI is closed. Locate its saved input by
    // the original turn fields, without decoding an opaque partition key.
    if (basis.turn?.task) for (const [key, saved] of memory ?? []) {
      const prior = saved.basis.turn;
      if (saved.scope === owner && prior && !prior.task && displaySame({ ...prior, task: basis.turn.task }, basis.turn))
        bindDraft(signal, owner, key, draftOwner, basis);
    }
    if (currentDraft.owner !== draftOwner) {
      const next = memory?.get(draftOwner)?.draft ?? emptyDraft(draftOwner);
      localDraft.current = structuredClone(next); setDraft(localDraft.current);
    }
    const conflictSource = memory?.get(draftOwner)?.conflicts?.[0];
    setDraftConflict(conflictSource ? { target: draftOwner, source: conflictSource } : null);
    lastBasis.current = basis;
  }, [owner, signal, draftOwner, verified]);
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* no durable key means no send */ }
    return new ConversationAdmissionSession(conversationId, aiConversationsApi, active, storage,
    `ai-conversation-admission:${identity}:${conversationId}`);
  }, [conversationId, identity, capability, sourceOrderId, epoch, signal, actor]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useLayoutEffect(() => {
    if (!verified) return;
    for (const saved of admissionDrafts.get(signal)?.values() ?? []) {
      if (saved.scope === owner && saved.reviewed?.unsent
        && (verified.currentTurn !== null || verified.revision !== saved.reviewed.reference.expectedRevision)) session.retract();
    }
  }, [owner, signal, verified, session]);
  useEffect(() => {
    mounted.current = true; session.activate(); session.retract();
    const clear = () => { lifecycle.current++; clearConfirmation.current = null; session.retract(); };
    const revoke = () => {
      forgetDrafts(signal, owner); session.retract();
      if (scope.current.owner === owner) {
        lifecycle.current++; clearConfirmation.current = null;
        localDraft.current = emptyDraft(scope.current.draftOwner, localDraft.current.revision + 1);
        setDraft(localDraft.current); setDraftConflict(null);
      }
    };
    const unsubscribe = useAuthStore.subscribe(() => { if (actorKey(useAuthStore.getState()) !== actor) revoke(); });
    const unsubscribeWithdrawal = subscribeConversationDraftWithdrawal(signal, identity, conversationId, capability, () => {
      if (scope.current.owner === owner) denied.current = { owner, observation: scope.current.observation };
      revoke();
    });
    document.addEventListener('visibilitychange', clear);
    signal.addEventListener('abort', revoke, { once: true });
    return () => { mounted.current = false; lifecycle.current++; clearConfirmation.current = null; session.dispose();
      unsubscribe(); unsubscribeWithdrawal(); document.removeEventListener('visibilitychange', clear); signal.removeEventListener('abort', revoke); };
  }, [session]);
  useLayoutEffect(() => {
    if (verified && !draftAccessDenied && denied.current?.owner === owner && denied.current.observation !== observation) {
      denied.current = null; session.retract();
    }
  }, [owner, observation, draftAccessDenied, session]);
  useEffect(() => {
    if (draftAccessDenied || observation?.status === 'archived' || verified?.currentTurn?.material === 'erased') {
      forgetDrafts(signal, owner); clearDraft(); setDraftConflict(null); lifecycle.current++; session.retract();
    }
  }, [draftAccessDenied, observation?.status, verified?.currentTurn?.material, owner, session]);
  const check = () => {
    if (!active() || lifecycle.current !== generation) throw Error('AI_SCOPE_CHANGED');
  };
  const showDraft = (nextBasis: DraftBasis) => {
    const target = JSON.stringify([owner, nextBasis.key]), saved = admissionDrafts.get(signal)?.get(target);
    localDraft.current = structuredClone(saved?.draft ?? emptyDraft(target));
    lastBasis.current = { owner, ...nextBasis };
    setDraft(localDraft.current);
    setDraftConflict(saved?.conflicts?.[0] ? { target, source: saved.conflicts[0] } : null);
  };
  const continueAfterRotation = ({ turn, head }: Awaited<ReturnType<ConversationAdmissionSession['rotate']>>) => {
    check();
    const nextBasis = { key: JSON.stringify(['empty', head.revision]), turn: null };
    if (turn.material === 'retained')
      bindDraft(signal, owner, JSON.stringify([owner, turnDraftKey(turn)]), JSON.stringify([owner, nextBasis.key]), nextBasis);
    else forgetDrafts(signal, owner);
    showDraft(nextBasis);
  };
  const run = async (send: boolean | 'rotation') => {
    check(); if (send === true && !editable()) throw Error('AI_SCOPE_CHANGED');
    scope.current.onChanged();
    try {
      if (send === 'rotation') {
        const rotated = await session.resumeRotation(aiConversationsApi, () => {
          try { return window.sessionStorage.getItem(`ai-conversation-closure:${identity}:${conversationId}`) === null; } catch { return false; }
        });
        continueAfterRotation(rotated); scope.current.onChanged(); return;
      }
      const value = await (send ? session.send() : session.reconcile());
      check();
      const admitted = session.snapshot().observation;
      if (admitted?.result && session.matchesReceipt(admitted)) {
        const target = JSON.stringify([owner, turnDraftKey(admitted.result)]), memory = admissionDrafts.get(signal);
        const reference = session.draftReference();
        const sources = [...(memory?.values() ?? [])].filter(saved => saved.scope === owner
          && saved.reviewed && displaySame(saved.reviewed.reference, reference));
        const saved = sources.length === 1 ? sources[0] : null;
        // Only the original receipt can bind later edits to the admitted turn.
        // A distinct target draft is retained separately instead of overwritten.
        if (admitted.result.material === 'erased') forgetDrafts(signal, owner);
        else if (saved) {
          withdrawConversationUnsentAdmission(saved.reviewed?.unsent);
          if (saved.reviewed?.revision === saved.draft.revision) {
            if (saved.conflicts?.length) saved.draft = emptyDraft(saved.draft.owner, saved.draft.revision + 1);
            else memory!.delete(saved.draft.owner);
          }
          delete saved.reviewed;
          bindDraft(signal, owner, saved.draft.owner, target, { key: turnDraftKey(admitted.result), turn: admitted.result });
        }
        showDraft({ key: turnDraftKey(admitted.result), turn: admitted.result });
      }
      scope.current.onChanged(); return value;
    } catch (failure) {
      if (currentSessionSignal() === signal && !signal.aborted && actorKey(useAuthStore.getState()) === actor
        && conversationReadAccessDenied(failure, false)) {
        withdrawConversationAdmissionDrafts(signal, identity, conversationId, capability);
        if (mounted.current && scope.current.owner === owner) scope.current.onChanged();
      }
      throw failure;
    }
  };
  const opening = capability === 'opening_diagnosis';
  const quote = capability === 'quote_clarification';
  const editable = () => active() && !!capability && ['order_explanation', 'opening_diagnosis', 'quote_clarification'].includes(capability)
    && !(session.snapshot().locked && basis.key === 'unlocated')
    && basis.turn?.material !== 'erased'
    && (!scope.current.source || capability === 'order_explanation') && (!scope.current.observation
      || scope.current.observation.status === 'active' && scope.current.observation.conversationId === conversationId
        && scope.current.observation.capabilityCode === capability && scope.current.observation.currentTurn?.material !== 'erased');
  const canEdit = editable();
  const retainedDraft = admissionDrafts.get(signal)?.get(draftOwner);
  const retainedRequest = retainedDraft?.reviewed?.unsent && session.hasUnsent(retainedDraft.reviewed.unsent)
    ? retainedDraft : [...(admissionDrafts.get(signal)?.values() ?? [])].find(saved => saved.scope === owner
      && session.hasUnsent(saved.reviewed?.unsent));
  const retainedReview = retainedRequest?.reviewed?.unsent;
  const hasRetainedRequest = session.hasUnsent(retainedReview);
  const canClear = canEdit && !state.busy && (hasRetainedRequest || !state.prepared && (!state.locked || state.feedback === 'admitted'));
  useEffect(() => {
    if (!editable()) { lifecycle.current++; clearConfirmation.current = null; session.retract(); }
  }, [canEdit, session]);
  const canPrepare = canEdit && !state.busy && !state.locked && observation?.status === 'active'
    && observation.capabilityCode === capability && observation.currentTurn === null;
  const edit = (patch: Partial<InputDraft>) => {
    check(); if (!editable() || localDraft.current.owner !== draftOwner) throw Error('AI_SCOPE_CHANGED');
    const next = { ...localDraft.current, revision: localDraft.current.revision + 1,
      value: { ...localDraft.current.value, ...structuredClone(patch) } };
    localDraft.current = next; rememberDraft(signal, owner, draftConversation, next, basis); setDraft(next);
  };
  const prepare = async () => {
    check(); const latest = scope.current.observation;
    if (!canPrepare || !editable() || session.snapshot().busy || session.snapshot().locked || !observation || !latest
      || latest.status !== 'active' || latest.capabilityCode !== capability || latest.revision !== observation.revision
      || latest.currentTurn !== null || localDraft.current.owner !== draftOwner) throw Error('AI_SCOPE_CHANGED');
    const captured = structuredClone(localDraft.current);
    if (opening && captured.value.sections.some(section => !openingSections.some(([key]) => key === section))) throw Error('AI_INVALID_INPUT');
    await (quote ? captured.value.quoteMode === 'goal'
      ? session.prepareQuoteGoal(latest, captured.value.quoteGoalText) : session.prepareQuote(latest, captured.value.quoteCandidate)
      : opening ? session.prepareOpening(latest, captured.value.sections)
      : session.prepare(latest, sourceOrderId ?? captured.value.orderId, captured.value.question));
    check();
    if (session.snapshot().prepared && localDraft.current.owner === captured.owner) {
      const reference = session.draftReference();
      if (!reference) throw Error('AI_RESULT_UNKNOWN');
      const unsent = session.retainUnsent(signal);
      rememberDraft(signal, owner, draftConversation, localDraft.current, basis);
      admissionDrafts.get(signal)!.get(captured.owner)!.reviewed = { revision: captured.revision, reference, unsent };
    }
  };
  const reviewRetained = async () => {
    check();
    if (!editable() || !retainedReview || session.snapshot().prepared) throw Error('AI_SCOPE_CHANGED');
    const sameDraft = () => active() && lifecycle.current === generation && scope.current.draftOwner === draftOwner
      && admissionDrafts.get(signal)?.get(retainedRequest!.draft.owner)?.reviewed?.unsent === retainedReview;
    try {
      await session.reviewUnsent(retainedReview, aiConversationsApi, sameDraft);
      check();
    } catch (failure) {
      if (currentSessionSignal() === signal && !signal.aborted && actorKey(useAuthStore.getState()) === actor
        && conversationReadAccessDenied(failure, false)) withdrawConversationAdmissionDrafts(signal, identity, conversationId, capability);
      throw failure;
    }
  };
  const { orderId, question, sections, quoteMode, quoteGoalText, quoteCandidate } = draft.owner === draftOwner && canEdit ? draft.value : emptyDraft(draftOwner).value;
  if (!active()) return null;
  return <section aria-label={t(quote ? '报价条件受理' : opening ? '开业诊断原轮次受理' : '订单解读原轮次受理')} aria-busy={state.busy}>
    <p>{t(quote ? '先核对租赁条件并受理原请求；报价、建单和支付仍需各自正式确认。' : opening ? '仅保存选定分区的开业诊断原请求；受理不创建任务、不调用模型、不修改或发布配置。'
      : '仅保存订单解读原请求；受理不创建任务、不调用模型、不执行业务。')}</p>
    <div role="group" aria-label={t('未发送草稿')}>
      <p>{t('未发送草稿')}</p>
      {(state.locked || observation?.currentTurn) && <p>{t('当前输入在本次会话内保留；核对并完成原轮次后，再明确发送。')}</p>}
      {draftConflict?.target === draftOwner && <Alert type="warning" title={t('原定位已有另一份输入，当前输入仍保留在原位置。')}
        description={t('清空当前输入后可恢复保留的另一份输入。')}
        action={<Button disabled={!canClear || !displaySame(draft.value, emptyDraft(draftOwner).value)} onClick={() => {
          check();
          if (!canClear || !displaySame(localDraft.current.value, emptyDraft(draftOwner).value)) return;
          const memory = admissionDrafts.get(signal), saved = memory?.get(draftConflict.source);
          if (!saved || saved.scope !== owner) return;
          const target = memory!.get(draftOwner);
          if (!target?.conflicts?.includes(saved.draft.owner)) return;
          const next = { ...saved.draft, owner: draftOwner, revision: localDraft.current.revision + 1 };
          const remaining = [...new Set([...target.conflicts.filter(key => key !== saved.draft.owner), ...(saved.conflicts ?? [])])];
          rememberDraft(signal, owner, draftConversation, next, basis); memory!.delete(saved.draft.owner);
          const restored = memory!.get(draftOwner)!;
           withdrawConversationUnsentAdmission(restored.reviewed?.unsent);
           withdrawConversationUnsentAdmission(saved.reviewed?.unsent);
          restored.conflicts = remaining; delete restored.reviewed;
          localDraft.current = next; setDraft(next);
          setDraftConflict(remaining[0] ? { target: draftOwner, source: remaining[0] } : null);
        }}>{t('恢复保留输入')}</Button>} />}
      {quote ? <>
        <label>{t('报价输入方式')}<Select<'goal' | 'conditions'> aria-label={t('报价输入方式')} value={quoteMode} disabled={!canEdit}
          options={[{ value: 'goal', label: t('描述租赁目标') }, { value: 'conditions', label: t('填写结构化条件') }]}
          onChange={value => edit({ quoteMode: value })} /></label>
        {quoteMode === 'goal' ? <>
          <label>{t('租赁目标')}<Input.TextArea aria-label={t('租赁目标')} value={quoteGoalText} disabled={!canEdit}
            rows={4} maxLength={AI_QUOTE_GOAL_LIMITS.goalCharacters}
            placeholder={t('例如：周五晚上租两套摄影设备，客户和取还地点待确认。')}
            onChange={event => edit({ quoteGoalText: event.currentTarget.value })} /></label>
          <p>{t('目标受理后还需核对客户、商品、数量和时间；不会自动选择或批准建单。')}</p>
        </> : <QuoteCandidateFields value={quoteCandidate} onChange={value => edit({ quoteCandidate: value })} disabled={!canEdit} />}
      </> : opening ? <Select<string[]> mode="multiple" showSearch={false} aria-label={t('诊断分区')} value={sections}
        disabled={!canEdit} options={openingSections.map(([value, label]) => ({ value, label: t(label) }))}
        onChange={value => edit({ sections: value })} /> : <>
        <Input aria-label={t('订单标识')} value={sourceOrderId ?? orderId} readOnly={!!source} maxLength={191} disabled={!canEdit}
          onChange={event => edit({ orderId: event.currentTarget.value })} />
        <Select aria-label={t('订单问题')} value={question} disabled={!canEdit}
          options={(['status', 'fees', 'payments', 'next_steps'] as const).map(value => ({ value, label: t(value === 'status' ? '订单状态'
            : value === 'fees' ? '费用依据' : value === 'payments' ? '收付款记录' : '下一步指引') }))} onChange={value => edit({ question: value as Question })} />
      </>}
      <ActionButton label={t(quote ? quoteMode === 'goal' ? '核对租赁目标' : '核对租赁条件' : '保留本轮发送定位')}
        disabled={!canPrepare || opening && !sections.length || quote && quoteMode === 'goal'
          && (!quoteGoalText.trim() || quoteGoalText.length > AI_QUOTE_GOAL_LIMITS.goalCharacters)} onAction={prepare} />
      <ConfirmAction label={t('清空未发送输入')} disabled={!canClear
        || !hasInput(draft)}
        prompt={t('清空这份未发送输入？已发出的原操作仍按原键核对。')}
        onStateChange={next => { clearConfirmation.current = next === 'confirming' ? localDraft.current : null; }}
        onConfirm={async () => {
          const latest = session.snapshot();
          check(); if (!canClear || latest.busy || (latest.prepared || latest.locked && latest.feedback !== 'admitted')
            && !session.hasUnsent(retainedReview)
            || clearConfirmation.current !== localDraft.current) throw Error('AI_REVISION_CONFLICT');
          const unsent = admissionDrafts.get(signal)?.get(draftOwner)?.reviewed?.unsent;
          if (unsent && session.hasUnsent(unsent)) session.discardUnsent(unsent);
          clearDraft(); clearConfirmation.current = null;
        }} />
    </div>
    {canEdit && state.prepared && <p>{t('已核对的原发送内容')}</p>}
    {canEdit && state.reviewedInput && <p>{t('订单标识')}: {safeDisplayText(state.reviewedInput.orderId, 191)} · {t('订单问题')}: {t(state.reviewedInput.question === 'status' ? '订单状态'
      : state.reviewedInput.question === 'fees' ? '费用依据' : state.reviewedInput.question === 'payments' ? '收付款记录' : '下一步指引')}</p>}
    {canEdit && state.reviewedSections && <p>{t('诊断分区')}: {state.reviewedSections.map(section => t(openingSections.find(([key]) => key === section)?.[1]
      ?? safeDisplayText(section, 191))).join('、')}</p>}
    {canEdit && state.reviewedQuote && <QuoteCandidateFields value={state.reviewedQuote} />}
    {canEdit && state.reviewedGoal && <label>{t('已核对的租赁目标')}<Input.TextArea aria-label={t('已核对的租赁目标')}
      value={state.reviewedGoal.goalText} readOnly rows={4} maxLength={AI_QUOTE_GOAL_LIMITS.goalCharacters} /></label>}
    {canEdit && state.prepared && <ConfirmAction label={t('明确受理本轮请求')} disabled={state.busy}
      prompt={t(quote ? state.reviewedGoal ? '将这份租赁目标交原场景受理？不会创建报价、订单或支付。'
        : '发送这些租赁条件交原场景受理？不会创建报价、订单或支付。' : opening ? '将这份已定位的开业诊断请求交服务端受理？不会开始任务、模型或配置写入。'
        : '将这份已定位的订单解读请求交服务端受理？不会开始任务或模型。')} onConfirm={() => run(true)} />}
    {hasRetainedRequest && retainedReview && <ConfirmAction label={t('取消未发送请求')} disabled={state.busy}
      prompt={t('取消这份尚未发送的请求？人工输入仍保留，重新核对当前会话后可再次审阅。')}
      onStateChange={next => { discardConfirmation.current = next === 'confirming' ? retainedReview : null; }}
      onConfirm={async () => {
        check();
        if (discardConfirmation.current !== retainedReview || !session.hasUnsent(retainedReview)) throw Error('AI_SCOPE_CHANGED');
        session.discardUnsent(retainedReview); discardConfirmation.current = null;
        for (const saved of admissionDrafts.get(signal)?.values() ?? []) {
          if (saved.scope === owner && saved.reviewed?.unsent === retainedReview) delete saved.reviewed;
        }
        if (retainedRequest && retainedRequest.basis.turn === null && basis.turn === null) {
          bindDraft(signal, owner, retainedRequest.draft.owner, draftOwner, basis);
          showDraft(basis);
        }
      }} />}
    {state.rotationPending && <ActionButton label={t('核对并完成中断的轮换')} disabled={state.busy} onAction={() => run('rotation')} />}
    {state.locked && !state.prepared && (hasRetainedRequest ? <>
      <p>{t('这份请求尚未发出。重新读取原会话并核对同一修订后，可再次审阅原发送内容。')}</p>
      <ActionButton label={t('重新核对保留的请求')} disabled={!canEdit || state.busy} onAction={reviewRetained} />
    </> : <ActionButton label={t('核对原轮次受理')} disabled={state.busy} onAction={() => run(false)} />)}
    {!canPrepare && !state.locked && <p>{t(quote ? '须读取活动报价对话并先完成原轮次；不隐式排队或覆盖旧条件。' : opening ? '须显式读取活动开业对话且无当前轮次；诊断不证明配置已发布或外部连接成功。'
      : '须显式读取活动订单对话且无当前轮次；其他能力或已占用轮次不在此发送。')}</p>}
    {state.feedback === 'prepared' && <p>{t('已核对的请求仅在本次登录内存中保留。离开后须重新核对；刷新浏览器后沿原键读取。')}</p>}
    {state.feedback === 'unknown' && !hasRetainedRequest && <Alert type="warning" title={t('原轮次待核对，已禁止换键发送；没有受理观察不证明未提交。')} />}
    {state.feedback === 'rejected' && <Alert type="info" title={t('原请求因模型选择失效被拒绝。请返回 Agent 刷新模型列表后重新选择，草稿仍保留。')} />}
    {state.feedback === 'unavailable' && <Alert type="warning" title={t('原请求定位不可用，未发送；请核对输入和存储。')} />}
    <ConversationClosure identity={identity} conversationId={conversationId} observation={observation}
      current={() => active() && lifecycle.current === generation} onChanged={onChanged}
      canClose={session.canClose(observation)} beforeClose={target => { check(); session.assertClosure(target); }}
      onRotate={async (proof, acknowledge, presentationSignal) => {
        check();
        const rotated = await session.rotate(aiConversationsApi, proof.operationKey, proof, acknowledge, presentationSignal);
        continueAfterRotation(rotated);
      }} />
    {canEdit && state.observation?.result && <ConversationTaskCreation key={state.observation.result.admissionKey} identity={identity}
      conversationId={conversationId} turn={state.observation.result} current={() => active() && lifecycle.current === generation} onChanged={onChanged} />}
    {canEdit && state.observation?.result && <p role="status">{t('已观察原请求受理，不代表模型调用或业务完成。')}
      {' '}{safeDisplayText(state.observation.result.original.inputRef, 191)}</p>}
  </section>;
}
