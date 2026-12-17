/** Explicit reads of saved model results and diagnosed failures for one
 * admitted Task. The snapshot supplies lookup references and a read fence.
 * A diagnosed step opens only its registered original result. */
import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, AI_TASK_DRAFT_VERSION, validateAiConversationAdmissionDraft,
  type AiConversationTurnObservationDraft, type AiTaskModelObservationDraft, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { isAiGatewayModelObservation } from '@rental-os/platform-contracts/ai-gateway';
import { ActionButton, Alert, Button, Select } from '@rental-os/platform-admin/ui';
import { ModelText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/ModelText';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { validateTaskRuntimeObservation } from '../../task-center/TaskUsageObservation';
import { TaskModelSummary } from '../ai-operator/TaskModelSummary';
import { useRentalAssistant } from '../host';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import { ConversationResultSources } from './ConversationResultSources';
import { ConversationModelCopy } from './ConversationModelCopy';
import { commandHash } from './budget-settings-session';
import type { PlanModelResultEvidence } from './ConversationTaskPlan';

export type SavedResult = { runId: string; resultId: string };
export type RecoveryModelResult = SavedResult & { stepId: string; stepRevision: number };
export type ConversationModelRecordHandle = {
  readResult(reference: SavedResult, current?: () => boolean, evidence?: PlanModelResultEvidence): Promise<void>;
  readRecoveryResult(reference: RecoveryModelResult, current: () => boolean): Promise<void>;
};
type Result = AiTaskModelObservationDraft;
type ModelMaterial = Result & { planEvidence?: PlanModelResultEvidence };
type BudgetRejection = { invocationId: string; callId: string; observedAt: string };
type Fault = { runId: string; stepId: string; unknown: boolean; budgetRejected: boolean; description: [string, string];
  budgetRejections: BudgetRejection[]; result: SavedResult | null };
type Diagnosis = { faults: Fault[]; budgetCoverage: 'recorded' | 'truncated' | 'unavailable' };
type ResultFocus = { reference: SavedResult; origin: Element | null; current?(): boolean };
type View<T> = { owner: string; material: T | null; busy: boolean; error: boolean };
const emptyView = <T,>(owner: string): View<T> => ({ owner, material: null, busy: false, error: false });
const resultKey = ({ runId, resultId }: SavedResult) => JSON.stringify([runId, resultId]);
const resultStatuses: Record<Result['status'], [string, string]> = {
  available: ['原模型结果可读', 'Original model result available'],
  stale: ['原来源已变化，旧正文不可读', 'The source changed and its prior content is unavailable'],
  unknown: ['原调用结果待核对', 'Original call outcome is unknown'],
  failed: ['原步骤失败，没有可展示的答案', 'The original step failed without a readable answer'],
};
const faultLabels = new Map<string, [string, string]>([
  ['AI_BUDGET_EXCEEDED', ['模型预算不足', 'Model budget exhausted']],
  ['AI_PROVIDER_UNAVAILABLE', ['原失败归类为模型服务不可用', 'The original failure was classified as model service unavailable']],
  ['AI_DISABLED', ['本次模型调用已停用', 'Model calls were disabled']],
]);

/** The two optional read ports share an Admission/Task check, but each
 * owns its response and cancellation. A private source refusal stays local. */
function useOriginalModelRead<T>(owner: string, selectionOwner: string, visible: boolean, session: AbortSignal,
  current: () => boolean, onAccessDenied: () => void) {
  const scope = useRef({ owner, selectionOwner, visible, session, current, onAccessDenied });
  scope.current = { owner, selectionOwner, visible, session, current, onAccessDenied };
  const flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const [view, setView] = useState(() => emptyView<T>(owner));
  const liveView = useRef(view); liveView.current = view;
  const owns = () => mounted.current && scope.current.selectionOwner === selectionOwner && scope.current.session === session && !session.aborted;
  const active = () => owns() && scope.current.owner === owner && scope.current.visible && !document.hidden && scope.current.current();
  const abort = () => { flight.current?.abort(); flight.current = null; };
  const reset = () => { abort(); setView(emptyView<T>(owner)); };
  useLayoutEffect(() => {
    mounted.current = true; reset();
    if (visible) {
      session.addEventListener('abort', reset);
      document.addEventListener('visibilitychange', reset);
    }
    return () => {
      mounted.current = false; abort();
      session.removeEventListener('abort', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [owner, visible, session]);
  const read = async (verify: (signal: AbortSignal, check: () => void) => Promise<void>, load: (signal: AbortSignal) => Promise<T>,
    readCurrent = () => true) => {
    if (!active() || flight.current || !readCurrent()) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([controller.signal, session]);
    const ownsRead = () => flight.current === controller && !signal.aborted && active() && readCurrent();
    const check = () => { if (!ownsRead()) throw Error('AI_SCOPE_CHANGED'); };
    setView({ ...emptyView<T>(owner), busy: true });
    let checkingTask = true;
    try {
      await verify(signal, check); check(); checkingTask = false;
      const material = await load(signal); check();
      checkingTask = true; await verify(signal, check); check();
      setView({ ...emptyView<T>(owner), material });
    } catch (error) {
      const reading = ownsRead();
      // A refusal from the original Admission or Task still withdraws the
      // same turn after a collapse or snapshot update. Private model reads stay local.
      if (checkingTask && owns() && conversationReadAccessDenied(error, reading)) {
        abort(); setView({ ...emptyView<T>(scope.current.owner), error: true });
        scope.current.onAccessDenied();
      } else if (reading) setView({ ...emptyView<T>(owner), error: true });
      else if (owns() && scope.current.owner === owner && flight.current === controller) setView(emptyView<T>(owner));
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  const hasMaterial = (value: T) => active() && liveView.current.owner === owner && liveView.current.material === value;
  return {
    ...(view.owner === owner && active() ? view : emptyView<T>(owner)),
    read, hasMaterial, reading: () => flight.current !== null,
    clear() { if (active()) reset(); },
    unavailable(value: T) { if (hasMaterial(value)) setView({ ...emptyView<T>(owner), error: true }); },
  };
}

function readResultSources(value: AiTaskModelObservationDraft): Result['sources'] {
  if (!Array.isArray(value.sources) || value.sources.length > 9 || value.status !== 'available' && value.sources.length !== 0)
    throw Error('AI_RESOURCE_UNAVAILABLE');
  const keys = new Set<string>();
  return value.sources.map(source => {
    if (!source || source.kind !== 'order' && source.kind !== 'knowledge' || !Number.isSafeInteger(source.index)
      || source.index < 0 || source.index > (source.kind === 'order' ? 4 : 3)
      || typeof source.referenceHash !== 'string' || !/^[a-f0-9]{64}$/u.test(source.referenceHash)) throw Error('AI_RESOURCE_UNAVAILABLE');
    const { kind, index, referenceHash } = source, key = `${kind}:${index}`;
    if (keys.has(key)) throw Error('AI_RESOURCE_UNAVAILABLE');
    keys.add(key);
    return { kind, index, referenceHash };
  });
}

export function ConversationModelRecord({ identity, conversationId, turn, snapshot, currentResult, focusResult, selectedResult, onSelectedResultChange,
  visible, presentationVisible = visible, current, onAccessDenied, onAdmissionChanged, onOpenPlan, onOpenCurrentResult, onOpenUsage,
  diagnosisRef, ref }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; snapshot: AiTaskSnapshotDraft;
  currentResult?: SavedResult; focusResult?: ResultFocus;
  /** Optional lookup-only selection retained by a historical page. It cannot
   * supply material or bypass the current snapshot's registration check. */
  selectedResult?: SavedResult | null; onSelectedResultChange?(reference: SavedResult): void;
  visible: boolean; presentationVisible?: boolean; current(): boolean; onAccessDenied(): void; onAdmissionChanged(): void;
  onOpenPlan?(reference: SavedResult, origin: Element): void;
  onOpenCurrentResult?(reference: SavedResult, origin: Element): void;
  onOpenUsage?(origin: Element): void;
  diagnosisRef?: Ref<HTMLElement>;
  ref?: Ref<ConversationModelRecordHandle>;
}) {
  const { aiConversationsApi, aiTaskCenterApi, currentSessionSignal, currentSessionEpoch } = useRentalAssistant();
  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const taskId = turn.task?.taskId, basis = taskCenterSnapshotKey(snapshot);
  const epoch = currentSessionEpoch(), currentResultKey = currentResult && resultKey(currentResult);
  const selectionOwner = JSON.stringify([identity, conversationId, turn.admissionKey, turn.turnId, turn.capabilityCode,
    turn.capabilityVersion, taskId, turn.task?.runId, turn.requestHash, turn.original, turn.material, epoch]);
  const owner = JSON.stringify([selectionOwner, turn, basis]), session = currentSessionSignal();
  const admissionScope = useRef({ owner, onAdmissionChanged });
  admissionScope.current = { owner, onAdmissionChanged };
  const [selectedKey, selectResult] = useState('');
  const [faultDestination, setFaultDestination] = useState<(ResultFocus & { owner: string }) | null>(null);
  const navigationIntent = useRef(0);
  const faultOrigin = useRef<{ fault: Fault; element: Element } | null>(null);
  const matchesTurn = turn.material === 'retained' && taskId === snapshot.taskId
    && turn.capabilityCode === snapshot.sceneCode && turn.capabilityVersion === snapshot.sceneVersion;
  const active = () => matchesTurn && currentSessionEpoch() === epoch && current();
  const results = useOriginalModelRead<ModelMaterial>(JSON.stringify([owner, currentResultKey]), selectionOwner, visible, session, active, onAccessDenied);
  const diagnosis = useOriginalModelRead<Diagnosis>(owner, selectionOwner, visible && presentationVisible, session, active, onAccessDenied);
  // A visible plan can request an exact result through the ref, without
  // mounting hidden source controls. Leaving the record withdraws its old body.
  useLayoutEffect(() => { if (!presentationVisible) results.clear(); }, [presentationVisible]);
  useLayoutEffect(() => { selectResult(''); }, [selectionOwner]);
  useLayoutEffect(() => {
    navigationIntent.current++; faultOrigin.current = null; setFaultDestination(null);
  }, [owner, session, visible, presentationVisible, focusResult]);

  const models = snapshot.steps.filter(step => step.kind === 'model');
  const failed = models.filter(step => step.status === 'failed' || step.status === 'unknown');
  const saved = new Map<string, SavedResult>();
  for (const step of models) if (step.resultId) {
    const record = { runId: step.runId, resultId: step.resultId };
    const key = resultKey(record);
    if (key !== currentResultKey) saved.set(key, record);
  }

  const verifyTask = async (signal: AbortSignal, check: () => void) => {
    if (!taskId) throw Error('AI_SCOPE_CHANGED');
    check();
    const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
    const value = await aiConversationsApi.admission(query, signal);
    const verified = validateAiConversationAdmissionDraft(value, query);
    if (verified && value.result && !displaySame(value.result, turn)) {
      if (!session.aborted && currentSessionSignal() === session && admissionScope.current.owner === owner)
        admissionScope.current.onAdmissionChanged();
      throw Error('AI_REVISION_CONFLICT');
    }
    check();
    if (!verified) throw Error('AI_REVISION_CONFLICT');
    if (!value.result) throw Error('AI_RESULT_UNKNOWN');
    const latest = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId, signal), taskId); check();
    if (taskCenterSnapshotKey(latest) !== basis) throw Error('AI_REVISION_CONFLICT');
  };
  const recoveryStep = (reference: RecoveryModelResult) => models.filter(step => step.kind === 'model' && step.runId === reference.runId
    && step.stepId === reference.stepId && step.revision === reference.stepRevision && step.status === 'unknown' && step.resultId === undefined);
  const loadResult = async (reference: SavedResult, signal: AbortSignal,
    lookup?: { recovery: RecoveryModelResult } | { evidence: PlanModelResultEvidence }): Promise<ModelMaterial> => {
    const key = resultKey(reference);
    const recovery = lookup && 'recovery' in lookup ? lookup.recovery : undefined;
    const evidence = lookup && 'evidence' in lookup ? lookup.evidence : undefined;
    if (!taskId || !active() || !lookup && !saved.has(key)) throw Error('AI_SCOPE_CHANGED');
    const steps = recovery ? recoveryStep(recovery) : models.filter(step => step.kind === 'model'
      && step.runId === reference.runId && step.resultId === reference.resultId);
    if (steps.length !== 1) throw Error('AI_RESOURCE_UNAVAILABLE');
    if (evidence && (evidence.runId !== reference.runId || evidence.stepId !== steps[0].stepId || evidence.resultId !== reference.resultId))
      throw Error('AI_REVISION_CONFLICT');
    const value = await aiTaskCenterApi.result(taskId, reference.resultId, signal);
    if (!value || value.contractVersion !== AI_TASK_DRAFT_VERSION || value.taskId !== taskId || value.sceneCode !== turn.capabilityCode
      || value.runId !== reference.runId || value.resultId !== reference.resultId
      || recovery && value.status !== 'unknown'
      || value.execution !== 'read_only_no_start_no_reconnect_side_effect' || value.businessExecution !== 'not_inferred_from_model_result'
      || !['available', 'stale', 'unknown', 'failed'].includes(value.status) || !formatTimestamp(value.observedAt).available
      || (value.status === 'available' ? !value.text || value.text.trust !== 'unverified_model_text_not_execution_evidence'
        || typeof value.text.value !== 'string' || new TextEncoder().encode(value.text.value).byteLength > 131072 : value.text !== null))
      throw Error('AI_RESOURCE_UNAVAILABLE');
    const { contractVersion, runId, resultId, sceneCode, status, text, model, observedAt, businessExecution, execution } = value;
    if (model !== undefined && (!isAiGatewayModelObservation(model) || model.state === 'observed'
      && (model.runId !== runId || model.stepId !== steps[0].stepId || status === 'available' && model.resultStatus !== 'completed')))
      throw Error('AI_RESOURCE_UNAVAILABLE');
    const sources = readResultSources(value);
    if (evidence && (status !== 'available' || await commandHash({ taskId, runId, resultId, sceneCode, status, text, sources: value.sources })
      !== evidence.observationHash)) throw Error('AI_REVISION_CONFLICT');
    return { contractVersion, taskId, runId, resultId, sceneCode, status, text, sources,
      ...(model ? { model } : {}), observedAt, businessExecution, execution, ...(evidence ? { planEvidence: evidence } : {}) };
  };
  const readResult = async (reference: SavedResult, readCurrent = () => true, evidence?: PlanModelResultEvidence) => {
    const key = resultKey(reference);
    if (!taskId || !active() || !readCurrent() || results.reading() || !evidence && !saved.has(key)) throw Error('AI_SCOPE_CHANGED');
    selectResult(key);
    onSelectedResultChange?.(reference);
    return results.read(verifyTask, signal => loadResult(reference, signal, evidence ? { evidence } : undefined), readCurrent);
  };
  const readRecoveryResult = async (reference: RecoveryModelResult, readCurrent: () => boolean) => {
    const key = resultKey(reference);
    if (!taskId || !active() || !readCurrent() || results.reading() || recoveryStep(reference).length !== 1)
      throw Error('AI_SCOPE_CHANGED');
    selectResult(key);
    onSelectedResultChange?.({ runId: reference.runId, resultId: reference.resultId });
    return results.read(verifyTask, signal => loadResult(reference, signal, { recovery: reference }), readCurrent);
  };
  const readFaultResult = async (fault: Fault, origin: Element) => {
    const faults = diagnosis.material, reference = fault.result, intent = ++navigationIntent.current;
    const selected = () => intent === navigationIntent.current && presentationVisible && active() && !!faults
      && diagnosis.hasMaterial(faults) && faults.faults.includes(fault);
    if (!selected() || !reference || !origin.isConnected || !saved.has(resultKey(reference))) throw Error('AI_SCOPE_CHANGED');
    setFaultDestination(null);
    await readResult(reference, selected);
    if (!selected()) throw Error('AI_SCOPE_CHANGED');
    setFaultDestination({ owner, reference, origin, current: selected });
  };
  const readFailures = () => {
    if (!taskId || !failed.length) return Promise.reject(Error('AI_SCOPE_CHANGED'));
    return diagnosis.read(verifyTask, async signal => {
      const report = validateTaskRuntimeObservation(await aiTaskCenterApi.performance(taskId, signal), taskId);
      if (report.task.sceneCode !== snapshot.sceneCode || report.task.sceneVersion !== snapshot.sceneVersion
        || report.task.revision !== snapshot.revision || report.task.status !== snapshot.status
        || report.faults && report.faults.events.taskTimeline.taskCursor !== snapshot.cursor) throw Error('AI_REVISION_CONFLICT');
      const workerFaults = report.faults?.worker.faults.items ?? [], budget = report.budgetAdmission;
      const faults = failed.map(step => {
        const row = workerFaults.find(item => item.runId === step.runId && item.stepId === step.stepId
          && item.revision === step.revision && item.status === step.status);
        // Rejections prove only the listed calls. An earlier rejection on the
        // same Step does not classify its latest failure or unknown outcome.
        const budgetRejections = (budget?.denials ?? []).filter(item => item.runId === step.runId && item.stepId === step.stepId)
          .map(({ invocationId, callId, observedAt }) => ({ invocationId, callId, observedAt }));
        const description: [string, string] = step.status === 'unknown' ? ['原调用结果待核对', 'Original call outcome is unknown']
          : (row?.errorCode ? faultLabels.get(row.errorCode) : undefined) ?? ['原步骤失败，具体原因未核实', 'The original step failed; the reason is unverified'];
        return { runId: step.runId, stepId: step.stepId, unknown: step.status === 'unknown',
          budgetRejected: step.status === 'failed' && row?.errorCode === 'AI_BUDGET_EXCEEDED', description, budgetRejections,
          result: step.resultId ? { runId: step.runId, resultId: step.resultId } : null };
      });
      return { faults, budgetCoverage: !budget ? 'unavailable' : budget.truncated ? 'truncated' : 'recorded' };
    });
  };
  useImperativeHandle(ref, () => ({ readResult, readRecoveryResult }));
  const material = results.material;
  const selectionKey = selectedResult === undefined ? selectedKey : selectedResult ? resultKey(selectedResult) : '';
  const selected = saved.get(selectionKey);
  const resultFocus = faultDestination?.owner === owner ? faultDestination : focusResult;
  const resultPanel = useRef<HTMLDivElement>(null), focusedResult = useRef<ResultFocus | undefined>(undefined);
  useLayoutEffect(() => {
    if (!presentationVisible || !resultFocus?.origin || focusedResult.current === resultFocus || resultFocus.current?.() === false || !material
      || resultKey(material) !== resultKey(resultFocus.reference)) return;
    const frame = requestAnimationFrame(() => {
      const panel = resultPanel.current;
      if (!panel?.isConnected || !results.hasMaterial(material) || resultFocus.current?.() === false) return;
      focusedResult.current = resultFocus;
      const focused = panel.ownerDocument.activeElement;
      if (focused === resultFocus.origin || focused === panel.ownerDocument.body) {
        panel.focus({ preventScroll: true });
        panel.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [resultFocus, material, presentationVisible]);

  if (!visible || !presentationVisible || !matchesTurn || (!saved.size && !failed.length && !material)) return null;
  const resultLabel = label('已登记的模型结果', 'Registered model results');
  const faultReport = diagnosis.material;
  const preserveInteraction = () => { navigationIntent.current++; setFaultDestination(null); };
  return <section aria-label={label('原模型记录', 'Original model records')}
    onPointerDownCapture={preserveInteraction} onKeyDownCapture={preserveInteraction} onFocusCapture={preserveInteraction}>
    {saved.size > 0 && <div className="panel-toolbar" aria-busy={results.busy}>
      <Select aria-label={resultLabel} placeholder={resultLabel} value={selected ? selectionKey : undefined} disabled={results.busy}
        options={[...saved].map(([value, record]) => ({ value, label: safeDisplayText(record.resultId, 191) }))}
        onChange={key => {
          if (!active() || results.reading() || !saved.has(key)) return;
          selectResult(key);
          onSelectedResultChange?.(saved.get(key)!);
          results.clear();
        }} />
      <ActionButton variant="secondary" label={label('读取原结果', 'Read original result')} disabled={results.busy || !selected}
        successLabel={label('已读取原记录', 'Original record read')} onAction={() => selected ? readResult(selected) : Promise.reject(Error('AI_SCOPE_CHANGED'))} />
    </div>}
    {results.error && <Alert type="warning" title={label('所选原模型结果暂时不可读取。', 'The selected original model result could not be read.')} />}
    {material && <div ref={resultPanel} tabIndex={-1} role="group" aria-label={label('已保存的原模型结果', 'Saved original model result')}>
      <dl className="agent-original-record">
        <div><dt>{label('原运行与结果', 'Original run and result')}</dt>
          <dd>{safeDisplayText(material.runId, 191)} · {safeDisplayText(material.resultId, 191)}</dd></div>
        <div><dt>{label('观察时间', 'Observed at')}</dt><dd>{formatTimestamp(material.observedAt).value}</dd></div>
        <div><dt>{label('状态', 'Status')}</dt><dd>{label(...resultStatuses[material.status])}</dd></div>
      </dl>
      <TaskModelSummary result={material} details />
      {onOpenPlan && (saved.has(resultKey(material)) || resultKey(material) === currentResultKey) && <Button size="small" variant="outlined" onClick={event => {
        if (active() && results.hasMaterial(material)) onOpenPlan(material, event.currentTarget);
      }}>{label('查看原计划步骤', 'View original plan step')}</Button>}
      {material.text && <ModelText text={material.text.value} />}
      {material.status === 'available' && material.text && <div className="panel-toolbar">
        <ConversationModelCopy identity={owner} result={material} current={() => presentationVisible && results.hasMaterial(material)}
          read={async (signal, check) => {
            let checkingTask = true;
            try {
              await verifyTask(signal, check); check(); checkingTask = false;
              const value = await loadResult(material, signal, material.planEvidence ? { evidence: material.planEvidence } : undefined); check();
              checkingTask = true; await verifyTask(signal, check); check();
              return value;
            } catch (error) {
              if (checkingTask && active() && conversationReadAccessDenied(error, !signal.aborted && results.hasMaterial(material))) onAccessDenied();
              throw error;
            }
          }} onUnavailable={error => { if (conversationReceiptUnavailable(error)) results.unavailable(material); }} />
      </div>}
      <ConversationResultSources result={material} current={() => results.hasMaterial(material)}
        onUnavailable={() => results.unavailable(material)} />
    </div>}
    {failed.length > 0 && <section ref={diagnosisRef} tabIndex={diagnosisRef ? -1 : undefined}
      aria-label={label('原模型调用核对', 'Original model call verification')} aria-busy={diagnosis.busy}>
      <ActionButton variant="secondary" disabled={diagnosis.busy} onAction={readFailures}
        label={label('核对原模型调用原因', 'Check the original model call')} successLabel={label('已读取原诊断', 'Original diagnostics read')} />
      {diagnosis.error && <Alert type="warning" title={label('原调用原因暂不可核实。', 'The original call reason could not be verified.')} />}
      {faultReport?.budgetCoverage === 'unavailable' && <p className="operator-caption">
        {label('原诊断未提供预算拒绝记录。', 'The original diagnostics did not report budget rejections.')}</p>}
      {faultReport?.budgetCoverage === 'truncated' && <p className="operator-caption">
        {label('原诊断仅覆盖部分调用，预算记录也限于该范围。', 'The original diagnostics cover only part of the calls. Budget records have the same limit.')}</p>}
      {faultReport && <dl className="agent-original-record">{faultReport.faults.map(fault => <div key={JSON.stringify([fault.runId, fault.stepId])}>
        <dt>{safeDisplayText(fault.runId, 191)} · {safeDisplayText(fault.stepId, 191)}</dt><dd>{label(...fault.description)}
           {fault.budgetRejections.length > 0 && <div><p>{label('该步骤的原预算准入拒绝', 'Original budget admission rejections for this step')}</p>
             <ul>{fault.budgetRejections.map(item => <li key={item.invocationId}>{safeDisplayText(item.callId, 191)} · <time
               dateTime={item.observedAt}>{formatTimestamp(item.observedAt).value}</time></li>)}</ul></div>}
           {fault.result && saved.has(resultKey(fault.result)) && <ActionButton variant="secondary"
             label={label('核对该步骤原结果', 'Read this step’s original result')} pendingLabel={label('核对中…', 'Checking…')}
             disabled={results.busy || diagnosis.busy}
             onClickCapture={event => { faultOrigin.current = { fault, element: event.currentTarget }; }}
             onAction={() => faultOrigin.current?.fault === fault
               ? readFaultResult(fault, faultOrigin.current.element) : Promise.reject(Error('AI_SCOPE_CHANGED'))} />}
           {fault.result && resultKey(fault.result) === currentResultKey && onOpenCurrentResult
             && <Button size="small" variant="outlined" onClick={event => {
               if (fault.result && diagnosis.hasMaterial(faultReport)) onOpenCurrentResult(fault.result, event.currentTarget);
             }}>{label('查看本轮原结果', 'View this turn’s original result')}</Button>}
         </dd>
      </div>)}</dl>}
      {faultReport?.faults.some(fault => fault.unknown || fault.budgetRejected || fault.budgetRejections.length > 0) && onOpenUsage
        && <Button size="small" variant="outlined" onClick={event => {
          if (diagnosis.hasMaterial(faultReport)) onOpenUsage(event.currentTarget);
        }}>{label('查看原用量记录', 'View original usage records')}</Button>}
    </section>}
  </section>;
}
