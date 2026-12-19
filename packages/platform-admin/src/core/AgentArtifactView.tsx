/** Dispatch only an explicitly registered, platform-supported artifact view.
 * Schema validation does not grant access; the owning read hook supplies the
 * current-authorized payload and lifetime. */
import { useMemo } from 'react';
import type { CoreAiContribution } from '@rental-os/core-contracts/ai';
import { AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER, type AiTaskPlanObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { Alert } from '../components/ui';
import { useLocale } from '../app/locale';
import { AgentOriginalTaskPlanArtifactView, type AgentOriginalTaskPlanViewSelection } from './AgentOriginalTaskPlanArtifactView';
import type { AgentTaskPlanResultActions } from './AgentTaskPlanPresentation';
import styles from './AgentArtifactView.module.css';

export type AgentArtifactRendererRegistration = CoreAiContribution['artifactRenderers'][number];

export interface AgentArtifactViewProps {
  artifact: { kind: string; payload: unknown };
  registration?: AgentArtifactRendererRegistration;
  expectedTaskId: string;
  runId: string;
  toolLabels: Readonly<Record<string, [string, string]>>;
  resultActions?: AgentTaskPlanResultActions;
  planView?: AgentOriginalTaskPlanViewSelection;
}

type ParsedArtifact =
  | { state: 'ready'; observation: AiTaskPlanObservationDraft }
  | { state: 'unsupported' | 'invalid' | 'limited' | 'run_missing' | 'not_published' | 'erased' };

export function AgentArtifactView({ artifact, registration, expectedTaskId, runId, toolLabels, resultActions, planView }: AgentArtifactViewProps) {
  const { locale } = useLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const parsed = useMemo<ParsedArtifact>(() => {
    if (!registration || registration.kind !== artifact.kind
      || registration.kind !== AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER.kind
      || registration.view !== AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER.view
      || registration.schema !== AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER.schema) return { state: 'unsupported' };

    let observation: AiTaskPlanObservationDraft;
    try {
      observation = AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER.schema.parse(artifact.payload, expectedTaskId);
    } catch { return { state: 'invalid' }; }
    if (observation.task.taskId !== expectedTaskId) return { state: 'invalid' };
    if (observation.status === 'limit_exceeded') return { state: 'limited' };
    const run = observation.runs.find(item => item.runId === runId);
    if (!run) return { state: 'run_missing' };
    if (run.plan.state === 'not_published') return { state: 'not_published' };
    if (run.plan.state === 'material_erased') return { state: 'erased' };
    return { state: 'ready', observation };
  }, [artifact.kind, artifact.payload, expectedTaskId, registration, runId]);

  if (parsed.state !== 'ready') {
    const messages: Record<Exclude<ParsedArtifact['state'], 'ready'>, [string, string]> = {
      unsupported: ['此成果类型或校验规则未登记，未显示内容。', 'This artifact kind or schema is not registered. No content was displayed.'],
      invalid: ['原任务计划无法通过登记的校验规则，未显示内容。', 'The original task plan failed its registered schema. No content was displayed.'],
      limited: ['原计划超出读取范围，未显示局部成果。', 'The original plan exceeded its read limits. No partial artifact was displayed.'],
      run_missing: ['所选原运行不在当前计划快照中，请重新读取。', 'The selected original run is absent from the current plan snapshot. Read again.'],
      not_published: ['此运行尚无已发布计划。', 'This run has no published plan.'],
      erased: ['此运行的原计划内容已清理。', 'The original plan material for this run was erased.'],
    };
    return <div className={styles.notice}><Alert type="warning" title={label(...messages[parsed.state])} /></div>;
  }

  return <AgentOriginalTaskPlanArtifactView observation={parsed.observation} runId={runId}
    toolLabels={toolLabels} resultActions={resultActions} planView={planView} />;
}
