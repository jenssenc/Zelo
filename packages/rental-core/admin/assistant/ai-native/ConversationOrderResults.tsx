import { useRentalAssistant } from "../host";
import { ConversationOrderHandoff } from './ConversationOrderHandoff';
/** Explicit original answer and Core fact reads. Render text inertly, keep money
 * copied from the original facts, and retract both on scope/source failure. */
import { useEffect, useRef, useState } from 'react';
import type { AiConversationTurnObservationDraft } from '@rental-os/shared';

import { ActionButton, Alert } from "@rental-os/platform-admin/ui";
import { readConversationOrderResults } from './conversation-order-results-reader';
import { VisibleObservationBoundary } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationBoundary";
import { useVisibleObservationHost } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost";
import { ModelText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/ModelText";
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";

type Results = Awaited<ReturnType<typeof readConversationOrderResults>>;
const amounts = ['rental', 'service', 'discount', 'coupon', 'deposit', 'preAuthorization', 'finalPayable'] as const;
const labels = { rental: '租金', service: '服务', discount: '折扣', coupon: '优惠券', deposit: '押金', preAuthorization: '预授权', finalPayable: '最终应付' };
export function ConversationOrderResults({ identity, conversationId, turn, current }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; current: () => boolean;
}) {
  const { aiConversationsApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  const visible = useVisibleObservationHost(), auth = useAuthStore(), epoch = currentSessionEpoch(), sessionSignal = currentSessionSignal();
  const { t } = useAiManagementLocale();
  const sessionKey = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user, value.token, value.sessionVerified]);
  const authorization = sessionKey(auth), binding = JSON.stringify([identity, conversationId, turn, authorization, epoch]);
  const [state, setState] = useState<{ binding: string; result: Results | null; busy: boolean; error: boolean }>(
    () => ({ binding, result: null, busy: false, error: false }));
  const published = useRef<Results | null>(null);
  const request = useRef<AbortController | null>(null), generation = useRef(0), mounted = useRef(false);
  const renderGeneration = generation.current, scope = useRef({ binding, current }); scope.current = { binding, current };
  const owns = () => scope.current.binding === binding && !sessionSignal.aborted && epoch === currentSessionEpoch()
    && sessionKey(useAuthStore.getState()) === authorization;
  const permitted = () => owns() && !!auth.token && auth.sessionVerified && !document.hidden && scope.current.current();
  useEffect(() => {
    const clear = () => { generation.current++; request.current?.abort(); request.current = null; published.current = null;
      setState({ binding, result: null, busy: false, error: false }); };
    clear(); mounted.current = true;
    const unsubscribe = useAuthStore.subscribe(() => { if (!owns()) clear(); });
    document.addEventListener('visibilitychange', clear); sessionSignal.addEventListener('abort', clear);
    return () => { mounted.current = false; generation.current++; request.current?.abort(); request.current = null; published.current = null;
      unsubscribe(); document.removeEventListener('visibilitychange', clear); sessionSignal.removeEventListener('abort', clear); };
  }, [binding, sessionSignal]);
  const allowed = permitted();
  useEffect(() => {
    if (allowed) return;
    generation.current++; request.current?.abort(); request.current = null; published.current = null;
    setState({ binding, result: null, busy: false, error: false });
  }, [allowed, binding]);
  const read = async () => {
    if (!mounted.current || request.current || !permitted()) throw Error('AI_SCOPE_CHANGED');
    const owner = ++generation.current, controller = new AbortController(); request.current = controller;
    published.current = null; setState({ binding, result: null, busy: true, error: false });
    const active = () => mounted.current && owner === generation.current && !controller.signal.aborted && permitted();
    try {
      const value = await readConversationOrderResults(aiConversationsApi, conversationId, turn, controller.signal, active);
      if (!active()) throw Error('AI_SCOPE_CHANGED'); published.current = value; setState({ binding, result: value, busy: false, error: false });
    } catch (failure) {
      if (active()) { if (turn.task) visible?.cancelTask(turn.task.taskId); setState({ binding, result: null, busy: false, error: true }); }
      throw failure;
    } finally { if (request.current === controller) { request.current = null;
      if (mounted.current && scope.current.binding === binding) setState(previous => ({ ...previous, busy: false })); } }
  };
  const result = state.binding === binding ? state.result : null, busy = state.binding === binding && state.busy;
  // Handoff callbacks belong to this exact read, including its empty state.
  // An old failure must not withdraw a newer independently verified result.
  const viewCurrent = () => mounted.current && !busy && permitted() && generation.current === renderGeneration && published.current === result;
  const retract = () => { if (!viewCurrent()) return;
    generation.current++; request.current?.abort(); request.current = null; published.current = null;
    setState({ binding, result: null, busy: false, error: true }); };
  const facts = result?.facts.result.status === 'available' ? result.facts.result.facts : null;
  if (!allowed) return null;
  return <section aria-label={t('原订单事实与回答')} aria-busy={busy}>
    <ActionButton label={t('读取原订单事实与回答')} disabled={busy} onAction={read} />
    {state.binding === binding && state.error && <Alert type="warning" title={t('原订单结果不可读取或已变化，旧事实和回答已撤回；不自动重试。')} />}
    <ConversationOrderHandoff identity={identity} conversationId={conversationId} turn={turn} current={permitted}
      onUnavailable={retract} onObserved={value => { if (facts && (facts.order.id !== value.order.id || facts.order.updatedAt !== value.order.version
        || facts.scope.tenantId !== value.scope.tenantId || facts.scope.workspaceId !== value.scope.workspaceId)) retract(); }} />
    {result && <>
      <p>{t('事实与回答经过独立复验，不是原子快照；模型文字不证明付款、退款或业务完成。')}</p>
      {facts ? <section aria-label={t('权威订单事实')}>
        <p>{safeDisplayText(facts.order.orderNo, 191)} · {safeDisplayText(facts.order.status, 80)}</p>
        <p>{t('查询时点')}: {safeDisplayText(facts.observedAt, 40)}</p>
        <p>{t('订单来源')}: {safeDisplayText(facts.sources[0].resourceId, 191)} · {t('来源空间')}: {safeDisplayText(facts.scope.workspaceId, 191)}</p>
        <dl>{amounts.map(key => <div key={key}><dt>{t(labels[key])}</dt><dd>{facts.order.amounts[key] === null
          ? t('未加载') : `${String(facts.order.amounts[key])} ${facts.order.currency}`}</dd></div>)}</dl>
        <p>{t('原回答关联快照未加载支付与历史依据；当前原业务事实另行核对。')}</p>
      </section> : <p>{t(result.facts.result.status === 'stale' ? '事实已变化，旧正文不显示，请回原业务页核对。'
        : result.facts.result.status === 'unknown' ? '结果待核对，不自动重试。' : '原事实步骤未提供可展示结果。')}</p>}
      {result.answer.result.status === 'available' ? <VisibleObservationBoundary kind="text"
        reference={{ taskId: turn.task!.taskId, runId: turn.task!.runId, source: { kind: 'model_result', resultId: result.answer.result.resultId } }}
        ready={result.answer.result.text.trim().length > 0 && viewCurrent()}><ModelText text={result.answer.result.text} /></VisibleObservationBoundary>
        : <p>{t(result.answer.result.status === 'stale' ? '事实已变化，旧正文不显示，请回原业务页核对。'
          : result.answer.result.status === 'unknown' ? '结果待核对，不自动重试。' : '原回答未提供可展示结果。')}</p>}
    </>}
  </section>;
}
