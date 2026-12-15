/** Reopen one original receipt by Task/Run/Step without enumerating recent
 * locators. The original business port owns all object and receipt access. */
import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiTaskBusinessObservationDraft } from '@rental-os/shared';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { useRentalAssistantContext } from '../assistant/host';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../assistant/agent-task-source';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { OriginalOrderReceiptLink } from '../assistant/ai-native/OriginalOrderReceiptLink';
import { OriginalSettingsReceiptLink } from '../assistant/ai-native/OriginalSettingsReceiptLink';
import { originalBusinessObservation, taskHumanStepQuery } from '../assistant/ai-native/TaskHumanApproval';
import { matchesOriginalTaskBusinessReceipt, originalTaskBusinessReceiptReference, type OriginalTaskReceiptReference } from './original-task-detail-location';

export function OriginalTaskExactReceipt({ taskId, identity, reference, selectionSignal, current, onAccessDenied,
  onClear, orderReturnState }: {
  taskId: string; identity: string; reference: OriginalTaskReceiptReference | null; selectionSignal: AbortSignal;
  current(): boolean; onAccessDenied(): void; onClear(): void;
  orderReturnState(reference: OriginalTaskReceiptReference): Record<string, unknown>;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), { t, locale } = useAiManagementLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const client = useQueryClient(), reader = useId(), taskNavigation = useAgentTaskNavigation();
  const key = ['original-task-receipt', reader, identity, taskId, reference];
  const query = reference && taskHumanStepQuery(taskId, reference);
  const readOriginal = async (signal: AbortSignal, accept: () => boolean) => {
    const active = AbortSignal.any([signal, session.currentSessionSignal(), selectionSignal]);
    if (!query || active.aborted || !accept()) throw Error('AI_SCOPE_CHANGED');
    const value = await aiTaskCenterApi.business(query, active);
    if (active.aborted || !accept()) throw Error('AI_SCOPE_CHANGED');
    if (!originalBusinessObservation(value, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    if (!reference || !matchesOriginalTaskBusinessReceipt(reference, value)) throw Error('AI_REVISION_CONFLICT');
    return value;
  };
  const read = useQuery({ queryKey: key, enabled: !!query, retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false, structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      try { return await readOriginal(signal, current); }
      catch (error) {
        if (!signal.aborted && current() && conversationReadAccessDenied(error)) onAccessDenied();
        throw error;
      }
    } });
  const [withdrawn, setWithdrawn] = useState<AiTaskBusinessObservationDraft>(), rejected = useRef<AiTaskBusinessObservationDraft | undefined>(undefined);
  const value = current() && read.isSuccess && !read.isFetching && read.data !== withdrawn ? read.data : undefined;
  const receiptCurrent = () => {
    const cached = client.getQueryState(key);
    return !!value && value !== rejected.current && current() && cached?.data === value && cached.fetchStatus === 'idle' && cached.status === 'success';
  };
  const withdraw = (error?: unknown) => {
    if (!value || !receiptCurrent()) return;
    rejected.current = value; setWithdrawn(value);
    if (error !== undefined && conversationReadAccessDenied(error)) onAccessDenied();
  };
  const checkOriginal = async (signal: AbortSignal) => {
    try {
      const fresh = await readOriginal(signal, receiptCurrent);
      if (!value || !matchesOriginalTaskBusinessReceipt(originalTaskBusinessReceiptReference(value), fresh))
        throw Error('AI_REVISION_CONFLICT');
      return fresh;
    }
    catch (error) { if (!signal.aborted) withdraw(error); throw error; }
  };
  const label = text('指定原业务收据', 'Selected original business receipt');
  const returnTo = reference && value?.kind === 'order' && value.status === 'committed'
    && taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId }) ? { taskId, presentation: (orderId: string) => receiptCurrent()
    && value?.kind === 'order' && value.status === 'committed' && value.order.id === orderId
      ? orderReturnState(originalTaskBusinessReceiptReference(value)) : undefined } : undefined;
  const unavailable = read.isError || Boolean(withdrawn && read.data === withdrawn);
  return <section aria-label={label} aria-busy={!!query && read.isFetching}>
    <h3>{label}</h3>
    <div className="panel-toolbar">
      {query && <ActionButton variant="secondary" label={text('重新核对原收据', 'Check the receipt again')}
        disabled={read.isFetching} onAction={async () => {
          if (!current()) throw Error('AI_SCOPE_CHANGED');
          await read.refetch({ throwOnError: true });
        }} />}
      <Button onClick={onClear}>{text('返回收据列表', 'Return to receipt list')}</Button>
    </div>
    {!query ? <Alert type="warning" title={text('原收据定位无效。', 'The original receipt reference is invalid.')} />
      : read.isFetching ? <p role="status">{text('正在核对原收据…', 'Checking the original receipt…')}</p>
        : unavailable ? <Alert type="warning" title={conversationReadAccessDenied(read.error)
          ? text('当前无权读取所选原收据。', 'The selected original receipt is not accessible.')
          : read.error instanceof Error && read.error.message === 'AI_REVISION_CONFLICT'
            ? text('无法核对所选收据的原修订。', 'The selected receipt revision could not be verified.')
            : text('无法核对所选原收据。', 'The selected original receipt could not be verified.')} /> : null}
    {value && <>
      <dl><dt>{text('原运行', 'Original run')}</dt><dd>{value.runId}</dd>
        <dt>{text('原步骤', 'Original step')}</dt><dd>{value.stepId}</dd>
        <dt>{text('核对时间', 'Checked at')}</dt><dd>{formatTimestamp(value.observedAt).value}</dd></dl>
      {value.status === 'committed' && (value.kind === 'order' ? <>
        <p>{t('原Core订单已确认提交')}: {safeDisplayText(value.order.id, 191)}</p>
        <p>{t('订单收据不代表付款或履约已完成。')}</p>
        <OriginalOrderReceiptLink taskId={taskId} orderId={value.order.id} identity={identity}
          current={receiptCurrent} returnTo={returnTo} readOriginal={async signal => {
            const fresh = await checkOriginal(signal);
            if (fresh.kind === 'order' && fresh.status === 'committed' && fresh.order.id === value.order.id
              && fresh.order.quoteId === value.order.quoteId) return fresh.order.id;
            withdraw(); return null;
          }} />
      </> : <>
        <p>{t('原设置修改已确认提交')}: {t('结果修订')} {value.receipt.resultRevision}</p>
        <OriginalSettingsReceiptLink taskId={taskId} receipt={value.receipt} identity={identity}
          returnState={() => receiptCurrent() ? orderReturnState(originalTaskBusinessReceiptReference(value)) : undefined}
          current={receiptCurrent} readOriginal={async signal => {
            const fresh = await checkOriginal(signal);
            if (fresh.kind === 'settings' && fresh.status === 'committed'
              && JSON.stringify(fresh.receipt) === JSON.stringify(value.receipt)) return fresh.receipt;
            withdraw(); return null;
          }} />
      </>)}
      {value.status === 'unknown' && <p role="status">{t('原业务结果待核对，不能自动重试。')}</p>}
      {value.status === 'not_observed' && <p role="status">{t('尚未观察到原业务收据，不证明未提交。')}</p>}
    </>}
  </section>;
}
