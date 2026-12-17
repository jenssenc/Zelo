import { useRentalAssistant } from "../host";
/** Explicit conversation metadata commands. Journal identity is account/scope,
 * never a token or epoch; reopening the panel can recover the original key.
 * A created conversation is opened only after its original operation and current
 * metadata are read again. Archived/deleted conversations retain business records. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationObservationDraft, validateAiConversationOperationDraft,
  type AiConversationListResponseDraft, type AiSceneCode } from '@rental-os/shared';

import { ActionButton, Alert, ConfirmAction } from "@rental-os/platform-admin/ui";
import { ConversationLifecycleSession } from './conversation-lifecycle-session';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import type { ConversationSelection } from './conversation-navigation';

type Target = AiConversationListResponseDraft['items'][number];
export function ConversationLifecycle({ identity, enabled, capability, target, current, onCommitted, onOpenConversation }: {
  identity: string; enabled: boolean; capability: AiSceneCode | 'all'; target: Target | null;
  current: () => boolean; onCommitted: () => void;
  onOpenConversation?: (selection: ConversationSelection) => void | Promise<void>;
}) {
  const { aiConversationsApi, currentSessionEpoch, currentSessionSignal } = useRentalAssistant();

  const { t, locale } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const navigationFlight = useRef<AbortController | null>(null), mounted = useRef(false);
  const [navigationFailure, setNavigationFailure] = useState<'read' | 'changed' | null>(null);
  const scope = useRef({ identity, enabled, current, onCommitted, capability, target, onOpenConversation, epoch, signal });
  scope.current = { identity, enabled, current, onCommitted, capability, target, onOpenConversation, epoch, signal };
  const owns = () => mounted.current && scope.current.identity === identity && scope.current.epoch === epoch
    && scope.current.signal === signal && currentSessionEpoch() === epoch && currentSessionSignal() === signal && !signal.aborted;
  const active = () => owns() && scope.current.enabled && !document.hidden && scope.current.current();
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* refuse writes without durable receipt lookup */ }
    return new ConversationLifecycleSession(aiConversationsApi, active, storage, `ai-conversation-operation:${identity}`);
  }, [identity, signal, epoch]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => {
    mounted.current = true; session.activate();
    return () => { mounted.current = false; navigationFlight.current?.abort(); navigationFlight.current = null; session.dispose(); };
  }, [session]);
  useEffect(() => {
    const change = () => { navigationFlight.current?.abort(); navigationFlight.current = null; setNavigationFailure(null); session.retract(); };
    document.addEventListener('visibilitychange', change); signal.addEventListener('abort', change);
    if (!enabled) session.retract();
    return () => { change(); document.removeEventListener('visibilitychange', change); signal.removeEventListener('abort', change); };
  }, [session, enabled, capability]);
  const committed = async (operation: () => Promise<unknown>) => {
    if (!active() || navigationFlight.current) throw Error('AI_SCOPE_CHANGED');
    scope.current.onCommitted(); // Retract old history before a write or receipt read can fail.
    const value = await operation();
    if (active()) scope.current.onCommitted();
    return value;
  };
  const mutate = (action: 'archive' | 'delete') => {
    const latest = scope.current.target;
    if (!target || !latest || target.conversationId !== latest.conversationId || target.revision !== latest.revision) throw Error('AI_SCOPE_CHANGED');
    return committed(() => session.mutate(action, target.conversationId, target.revision));
  };
  const openCreated = async () => {
    const receipt = state.receipt;
    if (!active() || !scope.current.onOpenConversation || navigationFlight.current || session.snapshot().busy || session.snapshot().receipt !== receipt
      || receipt?.status !== 'observed' || receipt.operation !== 'create') throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); navigationFlight.current = controller;
    const activeSignal = AbortSignal.any([signal, controller.signal]);
    const check = () => {
      if (!active() || activeSignal.aborted || session.snapshot().receipt !== receipt || navigationFlight.current !== controller
        || scope.current.capability !== capability || !scope.current.onOpenConversation) throw Error('AI_SCOPE_CHANGED');
    };
    setNavigationFailure(null);
    try {
      const original = await aiConversationsApi.operation({ draftVersion: AI_CONVERSATION_DRAFT_VERSION,
        operationKey: receipt.operationKey }, activeSignal); check();
      if (!validateAiConversationOperationDraft(original, receipt.operationKey) || !displaySame(original, receipt)) throw Error('AI_REVISION_CONFLICT');
      const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: receipt.conversationId };
      const head = await aiConversationsApi.read(query, activeSignal); check();
      if (!validateAiConversationObservationDraft(head, query) || head.status !== 'active' || head.revision < receipt.revision
        || capability !== 'all' && head.capabilityCode !== capability) throw Error('AI_REVISION_CONFLICT');
      const after = await aiConversationsApi.operation({ draftVersion: AI_CONVERSATION_DRAFT_VERSION,
        operationKey: receipt.operationKey }, activeSignal); check();
      if (!validateAiConversationOperationDraft(after, receipt.operationKey) || !displaySame(after, receipt)) throw Error('AI_REVISION_CONFLICT');
      await scope.current.onOpenConversation!({ ...query, capabilityCode: head.capabilityCode });
    } catch (failure) {
      if (owns() && conversationReadAccessDenied(failure, false)) { session.retract(); scope.current.onCommitted(); }
      if (active() && !activeSignal.aborted && navigationFlight.current === controller) {
        const unavailable = conversationReceiptUnavailable(failure);
        if (unavailable) session.retract();
        setNavigationFailure(unavailable ? 'changed' : 'read');
      }
      throw failure;
    } finally { if (navigationFlight.current === controller) navigationFlight.current = null; }
  };
  return <section aria-label={t('对话生命周期')} aria-busy={state.busy}>
    <p>{t('新建只保存对话记录；归档或删除不取消任务，不删除审批、订单或账务。')}</p>
    <ActionButton label={t('新建当前能力对话')} disabled={!enabled || state.busy || state.locked || capability === 'all'} onAction={() => {
      if (capability === 'all' || scope.current.capability !== capability) throw Error('AI_SCOPE_CHANGED');
      return committed(() => session.create(capability));
    }} />
    {target && <>
      {target.status === 'active' && <ConfirmAction label={t('归档所选对话')} disabled={!enabled || state.busy || state.locked}
        prompt={t('归档此对话？原任务仍独立继续或等待。')} onConfirm={() => mutate('archive')} />}
      <ConfirmAction label={t('删除所选对话')} disabled={!enabled || state.busy || state.locked}
        prompt={t('删除普通对话历史展示？业务收据保留，正文按原保留政策清理，不保证立即物理删除。')} onConfirm={() => mutate('delete')} />
    </>}
    {state.locked && <ActionButton label={t('核对原对话操作')} disabled={!enabled || state.busy} onAction={() => committed(session.reconcile)} />}
    {state.feedback === 'unknown' && <Alert type="warning" title={t('原对话操作待核对，已禁止新写入；未观察到收据也不能换键重发。')} />}
    {state.feedback === 'unavailable' && <Alert type="warning" title={t('对话操作当前不可用，未视为成功。')} />}
    {state.feedback === 'conflict' && <Alert type="warning" title={t('原修订已冲突或输入被拒绝，请重新读取并审阅对话。')} />}
    {state.receipt?.status === 'observed' && <p role="status">{t('原对话操作已记录；请显式重读历史，不代表任务或业务已完成。')}
      {' '}{safeDisplayText(state.receipt.conversationId, 191)}</p>}
    {onOpenConversation && state.receipt?.status === 'observed' && state.receipt.operation === 'create' && <ActionButton
      label={label('打开已创建对话', 'Open the created conversation')} disabled={!enabled || state.busy}
      pendingLabel={label('正在核对原对话…', 'Checking the original conversation…')} onAction={openCreated} />}
    {navigationFailure && <Alert type="warning" title={navigationFailure === 'changed'
      ? label('原对话定位已变化，请重新读取历史。', 'The original conversation has changed. Reload its history.')
      : label('原对话暂未读到，可再次核对原创建记录。', 'The conversation could not be read. Check the original creation record again.')} />}
  </section>;
}
