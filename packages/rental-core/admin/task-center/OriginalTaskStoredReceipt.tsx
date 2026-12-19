/** Find one original decision or answer by its exact revision. The current
 * Task observation owns the result; this view cannot replay an operation. */
import { useLayoutEffect, useRef, useState } from 'react';
import { AI_TASK_STORED_RECEIPT, type AiTaskStoredReceiptDraft, type AiTaskStoredReceiptQueryDraft } from '@rental-os/shared';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { useRentalTaskCenter } from './runtime';

type Attempt = { observation: object; controller: AbortController; signal: AbortSignal };
type ReceiptRead = { attempt: Attempt } & ({ status: 'reading' } | { status: 'ready'; value: AiTaskStoredReceiptDraft }
  | { status: 'failed'; denied: boolean });

export function OriginalTaskStoredReceipt({ query, observation, current }: {
  query: AiTaskStoredReceiptQueryDraft; observation: object; current(): boolean;
}) {
  const { aiTaskCenterApi, session } = useRentalTaskCenter();
  const { locale } = useAiManagementLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const flight = useRef<Attempt | undefined>(undefined);
  const [read, setRead] = useState<ReceiptRead>();
  useLayoutEffect(() => () => {
    const active = flight.current;
    flight.current = undefined;
    active?.controller.abort();
  }, [observation, session]);

  const displayed = read?.attempt.observation === observation && !read.attempt.signal.aborted && current() ? read : undefined;
  const check = async () => {
    if (flight.current || !current()) return;
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, session.currentSessionSignal()]);
    if (signal.aborted) return;
    const attempt = { observation, controller, signal };
    flight.current = attempt;
    const owns = () => flight.current === attempt && !signal.aborted && current();
    setRead({ attempt, status: 'reading' });
    try {
      const value = await aiTaskCenterApi.storedReceipt(query, signal);
      if (owns()) setRead({ attempt, status: 'ready', value });
    } catch (error) {
      if (owns()) setRead({ attempt, status: 'failed', denied: conversationReadAccessDenied(error) });
    } finally {
      if (flight.current === attempt) {
        if (!owns()) setRead(undefined);
        flight.current = undefined;
      }
    }
  };

  const label = query.view === AI_TASK_STORED_RECEIPT.decision
    ? text('按原提案修订查找决定', 'Find the decision for this proposal revision')
    : text('按原问题修订查找回答收据', 'Find the answer receipt for this question revision');
  const value = displayed?.status === 'ready' ? displayed.value : undefined;
  return <div aria-busy={displayed?.status === 'reading'}>
    <ActionButton variant="secondary" label={label} disabled={displayed?.status === 'reading'} onAction={check} />
    {displayed?.status === 'failed' && <Alert type="warning" title={displayed.denied
      ? text('当前无权读取这份原收据。', 'This original receipt is not accessible.')
      : text('暂时无法核对这份原收据，可重新查找。', 'This original receipt could not be checked. You can look it up again.')} />}
    {value && (value.receipt === null
      ? <p role="status">{text('尚未观察到这份原收据。不能据此认定未提交或可以重试。',
        'This receipt was not observed. That does not establish that nothing was submitted or that a retry is safe.')}</p>
      : value.view === AI_TASK_STORED_RECEIPT.decision ? <>
        <p role="status">{value.receipt.decision === 'approved' ? text('原批准已记录。', 'The original approval was recorded.')
          : text('原拒绝已记录。', 'The original rejection was recorded.')}
          {' '}{text('该决定不代表业务已执行。', 'The decision does not establish business execution.')}</p>
        <dl><dt>{text('原决定编号', 'Original decision ID')}</dt><dd>{value.receipt.approvalId}</dd>
          <dt>{text('记录时间', 'Recorded at')}</dt><dd>{formatTimestamp(value.receipt.issuedAt).value}</dd></dl>
      </> : <>
        <p role="status">{text('原回答已记录。该收据不代表任务已续跑。',
          'The original answer was recorded. This receipt does not establish that the task continued.')}</p>
        <dl><dt>{text('原收据编号', 'Original receipt ID')}</dt><dd>{value.receipt.receiptId}</dd>
          <dt>{text('记录时的任务修订', 'Task revision at recording')}</dt><dd>{value.receipt.taskRevision}</dd></dl>
      </>)}
  </div>;
}
