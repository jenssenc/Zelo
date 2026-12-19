/** Focus one unresolved original Step at the linked revision. No recovery
 * command or model result lookup is available from this read-only view. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { bindAiTaskMetadataWindow, isAiTaskMetadataPage } from '@rental-os/platform-contracts';
import { AI_TASK_BUSINESS_LOCATORS, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useCorePageHost, useOriginalTaskReadExpiry,
  useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button, ListSection } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { useRentalAssistantContext } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import type { OriginalTaskReceiptReference, OriginalTaskUnknownStepReference } from './original-task-detail-location';

type Api = ReturnType<typeof useRentalAssistantContext>['aiTaskCenterApi'];
type Step = AiTaskSnapshotDraft['steps'][number];

async function observeStep(api: Api, reference: OriginalTaskUnknownStepReference, signal: AbortSignal, current: () => boolean) {
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  const started = performance.now(), { taskId, taskRevision, stepId, stepRevision, subjectId } = reference;
  let snapshot: AiTaskSnapshotDraft | undefined, issue: 'not_granted' | 'unavailable' | undefined;
  try {
    check(); snapshot = validateTaskCenterSnapshot(await api.snapshot(taskId, signal), taskId); check();
  } catch (error) {
    check(); issue = conversationReadAccessDenied(error) ? 'not_granted' : 'unavailable';
  }
  // Finish with the independent original metadata authorization, including
  // when the Step field is denied. That must not close the Task record.
  const command = { limit: 1, taskIds: [taskId], initiatorId: subjectId };
  const page = await api.list(command, signal);
  check();
  if (!isAiTaskMetadataPage(page, command) || page.nextCursor !== null) throw Error('AI_RESOURCE_UNAVAILABLE');
  const [record] = bindAiTaskMetadataWindow(page, started, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS).records;
  if (!record) throw Error('AI_ACCESS_DENIED');
  if (record.until <= performance.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
  const { task } = record;
  const sameTask = snapshot?.revision === taskRevision && task.revision === taskRevision && task.taskId === snapshot.taskId
    && task.sceneCode === snapshot.sceneCode && task.sceneVersion === snapshot.sceneVersion && task.status === snapshot.status
    && task.createdAt === snapshot.createdAt && task.updatedAt === snapshot.updatedAt && task.cancelRequestedAt === snapshot.cancelRequestedAt;
  const step = sameTask && snapshot?.steps.find(item => item.stepId === stepId && item.revision === stepRevision && item.status === 'unknown');
  return { taskId, until: record.until, step: step || undefined, issue };
}

const sameStep = (before: Step, after: Step | undefined) => after && before.stepId === after.stepId && before.runId === after.runId
  && before.sequence === after.sequence && before.revision === after.revision && before.kind === after.kind && before.status === after.status;

export function OriginalTaskUnknownStep({ reference, selectionSignal, current, reread, onReceipt }: {
  reference: OriginalTaskUnknownStepReference | null; selectionSignal: AbortSignal; current(): boolean;
  reread(): void; onReceipt(reference: OriginalTaskReceiptReference): void;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), { locale } = useAiManagementLocale();
  const host = useCorePageHost(), reader = useId(), client = useQueryClient();
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const inScope = () => {
    const auth = session.useAuthStore.getState();
    return !!reference && auth.tenant?.tenantId === reference.tenantId && auth.currentWorkspaceId === reference.workspaceId
      && auth.user?.id === reference.subjectId;
  };
  const live = () => inScope() && current() && !selectionSignal.aborted;
  const key = ['rental-original-unknown-step', reader, reference];
  type Observation = Awaited<ReturnType<typeof observeStep>>;
  const query = useQuery<Observation>({ queryKey: key, enabled: inScope(), retry: false, gcTime: 0, networkMode: 'always',
    refetchOnReconnect: false, refetchOnWindowFocus: false, structuralSharing: false, meta: { liveRefresh: false },
    queryFn: ({ signal }) => {
      if (!reference || !live()) throw Error('AI_SCOPE_CHANGED');
      return observeStep(aiTaskCenterApi, reference, AbortSignal.any([selectionSignal, session.currentSessionSignal(), signal]), live);
    } });
  const [withdrawn, setWithdrawn] = useState<Observation>();
  const retired = useRef<Observation | undefined>(undefined), opening = useRef<AbortController | null>(null);
  const cancelOpen = () => { const active = opening.current; opening.current = null; active?.abort(); };
  useLayoutEffect(() => () => cancelOpen(), []);
  const observed = query.isSuccess ? query.data : undefined;
  const expired = !!observed && observed.until <= performance.now();
  useOriginalTaskReadExpiry(observed?.until ?? Infinity, cancelOpen);
  const value = live() && !query.isFetching && !expired && observed !== withdrawn ? observed : undefined;
  const holdsValue = () => {
    const latest = client.getQueryState<Observation>(key);
    return !!value && value !== retired.current && value.until > performance.now() && live()
      && latest?.status === 'success' && latest.fetchStatus === 'idle' && latest.data === value;
  };
  useEffect(() => { if (value && holdsValue()) recordRead(value.taskId, holdsValue); }, [value, recordRead]);
  if (!reference || !inScope()) return <Alert type="warning" title={text('当前范围无法打开此原步骤定位。', 'This original step is unavailable in the current scope.')} />;
  const step = value?.step;
  const canCheckReceipt = step?.kind === 'confirmation' && [reference.taskId, step.runId, step.stepId]
    .every(id => id.length <= AI_TASK_BUSINESS_LOCATORS.idMax);
  const notice = query.error ? conversationReadAccessDenied(query.error)
    ? text('当前无法读取所选原任务。', 'The selected original task is not accessible.')
    : text('暂无法核对所选原步骤。', 'The selected original step could not be checked.')
    : query.isFetching ? undefined
      : expired || withdrawn ? text('上次核对已失效，请重新读取此原步骤。', 'The last check is no longer current. Read this original step again.')
        : value?.issue === 'not_granted' ? text('已核对原任务，当前没有步骤读取权限。', 'Original task verified. Its steps are not accessible.')
          : value?.issue === 'unavailable' ? text('已核对原任务，暂无法读取步骤。', 'Original task verified. Its steps could not be read.')
            : value && !step ? text('此原步骤已处理、修订已变化或不再可读。', 'This original step was resolved, changed or is no longer accessible.') : undefined;
  return <ListSection title={text('原步骤待核对', 'Unresolved original step')}>
    {query.isFetching && <p role="status">{text('正在核对原步骤…', 'Checking the original step…')}</p>}
    {notice && <Alert type="warning" title={notice} action={<Button onClick={reread}>{text('重新读取', 'Read again')}</Button>} />}
    {step && <>
      <dl><dt>{text('原运行', 'Original run')}</dt><dd>{step.runId}</dd>
        <dt>{text('原步骤', 'Original step')}</dt><dd>{step.stepId}</dd><dt>{text('步骤修订', 'Step revision')}</dt><dd>{step.revision}</dd></dl>
      <p role="status">{text('原步骤结果尚未确认。', 'The original step outcome has not been confirmed.')}</p>
      {canCheckReceipt && <ActionButton label={text('核对这一步的原业务收据', 'Check the original business receipt')} onAction={async () => {
        if (!holdsValue() || opening.current) throw Error('AI_SCOPE_CHANGED');
        const controller = new AbortController(); opening.current = controller;
        const signal = AbortSignal.any([controller.signal, selectionSignal, session.currentSessionSignal()]);
        const accept = () => opening.current === controller && !signal.aborted && holdsValue();
        try {
          const fresh = await observeStep(aiTaskCenterApi, reference, signal, accept);
          if (!accept()) throw Error('AI_SCOPE_CHANGED');
          if (!sameStep(step, fresh.step) || fresh.until <= performance.now()) throw Error('AI_REVISION_CONFLICT');
          // The existing destination independently rechecks the original
          // business ACL for exactly this Run and Step, without a list cap.
          onReceipt({ runId: step.runId, stepId: step.stepId });
        } catch (error) {
          if (accept()) { retired.current = value; setWithdrawn(value); }
          throw error;
        } finally { if (opening.current === controller) opening.current = null; }
      }} />}
    </>}
  </ListSection>;
}
