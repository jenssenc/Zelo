import { useRentalAssistant } from "../host";
/** Current Task provenance -> original resource Action -> fixed existing page.
 * Results are memory-only; hiding, auth changes and stale resources withdraw
 * them. Receipt consumers supply an original-order verifier and an explicit
 * return Task locator; the locator supplies no authority. Clicking navigation
 * never executes allocation, payment or profile edits. */
import { useEffect, useRef, useState } from 'react';
import { generatePath } from "react-router-dom";
import { useNavigate } from "../host";
import type { AiRegisteredEntryActionOrderSource, AiRegisteredEntryActionObservation, AiRegisteredEntryAction } from '@rental-os/shared';


import { ActionButton, Alert } from "@rental-os/platform-admin/ui";
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';


import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";

const navigationCodes = new Set<AiRegisteredEntryAction['actionCode']>([
  'OPEN_ORDER', 'OPEN_CUSTOMER', 'OPEN_PRODUCT', 'OPEN_PAYMENT', 'OPEN_DISPATCH',
]);

export type OrderTaskReturn = { taskId: string; remember?(orderId: string): void | (() => void);
  /** Optional view state for a verified order. The registered task locator takes precedence. */
  presentation?(orderId: string): Record<string, unknown> | undefined };

export function RegisteredOrderActions({ query, identity, current, verify, returnTaskId, returnTo }: {
  query: AiRegisteredEntryActionOrderSource; identity: string; current(): boolean;
  verify?(signal: AbortSignal): Promise<void>; returnTaskId?: string; returnTo?: OrderTaskReturn;
}) {
  const { APP_ROUTES, aiEntryActionsApi, canAccessRoute, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  const auth = useAuthStore(), { t } = useAiManagementLocale(), navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();
  const epoch = currentSessionEpoch(), sessionSignal = currentSessionSignal();
  const sessionKey = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.user, value.token, value.currentWorkspaceId, value.sessionVerified]);
  const authorization = sessionKey(auth), key = JSON.stringify([query, identity, authorization, epoch, returnTaskId, returnTo?.taskId]);
  const active = useRef({ key, current, verify, returnTo }); active.current = { key, current, verify, returnTo };
  const generation = useRef(0), request = useRef<AbortController | null>(null), mounted = useRef(false);
  const [state, setState] = useState<{ key: string; rows: AiRegisteredEntryActionObservation[]; loaded: boolean; error: boolean;
    sourceCurrent?: () => boolean }>(
    { key, rows: [], loaded: false, error: false });
  const [busy, setBusy] = useState(false);
  const owns = () => active.current.key === key && epoch === currentSessionEpoch() && !sessionSignal.aborted
    && sessionKey(useAuthStore.getState()) === authorization;
  const live = () => owns() && !!auth.token && auth.sessionVerified && !document.hidden && active.current.current();
  const allowed = live();
  useEffect(() => {
    const clear = () => { generation.current++; request.current?.abort(); request.current = null;
      setBusy(false); setState({ key, rows: [], loaded: false, error: false }); };
    mounted.current = true; clear();
    const unsubscribe = useAuthStore.subscribe(() => { if (!owns()) clear(); });
    document.addEventListener('visibilitychange', clear); sessionSignal.addEventListener('abort', clear);
    return () => { mounted.current = false; generation.current++; request.current?.abort(); request.current = null; unsubscribe();
      document.removeEventListener('visibilitychange', clear); sessionSignal.removeEventListener('abort', clear); };
  }, [key, sessionSignal]);
  useEffect(() => {
    if (allowed) return;
    generation.current++; request.current?.abort(); request.current = null;
    setBusy(false); setState({ key, rows: [], loaded: false, error: false });
  }, [allowed, key]);
  useEffect(() => {
    if (state.key !== key || !state.rows.length) return;
    const remaining = Math.min(...state.rows.map(row => Date.parse(row.action.expiresAt))) - Date.now();
    const clear = () => { generation.current++; request.current?.abort(); request.current = null;
      if (active.current.key === key) { setBusy(false); setState({ key, rows: [], loaded: false, error: true }); } };
    if (!(remaining > 0)) { clear(); return; }
    const timer = setTimeout(clear, remaining); return () => clearTimeout(timer);
  }, [key, state]);
  const run = async (work: (signal: AbortSignal, valid: () => boolean) => Promise<void>, originalCurrent = active.current.current) => {
    if (!mounted.current || !live() || request.current) throw Error('AI_SCOPE_CHANGED');
    const own = ++generation.current, controller = new AbortController(); request.current = controller;
    const valid = () => mounted.current && live() && originalCurrent() && generation.current === own && !controller.signal.aborted;
    setBusy(true);
    try { await work(controller.signal, valid); }
    catch (error) { if (valid()) setState({ key, rows: [], loaded: false, error: true }); throw error; }
    finally { if (request.current === controller) { request.current = null; if (mounted.current && owns()) setBusy(false); } }
  };
  const verifySource = async (signal: AbortSignal, valid: () => boolean) => {
    if (!valid()) throw Error('AI_SCOPE_CHANGED');
    await active.current.verify?.(signal);
    if (!valid()) throw Error('AI_SCOPE_CHANGED');
  };
  const destination = (action: AiRegisteredEntryAction) => {
    if (action.actionCode === 'OPEN_ORDER' || action.actionCode === 'OPEN_DISPATCH') {
      if (action.actionCode === 'OPEN_DISPATCH' && !useAuthStore.getState().hasPermission('rental-os:order:operate')) throw Error('AI_ACCESS_DENIED');
      return generatePath(APP_ROUTES.orderDetail.path, { id: encodeURIComponent(action.resource.id) });
    }
    if (action.actionCode === 'OPEN_PAYMENT' && action.associations.orderId) {
      if (!useAuthStore.getState().hasPermission('rental-os:finance:view')
        && !useAuthStore.getState().hasPermission('rental-os:finance:reconcile')) throw Error('AI_ACCESS_DENIED');
      return generatePath(APP_ROUTES.orderDetail.path, { id: encodeURIComponent(action.associations.orderId) });
    }
    if (action.actionCode === 'OPEN_CUSTOMER') {
      const route = action.resource.customerType === 'personal' ? APP_ROUTES.personalMemberDetail
        : action.resource.customerType === 'corporate' ? APP_ROUTES.corporateMemberDetail : null;
      const original = useAuthStore.getState();
      if (!route || !canAccessRoute(route, original.hasPermission, original.hasCapability, undefined,
        original.user?.isSaasAdmin === true, original.hasTenantMembershipPermission)) throw Error('AI_ACCESS_DENIED');
      return generatePath(route.path, { customerId: encodeURIComponent(action.resource.id) });
    }
    if (action.actionCode === 'OPEN_PRODUCT') {
      if (!useAuthStore.getState().hasPermission(APP_ROUTES.itemGroups.permission)) throw Error('AI_ACCESS_DENIED');
      return `${APP_ROUTES.itemGroups.path}?itemGroupId=${encodeURIComponent(action.resource.id)}`;
    }
    throw Error('AI_RESOURCE_UNAVAILABLE');
  };
  const label = (code: AiRegisteredEntryAction['actionCode']) => code === 'OPEN_CUSTOMER' ? t('查看客户')
    : code === 'OPEN_PRODUCT' ? t('查看商品') : code === 'OPEN_DISPATCH' ? t('查看配货')
      : code === 'OPEN_PAYMENT' ? t('查看支付记录') : t('查看订单');
  if (!allowed) return null;
  const sourceCurrent = state.key === key && state.sourceCurrent?.() === true;
  return <section aria-label={t('当前允许的下一步')} aria-busy={busy}>
    <ActionButton label={t('读取当前允许的下一步')} pendingLabel={t('正在核对')} disabled={busy} onAction={() => run(async (signal, valid) => {
      const sourceCurrent = active.current.current;
      setState({ key, rows: [], loaded: false, error: false });
      await verifySource(signal, valid);
      const result = await aiEntryActionsApi.fromOrder(query, signal);
      const sourceMatches = 'taskId' in query
        ? 'taskId' in result.source && result.source.taskId === query.taskId && (query.runId === undefined || result.source.runId === query.runId)
        : 'orderId' in result.source && result.source.orderId === query.orderId && result.orderId === query.orderId;
      if (!valid() || !sourceMatches
        || result.scope.tenantId !== auth.tenant?.tenantId || result.scope.workspaceId !== auth.currentWorkspaceId) throw Error('AI_SCOPE_CHANGED');
      await verifySource(signal, valid);
      setState({ key, rows: result.actions.filter(row => navigationCodes.has(row.action.actionCode)
        && row.action.riskLevel === 'R0' && !row.action.requiresConfirmation), loaded: true, error: false, sourceCurrent });
    })} />
    {state.key === key && state.error && <Alert type="warning" title={t('当前入口不可用，可继续原人工页面。')} />}
    {sourceCurrent && state.loaded && !state.rows.length && <p role="status">{t('当前没有可打开的办理入口。')}</p>}
    {sourceCurrent && state.rows.map(row => <ActionButton key={row.action.actionId}
      label={`${label(row.action.actionCode)} · ${safeDisplayText(row.label, 191)}`} pendingLabel={t('正在核对')}
      disabled={busy || Date.parse(row.action.expiresAt) <= Date.now()} onAction={() => run(async (signal, valid) => {
        const requiresReturnPresentation = Boolean(active.current.returnTo?.presentation);
        await verifySource(signal, valid);
        const result = await aiEntryActionsApi.revalidate(row.action, signal);
        if (!valid() || result.actionId !== row.action.actionId || JSON.stringify(result.resource) !== JSON.stringify(row.action.resource)
          || JSON.stringify(result.scope) !== JSON.stringify(row.action.scope) || Date.parse(row.action.expiresAt) <= Date.now()) throw Error('AI_SCOPE_CHANGED');
        await verifySource(signal, valid);
        if (Date.parse(row.action.expiresAt) <= Date.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
        const path = destination(row.action); if (!valid()) throw Error('AI_SCOPE_CHANGED');
        const taskReturn = active.current.returnTo;
        const taskId = taskReturn?.taskId ?? ('taskId' in query ? query.taskId : returnTaskId);
        const state = taskId ? taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId }) : null;
        if (!valid() || (taskReturn && !state)) throw Error('AI_RESOURCE_UNAVAILABLE');
        const orderId = 'orderId' in query ? query.orderId : undefined;
        const presentation = state && orderId ? taskReturn?.presentation?.(orderId) : undefined;
        if (!valid()) throw Error('AI_SCOPE_CHANGED');
        if ((requiresReturnPresentation || taskReturn?.presentation) && !presentation) throw Error('AI_RESOURCE_UNAVAILABLE');
        const forget = state && orderId ? taskReturn?.remember?.(orderId) : undefined;
        try {
          if (!valid()) throw Error('AI_SCOPE_CHANGED');
          await navigate(path, { state: presentation ? { ...presentation, ...state } : state });
        } catch (error) {
          if (typeof forget === 'function') forget();
          throw error;
        }
      }, state.sourceCurrent)} />)}
  </section>;
}
