/** Present an original model or selected-quote start outcome. The optional result target only
 * moves focus to an existing reader; this component never resumes execution. */
import type { RefObject } from 'react';
import type { AiSceneModelExecutionDraft, AiSelectedQuoteTaskRunDraft, AiTaskRunnerOutcomeDraft } from '@rental-os/shared';
import { Button } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';

type OriginalExecution = AiSceneModelExecutionDraft | AiSelectedQuoteTaskRunDraft;
const startReasons: Record<Extract<OriginalExecution, { kind: 'not_started' }>['reason'], [string, string]> = {
  host_aborted: ['原宿主已中断本次启动', 'The original host interrupted this start'],
  plan_unavailable: ['原执行计划不可用', 'The original execution plan is unavailable'],
  task_not_runnable: ['原任务当前不可运行', 'The original task cannot run in its current state'],
  lease_held: ['原运行租约仍被占用', 'The original run lease is still held'],
  recovery_lease_unavailable: ['未取得原恢复租约', 'The original recovery lease is unavailable'],
  confirmation_lease_unavailable: ['未取得原确认租约', 'The original confirmation lease is unavailable'],
};
const runStatuses: Record<AiTaskRunnerOutcomeDraft['status'], [string, string]> = {
  succeeded: ['原运行已完成', 'The original run completed'],
  partially_succeeded: ['原运行部分完成', 'The original run partly completed'],
  paused: ['原运行已暂停', 'The original run is paused'],
  cancel_requested: ['原运行已请求取消', 'Cancellation was requested for the original run'],
  cancelled: ['原运行已取消', 'The original run was cancelled'],
  unknown: ['原运行结果待核对', 'The original run outcome needs verification'],
  unavailable: ['原运行当前不可继续', 'The original run cannot continue'],
  failed: ['原运行失败', 'The original run failed'],
};
const runFailures = new Map<string, [string, string]>([
  ['AI_BUDGET_EXCEEDED', ['本次运行的预算不足。', 'The budget was insufficient for this run.']],
  ['AI_PROVIDER_UNAVAILABLE', ['原运行报告模型服务不可用。', 'The original run reported that the model service was unavailable.']],
  ['AI_DISABLED', ['本次运行所需的 AI 服务已停用。', 'The AI service for this run was disabled.']],
  ['AI_TOOL_UNAVAILABLE', ['本次运行所需的原工具不可用。', 'An original tool required for this run was unavailable.']],
  ['AI_SCOPE_CHANGED', ['原运行的任务范围已变化。请重新核对原任务。', 'The scope of this run changed. Check the original task again.']],
  ['AI_ACCESS_DENIED', ['原运行未取得本次操作的权限。', 'The original run was denied access to this operation.']],
  ['AI_APPROVAL_EXPIRED', ['本次运行所需的原批准已过期。', 'The original approval required for this run expired.']],
  ['AI_PROPOSAL_STALE', ['原提案已变化，请重新核对本次审阅材料。', 'The original proposal changed. Check the current review material again.']],
]);

export function ConversationExecutionStatus({ execution, current, resultTarget, originalAction }: {
  execution: OriginalExecution;
  current(): boolean;
  resultTarget?: RefObject<HTMLElement | null>;
  originalAction?: { label: string; open(origin: Element): void };
}) {
  const { t, locale } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  if (!current() || document.hidden) return null;
  const outcome = execution.kind === 'run_outcome' ? execution.outcome : null;
  const title = execution.kind === 'not_started' ? startReasons[execution.reason] : runStatuses[execution.outcome.status];
  const failure = outcome?.status === 'failed' ? runFailures.get(outcome.errorCode) : undefined;
  return <section aria-label={label('原执行应答', 'Original execution response')}>
    <p role="status">{label(title[0], title[1])}</p>
    {outcome && <>
      <p>{label('原运行完成步骤', 'Steps completed by the original run')} {outcome.completedSteps}</p>
      {outcome.cleanupFailed > 0 && <p role="status">
        {label('原运行清理失败，需继续核对', 'Original run cleanup needs verification')} · {outcome.cleanupFailed}
      </p>}
      {outcome.status === 'failed' && <p>{failure ? label(failure[0], failure[1])
        : <>{label('原失败原因', 'Original failure code')} · {safeDisplayText(outcome.errorCode, 80)}</>}</p>}
      {outcome.status === 'unavailable' && outcome.stopReason === 'input_limit_reached' && <p>
        {label('已达到原任务补充次数上限，请转人工办理。', 'The original input limit was reached. Continue with the manual workflow.')}
      </p>}
    </>}
    {originalAction ? <Button variant="outlined" onClick={event => {
      if (current() && !document.hidden && event.currentTarget.isConnected) originalAction.open(event.currentTarget);
    }}>{originalAction.label}</Button> : resultTarget && <Button variant="outlined" onClick={event => {
      const origin = event.currentTarget, target = resultTarget.current;
      if (!current() || document.hidden || !target?.isConnected || !origin.isConnected
        || target.closest('[hidden], [inert]') || target.ownerDocument !== origin.ownerDocument) return;
      const focused = target.ownerDocument.activeElement;
      if (focused !== origin && focused !== target.ownerDocument.body) return;
      target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest' });
    }}>{label('查看原成果与审核', 'View original results and reviews')}</Button>}
  </section>;
}
