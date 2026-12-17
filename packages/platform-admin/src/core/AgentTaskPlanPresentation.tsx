/** Shared presentation of original goals, plans and evidence. It neither reads
 * business data nor grants authority; optional locators belong to the host and
 * are revalidated by original readers. Source lifetimes belong to the
 * selected reader. No Core names, tool registry or business state machine. */
import { useRef } from 'react';
import type { AiStepStatusDraft } from '@rental-os/platform-contracts/ai-task';
import { aiTaskOriginalGoalSpec, type AiTaskPlanObservationDraft,
  type AiTaskPlanStepObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { aiPlanGraphOrder, type AiGoalPlanDraft, type AiGoalSpecDraft, type AiPlanNodeDraft } from '@rental-os/platform-contracts/ai-goal-plan';
import { isAiTaskGoalVerification, type AiTaskGoalVerificationDraft, type AiGoalCriterionVerificationDraft }
  from '@rental-os/platform-contracts/ai-goal-verification';
import { useLocale } from '../app/locale';
import { ActionButton, Button } from '../components/ui';
import styles from './AgentTaskPlan.module.css';

type RegisteredStep = AiTaskPlanStepObservationDraft & {
  registration: Extract<AiTaskPlanStepObservationDraft['registration'], { state: 'observed' }>;
};
export type AgentTaskPlanResultReference = {
  task: Readonly<AiTaskPlanObservationDraft['task']>;
  runId: string; runRevision: number; planHash: string; step: RegisteredStep;
  evidence?: Exclude<NonNullable<AiGoalCriterionVerificationDraft['evidence']>, { kind: 'original_input_core_receipt' }>;
};
export interface AgentTaskPlanResultActions {
  canOpen(reference: AgentTaskPlanResultReference): boolean;
  actionLabel?(reference: AgentTaskPlanResultReference): [string, string] | undefined;
  open(reference: AgentTaskPlanResultReference, origin: Element | null): Promise<void>;
}
export type AgentTaskPlanInputReceiptReference = {
  task: Readonly<AiTaskPlanObservationDraft['task']>;
  criterionId: string;
  evidence: Extract<NonNullable<AiGoalCriterionVerificationDraft['evidence']>, { kind: 'original_input_core_receipt' }>;
};
export interface AgentTaskPlanInputReceiptActions {
  canOpen(reference: AgentTaskPlanInputReceiptReference): boolean;
  actionLabel?(reference: AgentTaskPlanInputReceiptReference): [string, string] | undefined;
  open(reference: AgentTaskPlanInputReceiptReference, origin: Element): void;
}

/** Only a registered step supplies a locator. Model titles, URLs and an input
 * receipt without a Runner Step cannot manufacture one. */
export function agentTaskPlanStepReference(observation: AiTaskPlanObservationDraft, runId: string,
  registrationRef: string, evidence?: AgentTaskPlanResultReference['evidence']): AgentTaskPlanResultReference | null {
  const run = observation.runs.find(item => item.runId === runId);
  if (!run || observation.status !== 'observed' || run.plan.state !== 'observed') return null;
  const step = run.plan.steps.find(item => item.registrationRef === registrationRef);
  if (!step || step.registration.state !== 'observed') return null;
  if (evidence && (evidence.runId !== runId || evidence.stepId !== step.registration.stepId
    || evidence.kind === 'source_revalidated_result' && evidence.resultId !== step.registration.resultId)) return null;
  return { task: observation.task, runId, runRevision: run.revision, planHash: run.plan.planHash,
    step: { ...step, registration: step.registration }, ...(evidence ? { evidence } : {}) };
}

export function AgentTaskPlanResultLink({ reference, actions, label }: { reference: AgentTaskPlanResultReference | null;
  actions?: AgentTaskPlanResultActions; label(zh: string, en: string): string }) {
  const clicked = useRef<{ reference: AgentTaskPlanResultReference; actions: AgentTaskPlanResultActions; origin: Element } | null>(null);
  if (!reference || !actions?.canOpen(reference)) return null;
  return <ActionButton variant="secondary" label={label(...(actions.actionLabel?.(reference) ?? ['查看原成果', 'View original result']))}
    pendingLabel={label('正在定位', 'Locating')} successLabel={label('已定位', 'Located')}
    onClickCapture={event => { clicked.current = { reference: structuredClone(reference), actions, origin: event.currentTarget }; }} onAction={async () => {
      const request = clicked.current; clicked.current = null;
      if (!request?.origin.isConnected || !request.actions.canOpen(request.reference)) throw Error('AI_SCOPE_CHANGED');
      await request.actions.open(request.reference, request.origin);
    }} />;
}

/** React text only, never HTML/URL. Keep the original bounded source intact. */
export const agentObservationText = (value: string, limit: number) => Array.from(value).slice(0, limit).join('')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, '');

/** Expected criteria are separate from achieved evidence. This reader does not
 * turn a completed Step or model answer into a goal verification receipt. */
export function AgentGoalCriteriaSummary({ goal, observation, verification, label, resultActions, inputReceiptActions }: { goal: AiGoalSpecDraft; observation: AiTaskPlanObservationDraft;
  verification: AiTaskGoalVerificationDraft | null;
  label(zh: string, en: string): string; resultActions?: AgentTaskPlanResultActions; inputReceiptActions?: AgentTaskPlanInputReceiptActions }) {
  const criterionResults = new Map(verification?.criteria.map(item => [item.criterionId, item]) ?? []);
  return <section className={styles.section} aria-label={label('当前任务交付条件', 'Current task deliverable criteria')}>
    {observation.goal.state === 'not_recorded' && <p className={styles.help}>{goal.objective.kind === 'human_goal'
      ? label('原目标正文尚未读取，不能从计划推断。', 'The original goal body was not read; it cannot be inferred from the plan.')
      : label('目标绑定原业务请求，完成条件与原业务依据分别核对。', 'The goal is bound to the original business request; criteria and business evidence are checked separately.')}</p>}
    <div className={styles.section}>
      <h4>{label('完成条件', 'Completion criteria')}</h4>
      {goal.criteriaState === 'requires_clarification'
        ? <p className={styles.help}>{label('本次交付结果仍待明确，当前不能判定目标完成。', 'The intended deliverable needs clarification; the goal cannot be marked complete.')}</p>
        : <ul className={styles.criteria}>{goal.completionCriteria.map(criterion => {
          const result = criterionResults.get(criterion.id);
          const inputReceipt = result?.state === 'verified' && result.evidence?.kind === 'original_input_core_receipt'
            ? { task: observation.task, criterionId: criterion.id, evidence: result.evidence } : null;
          return <li key={criterion.id}>
          {agentObservationText(criterion.title, 512)}{' · '}{verification?.state === 'observed'
            ? label(...criterionLabels[result?.state ?? 'unavailable'])
            : label('等待原证据核验', 'Awaiting original evidence verification')}
          {result?.evidence && <CriterionEvidence evidence={result.evidence} label={label}
            observation={observation} resultActions={resultActions} />}
          {inputReceipt && inputReceiptActions?.canOpen(inputReceipt) && <Button htmlType="button" size="small" variant="outlined"
            onClick={event => inputReceiptActions.open(inputReceipt, event.currentTarget)}>
            {label(...(inputReceiptActions.actionLabel?.(inputReceipt) ?? ['查看原交付凭据', 'View original deliverable evidence']))}
          </Button>}
        </li>; })}</ul>}
    </div>
  </section>;
}

/** The selected Run graph is historical evidence, independent of the root goal
 * and its current verification. An unpublished successor never hides either. */
export function AgentGoalPlanSummary({ value, observation, label, resultActions }: { value: AiGoalPlanDraft; observation: AiTaskPlanObservationDraft;
  label(zh: string, en: string): string; resultActions?: AgentTaskPlanResultActions }) {
  const { graph } = value, order = aiPlanGraphOrder(graph) ?? [];
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const steps = new Map(observation.runs.flatMap(run => run.plan.state === 'observed'
    ? run.plan.steps.map(step => [`${run.runId}\0${step.registrationRef}`, step] as const) : []));
  return <section className={styles.section} aria-label={label('所选运行计划', 'Selected run plan')}>
    <p className={styles.help}>{label(`计划版本 ${graph.planRevision}`, `Plan revision ${graph.planRevision}`)}
      {' · '}{agentObservationText(graph.reason.text, 512)}</p>
    <ol className={styles.steps}>{order.map((id, index) => {
      const node = nodes.get(id)!;
      const step = steps.get(`${node.binding.runId}\0${node.binding.registrationRef}`);
      return <li key={id} tabIndex={-1} data-agent-plan-run={node.binding.runId} data-agent-plan-step={node.binding.registrationRef}>
        <span className={styles.help}>{index + 1}</span><div>
        <p>{agentObservationText(node.title, 512)}{node.disposition === 'retained' && <> · {label('保留原步骤', 'Original step retained')}</>}</p>
        <p className={styles.help}>{label('原步骤登记', 'Original step registration')} · {agentObservationText(node.binding.registrationRef, 191)}</p>
        <p className={styles.help}>{!step || step.registration.state === 'not_registered' ? label('尚未核实登记状态', 'Registration state unverified')
          : step.registration.status === 'unknown' || step.registration.effect === 'possible' ? label('原结果待核对', 'Original result needs reconciliation')
            : label(...agentTaskStepLabels[step.registration.status])}</p>
        {node.dependsOn.length > 0 && <p className={styles.help}>{label('前置', 'Dependencies')} · {node.dependsOn.map(parent => agentObservationText(nodes.get(parent)?.title ?? '', 512)).join('、')}</p>}
        {node.approval === 'original_proposal_required' && <p className={styles.help}>{label('须经原审批，不代表已批准。', 'Original approval is required; this does not attest approval.')}</p>}
        <AgentTaskPlanResultLink reference={agentTaskPlanStepReference(observation, node.binding.runId, node.binding.registrationRef)}
          actions={resultActions} label={label} />
      </div></li>;
    })}</ol>
  </section>;
}

type PlanLabel = (zh: string, en: string) => string;
const planDispositions: Record<AiPlanNodeDraft['disposition'], [string, string]> = {
  planned: ['纳入本版计划', 'Planned in this version'], retained: ['保留原步骤', 'Original step retained'],
  superseded: ['本版标为已替代', 'Marked superseded in this version'],
};
const planNodeKinds: Record<AiPlanNodeDraft['kind'], [string, string]> = {
  fact_read: ['读取事实', 'Read facts'], clarify: ['补充信息', 'Clarify'], analysis: ['分析', 'Analyze'],
  draft_prepare: ['准备草稿', 'Prepare draft'], approval_gate: ['原审批', 'Original approval'],
  core_commit: ['业务提交', 'Business commit'], external_wait: ['等待外部结果', 'Await external result'], verify: ['核验', 'Verify'],
};
const planEffects: Record<AiPlanNodeDraft['effectLevel'], [string, string]> = {
  read: ['读取', 'Read'], simulate: ['模拟', 'Simulate'], draft: ['草稿', 'Draft'], commit: ['提交', 'Commit'],
};
const planOperations: Record<AiPlanNodeDraft['operation'], [string, string]> = {
  readonly: ['只读', 'Read-only'], idempotent: ['幂等', 'Idempotent'], external_unknown: ['外部结果可能待核对', 'External outcome may need verification'],
};
const resourceLimits = [
  ['maxSteps', '步骤上限', 'Step limit', ''], ['maxCalls', '模型调用上限', 'Model invocation limit', ''],
  ['maxTotalMs', '累计活动时间上限', 'Cumulative active-time limit', ' ms'],
  ['maxStepMs', '单步活动时间上限', 'Step active-time limit', ' ms'],
  ['maxOutputBytes', '输出字节上限', 'Output-byte limit', ''],
] as const;

function comparedPlanNode(node: AiPlanNodeDraft) {
  return JSON.stringify([node.title, node.kind, node.disposition, node.binding.runId, node.binding.registrationRef,
    node.capability.coreId, node.capability.id, node.capability.version, node.tool.code, node.tool.version,
    node.effectLevel, node.operation, node.approval, [...node.dependsOn].sort(), node.checkpoints]);
}

function PlanComparisonNode({ heading, node, nodes, label }: {
  heading: string; node: AiPlanNodeDraft | undefined; nodes: ReadonlyMap<string, AiPlanNodeDraft>; label: PlanLabel;
}) {
  const text = agentObservationText;
  return <div><dt>{heading}</dt><dd>{node ? <>
    <strong>{text(node.title, 512)}</strong>
    <p className={styles.help}>{label(...planDispositions[node.disposition])}</p>
    <p className={styles.help}>{label('原运行及登记', 'Original run and registration')} · {text(node.binding.runId, 191)} · {text(node.binding.registrationRef, 191)}</p>
    <p className={styles.help}>{label('能力与工具', 'Capability and tool')} · {text(node.capability.coreId, 64)}/{text(node.capability.id, 191)} {text(node.capability.version, 64)} · {text(node.tool.code, 191)} {text(node.tool.version, 191)}</p>
    <p className={styles.help}>{label('步骤类型与执行边界', 'Step type and execution boundary')} · {label(...planNodeKinds[node.kind])} · {label(...planEffects[node.effectLevel])} · {label(...planOperations[node.operation])}</p>
    <p className={styles.help}>{node.approval === 'original_proposal_required'
      ? label('要求原审批', 'Original approval required') : label('计划未要求此步骤单独审批', 'This plan lists no separate approval for this step')}</p>
    <p className={styles.help}>{label('前置', 'Dependencies')} · {node.dependsOn.length
      ? node.dependsOn.map(id => text(nodes.get(id)?.title ?? id, 512)).join(' / ') : label('无', 'None')}</p>
    {node.checkpoints.length > 0 && <p className={styles.help}>{label('检查点', 'Checkpoints')} · {node.checkpoints.map(id => text(id, 191)).join(' / ')}</p>}
  </> : label('此版本未列出该节点。', 'This version does not list this node.')}</dd></div>;
}

/** Compare only the two published graphs related by the stored parent Run and
 * revision. Runtime status and original results stay with the original readers. */
export function AgentPlanVersionComparison({ runId, observation, label, resultActions }: { runId: string;
  observation: AiTaskPlanObservationDraft; label: PlanLabel; resultActions?: AgentTaskPlanResultActions }) {
  const selected = observation.runs.find(run => run.runId === runId)?.plan;
  const current = selected?.state === 'observed' ? selected.goalPlan?.graph : undefined;
  const parentRun = current?.parentRunId ? observation.runs.find(run => run.runId === current.parentRunId
    && run.sequence === current.parentPlanRevision) : undefined;
  const parent = parentRun?.plan;
  const previous = parent?.state === 'observed' ? parent.goalPlan?.graph : undefined;
  const currentOrder = current && aiPlanGraphOrder(current), previousOrder = previous && aiPlanGraphOrder(previous);
  if (observation.status !== 'observed' || selected?.state !== 'observed' || parent?.state !== 'observed' || !previous || !current
    || !currentOrder || !previousOrder
    || previous.rootTaskId !== observation.task.taskId || current.rootTaskId !== previous.rootTaskId
    || current.runId !== runId || previous.runId !== current.parentRunId || previous.planRevision !== current.parentPlanRevision) {
    return <p className={styles.help} role="status">{label('此版本的前一版原计划暂不可用于对比。', 'The preceding original plan is unavailable for comparison.')}</p>;
  }

  const before = new Map(previous.nodes.map(node => [node.id, node]));
  const after = new Map(current.nodes.map(node => [node.id, node]));
  const ordered = [...new Set([...currentOrder, ...previousOrder])];
  const changes = ordered.filter(id => {
    const left = before.get(id), right = after.get(id);
    return !left || !right || comparedPlanNode(left) !== comparedPlanNode(right);
  });
  const limits = resourceLimits.filter(([key]) => parent.limits[key] !== selected.limits[key]);
  const previousLabel = label(`前一版 ${previous.planRevision}`, `Previous version ${previous.planRevision}`);
  const currentLabel = label(`所选版本 ${current.planRevision}`, `Selected version ${current.planRevision}`);

  return <section className={styles.section} aria-label={label('原计划版本对比', 'Original plan version comparison')}>
    <dl className={styles.comparisonPair}>
      {([{ heading: previousLabel, graph: previous, plan: parent }, { heading: currentLabel, graph: current, plan: selected }]).map(({ heading, graph, plan }) =>
        <div key={graph.runId}><dt>{heading}</dt><dd>{agentObservationText(graph.runId, 191)} · <time dateTime={plan.createdAt}>{plan.createdAt}</time>
          <p className={styles.help}>{label('原计划摘要', 'Original plan hash')} · {plan.planHash}</p>
        </dd></div>)}
    </dl>
    <p className={styles.help}>{label('本次发布原因', 'Reason for this publication')} · {agentObservationText(current.reason.text, 512)}</p>
    {limits.length > 0 && <dl className={styles.facts}>{limits.map(([key, zh, en, unit]) => <div key={key}>
      <dt>{label(zh, en)}</dt><dd>{parent.limits[key]}{unit} → {selected.limits[key]}{unit}</dd>
    </div>)}</dl>}
    {changes.length > 0 ? <ul className={styles.comparisonRows}>{changes.map(id => {
      const left = before.get(id), right = after.get(id);
      const sameStep = left && right && left.binding.runId === right.binding.runId && left.binding.registrationRef === right.binding.registrationRef;
      const results = [sameStep ? undefined : left, right].flatMap(node => {
        if (!node) return [];
        const reference = agentTaskPlanStepReference(observation, node.binding.runId, node.binding.registrationRef);
        return reference && resultActions?.canOpen(reference) ? [reference] : [];
      });
      return <li key={id}>
        <p className={styles.help}>{!left ? label('所选版本新增', 'Added in selected version')
          : !right ? label('所选版本未列出', 'Absent from selected version') : label('原计划记录有变化', 'Original plan entry changed')}</p>
        <dl className={styles.comparisonPair}>
          <PlanComparisonNode heading={previousLabel} node={left} nodes={before} label={label} />
          <PlanComparisonNode heading={currentLabel} node={right} nodes={after} label={label} />
        </dl>
        {results.length > 0 && <div className="panel-toolbar">{results.map(reference => <AgentTaskPlanResultLink
          key={`${reference.runId}\0${reference.step.registrationRef}`} reference={reference} actions={resultActions} label={label} />)}</div>}
      </li>;
    })}</ul> : <p className={styles.help}>{label('两版记录的计划节点相同。', 'The two versions record the same plan nodes.')}</p>}
  </section>;
}

function CriterionEvidence({ evidence, label, observation, resultActions }: { evidence: NonNullable<AiGoalCriterionVerificationDraft['evidence']>;
  label(zh: string, en: string): string; observation?: AiTaskPlanObservationDraft; resultActions?: AgentTaskPlanResultActions }) {
  const run = evidence.kind !== 'original_input_core_receipt' ? observation?.runs.find(item => item.runId === evidence.runId) : undefined;
  const step = evidence.kind !== 'original_input_core_receipt' && run?.plan.state === 'observed'
    ? run.plan.steps.find(item => item.registration.state === 'observed' && item.registration.stepId === evidence.stepId) : undefined;
  const reference = observation && run && step && evidence.kind !== 'original_input_core_receipt'
    ? agentTaskPlanStepReference(observation, run.runId, step.registrationRef, evidence) : null;
  return <><p className={styles.help}>{evidence.kind === 'source_revalidated_result'
    ? <>{label('原结果', 'Original result')} · {agentObservationText(evidence.resultId, 191)}</>
    : <>{label('原业务对象', 'Original business object')} · {agentObservationText(evidence.resource.resourceId, 191)}</>}
  </p><AgentTaskPlanResultLink reference={reference} actions={resultActions} label={label} /></>;
}

/** Both the plan and results panes consume the same server observation. */
export function AgentGoalVerificationSummary({ report, includeCriteria = false }: { report: AiTaskGoalVerificationDraft;
  includeCriteria?: boolean }) {
  const { locale } = useLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  if (!isAiTaskGoalVerification(report, report?.plans?.task?.taskId)) return <p className={styles.help} role="status">
    {label('交付条件暂不可核实，请重新读取。', 'Deliverable criteria are unavailable. Read them again.')}</p>;
  const goal = aiTaskOriginalGoalSpec(report.plans);
  const definitions = new Map(goal?.completionCriteria.map(item => [item.id, item]));
  return <section aria-label={label('交付条件核验', 'Deliverable verification')}>
    <p className={styles.help} role="status">{label(...verificationLabels[report.state])}
      {report.state === 'observed' && <> · {report.satisfied
        ? label('已记录的交付条件已核实。', 'Recorded deliverable criteria are verified.')
        : label('仍有交付条件待核实。', 'Some deliverable criteria still need verification.')}</>}
    </p>
    {includeCriteria && report.state === 'observed' && <ul className={styles.criteria}>{report.criteria.map(item => <li key={item.criterionId}>
      {agentObservationText(definitions.get(item.criterionId)?.title ?? '', 512)}{' · '}{label(...criterionLabels[item.state])}
      {item.evidence && <CriterionEvidence evidence={item.evidence} label={label} />}
    </li>)}</ul>}
  </section>;
}
const verificationLabels: Record<AiTaskGoalVerificationDraft['state'], [string, string]> = {
  observed: ['交付条件核验', 'Deliverable verification'], not_recorded: ['原任务未记录交付条件。', 'No deliverable criteria were recorded.'],
  requires_clarification: ['交付条件仍待明确，当前不能判定完成。', 'Deliverable criteria need clarification before completion can be assessed.'],
  plan_not_published: ['当前计划尚未发布，未核验交付。', 'The current plan is unpublished; delivery was not verified.'],
  material_erased: ['原目标或计划正文已清理，未核验交付。', 'The original goal or plan body was erased; delivery was not verified.'],
  limit_exceeded: ['超出原计划读取范围，未核验局部结果。', 'The plan read window was exceeded; partial results were not verified.'],
};
const criterionLabels: Record<AiGoalCriterionVerificationDraft['state'], [string, string]> = {
  verified: ['原证据已核实', 'Original evidence verified'], pending: ['等待原结果', 'Awaiting original result'],
  stale: ['依据已变化，须重新核对', 'Source changed; revalidation required'], unknown: ['原结果待核对', 'Original outcome uncertain'],
  failed: ['原步骤未完成此条件', 'The original step did not meet this criterion'], unavailable: ['当前无法核实', 'Currently unverifiable'],
};

export const agentTaskStepLabels: Record<AiStepStatusDraft, [string, string]> = {
  pending: ['已登记，等待推进', 'Registered, awaiting progress'], running: ['正在推进', 'In progress'],
  succeeded: ['步骤已结束，业务仍须原收据', 'Step finished; business requires its original receipt'],
  failed: ['步骤失败', 'Step failed'], cancelled: ['步骤已取消', 'Step cancelled'], unknown: ['原结果待核对', 'Original result needs reconciliation'],
};
