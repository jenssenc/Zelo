/** Reopen one original receipt by Task/Run/Step without enumerating recent
 * locators. The original business port owns all object and receipt access. */
import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiTaskBusinessObservationDraft } from '@rental-os/shared';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useRentalAssistantContext } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { OriginalOrderReceiptLink } from '../assistant/ai-native/OriginalOrderReceiptLink';
import { OriginalSettingsReceiptLink } from '../assistant/ai-native/OriginalSettingsReceiptLink';
import { originalBusinessObservation, taskHumanStepQuery } from '../assistant/ai-native/TaskHumanApproval';
import { matchesOriginalTaskBusinessReceipt, originalTaskBusinessReceiptReference, type OriginalTaskReceiptReference } from './original-task-detail-location';

export function OriginalTaskExactReceipt({ taskId, identity, reference, selectionSignal, current, onAccessDenied,
  onClear, receiptReturnState }: {
  taskId: string; identity: string; reference: OriginalTaskReceiptReference | null; selectionSignal: AbortSignal;
  current(): boolean; onAccessDenied(): void; onClear(): void;
  receiptReturnState(reference: OriginalTaskReceiptReference): Record<string, unknown> | undefined;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), { t, locale } = useAiManagementLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const client = useQueryClient(), reader = useId();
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
    if (selectionSignal.aborted) return false;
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
      // A legacy Run/Step-only URL can resolve a receipt. Once displayed,
      // opening the GUI must stay pinned to that committed object and version.
      if (value?.status !== 'committed' || fresh.status !== 'committed'
        || !matchesOriginalTaskBusinessReceipt(originalTaskBusinessReceiptReference(value), fresh)
        || (value.kind === 'order' ? fresh.kind !== 'order' || fresh.order.quoteId !== value.order.quoteId
          : fresh.kind !== 'settings' || !displaySame(fresh.receipt, value.receipt))) throw Error('AI_REVISION_CONFLICT');
      return fresh;
    } catch (error) { if (!signal.aborted) withdraw(error); throw error; }
  };
  const label = text('指定原业务收据', 'Selected original business receipt');
  const returnTo = reference && value?.kind === 'order' && value.status === 'committed'
    ? { taskId, presentation: (orderId: string) => receiptCurrent() && value.order.id === orderId
      ? receiptReturnState(originalTaskBusinessReceiptReference(value)) : undefined }
    : undefined;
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
            ? text('无法核对同一份原收据。', 'The same original receipt could not be verified.')
            : text('无法核对所选原收据。', 'The selected original receipt could not be verified.')} /> : null}
    {value && <>
      <dl><dt>{text('原运行', 'Original run')}</dt><dd>{value.runId}</dd>
        <dt>{text('原步骤', 'Original step')}</dt><dd>{value.stepId}</dd>
        <dt>{text('核对时间', 'Checked at')}</dt><dd>{formatTimestamp(value.observedAt).value}</dd></dl>
      {value.status === 'committed' && (value.kind === 'order' ? <>
        <p>{t('原Core订单已确认提交')}: {safeDisplayText(value.order.id, 191)}</p>
        <p>{t('订单收据不代表付款或履约已完成。')}</p>
        <OriginalOrderReceiptLink key={JSON.stringify([value.runId, value.stepId, value.order.id, value.order.quoteId, value.observedAt])}
          taskId={taskId} orderId={value.order.id} identity={identity}
          current={receiptCurrent} returnTo={returnTo} readOriginal={async signal => {
            const fresh = await checkOriginal(signal);
            return fresh.kind === 'order' ? fresh.order.id : null;
          }} />
      </> : <>
        <p>{t('原设置修改已确认提交')}: {t('结果修订')} {value.receipt.resultRevision}</p>
        <OriginalSettingsReceiptLink key={JSON.stringify([value.runId, value.stepId, value.receipt.resultRevision, value.observedAt])}
          taskId={taskId} receipt={value.receipt} identity={identity}
          returnPresentation={receipt => reference && receiptCurrent() && displaySame(receipt, value.receipt)
            ? receiptReturnState({ runId: reference.runId, stepId: reference.stepId, resultRevision: receipt.resultRevision }) : undefined}
          current={receiptCurrent} readOriginal={async signal => {
            const fresh = await checkOriginal(signal);
            return fresh.kind === 'settings' ? fresh.receipt : null;
          }} />
      </>)}
      {value.status === 'unknown' && <p role="status">{t('原业务结果待核对，不能自动重试。')}</p>}
      {value.status === 'not_observed' && <p role="status">{t('尚未观察到原业务收据，不证明未提交。')}</p>}
    </>}
  </section>;
}
