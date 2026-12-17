/** Original committed settings receipt -> registered governance GUI. The
 * destination owns current settings and permissions; this only locates it. */
import { useEffect, useRef, useState } from 'react';
import type { AiApprovedSettingsOperationReceiptDraft } from '@rental-os/shared';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';
import { useNavigate, useRentalAssistant } from '../host';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';

export function OriginalSettingsReceiptLink({ receipt, taskId, identity, current, readOriginal, onAccessDenied, returnPresentation }: {
  receipt: AiApprovedSettingsOperationReceiptDraft; taskId: string; identity: string; current(): boolean;
  readOriginal(signal: AbortSignal): Promise<AiApprovedSettingsOperationReceiptDraft | null>;
  onAccessDenied?(): void;
  returnPresentation?(receipt: AiApprovedSettingsOperationReceiptDraft): Record<string, unknown> | undefined;
}) {
  const { APP_ROUTES, canAccessRoute, useAuthStore, currentSessionSignal, currentSessionEpoch } = useRentalAssistant();
  const auth = useAuthStore(), signal = currentSessionSignal(), epoch = currentSessionEpoch();
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation(), { t, locale } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const memberOf = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user]);
  const member = memberOf(auth), owner = JSON.stringify([identity, member, taskId, receipt]);
  const route = APP_ROUTES.rentalSettings;
  const live = useRef({ owner, current, readOriginal, onAccessDenied, returnPresentation });
  live.current = { owner, current, readOriginal, onAccessDenied, returnPresentation };
  const mounted = useRef(false), flight = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ owner: string; busy: boolean; error: 'retry' | 'changed' | 'return' | null; withdrawn: boolean }>(
    { owner, busy: false, error: null, withdrawn: false });
  const retracted = useRef<string | null>(null);
  const owns = () => mounted.current && live.current.owner === owner && currentSessionEpoch() === epoch
    && currentSessionSignal() === signal && !signal.aborted && memberOf(useAuthStore.getState()) === member;
  const available = () => {
    const value = useAuthStore.getState();
    return value.sessionVerified && !!value.token && !!value.tenant?.tenantId && !!value.currentWorkspaceId
      && !!value.user && !value.user.isSaasAdmin && value.hasPermission('system:integration:manage')
      && !!route && canAccessRoute(route);
  };
  const active = () => owns() && retracted.current !== owner && !document.hidden && live.current.current() && available();
  useEffect(() => {
    mounted.current = true; retracted.current = null;
    setState({ owner, busy: false, error: null, withdrawn: false });
    const withdraw = () => {
      retracted.current = owner; flight.current?.abort(); flight.current = null;
      setState({ owner, busy: false, error: null, withdrawn: true });
    };
    const hide = () => { if (document.hidden) { flight.current?.abort(); flight.current = null; }
      setState(value => value.owner === owner ? { ...value, busy: false } : value); };
    const unsubscribe = useAuthStore.subscribe(() => { if (!owns() || !available()) withdraw(); });
    signal.addEventListener('abort', withdraw); document.addEventListener('visibilitychange', hide);
    return () => { mounted.current = false; flight.current?.abort(); flight.current = null; unsubscribe();
      signal.removeEventListener('abort', withdraw); document.removeEventListener('visibilitychange', hide); };
  }, [owner, signal]);
  const open = async () => {
    if (!active() || flight.current || !route) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const requestSignal = AbortSignal.any([signal, controller.signal]), sourceCurrent = live.current.current;
    const requiresReturnPresentation = Boolean(live.current.returnPresentation);
    const reading = () => active() && !requestSignal.aborted && flight.current === controller && sourceCurrent();
    setState({ owner, busy: true, error: null, withdrawn: false });
    let readingOriginal = true, returnUnavailable = false;
    try {
      const original = await live.current.readOriginal(requestSignal);
      if (!reading()) throw Error('AI_SCOPE_CHANGED');
      if (!original || !displaySame(original, receipt)) throw Error('AI_REVISION_CONFLICT');
      readingOriginal = false;
      const state = taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId });
      if (!reading()) throw Error('AI_SCOPE_CHANGED');
      const returnPresentation = live.current.returnPresentation;
      const presentation = state ? returnPresentation?.(original) : undefined;
      if (!reading()) throw Error('AI_SCOPE_CHANGED');
      if ((requiresReturnPresentation || returnPresentation) && !presentation) {
        returnUnavailable = true;
        throw Error('AI_RESOURCE_UNAVAILABLE');
      }
      await navigate(route.path, { state: presentation ? { ...presentation, ...state } : state });
    } catch (error) {
      if (readingOriginal && owns() && conversationReadAccessDenied(error, false)) {
        retracted.current = owner;
        setState({ owner, busy: false, error: null, withdrawn: true });
        live.current.onAccessDenied?.();
      } else if (reading()) {
        const changed = readingOriginal && conversationReceiptUnavailable(error);
        if (changed) retracted.current = owner;
        setState({ owner, busy: false, error: changed ? 'changed' : returnUnavailable ? 'return' : 'retry', withdrawn: false });
      }
      throw error;
    } finally {
      if (flight.current === controller) {
        flight.current = null;
        if (owns()) setState(value => value.owner === owner ? { ...value, busy: false } : value);
      }
    }
  };
  if (signal.aborted || document.hidden || !current() || !available() || state.owner !== owner || state.withdrawn) return null;
  return <div>
    {state.error !== 'changed' && <ActionButton label={label('打开业务配置页', 'Open business settings')}
      pendingLabel={label('正在核对原收据', 'Checking the original receipt')} disabled={state.busy}
      successLabel={label('已打开业务配置页', 'Business settings opened')} onAction={open} />}
    {state.error && <Alert type="warning" title={state.error === 'changed'
      ? label('原设置收据已变化，请重读原业务结果。', 'The original settings receipt changed. Read the business result again.')
      : state.error === 'return'
        ? label('原任务返回入口暂不可用，可在此重新核对设置收据。', 'The original task return is unavailable. Check the settings receipt again here.')
        : label('原收据暂时无法核对，可重试读取。', 'The original receipt could not be checked. Try reading it again.')} />}
  </div>;
}
