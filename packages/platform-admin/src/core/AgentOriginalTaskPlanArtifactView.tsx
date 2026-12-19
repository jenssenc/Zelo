/** Read-only workflow rendering of an original published Task Run plan.
 * All navigation is a locator callback; original readers recheck current ACL. */
import { useLocale } from '../app/locale';
import { Segmented } from '../components/ui';
import { AgentGoalPlanSummary, AgentPlanVersionComparison, AgentTaskPlanResultLink, agentTaskPlanStepReference,
  agentObservationText, agentTaskStepLabels, type AgentTaskPlanResultActions } from './AgentTaskPlanPresentation';
import type { AiTaskPlanObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import type { AgentTaskPlanViewMode } from './useAgentTaskPlan';
import styles from './AgentOriginalTaskPlanArtifactView.module.css';

export type AgentOriginalTaskPlanViewSelection = { mode: AgentTaskPlanViewMode; change(next: AgentTaskPlanViewMode): void };

export function AgentOriginalTaskPlanArtifactView({ observation, runId, toolLabels, resultActions, planView }: {
  observation: AiTaskPlanObservationDraft;
  runId: string;
  toolLabels: Readonly<Record<string, [string, string]>>;
  resultActions?: AgentTaskPlanResultActions;
  planView?: AgentOriginalTaskPlanViewSelection;
}) {
  const { locale } = useLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const run = observation.runs.find(item => item.runId === runId);
  if (observation.status !== 'observed' || !run || run.plan.state !== 'observed') return null;
  const { plan } = run;

  const hasParent = Boolean(plan.goalPlan?.graph.parentRunId);
  const mode = planView?.mode === 'comparison' && !hasParent ? 'workflow' : planView?.mode ?? 'workflow';
  const showGraph = Boolean(plan.goalPlan) && mode === 'workflow';
  return <section className={styles.workflow} data-agent-plan-graph={showGraph || undefined}
    data-agent-plan-comparison={mode === 'comparison' || undefined}
    aria-label={label('原任务计划', 'Original task plan')}>
    {plan.goalPlan && planView && <div className="panel-toolbar"><Segmented<AgentTaskPlanViewMode>
      aria-label={label('计划查看方式', 'Plan view')} value={mode} onChange={planView.change} options={[
        { value: 'workflow', label: label('流程依赖', 'Workflow') },
        { value: 'steps', label: label('原步骤', 'Original steps') },
        ...(hasParent ? [{ value: 'comparison' as const, label: label('版本对比', 'Compare versions') }] : []),
      ]} /></div>}
    <dl className={styles.facts}>
      <div><dt>{label('原任务', 'Original task')}</dt><dd>{agentObservationText(observation.task.taskId, 191)}</dd></div>
      <div><dt>{label('任务修订', 'Task revision')}</dt><dd>{observation.task.revision}</dd></div>
      <div><dt>{label('原运行', 'Original run')}</dt><dd>{run.runId} · {label(`第 ${run.sequence} 次`, `Run ${run.sequence}`)} · {label(`修订 ${run.revision}`, `revision ${run.revision}`)}</dd></div>
      <div><dt>{label('发布时任务修订', 'Task revision at publication')}</dt><dd>{plan.taskRevision}</dd></div>
      <div className={styles.hash}><dt>{label('原计划摘要', 'Original plan hash')}</dt><dd>{plan.planHash}</dd></div>
    </dl>
    {plan.goalPlan && mode === 'comparison'
      ? <AgentPlanVersionComparison runId={runId} observation={observation} label={label} resultActions={resultActions} />
      : plan.goalPlan && showGraph
      ? <AgentGoalPlanSummary value={plan.goalPlan} observation={observation} label={label} resultActions={resultActions} />
      : plan.steps.length
        ? <ol className={styles.steps}>{plan.steps.map(step => <li key={step.registrationRef} tabIndex={-1}
          data-agent-plan-run={runId} data-agent-plan-step={step.registrationRef}>
          <span className={styles.position}>{step.position}</span><div className={styles.step}>
            <p>{Object.hasOwn(toolLabels, step.toolCode) ? agentObservationText(label(...toolLabels[step.toolCode]), 512)
              : agentObservationText(step.toolCode, 191)}</p>
            <p className={styles.detail}>{label('原步骤登记', 'Original step registration')} · {agentObservationText(step.registrationRef, 191)}</p>
            <p className={styles.detail}>{step.registration.state === 'not_registered' ? label('尚未登记步骤', 'Step not registered')
              : step.registration.status === 'unknown' || step.registration.effect === 'possible' ? label('原结果待核对', 'Original result needs reconciliation')
                : label(...agentTaskStepLabels[step.registration.status])}</p>
            {step.registration.state === 'observed' && <p className={styles.detail}>
              {label('原步骤', 'Original step')} · {agentObservationText(step.registration.stepId, 191)} ·
              {' '}{label(`修订 ${step.registration.revision}`, `revision ${step.registration.revision}`)}
            </p>}
            <AgentTaskPlanResultLink reference={agentTaskPlanStepReference(observation, runId, step.registrationRef)}
              actions={resultActions} label={label} />
          </div>
        </li>)}</ol>
        : <p className={styles.detail}>{label('这次已发布计划没有步骤。', 'This published plan has no steps.')}</p>}
    <p className={styles.detail}>{label('计划与步骤状态只反映原任务观察，不代表业务完成、批准或新一轮执行。',
      'Plan and step states reflect the original Task observation only. They do not attest business completion, approval or another execution round.')}</p>
  </section>;
}
