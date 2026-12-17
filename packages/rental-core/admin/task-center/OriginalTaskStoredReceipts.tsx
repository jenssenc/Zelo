/** Decisions and answers are separate original read sources. Same-Task
 * navigation keeps their presentation only; every restored page reauthorizes.
 * Closing or changing the selected Task ends both original readings. */
import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { AI_TASK_STORED_RECEIPT, AI_TASK_STORED_RECEIPT_PAGE, type AiTaskRecordedHumanReceiptDraft,
  type AiTaskStoredReceiptPageDraft, type AiTaskStoredReceiptPageQueryDraft } from '@rental-os/shared';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useOriginalTaskReadExpiry } from '@rental-os/platform-admin/core';
import { Alert, Button, DataTableText } from '@rental-os/platform-admin/ui';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { useRentalAssistantContext } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { firstTaskListAnchor, readTaskListPage, taskListScope } from './task-list-location';
import { ORIGINAL_RECEIPT_PAGE_HISTORY_LIMIT, originalReceiptPagesState, readOriginalReceiptPages,
  type OriginalReceiptPageAnchor, type OriginalReceiptPagePosition, type OriginalReceiptPageView } from './original-receipt-page-location';

type Props = { taskId: string; selectionSignal: AbortSignal; current(): boolean;
  onAccessDenied(): void; open(item: AiTaskRecordedHumanReceiptDraft, taskRevision: number, presentation?: Record<string, unknown>): void;
  onPresentationChange?(presentation: Record<string, unknown> | undefined): void };
type Anchor = OriginalReceiptPageAnchor;
type Position = { anchor?: Anchor; previous: (Anchor | undefined)[]; generation: number; restarted: boolean };
type Observation = { page: AiTaskStoredReceiptPageDraft; until: number };

export function OriginalTaskStoredReceipts(props: Props) {
  const { session } = useRentalAssistantContext(), location = useLocation(), scope = taskListScope(session, 'owner');
  type Pages = { session: typeof session; scope: string | undefined; taskId: string; signal: AbortSignal; generation: number;
    positions: Map<OriginalReceiptPageView, OriginalReceiptPagePosition> };
  const active = useRef<Pages | undefined>(undefined), previous = active.current;
  if (!previous || previous.session !== session || previous.scope !== scope || previous.taskId !== props.taskId
    || previous.signal !== props.selectionSignal) {
    active.current = { session, scope, taskId: props.taskId, signal: props.selectionSignal, generation: (previous?.generation ?? -1) + 1,
      positions: readOriginalReceiptPages(location.state, scope, props.taskId) };
  }
  const owner = active.current!;
  const current = () => active.current === owner && !!scope && !props.selectionSignal.aborted
    && taskListScope(session, 'owner') === scope && props.current();
  const presentation = () => originalReceiptPagesState(scope, props.taskId, owner.positions);
  const onPositionChange = (view: OriginalReceiptPageView, position: Position) => {
    if (!current()) return;
    // Keep no query data or reader generation in browser history. The other
    // original source retains its own page when one source moves or restarts.
    owner.positions.set(view, { anchor: position.anchor, previous: [...position.previous], restarted: position.restarted });
    props.onPresentationChange?.(presentation());
  };
  const open: Props['open'] = (item, taskRevision) => {
    if (current()) props.open(item, taskRevision, presentation());
  };
  return <>
    {([AI_TASK_STORED_RECEIPT_PAGE.decisions, AI_TASK_STORED_RECEIPT_PAGE.answers] as const).map(view =>
      <ReceiptSource key={`${owner.generation}:${view}`} {...props} current={current} open={open} view={view}
        initialPosition={owner.positions.get(view)} onPositionChange={onPositionChange} />)}
  </>;
}

function ReceiptSource({ taskId, selectionSignal, current, onAccessDenied, open, view, initialPosition, onPositionChange }:
  Props & Pick<AiTaskStoredReceiptPageQueryDraft, 'view'> & { initialPosition?: OriginalReceiptPagePosition;
    onPositionChange(view: OriginalReceiptPageView, position: Position): void }) {
  const { aiTaskCenterApi, session } = useRentalAssistantContext(), { locale } = useAiManagementLocale();
  const english = locale === 'en-US', text = (zh: string, en: string) => english ? en : zh;
  const decision = view === AI_TASK_STORED_RECEIPT_PAGE.decisions;
  const title = decision ? text('原审批决定', 'Original approval decisions') : text('原补充回答', 'Original clarification answers');
  const client = useQueryClient(), reader = useId(), issued = useRef(0);
  const [position, setPosition] = useState<Position | undefined>(() => initialPosition
    ? { ...initialPosition, previous: [...initialPosition.previous], generation: 0 } : undefined);
  const key = ['original-task-human-receipts', reader, taskId, view, position?.generation];
  const pageCurrent = () => !selectionSignal.aborted && issued.current === (position?.generation ?? 0) && current();
  const anchorCurrent = () => !position?.anchor || position.anchor.until > performance.now();
  const move = (anchor: Anchor | undefined, previous: Position['previous'], restarted = false, cancelInFlight = true) => {
    if (!pageCurrent()) return;
    if (anchor && (anchor.until <= performance.now() || !anchorCurrent())) { anchor = undefined; previous = []; restarted = true; }
    const next = { anchor, previous: previous.slice(-ORIGINAL_RECEIPT_PAGE_HISTORY_LIMIT), generation: ++issued.current, restarted };
    onPositionChange(view, next);
    setPosition(next);
    if (cancelInFlight) void client.cancelQueries({ queryKey: key, exact: true });
  };
  const result = useQuery<Observation>({ queryKey: key, enabled: !!position && anchorCurrent(), retry: false, gcTime: 0,
    networkMode: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, selectionSignal, session.currentSessionSignal()]);
      const reading = () => !active.aborted && pageCurrent();
      const until = performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
      try {
        const page = await readTaskListPage(position?.anchor ?? firstTaskListAnchor, reading, () => move(undefined, [], true, false),
          () => aiTaskCenterApi.storedReceiptPage({ view, taskId, ...(position?.anchor ? { cursor: position.anchor.cursor } : {}) }, active));
        if (page.nextCursor && (position?.anchor?.cursor === page.nextCursor
          || position?.previous.some(anchor => anchor?.cursor === page.nextCursor))) throw Error('AI_RESOURCE_UNAVAILABLE');
        return { page, until };
      } catch (error) {
        if (reading() && conversationReadAccessDenied(error, false)) onAccessDenied();
        throw error;
      }
    } });
  useOriginalTaskReadExpiry(position?.anchor?.until ?? Infinity, () => { if (!anchorCurrent()) move(undefined, [], true); });
  useOriginalTaskReadExpiry(result.data?.until ?? Infinity, () => {});

  const observation = result.isSuccess && result.fetchStatus === 'idle' && result.data.until > performance.now()
    && pageCurrent() && anchorCurrent() ? result.data : undefined;
  const latest = () => {
    const state = client.getQueryState<Observation>(key);
    return observation && state?.data === observation && state.status === 'success' && state.fetchStatus === 'idle'
      && observation.until > performance.now() && pageCurrent() && anchorCurrent() ? observation : undefined;
  };
  const page = observation?.page;
  const refresh = () => move(position?.anchor, position?.previous ?? []);
  return <section aria-label={title} aria-busy={result.isFetching}>
    <h3>{title}</h3>
    <div className="panel-toolbar">
      <Button disabled={result.isFetching} onClick={refresh}>{position ? text('重新核对', 'Check again') : text('读取原收据', 'Read original receipts')}</Button>
      {!!position?.previous.length && <Button onClick={() => move(undefined, [])}>{text('返回首页', 'First page')}</Button>}
    </div>
    {position?.restarted && <p role="status">{text('原分页依据已到期或变化，已从第一页重新读取。', 'The page link expired or changed. Reading again from the first page.')}</p>}
    {result.isFetching && <p role="status">{text('正在核对原收据…', 'Checking original receipts…')}</p>}
    {result.error && <Alert type="warning" title={conversationReadAccessDenied(result.error)
      ? text('当前无权读取此类原收据。', 'These original receipts are not accessible.')
      : text('此类原收据暂时无法读取。', 'These original receipts could not be checked.')} />}
    {result.data && !result.isFetching && !result.error && !page && <Alert type="warning"
      title={text('上次核对已到期。', 'The last check has expired.')} />}
    {page?.incomplete && <Alert type="warning" title={text('原收据未能全部核对，可重新读取。', 'Some original receipts could not be verified. You can check again.')} />}
    {page && !page.items.length && !page.incomplete && <p role="status">{text('未找到当前可读的原收据。', 'No currently readable original receipts were found.')}</p>}
    {page && !!page.items.length && <ul>{page.items.map(item => {
      const recordedDecision = item.view === AI_TASK_STORED_RECEIPT.decision;
      const label = recordedDecision ? item.receipt.decision === 'approved' ? text('已记录批准', 'Approval recorded')
        : text('已记录拒绝', 'Rejection recorded') : text('已记录回答', 'Answer recorded');
      const detail = recordedDecision ? `${item.proposalId} / ${item.proposalRevision} · ${formatTimestamp(item.receipt.issuedAt).value}`
        : `${item.requestId} / ${item.expectedRevision}`;
      return <li key={recordedDecision ? item.receipt.approvalId : item.receipt.receiptId}>
        <DataTableText primary={label} secondary={detail} />
        <Button onClick={() => { if (latest()?.page === page) open(item, page.taskRevision); }}>{text('查看此原收据', 'View this original receipt')}</Button>
      </li>;
    })}</ul>}
    {page && position && (!!position.previous.length || page.nextCursor) && <div className="panel-toolbar">
      {!!position.previous.length && <Button onClick={() => {
        if (latest()) move(position.previous.at(-1), position.previous.slice(0, -1));
      }}>{text('上一页', 'Previous')}</Button>}
      {page.nextCursor && <Button onClick={() => {
        const active = latest(), cursor = active?.page.nextCursor;
        if (active && cursor) move({ cursor, until: active.until }, [...position.previous, position.anchor]);
      }}>{text('下一页', 'Next')}</Button>}
    </div>}
    {page && !!page.items.length && <p>{decision ? text('审批决定不证明业务已执行。', 'A decision does not establish business execution.')
      : text('回答收据不证明任务已续跑。', 'An answer receipt does not establish that the task continued.')}</p>}
  </section>;
}
