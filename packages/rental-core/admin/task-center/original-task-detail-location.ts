/** Browser presentation for one original Task. Only IDs are carried; the
 * destination must reauthorize the Task, Step and content independently. */
import { AI_TASK_BUSINESS_LOCATORS, isAiTaskProfileReceiptReference, type AiTaskBusinessObservationDraft, type AiTaskProfileReceiptReferenceDraft } from '@rental-os/shared';
import { RENTAL_CORE_ID, RENTAL_WORKSPACE_CONTAINER_TYPE } from '@rental-os/rental-core';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';
import type { TaskCenterModelResultReference } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { readRentalTaskApprovalReturn } from './task-approval-attention-location';

export type OriginalTaskReceiptReference = Readonly<{ runId: string; stepId: string } & (
  { orderId: string; resultRevision?: never } | { orderId?: never; resultRevision?: number }
)>;
export type OriginalTaskDetailView = Readonly<{
  model?: TaskCenterModelResultReference | null;
  receipt?: OriginalTaskReceiptReference | null;
  profileReceipt?: AiTaskProfileReceiptReferenceDraft | null;
}>;
export type OriginalTaskUnknownStepReference = Readonly<{
  tenantId: string; workspaceId: string; subjectId: string; taskId: string; taskRevision: number; stepId: string; stepRevision: number;
}>;

const stateKey = 'rentalOriginalTaskDetail';
const unknownStepKey = 'originalRentalException';
const modelKeys = ['modelRunId', 'modelStepId', 'modelResultId'] as const;
const receiptKeys = ['receiptRunId', 'receiptStepId', 'receiptRevision', 'receiptOrderId'] as const;
const profileReceiptKey = 'profileReceipt';
const recordFocusKeys = [...modelKeys, ...receiptKeys, profileReceiptKey, unknownStepKey];
const identifier = (value: unknown): value is string => typeof value === 'string'
  && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(value);
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const receiptId = (value: unknown): value is string => identifier(value) && value.length <= AI_TASK_BUSINESS_LOCATORS.idMax;
const revision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 4294967295;

function readReceiptReference(runId: unknown, stepId: unknown, resultRevision: unknown, orderId: unknown): OriginalTaskReceiptReference | undefined {
  if (!receiptId(runId) || !receiptId(stepId)) return;
  if (orderId !== undefined) return resultRevision === undefined && identifier(orderId) ? { runId, stepId, orderId } : undefined;
  if (resultRevision !== undefined) return revision(resultRevision) ? { runId, stepId, resultRevision } : undefined;
  return { runId, stepId };
}

/** Carry only the identity already observed through the original business port. */
export function originalTaskBusinessReceiptReference(value: AiTaskBusinessObservationDraft): OriginalTaskReceiptReference {
  const { runId, stepId } = value;
  return value.status !== 'committed' ? { runId, stepId } : value.kind === 'order'
    ? { runId, stepId, orderId: value.order.id } : { runId, stepId, resultRevision: value.receipt.resultRevision };
}

export function matchesOriginalTaskBusinessReceipt(reference: OriginalTaskReceiptReference, value: AiTaskBusinessObservationDraft) {
  if (value.runId !== reference.runId || value.stepId !== reference.stepId) return false;
  if (reference.orderId !== undefined) return value.kind === 'order' && value.status === 'committed' && value.order.id === reference.orderId;
  return reference.resultRevision === undefined || value.kind === 'settings' && value.status === 'committed'
    && value.receipt.resultRevision === reference.resultRevision;
}

export const rentalTaskExceptionRecordQuery: NonNullable<PlatformAgentTaskSource['taskAttentionRecordQuery']> =
  ({ scope, subjectId, taskId, taskRevision, original }) => {
    if (original.kind !== 'exception') return;
    const workspaceId = scope.container?.id;
    if (scope.coreId !== RENTAL_CORE_ID || scope.container?.type !== RENTAL_WORKSPACE_CONTAINER_TYPE || !identifier(workspaceId))
      throw Error('AI_SCOPE_CHANGED');
    return [unknownStepKey, JSON.stringify([scope.tenantId, workspaceId, subjectId, taskId, taskRevision, original.id, original.revision])];
  };

/** An invalid explicit focus must not start the default result reader. */
export function readOriginalTaskUnknownStepQuery(search: URLSearchParams, taskId?: string): OriginalTaskUnknownStepReference | null | undefined {
  if (!search.has(unknownStepKey)) return;
  const raw = search.get(unknownStepKey);
  if (search.size !== 2 || search.get('taskId') !== taskId || !identifier(taskId) || !raw || raw.length > 2048) return null;
  let fields: unknown;
  try { fields = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(fields) || fields.length !== 7) return null;
  const [tenantId, workspaceId, subjectId, boundTaskId, taskRevision, stepId, stepRevision]: readonly unknown[] = fields;
  return identifier(tenantId) && identifier(workspaceId) && identifier(subjectId) && boundTaskId === taskId
    && revision(taskRevision) && identifier(stepId) && revision(stepRevision)
    ? { tenantId, workspaceId, subjectId, taskId, taskRevision, stepId, stepRevision } : null;
}

/** undefined is the default view; null is an invalid explicit choice and
 * must suppress default discovery rather than display a different result. */
function readModelQuery(search: URLSearchParams): TaskCenterModelResultReference | null | undefined {
  const [runs, steps, results] = modelKeys.map(key => search.getAll(key));
  if (!runs.length && !steps.length && !results.length) return;
  if (runs.length !== 1 || steps.length !== 1 || results.length !== 1
    || !identifier(runs[0]) || !identifier(steps[0]) || !identifier(results[0])) return null;
  return { runId: runs[0], stepId: steps[0], resultId: results[0] };
}

function readReceiptQuery(search: URLSearchParams): OriginalTaskReceiptReference | null | undefined {
  const [runs, steps, revisions, orders] = receiptKeys.map(key => search.getAll(key));
  if (!runs.length && !steps.length && !revisions.length && !orders.length) return;
  const resultRevision = revisions.length ? Number(revisions[0]) : undefined;
  if (runs.length !== 1 || steps.length !== 1 || revisions.length > 1 || orders.length > 1
    || resultRevision !== undefined && String(resultRevision) !== revisions[0]) return null;
  return readReceiptReference(runs[0], steps[0], resultRevision, orders[0]) ?? null;
}

function readProfileReceiptQuery(search: URLSearchParams): AiTaskProfileReceiptReferenceDraft | null | undefined {
  const values = search.getAll(profileReceiptKey);
  if (!values.length) return;
  if (values.length !== 1 || values[0].length > 192) return null;
  let fields: unknown;
  try { fields = JSON.parse(values[0]); } catch { return null; }
  if (!Array.isArray(fields) || fields.length !== 4) return null;
  const [runId, stepId, receiptId, resultRevision] = fields;
  const reference = { runId, stepId, receiptId, resultRevision };
  return isAiTaskProfileReceiptReference(reference) ? reference : null;
}

export function readOriginalTaskDetailQuery(search: URLSearchParams): OriginalTaskDetailView {
  const model = readModelQuery(search), receipt = readReceiptQuery(search), profileReceipt = readProfileReceiptQuery(search);
  if (profileReceipt !== undefined) return { profileReceipt: model === undefined && receipt === undefined ? profileReceipt : null };
  return { model, receipt };
}

/** These selectors belong exclusively to the original owner record page. */
export function hasOriginalTaskRecordFocus(search: URLSearchParams): boolean {
  return recordFocusKeys.some(key => search.has(key));
}

export function invalidOriginalTaskDetail(view: OriginalTaskDetailView): boolean {
  return view.receipt === null || view.profileReceipt === null;
}

/** Refuse a malformed exact locator before mounting any reader. The empty
 * model-result marker is a legitimate GUI return preference: keep the receipt
 * selected without opening a different model result. */
export function readOriginalTaskRecordLocation(search: URLSearchParams, taskId?: string) {
  const detail = readOriginalTaskDetailQuery(search), unknownStep = readOriginalTaskUnknownStepQuery(search, taskId);
  if (unknownStep === null || !taskId && hasOriginalTaskRecordFocus(search) || invalidOriginalTaskDetail(detail)) return null;
  const [run, step, result] = modelKeys;
  if (detail.model === null && (search.has(run) || search.has(step)
    || search.getAll(result).length !== 1 || search.get(result) !== '')) return null;
  return { detail, unknownStep };
}

export function originalTaskDetailQuery({ model, receipt, profileReceipt }: OriginalTaskDetailView = {}) {
  const query = new URLSearchParams();
  if (profileReceipt !== undefined) {
    query.set(profileReceiptKey, profileReceipt ? JSON.stringify([profileReceipt.runId, profileReceipt.stepId, profileReceipt.receiptId,
      profileReceipt.resultRevision]) : '');
    return query;
  }
  if (model) {
    query.set(modelKeys[0], model.runId);
    query.set(modelKeys[1], model.stepId);
    query.set(modelKeys[2], model.resultId);
  } else if (model === null) query.set(modelKeys[2], '');
  if (receipt) {
    query.set(receiptKeys[0], receipt.runId);
    query.set(receiptKeys[1], receipt.stepId);
    if (receipt.resultRevision !== undefined) query.set(receiptKeys[2], String(receipt.resultRevision));
    if (receipt.orderId !== undefined) query.set(receiptKeys[3], receipt.orderId);
  } else if (receipt === null) query.set(receiptKeys[1], '');
  return query;
}

export function originalTaskDetailPath(path: string, taskId: string, view?: OriginalTaskDetailView) {
  const query = new URLSearchParams({ taskId });
  for (const [key, value] of originalTaskDetailQuery(view)) query.set(key, value);
  return `${path}?${query}`;
}

export function originalTaskDetailState(scope: string | undefined, taskId: string, { model, receipt, profileReceipt }: OriginalTaskDetailView) {
  if (scope && profileReceipt !== undefined) return { [stateKey]: { scope, taskId, profileReceipt: profileReceipt && {
    runId: profileReceipt.runId, stepId: profileReceipt.stepId, receiptId: profileReceipt.receiptId, resultRevision: profileReceipt.resultRevision } } };
  if (scope && (model !== undefined || receipt !== undefined)) return { [stateKey]: { scope, taskId,
    ...(model !== undefined ? { model: model && { runId: model.runId, stepId: model.stepId, resultId: model.resultId } } : {}),
    ...(receipt !== undefined ? { receipt: receipt && { runId: receipt.runId, stepId: receipt.stepId,
      ...(receipt.resultRevision !== undefined ? { resultRevision: receipt.resultRevision } : {}),
      ...(receipt.orderId !== undefined ? { orderId: receipt.orderId } : {}) } } : {}) } };
}

export function readOriginalTaskDetailReturn(state: unknown, scope: string | undefined, taskId: string): OriginalTaskDetailView | undefined {
  const saved = record(record(state)?.[stateKey]);
  if (!scope || !saved || saved.scope !== scope || saved.taskId !== taskId) return;
  if (Object.hasOwn(saved, 'profileReceipt')) return { profileReceipt: !Object.hasOwn(saved, 'model') && !Object.hasOwn(saved, 'receipt')
    && isAiTaskProfileReceiptReference(saved.profileReceipt) ? { ...saved.profileReceipt } : null };
  const model = record(saved.model), receipt = record(saved.receipt);
  // Keep the deliberate "no model selected" preference, but refuse a broken
  // saved exact locator rather than silently opening another result.
  const validModel = saved.model === null ? null : model && Object.keys(model).sort().join(',') === 'resultId,runId,stepId'
    && identifier(model.runId) && identifier(model.stepId) && identifier(model.resultId)
    ? { runId: model.runId, stepId: model.stepId, resultId: model.resultId } : undefined;
  const validReceipt = receipt && Object.keys(receipt).every(key => ['runId', 'stepId', 'resultRevision', 'orderId'].includes(key))
    ? readReceiptReference(receipt.runId, receipt.stepId, receipt.resultRevision, receipt.orderId) : undefined;
  if (Object.hasOwn(saved, 'model') && validModel === undefined || Object.hasOwn(saved, 'receipt') && !validReceipt) return { receipt: null };
  if (validModel !== undefined || validReceipt) return { model: validModel, receipt: validReceipt };
}

/** One browser return may select an approval or original result/receipt. The
 * current-scope invalid marker survives the platform's navigation round trip. */
export function readOriginalTaskReturnSelection(state: unknown, scope: string | undefined, taskId: string) {
  const approval = readRentalTaskApprovalReturn(state, scope, taskId);
  const detail = readOriginalTaskDetailReturn(state, scope, taskId);
  return approval === null || (approval && detail) ? { detail: { receipt: null } } : { approval, detail };
}
