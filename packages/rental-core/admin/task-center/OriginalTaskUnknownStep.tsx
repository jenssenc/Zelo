/** Reauthorize the exact original Step behind an exception, including after
 * reconciliation. This view offers no recovery command or model dispatch. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AI_TASK_BUSINESS_LOCATORS, AI_TASK_PROFILE_RECEIPT, type AiTaskProfileReceiptReferenceDraft, type AiTaskTerminalStepDraft } from '@rental-os/shared';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useCorePageHost, useOriginalTaskReadExpiry,
  useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button, ListSection } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { taskCenterSupportsModelResults,
  type TaskCenterModelResultReference } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { useRentalAssistantContext } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { originalBusinessObservation } from '../assistant/ai-native/TaskHumanApproval';
import { originalTaskBusinessReceiptReference, type OriginalTaskReceiptReference,
  type OriginalTaskUnknownStepReference } from './original-task-detail-location';
import { readOriginalTaskMetadata } from './original-task-reader';

type Api = ReturnType<typeof useRentalAssistantContext>['aiTaskCenterApi'];
type Step = AiTaskTerminalStepDraft;
const stepStatusLabels = {
  unknown: ['结果待核对', 'Outcome needs checking'],
  succeeded: ['步骤已完成', 'Step completed'],
  failed: ['步骤失败', 'Step failed'],
  cancelled: ['步骤已取消', 'Step cancelled'],
} as const satisfies Record<Step['status'], readonly [string, string]>;

async function observeStep(api: Api, reference: OriginalTaskUnknownStepReference, signal: AbortSignal, current: () => boolean) {
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  const started = performance.now(), { taskId, taskRevision, stepId, stepRevision, subjectId } = reference;
  const readTask = () => readOriginalTaskMetadata(api, taskId, subjectId, signal, current);
  let record = await readTask();
  let step: Step | undefined, issue: 'not_granted' | 'unavailable' | undefined;
  try {
    check();
    // The final Step reader authorizes both metadata and this exact Step.
    // Publish only a projection from the same version as the Task read.
    const observation = await api.terminalSteps(taskId, signal, stepId);
    check();
    const { task } = record;
    if (task.revision === observation.taskRevision && task.revision >= taskRevision && task.taskId === observation.taskId
      && task.sceneCode === observation.sceneCode && task.sceneVersion === observation.sceneVersion) {
      // Reconciliation can advance this persisted Step. Never select a sibling.
      step = observation.steps.find(item => item.stepId === stepId && item.revision >= stepRevision);
    } else issue = 'unavailable';
  } catch (error) {
    check(); issue = conversationReadAccessDenied(error) ? 'not_granted' : 'unavailable';
  }
  // A failed Step read cannot prove the Task is still readable. Recheck the
  // Task alone and keep its summary available if that separate right holds.
  if (issue) record = await readTask();
  check();
  const until = Math.min(record.until, started + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS);
  if (until <= performance.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
  const { task } = record;
  const noticeCurrent = step?.status === 'unknown' && step.revision === stepRevision && task.revision === taskRevision;
  const receiptKind = step?.kind === 'member_profile' && task.sceneCode === 'ordinary_profile_change' ? step.kind
    : step?.kind === 'confirmation' ? step.kind : undefined;
  const model = step?.kind === 'model' && step.resultId && taskCenterSupportsModelResults(task.sceneCode)
    ? { runId: step.runId, stepId: step.stepId, resultId: step.resultId } : undefined;
  return { taskId, taskRevision: task.revision, until, step, noticeCurrent, issue, receiptKind, model };
}

const sameStep = (before: Step, after: Step | undefined) => after && before.stepId === after.stepId && before.runId === after.runId
  && before.sequence === after.sequence && before.revision === after.revision && before.kind === after.kind && before.status === after.status
  && before.resultId === after.resultId;

export function OriginalTaskUnknownStep({ reference, selectionSignal, current, reread, onReceipt, onProfileReceipt, onModel }: {
  reference: OriginalTaskUnknownStepReference | null; selectionSignal: AbortSignal; current(): boolean;
  reread(): void; onReceipt(reference: OriginalTaskReceiptReference): void;
  onProfileReceipt(reference: AiTaskProfileReceiptReferenceDraft): void;
  onModel(reference: TaskCenterModelResultReference): void;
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
  const [receiptCheck, setReceiptCheck] = useState<{ observation: Observation;
    status: 'unknown' | 'not_observed' | 'not_granted' | 'unavailable' }>();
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
  const model = value?.model;
  const canCheckReceipt = step && value?.receiptKind && [reference.taskId, step.runId, step.stepId]
    .every(id => id.length <= AI_TASK_BUSINESS_LOCATORS.idMax);
  const notice = query.error ? conversationReadAccessDenied(query.error)
    ? text('当前无法读取所选原任务。', 'The selected original task is not accessible.')
    : text('暂无法核对所选原步骤。', 'The selected original step could not be checked.')
    : query.isFetching ? undefined
      : expired || withdrawn ? text('上次核对已失效，请重新读取此原步骤。', 'The last check is no longer current. Read this original step again.')
        : value?.issue === 'not_granted' ? text('已核对原任务，当前没有步骤读取权限。', 'Original task verified. Its steps are not accessible.')
          : value?.issue === 'unavailable' ? text('已核对原任务，暂无法读取步骤。', 'Original task verified. Its steps could not be read.')
            : value && !step ? text('当前无法核对此定位中的原步骤。', 'The original step at this reference could not be verified.') : undefined;
  return <ListSection title={value?.noticeCurrent ? text('原步骤待核对', 'Unresolved original step') : text('原步骤记录', 'Original step record')}>
    {query.isFetching && <p role="status">{text('正在核对原步骤…', 'Checking the original step…')}</p>}
    {notice && <Alert type="warning" title={notice} action={<Button onClick={reread}>{text('重新读取', 'Read again')}</Button>} />}
    {step && <>
      <dl><dt>{text('原运行', 'Original run')}</dt><dd>{step.runId}</dd>
        <dt>{text('原步骤', 'Original step')}</dt><dd>{step.stepId}</dd><dt>{text('步骤修订', 'Step revision')}</dt><dd>{step.revision}</dd>
        <dt>{text('步骤状态', 'Step status')}</dt><dd>{stepStatusLabels[step.status][locale === 'en-US' ? 1 : 0]}</dd></dl>
      {!value?.noticeCurrent && <p>{text('这条待办已变化，以下是同一原步骤的当前记录。',
        'This work item has changed. This is the current record for the same original step.')}</p>}
      <p role="status">{step.status === 'unknown' ? text('原步骤结果尚未确认。', 'The original step outcome has not been confirmed.')
        : text('步骤状态不证明业务已提交或已回滚。业务结果以原收据为准。',
          'Step status does not establish that business changes were committed or rolled back. Check the original receipt.')}</p>
      {(canCheckReceipt || model) && <ActionButton label={model ? text('查看这一步的原模型记录', 'View the original model record for this step')
        : text('核对这一步的原业务收据', 'Check the original business receipt')} onAction={async () => {
        if (!value || !holdsValue() || opening.current) throw Error('AI_SCOPE_CHANGED');
        const controller = new AbortController(); opening.current = controller;
        const signal = AbortSignal.any([controller.signal, selectionSignal, session.currentSessionSignal()]);
        const accept = () => opening.current === controller && !signal.aborted && holdsValue();
        let stepStillReadable = false;
        const sameObservation = (next: Observation) => sameStep(step, next.step) && next.receiptKind === value.receiptKind
          && next.taskRevision >= value.taskRevision && next.until > performance.now();
        setReceiptCheck(undefined);
        try {
          const fresh = await observeStep(aiTaskCenterApi, reference, signal, accept);
          if (!accept()) throw Error('AI_SCOPE_CHANGED');
          if (!sameObservation(fresh)) throw Error('AI_REVISION_CONFLICT');
          if (model) {
            if (fresh.model?.runId !== model.runId || fresh.model.stepId !== model.stepId || fresh.model.resultId !== model.resultId)
              throw Error('AI_REVISION_CONFLICT');
            // The destination separately reads this result under its own ACL.
            onModel({ runId: model.runId, stepId: model.stepId, resultId: model.resultId });
            return;
          }
          if (!fresh.receiptKind) throw Error('AI_REVISION_CONFLICT');
          const target = { taskId: reference.taskId, runId: step.runId, stepId: step.stepId };
          const readReceipt = fresh.receiptKind === 'member_profile'
            ? aiTaskCenterApi.profileReceipt({ view: AI_TASK_PROFILE_RECEIPT.view, taskId: target.taskId,
              step: { runId: target.runId, stepId: target.stepId } }, signal).then(receipt => ({ kind: 'profile' as const, receipt }))
            : aiTaskCenterApi.business(target, signal).then(receipt => {
              if (!originalBusinessObservation(receipt, target)) throw Error('AI_RESOURCE_UNAVAILABLE');
              return { kind: 'business' as const, receipt };
            });
          const read = await readReceipt.then(result => ({ ok: true as const, result }), (error: unknown) => ({ ok: false as const, error }));
          if (!accept()) throw Error('AI_SCOPE_CHANGED');
          // Receipt access is independent. Keep the visible Step on a receipt
          // failure only after the original Step reader verifies it again.
          const delivery = await observeStep(aiTaskCenterApi, reference, signal, accept);
          if (!accept()) throw Error('AI_SCOPE_CHANGED');
          if (!sameObservation(delivery) || delivery.taskRevision !== fresh.taskRevision || fresh.until <= performance.now())
            throw Error('AI_REVISION_CONFLICT');
          stepStillReadable = true;
          if (!read.ok) {
            setReceiptCheck({ observation: value, status: conversationReadAccessDenied(read.error, false) ? 'not_granted' : 'unavailable' });
            throw read.error;
          }
          const { result } = read;
          if (result.kind === 'profile' && result.receipt.taskRevision !== delivery.taskRevision) {
            setReceiptCheck({ observation: value, status: 'unavailable' });
            throw Error('AI_REVISION_CONFLICT');
          }
          if (result.receipt.status !== 'committed') {
            setReceiptCheck({ observation: value, status: result.receipt.status });
            return;
          }
          if (result.kind === 'profile') {
            const { runId, stepId, receipt } = result.receipt;
            onProfileReceipt({ runId, stepId, receiptId: receipt.receiptId, resultRevision: receipt.resultRevision });
          } else onReceipt(originalTaskBusinessReceiptReference(result.receipt));
        } catch (error) {
          if (!stepStillReadable && accept()) { retired.current = value; setWithdrawn(value); }
          throw error;
        } finally { if (opening.current === controller) opening.current = null; }
      }} />}
      {receiptCheck && receiptCheck.observation === value && <p role="status">{receiptCheck.status === 'unknown'
        ? text('原业务操作结果待核对，不会自动重试。', 'The original business operation still needs checking. It will not be retried automatically.')
        : receiptCheck.status === 'not_observed' ? text('尚未观察到这一步的业务收据，不代表未提交。',
          'No business receipt was observed for this step. That does not establish that nothing was submitted.')
          : receiptCheck.status === 'not_granted' ? text('当前无权读取此原收据。', 'This original receipt is not accessible.')
            : text('暂无法核对此原收据，可重新核对。', 'This original receipt could not be checked. You can try again.')}</p>}
    </>}
  </ListSection>;
}
