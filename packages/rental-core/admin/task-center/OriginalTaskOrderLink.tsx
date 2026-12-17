/** Open the order of a verified explanation Task through its existing read
 * authority. The destination keeps its own business access and actions. */
import { useLayoutEffect, useRef, useState } from 'react';
import { generatePath } from 'react-router-dom';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../assistant/agent-task-source';
import { useNavigate, useRentalAssistant } from '../assistant/host';

export function OriginalTaskOrderLink({ taskId, sceneVersion, selectionSignal, current, returnState }: {
  taskId: string; sceneVersion: string; selectionSignal: AbortSignal; current(): boolean; returnState?: object;
}) {
  const { APP_ROUTES, aiTaskOrderHandoffApi, canAccessRoute, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation(), { locale } = useAiManagementLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const [failed, setFailed] = useState<'order' | 'return'>(), flight = useRef<AbortController | null>(null);
  const route = APP_ROUTES.orderDetail;
  useLayoutEffect(() => () => { const old = flight.current; flight.current = null; old?.abort(); }, []);
  if (selectionSignal.aborted || !canAccessRoute(route)) return null;
  const open = async () => {
    if (flight.current || selectionSignal.aborted || !current() || !canAccessRoute(route)) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([controller.signal, selectionSignal, currentSessionSignal()]);
    const live = () => flight.current === controller && !signal.aborted && current() && canAccessRoute(route);
    const check = () => { if (!live()) throw Error('AI_SCOPE_CHANGED'); };
    setFailed(undefined);
    let returnUnavailable = false;
    try {
      check();
      const record = await aiTaskOrderHandoffApi.read({ taskId }, signal);
      check();
      const auth = useAuthStore.getState(), orderId = record.next.manual.orderId;
      if (record.taskId !== taskId || record.origin.sceneVersion !== sceneVersion
        || record.scope.tenantId !== auth.tenant?.tenantId || record.scope.workspaceId !== auth.currentWorkspaceId
        || orderId !== record.order.id || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(orderId)) throw Error('AI_SCOPE_CHANGED');
      const origin = taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId });
      check();
      if (!origin) { returnUnavailable = true; throw Error('AI_RESOURCE_UNAVAILABLE'); }
      await navigate(generatePath(route.path, { id: encodeURIComponent(orderId) }), { state: { ...returnState, ...origin } });
    } catch (error) {
      if (live()) setFailed(returnUnavailable ? 'return' : 'order');
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  return <section aria-label={text('关联原订单', 'Linked original order')}>
    <ActionButton intent="review" label={text('打开原订单', 'Open original order')} onAction={open} />
    {failed && current() && <Alert type="warning" title={failed === 'return'
      ? text('暂时无法保留返回原任务的入口，请重试。', 'The return to the original task could not be established. Try again.')
      : text('暂时无法核对或打开原订单，请重试。', 'The original order could not be verified or opened. Try again.')} />}
  </section>;
}
