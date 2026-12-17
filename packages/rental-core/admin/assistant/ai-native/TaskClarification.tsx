import type { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
type AiTaskCenterApi = ReturnType<typeof createAiTaskCenterApi>;
import { useRentalAssistant } from "../host";
/** Human answers to the original persisted question. Workbench values remain
 * candidates until fixed host review; the full question is read again before
 * submission. Field feedback uses the original answer validator. Unknown locks
 * resubmission and storage retains references only. A targeted entry never
 * adopts a successor question; the original submission receipt stays readable. */
import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ForwardedRef } from 'react';
import { AI_TASK_INPUT_DRAFT_VERSION, isAiTaskInputContractDraft, isAiTaskInputSubmissionDraft,
  validateAiTaskInputAnswersDraft, type AiTaskClarificationObservationDraft,
  type AiTaskClarificationProgressDraft, type AiTaskInputSubmissionDraft, type AiTaskClarificationReceiptQueryDraft,
  type AiTaskInputContractDraft, type AiTaskInputFieldDraft } from '@rental-os/shared';

import { useAiManagementLocale as useLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { ActionButton, Alert, Button, ConfirmAction, Input, Select } from "@rental-os/platform-admin/ui";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { useVisibleObservationHost } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { displaySame } from "@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host";
import { conversationPresentationInterrupted, conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import { useOriginalExecutionConfirmation } from './useOriginalExecutionConfirmation';
import { reviewDraftSignal } from './review-draft-lifetime';
import { inspectWorkbenchInputCandidate, preserveWorkbenchQuestionDraft,
  type WorkbenchInputCandidateReview } from './workbench-input-review-session';

type Question = NonNullable<AiTaskClarificationObservationDraft['input']>;
type QuestionReference = Pick<Question, 'requestId' | 'revision'>;
/** A presentation target from an original read. It cannot load a question,
 * change an answer or authorize submission. */
export type TaskInputFocusTarget = {
  taskId: string;
  contract: Pick<AiTaskInputContractDraft, 'code' | 'version'>;
  field: Pick<AiTaskInputFieldDraft, 'fieldId' | 'target'>;
};
export type TaskClarificationHandle = { focusField(origin: Element, target: TaskInputFocusTarget): boolean };
type ReceiptReference = AiTaskClarificationReceiptQueryDraft['reference'];
type HiddenQuestionDraft = { owner: string; requestId: string; revision: number; text: Record<string, string> };
type PendingAnswer = { owner: string; reference: ReceiptReference; text: Record<string, string> };
// GUI navigation and visibility loss can unmount this editor. Keep human edits
// and explicitly adopted fields until this session reads the same question.
const hiddenQuestionDrafts = new WeakMap<AbortSignal, HiddenQuestionDraft>();
const clearHiddenQuestionDraft = (event: Event) => { if (event.target instanceof AbortSignal) hiddenQuestionDrafts.delete(event.target); };
const pendingAnswers = new WeakMap<AbortSignal, PendingAnswer>();
const clearPendingAnswer = (event: Event) => { if (event.target instanceof AbortSignal) pendingAnswers.delete(event.target); };
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/u.test(value);
function savedReference(key: string, taskId: string): ReceiptReference | 'invalid' | null {
  try {
    const raw = sessionStorage.getItem(key); if (raw === null) return null;
    if (!raw || raw.length > 512) return 'invalid';
    const value = JSON.parse(raw);
    return value && Object.keys(value).length === 3 && id(value.requestId) && Number.isInteger(value.expectedRevision)
      && value.expectedRevision >= 1 && value.expectedRevision <= 4294967294 && typeof value.submissionKey === 'string'
      && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value.submissionKey) ? { taskId, ...value } : 'invalid';
  } catch { return 'invalid'; }
}
function clarificationAnswers(input: Question, draft: Record<string, string>): AiTaskInputSubmissionDraft['answers'] {
  return input.contract.fields.flatMap(field => {
    const value = draft[field.fieldId];
    if (value === undefined || value === '') return [];
    return [{ fieldId: field.fieldId, value: field.kind === 'integer' && /^[1-9][0-9]*$/u.test(value) ? Number(value) : value }];
  });
}
export function prepareTaskClarificationAnswer(taskId: string, input: Question, draft: Record<string, string>, submissionKey: string): AiTaskInputSubmissionDraft {
  if (!id(taskId) || !isAiTaskInputContractDraft(input.contract) || !Number.isFinite(Date.parse(input.expiresAt))
    || Date.parse(input.expiresAt) <= Date.now()) throw Error('AI_INVALID_INPUT');
  const answers = clarificationAnswers(input, draft);
  const submission = { draftVersion: AI_TASK_INPUT_DRAFT_VERSION, taskId, requestId: input.requestId,
    expectedRevision: input.revision, submissionKey, answers };
  if (!isAiTaskInputSubmissionDraft(submission) || !validateAiTaskInputAnswersDraft(input.contract, answers)) throw Error('AI_INVALID_INPUT');
  return structuredClone(submission);
}
function question(value: AiTaskClarificationObservationDraft, taskId: string): Question | null {
  if (value?.taskId !== taskId || value.execution !== 'read_only_no_start_no_reconnect_side_effect') throw Error('AI_RESOURCE_UNAVAILABLE');
  if (value.input === null) return null;
  const input = value.input;
  if (!input || !id(input.requestId) || !Number.isInteger(input.revision) || input.revision < 1 || input.revision > 4294967294
    || !Number.isFinite(Date.parse(input.expiresAt)) || !isAiTaskInputContractDraft(input.contract)) throw Error('AI_RESOURCE_UNAVAILABLE');
  return structuredClone(input);
}
function matchesQuestionReference(value: Question | null, expected: QuestionReference): value is Question {
  return value !== null && value.requestId === expected.requestId && value.revision === expected.revision;
}
function matchesOpenQuestion(value: Question | null, expected: QuestionReference): value is Question {
  return matchesQuestionReference(value, expected) && Date.parse(value.expiresAt) > Date.now();
}
function matchesReceiptQuestion(reference: ReceiptReference, expected: QuestionReference | null) {
  return !expected || reference.requestId === expected.requestId && reference.expectedRevision === expected.revision;
}
export function validateTaskClarificationProgress(value: AiTaskClarificationProgressDraft, original: Pick<AiTaskInputSubmissionDraft, 'taskId' | 'requestId'>) {
  if (value?.taskId !== original.taskId || value.requestId !== original.requestId || value.automaticRetry !== false
    || value.businessExecution !== 'not_inferred_from_input' || !value.receipt || !value.continuation) throw Error('AI_RESULT_UNKNOWN');
  const receipt = value.receipt;
  if (receipt.state !== 'not_observed' && (receipt.state !== 'observed' || !id(receipt.receiptId)
    || !Number.isInteger(receipt.taskRevision) || receipt.taskRevision < 1 || receipt.taskRevision > 4294967294
    || receipt.runId !== null && !id(receipt.runId) || receipt.replayed !== null && typeof receipt.replayed !== 'boolean')) throw Error('AI_RESULT_UNKNOWN');
  const next = value.continuation;
  if (!['not_attempted', 'not_started', 'unavailable', 'run_outcome'].includes(next.kind)
    || next.kind === 'run_outcome' && !['succeeded', 'partially_succeeded', 'paused', 'cancel_requested', 'cancelled', 'unknown', 'unavailable', 'failed'].includes(next.status))
    throw Error('AI_RESULT_UNKNOWN');
  return structuredClone(value);
}
export const TaskClarification = forwardRef(function TaskClarification({ taskId, identity, current, onAccessDenied, onReceiptChange, candidateReview, onCandidateReviewed,
  visibleConversation, observationKey = '', newWorkAllowed = true, readOnReturn, expectedQuestion }: {
  taskId: string; identity: string; current: () => boolean; onAccessDenied: () => void;
  onReceiptChange?: (value: { reference: ReceiptReference; receiptId: string; runId?: string } | null) => void;
  candidateReview?: WorkbenchInputCandidateReview | null;
  onCandidateReviewed?: (status: 'adopted' | 'conflict') => void;
  visibleConversation?: Readonly<{ conversationId: string; turnId: string }>;
  observationKey?: string;
  newWorkAllowed?: boolean;
  readOnReturn?: object;
  expectedQuestion?: QuestionReference;
}, ref: ForwardedRef<TaskClarificationHandle>) {
  const { aiTaskCenterApi, currentSessionSignal } = useRentalAssistant();
  const sessionSignal = reviewDraftSignal(currentSessionSignal(), identity, taskId);
  const hiddenOwner = visibleConversation && JSON.stringify([identity, taskId, visibleConversation.conversationId, visibleConversation.turnId]);
  const pendingOwner = hiddenOwner ?? JSON.stringify([identity, taskId]);

  const visible = useVisibleObservationHost();
  const { locale, t } = useLocale(), label = useId(), key = `ai-task-input:${identity}:${taskId}`;
  const text = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const requestId = expectedQuestion?.requestId, revision = expectedQuestion?.revision;
  const selectedQuestion = useMemo(() => requestId === undefined || revision === undefined ? null : { requestId, revision }, [requestId, revision]);
  const [readInput, setInput] = useState<Question | null>(null), [loaded, setLoaded] = useState(false);
  const [inputBasis, setInputBasis] = useState<{ watermark: string; target: QuestionReference | null }>({ watermark: observationKey, target: null });
  const selectionRead = loaded && inputBasis.target === selectedQuestion && inputBasis.watermark === observationKey;
  const showQuestion = !selectedQuestion || newWorkAllowed;
  const input = selectedQuestion ? showQuestion && selectionRead && matchesOpenQuestion(readInput, selectedQuestion) ? readInput : null : readInput;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [draftConflict, setDraftConflict] = useState(false);
  const [candidateConflict, setCandidateConflict] = useState<'fields' | 'values' | null>(null);
  const [original, setOriginal] = useState<AiTaskInputSubmissionDraft | null>(null);
  const [saved, setSaved] = useState(() => savedReference(key, taskId));
  const [locked, setLocked] = useState(() => { try { return sessionStorage.getItem(key) !== null; } catch { return true; } });
  const receiptScope = useMemo(() => selectedQuestion ? {} : null, [taskId, identity, sessionSignal, selectedQuestion, observationKey, showQuestion]);
  const currentReceiptScope = useRef(receiptScope); currentReceiptScope.current = receiptScope;
  const [receipt, setReceipt] = useState<(AiTaskClarificationProgressDraft & { reference: ReceiptReference; scope: object | null }) | null>(null);
  const [error, setError] = useState(false), [busy, setBusy] = useState(false);
  const [checkedInput, setCheckedInput] = useState<Question | null>(null);
  const [fieldNavigationUnavailable, setFieldNavigationUnavailable] = useState(false);
  const answerFields = useRef<HTMLFieldSetElement>(null);
  const flight = useRef<AbortController | null>(null), mounted = useRef(true), owner = useRef({ taskId, identity });
  const draftBasis = useRef<Question | null>(null);
  const typed = useRef<Record<string, string>>({});
  const observed = useRef(observationKey); observed.current = observationKey;
  const materialObservation = useRef(observationKey), readBasis = useRef<string | null>(null);
  const active = useRef({ taskId, identity, current, onAccessDenied, onReceiptChange, candidateReview, onCandidateReviewed,
    visibleConversation, newWorkAllowed, selectedQuestion });
  active.current = { taskId, identity, current, onAccessDenied, onReceiptChange, candidateReview, onCandidateReviewed,
    visibleConversation, newWorkAllowed, selectedQuestion };
  const dropHiddenDraft = (expected: QuestionReference | null = null) => {
    const parked = hiddenQuestionDrafts.get(sessionSignal);
    if (hiddenOwner && parked?.owner === hiddenOwner && (!expected || parked.requestId === expected.requestId && parked.revision === expected.revision))
      hiddenQuestionDrafts.delete(sessionSignal);
  };
  useEffect(() => {
    owner.current = { taskId, identity }; mounted.current = true;
    draftBasis.current = null; typed.current = {};
    const parked = hiddenQuestionDrafts.get(sessionSignal);
    if (hiddenOwner && parked && parked.owner !== hiddenOwner) hiddenQuestionDrafts.delete(sessionSignal);
    setInput(null); setLoaded(false); setDraft({}); setDraftConflict(false); setCandidateConflict(null); setCheckedInput(null);
    setFieldNavigationUnavailable(false);
    setOriginal(null); setReceipt(null); setError(false); setBusy(false); setSaved(savedReference(key, taskId));
    try { setLocked(sessionStorage.getItem(key) !== null); } catch { setLocked(true); }
    const park = () => {
      const basis = draftBasis.current;
      if (hiddenOwner && basis && owns() && Date.parse(basis.expiresAt) > Date.now()
        && Object.keys(typed.current).length && savedReference(key, taskId) === null) {
        hiddenQuestionDrafts.set(sessionSignal, { owner: hiddenOwner, requestId: basis.requestId, revision: basis.revision, text: { ...typed.current } });
        sessionSignal.addEventListener('abort', clearHiddenQuestionDraft, { once: true });
      }
    };
    const hidden = () => {
      if (!document.hidden) return;
      park();
      flight.current?.abort(); flight.current = null; readBasis.current = null; setInput(null); setCheckedInput(null); setLoaded(false); setBusy(false);
    };
    const revoke = () => {
      flight.current?.abort(); flight.current = null; readBasis.current = null;
      draftBasis.current = null; typed.current = {}; dropHiddenDraft(); pendingAnswers.delete(sessionSignal);
      setCheckedInput(null); setFieldNavigationUnavailable(false);
      setInput(null); setLoaded(false); setDraft({}); setOriginal(null); setReceipt(null); setBusy(false);
      setDraftConflict(false); setCandidateConflict(null); setError(false);
    };
    document.addEventListener('visibilitychange', hidden); sessionSignal.addEventListener('abort', revoke);
    return () => { park(); mounted.current = false; flight.current?.abort(); flight.current = null; readBasis.current = null; draftBasis.current = null;
      document.removeEventListener('visibilitychange', hidden); sessionSignal.removeEventListener('abort', revoke); };
  }, [taskId, identity, key, hiddenOwner, sessionSignal]);
  useEffect(() => {
    if (materialObservation.current === observationKey) return;
    materialObservation.current = observationKey;
    // A task watermark is not a replacement question contract. Keep the user's
    // fields mounted, but require the original question read before submitting.
    if (readBasis.current !== null) { flight.current?.abort(); flight.current = null; readBasis.current = null; setBusy(false); }
    setLoaded(false); setError(false); active.current.onReceiptChange?.(null);
  }, [observationKey]);
  useEffect(() => {
    setReceipt(previous => previous?.scope === receiptScope ? previous : null);
  }, [receiptScope]);
  const owns = () => mounted.current && !sessionSignal.aborted && active.current.taskId === taskId && active.current.identity === identity
    && owner.current.taskId === taskId && owner.current.identity === identity
    && active.current.visibleConversation?.conversationId === visibleConversation?.conversationId
    && active.current.visibleConversation?.turnId === visibleConversation?.turnId;
  const permitted = () => owns() && !document.hidden && active.current.current();
  const same = (signal?: AbortSignal) => permitted() && !signal?.aborted
    && (readBasis.current === null || readBasis.current === observed.current);
  const selectionCurrent = () => active.current.selectedQuestion === selectedQuestion;
  const permittedNow = permitted();
  useLayoutEffect(() => {
    if (permittedNow || readBasis.current === null) return;
    flight.current?.abort(); flight.current = null; readBasis.current = null; setBusy(false);
  }, [permittedNow]);
  useLayoutEffect(() => {
    // An original operation can already be in flight. Only cancel reads and
    // the verification before the answer's operation reference is recorded.
    if (readBasis.current === null) return;
    flight.current?.abort(); flight.current = null; readBasis.current = null; setBusy(false);
  }, [selectedQuestion, showQuestion]);
  useEffect(() => {
    if (!selectedQuestion || !input) return;
    let timer: number | undefined;
    const checkExpiry = () => {
      const remaining = Date.parse(input.expiresAt) - Date.now();
      if (remaining > 0) timer = window.setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
      else if (selectionCurrent()) setInput(value => value === input ? null : value);
    };
    checkExpiry();
    return () => window.clearTimeout(timer);
  }, [input, selectedQuestion]);
  const questionCurrent = () => selectionCurrent() && (!selectedQuestion || active.current.newWorkAllowed)
    && !!input && inputBasis.watermark === observed.current
    && Date.parse(input.expiresAt) > Date.now();
  const editField = (fieldId: string, value: string) => {
    if (!same() || !selectionCurrent() || locked || flight.current || selectedQuestion && !questionCurrent()) return;
    typed.current[fieldId] = value;
    setDraft(previous => ({ ...previous, [fieldId]: value }));
  };
  const withdrawQuestion = () => {
    setInput(null); setInputBasis({ watermark: observed.current, target: selectedQuestion }); setLoaded(true);
    setCandidateConflict(null); setCheckedInput(null);
  };
  const retainQuestion = (value: Question | null, offered: Parameters<typeof preserveWorkbenchQuestionDraft>[2] = []) => {
    // Absence of a successor question is not a replacement field contract.
    // Keep still-legal local input under its previous basis, with no submission
    // surface, until an actual new question can independently validate it.
    const previousBasis = input ?? draftBasis.current;
    const parked = value && hiddenOwner ? hiddenQuestionDrafts.get(sessionSignal) : undefined;
    const sameParkedQuestion = value && parked && parked.owner === hiddenOwner && parked.requestId === value.requestId && parked.revision === value.revision;
    if (parked && parked.owner === hiddenOwner && (!selectedQuestion || sameParkedQuestion)) dropHiddenDraft();
    const previousDraft = !selectedQuestion || matchesQuestionReference(previousBasis, selectedQuestion) ? draft : {};
    const restored = value && parked && sameParkedQuestion && Date.parse(value.expiresAt) > Date.now() && savedReference(key, taskId) === null
      ? Object.fromEntries(value.contract.fields.flatMap(({ fieldId }) =>
        Object.hasOwn(parked.text, fieldId) ? [[fieldId, previousDraft[fieldId] ?? parked.text[fieldId]]] : [])) : {};
    const kept = preserveWorkbenchQuestionDraft(value ?? previousBasis, { ...restored, ...previousDraft }, offered);
    const sameQuestion = Boolean(value && previousBasis && displaySame(previousBasis, value));
    // A reread of the same question preserves unfinished human input, including
    // invalid text. The shared validator still gates submission of that text.
    const manual = sameQuestion ? { ...typed.current, ...restored } : restored;
    const conflicts = new Set(kept.conflicts);
    for (const answer of offered) {
      if (Object.hasOwn(manual, answer.fieldId) && manual[answer.fieldId] !== String(answer.value)) conflicts.add(answer.fieldId);
    }
    const result = { ...kept, draft: { ...kept.draft, ...manual }, conflicts: [...conflicts] };
    if (value && previousBasis && !sameQuestion) typed.current = {};
    typed.current = { ...typed.current, ...restored, ...(offered.length ? result.draft : {}) };
    if (value) draftBasis.current = value;
    setDraft(result.draft); setInput(value); setInputBasis({ watermark: observed.current, target: selectedQuestion }); setLoaded(true); setCheckedInput(null);
    setDraftConflict(kept.rejected.some(field => !Object.hasOwn(manual, field))
      || !selectedQuestion && !!previousBasis && !displaySame(previousBasis, value));
    return result;
  };
  useImperativeHandle(ref, () => ({
    focusField(origin, target) {
      if (!same() || flight.current || target.taskId !== taskId || !origin.isConnected || origin.closest('[hidden], [inert]')) return false;
      const ownerDocument = origin.ownerDocument;
      if (ownerDocument.activeElement !== origin && ownerDocument.activeElement !== ownerDocument.body) return false;
      const field = input?.contract.fields.find(value => value.fieldId === target.field.fieldId);
      // The task watermark, exact question contract and optional row binding
      // all belong to the displayed question. A different row cannot inherit
      // a request intended for another product with the same public field ID.
      if (!loaded || !input || !questionCurrent() || locked || !field || input.contract.code !== target.contract.code
        || input.contract.version !== target.contract.version || !displaySame(field.target ?? null, target.field.target ?? null)) {
        setFieldNavigationUnavailable(true);
        return false;
      }
      const root = answerFields.current, control = ownerDocument.getElementById(`${label}-${field.fieldId}`);
      if (!root?.isConnected || root.ownerDocument !== ownerDocument || root.disabled || !control || !root.contains(control)
        || control.closest('[hidden], [inert]') || control.matches(':disabled, [aria-disabled="true"]')) return false;
      setFieldNavigationUnavailable(false);
      control.focus({ preventScroll: true }); control.scrollIntoView({ block: 'nearest' });
      return true;
    },
  }));
  const expired = !!input && Date.parse(input.expiresAt) <= Date.now();
  const originalReference = saved && saved !== 'invalid' ? saved : null;
  const hasOriginal = !!originalReference && matchesReceiptQuestion(originalReference, selectedQuestion);
  const shownReceipt = hasOriginal && receipt && receipt.scope === receiptScope
    && displaySame(receipt.reference, saved) ? receipt : null;
  const retainedAnswer = pendingAnswers.get(sessionSignal);
  const pendingAnswer = hasOriginal && retainedAnswer?.owner === pendingOwner && displaySame(retainedAnswer.reference, originalReference)
    ? retainedAnswer : null;
  const answerText = pendingAnswer && input && questionCurrent() && matchesReceiptQuestion(pendingAnswer.reference, input)
    ? pendingAnswer.text : draft;
  const canContinue = newWorkAllowed && shownReceipt?.receipt.state === 'observed'
    && !(shownReceipt.continuation.kind === 'not_started' && shownReceipt.continuation.reason === 'quote_parameters_ready');
  const confirmationOwner = useMemo(() => ({ taskId, identity, hiddenOwner, sessionSignal, observationKey, selectedQuestion }),
    [taskId, identity, hiddenOwner, sessionSignal, observationKey, selectedQuestion]);
  const answers = input ? clarificationAnswers(input, draft) : [];
  const answersValid = Boolean(input && validateAiTaskInputAnswersDraft(input.contract, answers));
  const fieldIssues = new Map<string, string>();
  for (const field of input?.contract.fields ?? []) {
    const answer = answers.find(value => value.fieldId === field.fieldId);
    if (!answer) {
      if (field.required) fieldIssues.set(field.fieldId, text('请填写此必填项。', 'Complete this required field.'));
      continue;
    }
    if (validateAiTaskInputAnswersDraft({ ...input!.contract, fields: [field] }, [answer])) continue;
    let message: string;
    if (field.kind === 'choice') message = text('请从当前问题的选项中重新选择。', 'Choose an option from the current question.');
    else if (field.kind === 'integer') message = text(`请输入 ${field.minimum}–${field.maximum} 范围内的整数。`,
      `Enter an integer from ${field.minimum} to ${field.maximum}.`);
    else if (field.fieldId === 'starts_at' || field.fieldId === 'ends_at') message = text(
      '请输入完整 UTC 时间，如 2026-10-22T09:00:00.000Z。', 'Enter a complete UTC time, such as 2026-10-22T09:00:00.000Z.');
    else if (field.fieldId === 'usage_quantity') message = text('请按原问题要求填写有效用量。', 'Enter a usage quantity accepted by the original question.');
    else message = text(`请输入有效文字，最多 ${field.maxLength} 个字符。`, `Enter valid text of up to ${field.maxLength} characters.`);
    fieldIssues.set(field.fieldId, message);
  }
  const reviewAnswers = () => {
    if (!input || !questionCurrent() || !same() || locked || flight.current) return;
    setCheckedInput(input);
    const fieldId = fieldIssues.keys().next().value ?? input.contract.fields[0].fieldId;
    const root = answerFields.current, field = root?.ownerDocument.getElementById(`${label}-${fieldId}`);
    if (field && root?.contains(field)) {
      field.focus({ preventScroll: true }); field.scrollIntoView({ block: 'nearest' });
    }
  };
  const canSubmit = newWorkAllowed && questionCurrent() && !locked && answersValid;
  const answerPreparation = useMemo(() => ({ ready: canSubmit, busy, input, draft, owner: confirmationOwner }),
    [canSubmit, busy, input, draft, confirmationOwner]);
  const continuationPreparation = useMemo(() => ({ ready: canContinue, busy, receipt: shownReceipt, original, saved, owner: confirmationOwner }),
    [canContinue, busy, shownReceipt, original, saved, confirmationOwner]);
  const preparation = useRef({ answer: answerPreparation, continuation: continuationPreparation });
  preparation.current = { answer: answerPreparation, continuation: continuationPreparation };
  const submit = useOriginalExecutionConfirmation(answerPreparation, () => preparation.current.answer,
    () => !flight.current && same() && questionCurrent());
  const resume = useOriginalExecutionConfirmation(continuationPreparation, () => preparation.current.continuation,
    () => !flight.current && same() && selectionCurrent());
  const run = async (operation: 'read' | 'candidate' | 'submit' | 'receipt' | 'continue') => {
    if (flight.current || !same() || !selectionCurrent()) throw conversationPresentationInterrupted();
    if (!active.current.newWorkAllowed && operation !== 'receipt' && (operation !== 'read' || selectedQuestion))
      throw Error('AI_REVISION_CONFLICT');
    const controller = new AbortController(); flight.current = controller;
    // The confirmation's verification read is still retractable. After the
    // original reference is recorded, recovery stays on that reference.
    readBasis.current = operation === 'read' || operation === 'candidate' || operation === 'submit'
      || operation === 'receipt' && selectedQuestion ? observationKey : null;
    setBusy(true); setError(false); setFieldNavigationUnavailable(false);
    active.current.onReceiptChange?.(null);
    let visibleKey: string | null = null;
    const currentQuestionRead = () => same(controller.signal) && selectionCurrent() && (!selectedQuestion || active.current.newWorkAllowed);
    const currentOperationView = () => same(controller.signal) && selectionCurrent() && currentReceiptScope.current === receiptScope;
    const readQuestion = async () => {
      try { return question(await aiTaskCenterApi.input(taskId, controller.signal), taskId); }
      catch (failure) {
        if (selectedQuestion && currentQuestionRead() && conversationReceiptUnavailable(failure)
          && !conversationReadAccessDenied(failure, false)) withdrawQuestion();
        throw failure;
      }
    };
    try {
      if (operation === 'read' || operation === 'candidate') {
        setLoaded(false);
        const value = await readQuestion();
        if (!currentQuestionRead()) return;
        if (operation === 'candidate' && !active.current.newWorkAllowed) throw Error('AI_REVISION_CONFLICT');
        const storedMarker = sessionStorage.getItem(key);
        const stored = savedReference(key, taskId);
        setSaved(stored); setLocked(stored !== null);
        if (selectedQuestion && !matchesOpenQuestion(value, selectedQuestion)) {
          withdrawQuestion();
          if (operation === 'candidate') throw Error('AI_REVISION_CONFLICT');
          return;
        }
        // A new persisted request can be answered. Missing/consumed questions
        // never clear an uncertain submission or grant retry of its old key.
        // A damaged locator or an unobserved old submission stays closed even
        // when another question appears. Observe the original receipt first.
        if (!stored || stored === 'invalid') { setOriginal(null); setReceipt(null); }
        else if (!selectedQuestion && value && stored.requestId !== value.requestId && receipt?.receipt.state === 'observed'
          && displaySame(receipt.reference, stored)
          && !(receipt.continuation.kind === 'run_outcome' && receipt.continuation.status === 'unknown')) {
          // Another mounted consumer can replace the locator while this view
          // retains an earlier receipt. Only retire the exact observed value.
          if (sessionStorage.getItem(key) !== storedMarker) throw Error('AI_RESULT_UNKNOWN');
          sessionStorage.removeItem(key);
          const remaining = savedReference(key, taskId);
          setOriginal(null); setSaved(remaining); setReceipt(null); setLocked(remaining !== null);
        } else if (receipt && !displaySame(receipt.reference, stored)) {
          setOriginal(null); setReceipt(null);
        }
        if (stored && stored !== 'invalid' && value && !matchesReceiptQuestion(stored, value)
          && (receipt?.receipt.state !== 'observed' || !displaySame(receipt.reference, stored))) {
          withdrawQuestion();
          return;
        }
        if (operation === 'candidate') {
          const review = active.current.candidateReview;
          if (locked || stored || !review || review.candidate.binding.taskId !== taskId) throw Error('AI_RESULT_UNKNOWN');
          const currentReview = inspectWorkbenchInputCandidate(review.candidate, review.fieldMaterial, value);
          if (currentReview.status !== 'ready' || !displaySame(review.question, value)) {
            retainQuestion(value); setCandidateConflict('fields'); active.current.onCandidateReviewed?.('conflict');
            throw Error('AI_REVISION_CONFLICT');
          }
          const kept = retainQuestion(value, currentReview.candidate.answers);
          const conflict = kept.conflicts.length > 0 || kept.rejected.length > 0;
          setCandidateConflict(kept.conflicts.length ? 'values' : kept.rejected.length ? 'fields' : null);
          active.current.onCandidateReviewed?.(conflict ? 'conflict' : 'adopted');
          // Adoption only fills the original form. The separate fixed
          // confirmation below still owns the explicit human answer.
        } else { retainQuestion(value); setCandidateConflict(null); }
        return;
      }
      let submission = original;
      const currentReference = operation === 'submit' ? null : savedReference(key, taskId);
      if (operation !== 'submit') {
        setSaved(currentReference); setLocked(currentReference !== null);
        if (!currentReference || currentReference === 'invalid') throw Error('AI_RESOURCE_UNAVAILABLE');
        if (!matchesReceiptQuestion(currentReference, selectedQuestion)) throw Error('AI_REVISION_CONFLICT');
        if (operation === 'continue' && (shownReceipt?.receipt.state !== 'observed'
          || !displaySame(shownReceipt.reference, currentReference))) throw Error('AI_RESULT_UNKNOWN');
        if (submission && !displaySame(currentReference, { taskId, requestId: submission.requestId,
          expectedRevision: submission.expectedRevision, submissionKey: submission.submissionKey })) {
          submission = null; setOriginal(null);
        }
      }
      if (operation === 'submit') {
        if (!questionCurrent()) throw Error('AI_REVISION_CONFLICT');
        if (locked || !input || sessionStorage.getItem(key)) throw Error('AI_RESULT_UNKNOWN');
        const latest = await readQuestion();
        if (!currentQuestionRead()) throw conversationPresentationInterrupted();
        if (!active.current.newWorkAllowed) throw Error('AI_REVISION_CONFLICT');
        if (selectedQuestion && !matchesOpenQuestion(latest, selectedQuestion)) {
          withdrawQuestion();
          throw Error('AI_REVISION_CONFLICT');
        }
        if (!latest || !displaySame(input, latest)) { retainQuestion(latest); throw Error('AI_REVISION_CONFLICT'); }
        submission = prepareTaskClarificationAnswer(taskId, latest, draft, crypto.randomUUID());
        if (!currentQuestionRead() || sessionStorage.getItem(key) !== null) throw Error('AI_RESULT_UNKNOWN');
        const marker = JSON.stringify({ requestId: submission.requestId, expectedRevision: submission.expectedRevision, submissionKey: submission.submissionKey });
        sessionStorage.setItem(key, marker);
        if (sessionStorage.getItem(key) !== marker) throw Error('AI_RESOURCE_UNAVAILABLE');
        readBasis.current = null;
        const reference = { taskId, requestId: submission.requestId, expectedRevision: submission.expectedRevision, submissionKey: submission.submissionKey };
        // The journal keeps the original locator. Answer text stays in memory
        // until that exact receipt is observed or this review lifetime ends.
        pendingAnswers.set(sessionSignal, { owner: pendingOwner, reference,
          text: Object.fromEntries(submission.answers.map(({ fieldId, value }) => [fieldId, draft[fieldId] ?? String(value)])) });
        sessionSignal.addEventListener('abort', clearPendingAnswer, { once: true });
        typed.current = {}; dropHiddenDraft();
        setOriginal(submission); setSaved(reference); setLocked(true); setDraft({}); setInput(null);
      }
      const reference = submission ?? (currentReference !== 'invalid' ? currentReference : null);
      if (!reference || operation === 'submit' && !submission) throw Error('AI_RESOURCE_UNAVAILABLE');
      const resultReference = { taskId, requestId: reference.requestId, expectedRevision: reference.expectedRevision,
        submissionKey: reference.submissionKey };
      const resultCurrent = () => currentOperationView() && displaySame(savedReference(key, taskId), resultReference);
      if (operation === 'submit' && submission) visibleKey = visible?.begin({ taskId, trigger: 'original_input_resume',
        originKey: submission.requestId, ...visibleConversation }) ?? null;
      let result = validateTaskClarificationProgress(await (operation === 'receipt'
        ? aiTaskCenterApi.inputReceipt(submission ? { submission: structuredClone(submission) } : { reference: structuredClone(reference) }, controller.signal)
        : operation === 'submit' ? aiTaskCenterApi.resumeInput({ submission: structuredClone(submission!) }, controller.signal)
          : aiTaskCenterApi.continueInput(submission ? { submission: structuredClone(submission) } : { reference: structuredClone(reference) }, controller.signal)), reference);
      if (operation === 'submit' && visibleKey && resultCurrent() && result.receipt.state === 'observed' && !result.receipt.runId
        && result.continuation.kind === 'run_outcome' && ['succeeded', 'partially_succeeded', 'paused'].includes(result.continuation.status)) {
        // The submit acknowledgement carries the original receipt, while its
        // separate read attests the exact resumed Run for this live window.
        try {
          const observed = validateTaskClarificationProgress(await aiTaskCenterApi.inputReceipt({
            submission: structuredClone(submission!) }, controller.signal), reference);
          if (resultCurrent() && observed.receipt.state === 'observed' && observed.receipt.runId
            && observed.receipt.receiptId === result.receipt.receiptId && observed.receipt.taskRevision === result.receipt.taskRevision)
            result = { ...result, receipt: { ...result.receipt, runId: observed.receipt.runId } };
          else visible?.cancel(visibleKey);
        } catch (failure) {
          visible?.cancel(visibleKey);
          if (conversationReadAccessDenied(failure, same(controller.signal))) throw failure;
        }
      }
      if (!resultCurrent()) throw conversationPresentationInterrupted();
      if (result.receipt.state === 'observed' && result.receipt.runId
        && result.continuation.kind === 'run_outcome' && ['succeeded', 'partially_succeeded', 'paused'].includes(result.continuation.status))
        visible?.bindRun(visibleKey, result.receipt.runId);
      else visible?.cancel(visibleKey);
      setReceipt({ ...result, reference: resultReference, scope: receiptScope });
      if (result.receipt.state === 'observed') {
        if (displaySame(pendingAnswers.get(sessionSignal)?.reference, resultReference)) pendingAnswers.delete(sessionSignal);
        setOriginal(null);
        if (result.receipt.runId) active.current.onReceiptChange?.({ reference: resultReference,
          receiptId: result.receipt.receiptId, runId: result.receipt.runId });
      }
      if (operation === 'submit' && result.receipt.state !== 'observed') throw Error('AI_RESULT_UNKNOWN');
    } catch (failure) {
      visible?.cancel(visibleKey);
      if (currentOperationView()) { setError(true); setReceipt(null); }
      // A response may arrive after the pane was collapsed. Permanent denial
      // still retracts this exact owner's material; it cannot affect a new task.
      if (conversationReadAccessDenied(failure, currentOperationView())) {
        // GUI navigation may already have parked this owner's draft. A late
        // explicit refusal clears that draft without notifying another view.
        dropHiddenDraft(selectedQuestion);
        const pending = pendingAnswers.get(sessionSignal);
        if (pending?.owner === pendingOwner && matchesReceiptQuestion(pending.reference, selectedQuestion)) pendingAnswers.delete(sessionSignal);
        if (owns() && selectionCurrent()) {
          draftBasis.current = null; typed.current = {};
          setInput(null); setCheckedInput(null); setDraft({}); setOriginal(null); setReceipt(null); setLoaded(false); active.current.onAccessDenied();
        }
      }
      throw failure;
    } finally { if (flight.current === controller) { flight.current = null; readBasis.current = null; if (owns()) setBusy(false); } }
  };
  const handledReturn = useRef<{ trigger: object; target: QuestionReference | null; watermark: string | null } | undefined>(undefined);
  useEffect(() => {
    const watermark = selectedQuestion ? observationKey : null;
    if (!readOnReturn || !permittedNow || busy || !showQuestion && !hasOriginal
      || handledReturn.current?.trigger === readOnReturn && handledReturn.current.target === selectedQuestion
        && handledReturn.current.watermark === watermark) return;
    const frame = requestAnimationFrame(() => {
      if (!same() || !selectionCurrent() || flight.current || selectedQuestion && observed.current !== watermark) return;
      handledReturn.current = { trigger: readOnReturn, target: selectedQuestion, watermark };
      void run(hasOriginal ? 'receipt' : 'read').catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [readOnReturn, permittedNow, busy, hasOriginal, observationKey, selectedQuestion, showQuestion]);
  if (!same() || !showQuestion && !hasOriginal) return null;
  const availableCandidate = candidateReview && (!selectedQuestion || matchesOpenQuestion(candidateReview.question, selectedQuestion))
    ? candidateReview : null;
  return <section aria-label={t('原任务补充信息')} style={{ overflowWrap: 'anywhere' }}>
    {showQuestion && <p className="muted" id={`${label}-help`}>{t('提交回答会尝试继续原任务，可能产生模型用量。')}</p>}
    {showQuestion && fieldNavigationUnavailable && <p role="status" className="operator-caption">{text(
      '当前问题尚未核实该字段或其版本，请读取当前问题后核对。',
      'This field or its version has not been verified in the current question. Read the current question to review it.')}</p>}
    <div className="panel-toolbar">
      {showQuestion && <ActionButton label={selectedQuestion ? text('读取指定问题', 'Read the specified question') : t('读取当前问题')}
        pendingLabel={t('读取中…')} disabled={busy} onAction={() => run('read')} />}
      {showQuestion && availableCandidate?.candidate.binding.taskId === taskId && <ActionButton label={t('核对候选输入')}
        disabled={!newWorkAllowed || busy || locked || availableCandidate.status !== 'ready' || Date.parse(availableCandidate.expiresAt) <= Date.now()}
        onAction={() => run('candidate')} />}
      {hasOriginal && <ActionButton label={t('核对原回答收据')} pendingLabel={t('核对中…')} disabled={busy} onAction={() => run('receipt')} />}
      {canContinue && <ConfirmAction label={t('明确继续原任务')}
        prompt={t('按这份已保存的回答继续？仍须当前权限、原计划和累计限额；不会自动批准业务。')}
        doneLabel={t('已获得继续结果')} disabled={busy} onStateChange={resume.onStateChange} onConfirm={async () => {
          resume.requireCurrent();
          await run('continue');
        }} />}
    </div>
    {(!selectedQuestion || input) && (candidateConflict === 'fields' || availableCandidate?.status === 'conflict') && <Alert type="warning"
      title={t('候选与当前问题的字段或版本不符；已保留原输入，请按原问题核对。')} />}
    {(!selectedQuestion || input) && candidateConflict === 'values' && <Alert type="warning" title={t('候选与已填写内容不同；已保留原输入，请逐项核对。')} />}
    {(!selectedQuestion || input) && draftConflict && <Alert type="warning" title={t('当前问题已变化，合法输入已保留；请核对字段和候选后再明确提交。')} />}
    {input && inputBasis.watermark !== observationKey && <Alert type="warning" title={t('任务已有新进展，请重新读取当前问题；已填写内容保留，核对前不能提交。')} />}
    {showQuestion && selectedQuestion && selectionRead && !input && <Alert type="warning" title={text(
      '此补充事项已过期、已处理或版本已变化。请刷新原待办。', 'This clarification expired, was handled, or changed revision. Refresh the original pending items.')} />}
    {!selectedQuestion && loaded && !input && !locked && <p role="status">{t('当前没有待补充问题；没有记录不代表业务已完成。')}</p>}
    {input && <fieldset ref={answerFields} disabled={busy || locked || expired} aria-busy={busy} aria-describedby={`${label}-help${error ? ` ${label}-error` : ''}`}>
      <legend>{t('请明确补充')}</legend>
      <p>{t('问题有效期')}: {formatTimestamp(input.expiresAt).value}</p>
      {input.contract.fields.map(field => {
        const issue = checkedInput === input ? fieldIssues.get(field.fieldId) : undefined;
        const hintId = field.kind !== 'choice' ? `${label}-${field.fieldId}-hint` : undefined;
        const errorId = issue ? `${label}-${field.fieldId}-error` : undefined;
        const help = [hintId, errorId].filter(Boolean).join(' ') || undefined;
        return <div key={field.fieldId} role="group" aria-labelledby={`${label}-${field.fieldId}-label`} aria-describedby={help}>
          <label id={`${label}-${field.fieldId}-label`} htmlFor={`${label}-${field.fieldId}`}>{safeDisplayText(field.label, 160)}{field.required ? t('（必填）') : ''}</label>
          {field.kind === 'choice' ? <Select id={`${label}-${field.fieldId}`} aria-label={safeDisplayText(field.label, 160)}
            status={issue ? 'error' : undefined} aria-invalid={Boolean(issue)} aria-describedby={help} aria-required={field.required}
            disabled={busy || locked || expired} value={answerText[field.fieldId] ?? undefined}
            options={field.options.map(option => ({ value: option.value, label: safeDisplayText(option.label, 160) }))}
            onChange={value => editField(field.fieldId, String(value ?? ''))} />
            : <Input id={`${label}-${field.fieldId}`} value={answerText[field.fieldId] ?? ''} type="text"
              inputMode={field.kind === 'integer' ? 'numeric' : 'text'} maxLength={field.kind === 'text' ? field.maxLength : 7}
              status={issue ? 'error' : undefined} aria-describedby={help} aria-required={field.required} disabled={busy || locked || expired}
              onChange={event => editField(field.fieldId, event.currentTarget.value)} />}
          {field.kind !== 'choice' && <p id={hintId} className="muted">{t(field.kind === 'integer'
            ? `整数范围：${field.minimum}–${field.maximum}` : field.fieldId === 'starts_at' || field.fieldId === 'ends_at'
              ? '输入明确UTC时间，例如2026-10-22T09:00:00.000Z；不自动猜测时区。' : `最多${field.maxLength}字符`)}</p>}
          {issue && <p id={errorId} className="operator-caption">{issue}</p>}
        </div>;
      })}
      {questionCurrent() && !locked && !answersValid && <div className="panel-toolbar">
        <p id={`${label}-answer-feedback`} className="operator-caption" role="status">{fieldIssues.size
          ? text(`还有 ${fieldIssues.size} 项需要完善。`, `${fieldIssues.size} answer fields need attention.`)
          : text('请至少填写一项回答。', 'Complete at least one answer.')}</p>
        <Button htmlType="button" size="small" variant="outlined" disabled={busy}
          aria-describedby={`${label}-answer-feedback`} onClick={reviewAnswers}>{text('查看待完善项', 'Review answer fields')}</Button>
      </div>}
      <ConfirmAction label={t('提交回答并继续')} prompt={t('确认以上为你的明确回答，并尝试继续原任务？不会自动批准业务操作。')}
        doneLabel={t('原回答已记录')} disabled={busy || !canSubmit} onStateChange={submit.onStateChange} onConfirm={async () => {
          submit.requireCurrent();
          await run('submit');
        }} />
    </fieldset>}
    {expired && <Alert type="warning" title={t('问题已过期，请重新读取；不能沿用旧问题提交。')} />}
    {locked && selectedQuestion && !hasOriginal && <Alert type="warning" title={text(
      '请先在原任务记录核对未结清的回答。', 'Check the outstanding answer in the original task record.')} />}
    {pendingAnswer && <p role="status" className="operator-caption">{text(
      '本次回答已保留在当前会话内存。可核对原收据，或重读同一问题后查看已填写的值。',
      'Your answer is retained in the current session. Check its original receipt or reread the same question to review the entered values.')}</p>}
    {locked && !original && !pendingAnswer && !shownReceipt && (!selectedQuestion || hasOriginal) && <Alert type="warning" title={t(saved === 'invalid'
      ? '原回答引用不可读取，已禁止重新提交；请通过原任务和人工流程核对。'
      : '已恢复原回答操作引用。请核对原收据，再明确选择是否继续。')} />}
    {error && <p id={`${label}-error`} role="alert">{t('本次未获得可靠结果。请核对必填项、数值范围、明确UTC时间、权限或原回答收据；不会自动重发。')}</p>}
    {shownReceipt && <p role="status" aria-live="polite">{t(shownReceipt.receipt.state !== 'observed'
      ? '尚未观察到原回答收据，不代表未提交；请勿另建操作重发。'
      : shownReceipt.continuation.kind === 'run_outcome' && shownReceipt.continuation.status === 'unknown'
        ? '原回答已记录，继续结果仍待核对；不代表业务成功。'
        : shownReceipt.continuation.kind === 'not_started' && shownReceipt.continuation.reason === 'quote_parameters_ready'
          ? '报价参数已齐备，请核对原参数并明确生成报价；尚未批准或创建订单。'
          : '原回答已记录；请读取当前问题或任务状态。回答不等于业务批准或执行成功。')}</p>}
  </section>;
});
