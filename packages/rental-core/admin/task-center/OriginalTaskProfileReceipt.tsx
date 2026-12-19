/** Read one original member-name operation. The original personal-member
 * page keeps its own authorization, and the return opens this exact receipt. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { generatePath } from 'react-router-dom';
import { AI_TASK_PROFILE_RECEIPT, type AiTaskProfileReceiptDraft, type AiTaskProfileReceiptQueryDraft,
  type AiTaskProfileReceiptReferenceDraft } from '@rental-os/shared/ai-admin';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../assistant/agent-task-source';
import { useNavigate, useRentalAssistantContext, useRentalAssistant } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';

export function OriginalTaskProfileReceipt({ taskId, reference, selectionSignal, current, onAccessDenied, onClear, receiptReturnState }: {
  taskId: string; reference?: AiTaskProfileReceiptReferenceDraft | null; selectionSignal: AbortSignal;
  current(): boolean; onAccessDenied(): void; onClear(): void;
  receiptReturnState(reference: AiTaskProfileReceiptReferenceDraft): Record<string, unknown> | undefined;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext();
  const { APP_ROUTES, canAccessRoute } = useRentalAssistant();
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation(), { locale } = useAiManagementLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const client = useQueryClient(), reader = useId();
  const queryKey = ['rental-original-profile-receipt', reader, taskId, reference];
  const query: AiTaskProfileReceiptQueryDraft | undefined = reference === null ? undefined
    : { view: AI_TASK_PROFILE_RECEIPT.view, taskId, ...(reference && { reference }) };
  const read = useQuery({ queryKey, enabled: !!reference, retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false, structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, selectionSignal, session.currentSessionSignal()]);
      const live = () => !active.aborted && current();
      if (!query || !live()) throw Error('AI_SCOPE_CHANGED');
      try {
        const result = await aiTaskCenterApi.profileReceipt(query, active);
        if (!live()) throw Error('AI_SCOPE_CHANGED');
        return result;
      } catch (error) {
        if (live() && conversationReadAccessDenied(error)) onAccessDenied();
        throw error;
      }
    } });
  const [withdrawn, setWithdrawn] = useState<AiTaskProfileReceiptDraft>();
  const rejected = useRef<AiTaskProfileReceiptDraft | undefined>(undefined);
  const [navigationFailed, setNavigationFailed] = useState(false);
  const flight = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => { const active = flight.current; flight.current = null; active?.abort(); }, []);
  const receipt = current() && read.isSuccess && !read.isFetching && read.data !== withdrawn ? read.data : undefined;
  const receiptCurrent = (expected: AiTaskProfileReceiptDraft) => {
    const cached = client.getQueryState<AiTaskProfileReceiptDraft>(queryKey);
    return !selectionSignal.aborted && current() && rejected.current !== expected && cached?.data === expected
      && cached.status === 'success' && cached.fetchStatus === 'idle';
  };
  const route = APP_ROUTES.personalMemberDetail;
  const open = async (expected: Extract<AiTaskProfileReceiptDraft, { status: 'committed' }>) => {
    if (flight.current || !receiptCurrent(expected) || !canAccessRoute(route)) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([controller.signal, selectionSignal, session.currentSessionSignal()]);
    const live = () => flight.current === controller && !signal.aborted && receiptCurrent(expected) && canAccessRoute(route);
    const exact = { runId: expected.runId, stepId: expected.stepId, receiptId: expected.receipt.receiptId, resultRevision: expected.receipt.resultRevision };
    setNavigationFailed(false);
    let verified = false;
    try {
      const fresh = await aiTaskCenterApi.profileReceipt({ view: AI_TASK_PROFILE_RECEIPT.view, taskId, reference: exact }, signal);
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      if (fresh.status !== 'committed' || fresh.taskRevision !== expected.taskRevision
        || fresh.receipt.customerId !== expected.receipt.customerId
        || fresh.receipt.committedAt !== expected.receipt.committedAt) throw Error('AI_REVISION_CONFLICT');
      verified = true;
      const origin = taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId });
      const presentation = receiptReturnState(exact);
      if (!origin || !presentation) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      await navigate(generatePath(route.path, { customerId: encodeURIComponent(fresh.receipt.customerId) }), { state: { ...presentation, ...origin } });
    } catch (error) {
      if (live()) {
        setNavigationFailed(true);
        if (!verified) {
          rejected.current = expected; setWithdrawn(expected);
          if (conversationReadAccessDenied(error)) onAccessDenied();
        }
      }
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };

  const title = text('原会员姓名变更收据', 'Original member name change receipt');
  const fault = read.error as { code?: string; message?: string; response?: { data?: { code?: string } } } | null;
  const changed = [fault?.code, fault?.message, fault?.response?.data?.code].includes('AI_REVISION_CONFLICT');
  return <section aria-label={title} aria-busy={read.isFetching}>
    <h3>{title}</h3>
    <div className="panel-toolbar">
      {query && <ActionButton variant="secondary" label={text('核对原收据', 'Check original receipt')} disabled={read.isFetching}
        onAction={async () => {
          if (!current() || selectionSignal.aborted) throw Error('AI_SCOPE_CHANGED');
          setNavigationFailed(false);
          await read.refetch({ throwOnError: true });
        }} />}
      {reference !== undefined && <Button onClick={onClear}>{text('查看原任务记录', 'View original task record')}</Button>}
    </div>
    {!query && <Alert type="warning" title={text('指定的原收据定位无效。', 'The selected original receipt reference is invalid.')} />}
    {read.isFetching && <p role="status">{text('正在核对原收据…', 'Checking the original receipt…')}</p>}
    {read.isError && <Alert type="warning" title={conversationReadAccessDenied(read.error)
      ? text('当前无权读取这份原收据。', 'This original receipt is not accessible.')
      : changed && reference ? text('所选收据或修订已失效，未打开其他收据。', 'The selected receipt or revision is no longer valid. No other receipt was opened.')
        : text('无法核对这份原收据，请重试。', 'This original receipt could not be verified. You can check again.')} />}
    {navigationFailed && <Alert type="warning" title={text('未能核对原收据或返回定位，请重新核对。', 'The original receipt or its return link could not be verified. Check again.')} />}
    {receipt?.status === 'not_observed' && <p role="status">{text('尚未观察到原收据，不代表未提交。', 'No original receipt was observed. This does not establish that nothing was submitted.')}</p>}
    {receipt?.status === 'unknown' && <p role="status">{text('原业务结果待核对，不会自动重试。', 'The original business result needs checking. The operation will not be retried automatically.')}</p>}
    {receipt?.status === 'committed' && <>
      <p role="status">{text('原会员姓名变更已确认提交。此收据不代表当前会员资料。', 'The original name change was committed. This receipt does not report the current profile.')}</p>
      <dl>
        <dt>{text('原收据编号', 'Receipt ID')}</dt><dd>{receipt.receipt.receiptId}</dd>
        <dt>{text('结果修订', 'Result revision')}</dt><dd>{receipt.receipt.resultRevision}</dd>
        <dt>{text('原提交时间', 'Committed at')}</dt><dd>{formatTimestamp(receipt.receipt.committedAt).value}</dd>
      </dl>
      {canAccessRoute(route) && <ActionButton intent="review" label={text('打开原会员资料', 'Open original member profile')}
        onAction={() => open(receipt)} />}
    </>}
  </section>;
}
