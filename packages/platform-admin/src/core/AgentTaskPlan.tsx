/** Shared saved-plan pane. Core hosts supply original authorized read ports and
 * tool labels; all controls only read or select observations, never execute. */
import { useLayoutEffect, useRef } from 'react';
import { AI_TASK_PLAN_OBSERVATION_LIMITS, aiTaskOriginalGoalSpec } from '@rental-os/platform-contracts/ai-task-plan';
import { ActionButton, Alert, Select, Accordion } from '../components/ui';
import { useLocale } from '../app/locale';
import { useAgentTaskPlan, type AgentTaskPlanReadOptions, type AgentTaskPlanViewMode } from './useAgentTaskPlan';
import { AgentArtifactView, type AgentArtifactRendererRegistration } from './AgentArtifactView';
import { AgentGoalCriteriaSummary, AgentGoalPlanSummary, AgentGoalVerificationSummary,
  AgentTaskPlanResultLink, agentTaskPlanStepReference, agentObservationText, agentTaskStepLabels,
  type AgentTaskPlanResultReference, type AgentTaskPlanResultActions } from './AgentTaskPlanPresentation';
import styles from './AgentTaskPlan.module.css';

export interface AgentTaskPlanProps extends AgentTaskPlanReadOptions {
  toolLabels?: Readonly<Record<string, [string, string]>>;
  /** The selected Core's original contribution entry. Unknown kinds or schemas
   * remain unavailable until the platform implements that registered view. */
  artifactRenderer?: AgentArtifactRendererRegistration;
  /** UI locators only. The host rechecks its original result authority and this
   * display lifetime before changing the view after an asynchronous read. */
  resultNavigation?: {
    canOpen(reference: AgentTaskPlanResultReference): boolean;
    actionLabel?: AgentTaskPlanResultActions['actionLabel'];
    open(reference: AgentTaskPlanResultReference, origin: Element | null, current: () => boolean): Promise<void>;
  };
  stepFocus?: { taskId: string; runId: string; stepId: string; stepRevision: number; origin: Element; current(): boolean };
}
const noToolLabels = Object.freeze({});

export function AgentTaskPlan({ toolLabels = noToolLabels, artifactRenderer, resultNavigation, stepFocus, ...options }: AgentTaskPlanProps) {
  const { allowed, permitted, view: shown, read, selectedRun, setSelectedRun, sections, setSections, mode, setMode } = useAgentTaskPlan(options);
  const { locale } = useLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const result = shown.result;
  const run = result?.runs.find(item => item.runId === selectedRun) ?? result?.runs.at(-1), plan = run?.plan;
  const focusPlan = stepFocus ? result?.runs.find(item => item.runId === stepFocus.runId)?.plan : undefined;
  const focusRegistration = stepFocus && focusPlan?.state === 'observed' ? focusPlan.steps.find(step => step.registration.state === 'observed'
    && step.registration.stepId === stepFocus.stepId && step.registration.revision === stepFocus.stepRevision) : undefined;
  const mounted = useRef(false), intent = useRef(0);
  const section = useRef<HTMLElement>(null);
  const settledFocus = useRef<typeof stepFocus>(undefined);
  const display = useRef({ result, runId: run?.runId, busy: shown.busy, identity: options.identity, resultNavigation, mode });
  display.current = { result, runId: run?.runId, busy: shown.busy, identity: options.identity, resultNavigation, mode };
  const chooseMode = (next: AgentTaskPlanViewMode) => {
    if (!permitted()) return;
    intent.current++; settledFocus.current = stepFocus;
    setMode(next);
  };
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; intent.current++; }; }, []);
  useLayoutEffect(() => {
    if (!stepFocus || settledFocus.current === stepFocus || shown.busy || result?.status !== 'observed'
      || result.task.taskId !== stepFocus.taskId || !permitted() || !stepFocus.current()) return;
    if (!focusRegistration) return;
    if (run?.runId !== stepFocus.runId) { setSelectedRun(stepFocus.runId); return; }
    const currentIntent = intent.current;
    const focus = requestAnimationFrame(() => {
      const root = section.current;
      if (!root?.isConnected || display.current.result !== result || display.current.runId !== stepFocus.runId
        || intent.current !== currentIntent || display.current.mode !== mode || !permitted() || !stepFocus.current()) return;
      const focused = root.ownerDocument.activeElement;
      if (focused !== stepFocus.origin && focused !== root.ownerDocument.body) { settledFocus.current = stepFocus; return; }
      const row = Array.from(root.querySelectorAll<HTMLElement>('[data-agent-plan-step]')).find(element =>
        element.dataset.agentPlanRun === stepFocus.runId && element.dataset.agentPlanStep === focusRegistration.registrationRef);
      // The graph and comparison can omit unchanged registration rows.
      if (!row && root.querySelector('[data-agent-plan-graph], [data-agent-plan-comparison]')) { setMode('steps'); return; }
      if (!row || row.closest('[hidden], [inert]')) return;
      settledFocus.current = stepFocus;
      row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(focus);
  }, [result, run?.runId, shown.busy, stepFocus, focusRegistration, mode]);
  const currentDisplay = (reference: AgentTaskPlanResultReference) => {
    const observation = display.current.result;
    if (!mounted.current || !permitted() || display.current.busy || !observation
      || observation !== result || display.current.runId !== run?.runId || display.current.identity !== options.identity
      || display.current.mode !== mode) return false;
    const registered = agentTaskPlanStepReference(observation, reference.runId, reference.step.registrationRef, reference.evidence);
    return registered !== null && JSON.stringify(registered) === JSON.stringify(reference);
  };
  const resultActions: AgentTaskPlanResultActions | undefined = resultNavigation ? {
    canOpen: reference => currentDisplay(reference) && Boolean(display.current.resultNavigation?.canOpen(reference)),
    actionLabel: reference => display.current.resultNavigation?.actionLabel?.(reference),
    open: async (reference, origin) => {
      const navigation = display.current.resultNavigation;
      if (!currentDisplay(reference) || !navigation?.canOpen(reference)) throw Error('AI_SCOPE_CHANGED');
      const request = ++intent.current;
      // This is the exact displayed registration, not an instruction to execute
      // or permission to read a result. The source reader retains both checks.
      await navigation.open(structuredClone(reference), origin,
        () => request === intent.current && currentDisplay(reference));
    },
  } : undefined;
  if (!allowed) return null;
  const goal = result ? aiTaskOriginalGoalSpec(result) : undefined;
  return <section ref={section} className={styles.section} aria-label={label('任务计划', 'Task plan')} aria-busy={shown.busy}>
    <div className="panel-toolbar">
      <ActionButton variant="secondary" label={result ? label('更新计划', 'Refresh plan') : label('读取计划', 'Read plan')}
        pendingLabel={label('正在读取', 'Reading')} successLabel={label('已读取', 'Read')}
        disabled={shown.busy} onAction={() => { intent.current++; return read(); }} />
      {options.source.verification && <ActionButton variant="secondary" label={label('核验交付条件', 'Verify deliverable criteria')}
        pendingLabel={label('正在核对', 'Checking')} successLabel={label('已读取', 'Read')}
        disabled={shown.busy} onAction={() => { intent.current++; return read(true); }} />}
      {result && result.runs.length > 1 && <Select value={run?.runId} aria-label={label('查看运行', 'View run')}
        options={result.runs.map(item => ({ value: item.runId, label: label(`第 ${item.sequence} 次运行`, `Run ${item.sequence}`) }))}
        onChange={value => {
          if (!permitted()) throw Error('AI_SCOPE_CHANGED');
          intent.current++; settledFocus.current = stepFocus; setSelectedRun(value);
        }} />}
    </div>
    {shown.busy && <p className={styles.help} role="status">{label('正在读取当前任务材料…', 'Reading current task materials…')}</p>}
    {shown.error && <Alert type="warning" title={label('计划暂不可读取或任务已变化，请重新核对。', 'The plan is unavailable or the task changed. Read it again.')} />}
    {stepFocus && !shown.busy && result?.status === 'observed' && result.task.taskId === stepFocus.taskId && stepFocus.current()
      && !focusRegistration && <p className={styles.help} role="status">{label('当前计划没有这个成果对应的步骤版本。',
        'The current plan has no matching step revision for this result.')}</p>}
    {shown.verificationFailed && <Alert type="warning" title={label('交付条件暂未核实；下方是重新读取的当前计划，可再次核验。',
      'Deliverable verification failed. The current plan was read again; verification can be retried.')} />}
    {!options.source.verification && <p className={styles.help}>{label('此任务暂未提供交付条件核验。', 'Deliverable verification is unavailable for this task.')}</p>}
    {shown.verification && <AgentGoalVerificationSummary report={shown.verification} />}
    {shown.verification && shown.verification.plans.runs.at(-1)?.runId !== run?.runId && <p className={styles.help}>
      {label('交付条件核验对应当前任务；下方展示所选历史运行。', 'Deliverable verification applies to the current task; the selected historical run is shown below.')}</p>}
    {result?.goal.state === 'observed' && <p className={styles.goal}>{agentObservationText(result.goal.text, AI_TASK_PLAN_OBSERVATION_LIMITS.goalCharacters)}</p>}
    {result?.goal.state === 'material_erased' && <p className={styles.help}>{label('原目标内容已按保留规则清理。', 'The original goal was erased under its retention rules.')}</p>}
    {goal && <AgentGoalCriteriaSummary goal={goal} observation={result!} verification={shown.verification} label={label} resultActions={resultActions} />}
    {result && !goal && result.completionCriteria === 'not_recorded' && <p className={styles.help}>{label('目标完成条件尚未记录；当前展示原运行的保存计划。',
      'Completion criteria are not recorded. This view shows the original saved run plans.')}</p>}
    {result?.status === 'limit_exceeded' && <Alert type="warning" title={label('计划超出本次读取范围，未显示局部计划。请到原任务核对。',
      'The original plan exceeds this read window. No partial plan is shown. Check the original task.')} />}
    {plan?.state === 'not_published' && <p className={styles.help}>{label('未观察到这次运行的保存计划。', 'No saved plan was observed for this run.')}</p>}
    {plan?.state === 'material_erased' && <p className={styles.help}>{label('这次运行的计划内容已清理，原收据仍按权限核对。',
      'This run plan was erased. Original receipts retain their own access checks.')}</p>}
    {plan?.state === 'observed' && artifactRenderer && <AgentArtifactView artifact={{ kind: artifactRenderer.kind, payload: result }}
      registration={artifactRenderer} expectedTaskId={options.taskId} runId={run!.runId} toolLabels={toolLabels} resultActions={resultActions}
      planView={{ mode, change: chooseMode }} />}
    {plan?.state === 'observed' && !artifactRenderer && <>
      {plan.goalPlan && <AgentGoalPlanSummary value={plan.goalPlan} observation={result!} label={label} resultActions={resultActions} />}
      {!plan.steps.length && <p className={styles.help}>{label('这次保存计划没有步骤。', 'This saved run plan has no steps.')}</p>}
      {!plan.goalPlan && <ol className={styles.steps}>{plan.steps.map(step => <li key={step.registrationRef} tabIndex={-1}
        data-agent-plan-run={run!.runId} data-agent-plan-step={step.registrationRef}>
        <span className={styles.help}>{step.position}</span><div>
          <p>{Object.hasOwn(toolLabels, step.toolCode) ? agentObservationText(label(...toolLabels[step.toolCode]), 512)
            : agentObservationText(step.toolCode, 191)}</p>
          <p className={styles.help}>{step.registration.state === 'not_registered' ? label('尚未登记步骤', 'Step not registered')
            : step.registration.status === 'unknown' || step.registration.effect === 'possible' ? label('原结果待核对', 'Original result needs reconciliation')
              : label(...agentTaskStepLabels[step.registration.status])}</p>
          <AgentTaskPlanResultLink reference={agentTaskPlanStepReference(result!, run!.runId, step.registrationRef)}
            actions={resultActions} label={label} />
        </div>
      </li>)}</ol>}
    </>}
    {plan?.state === 'observed' && <>
      <Accordion value={sections} onValueChange={value => { if (permitted()) setSections(value); }} items={[{ key: 'basis', title: label('计划依据与资源上限', 'Plan basis and resource limits'),
        content: <dl className={styles.facts}>
          <div><dt>{label('保存时任务修订', 'Task revision at publication')}</dt><dd>{plan.taskRevision}</dd></div>
          <div><dt>{label('原计划摘要', 'Original plan hash')}</dt><dd>{plan.planHash}</dd></div>
          <div><dt>{label('步骤上限', 'Step limit')}</dt><dd>{plan.limits.maxSteps}</dd></div>
          <div><dt>{label('模型调用上限', 'Model invocation limit')}</dt><dd>{plan.limits.maxCalls}</dd></div>
          <div><dt>{label('累计活动时间上限', 'Cumulative active-time limit')}</dt><dd>{plan.limits.maxTotalMs} ms</dd></div>
          <div><dt>{label('单步活动时间上限', 'Step active-time limit')}</dt><dd>{plan.limits.maxStepMs} ms</dd></div>
          <div><dt>{label('输出字节上限', 'Output-byte limit')}</dt><dd>{plan.limits.maxOutputBytes}</dd></div>
        </dl> }]} />
      <p className={styles.help}>{label('保存计划和步骤状态不代表业务完成；费用与批准仍以原账、原审批和收据为准。',
        'Saved plans and step states do not prove business completion. Fees and approvals retain their original ledgers and receipts.')}</p>
    </>}
  </section>;
}
