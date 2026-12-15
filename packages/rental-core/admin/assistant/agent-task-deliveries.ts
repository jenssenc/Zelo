/** Bounded original delivery observations and exact, rechecked history links.
 * Only the original model/receipt readers authorize access to material. */
import { AI_TASK_DELIVERY_WINDOW, bindAiTaskMetadataWindow, bindAiTaskPreviewWindow, isAiTaskDeliveryPage, isAiTaskMetadataQuery, isAiTaskMetadataPage, projectAiTaskPreviewMetadata, type AiTaskDeliveryItem,
  type AiTaskDeliveryKind, type AiTaskDeliverySource, type AiTaskStatusDraft } from '@rental-os/platform-contracts';
import { ORIGINAL_TASK_METADATA_READ_WINDOW_MS } from '@rental-os/platform-admin/core';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';
import { AI_TASK_PROFILE_RECEIPT, type AiTaskProfileReceiptReferenceDraft, type AiTaskBusinessLocatorPageDraft, type AiTaskBusinessObservationDraft } from '@rental-os/shared';
import { readTaskCenterDetail, taskCenterModelResults, taskCenterSnapshotKey,
  validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { matchesOriginalTaskBusinessReceipt, originalTaskBusinessReceiptReference, originalTaskDetailQuery,
  readOriginalTaskDetailQuery, type OriginalTaskDetailView } from '../task-center/original-task-detail-location';
import type { createRentalAssistantContext } from './host';

type Api = ReturnType<typeof createRentalAssistantContext>['aiTaskCenterApi'];
type Task = AiTaskDeliveryItem['task'];
type Navigation = NonNullable<PlatformAgentTaskSource['deliveryNavigation']>;
type DeliveryPageQuery = Readonly<{ sceneCode?: string; cursor?: string }>;
type DeliveryPage = Awaited<ReturnType<Navigation['readPreview']>> & { nextCursor: string | null };
type Boundary = { task: Task; sceneCode?: string; cursor: string; until: number; scope: string };
export type RentalDeliveryNavigation = Navigation & {
  readPage(query: DeliveryPageQuery, signal: AbortSignal, current: () => boolean): Promise<DeliveryPage>;
  readScenePreview(sceneCode: string, signal: AbortSignal, current: () => boolean): ReturnType<Navigation['readPreview']>;
};
type Location = Parameters<Navigation['recheck']>[1];
type Observation = AiTaskDeliveryItem['observations'][number] & { view?: OriginalTaskDetailView; committedAt?: string };
const deliveryCandidates: readonly AiTaskStatusDraft[] = ['running', 'waiting_input', 'succeeded', 'partially_succeeded', 'waiting_confirmation', 'waiting_external', 'cancel_requested', 'cancelled', 'failed'];
const modelScenes = ['order_explanation', 'opening_diagnosis', 'quote_clarification'];
const receiptScenes = ['opening_diagnosis', 'quote_clarification'];
const receiptPreviewLimit = 3;
const unavailable = () => Error('AI_RESOURCE_UNAVAILABLE');
const sameRevision = (task: Task, observed: Pick<Task, 'taskId' | 'revision' | 'status' | 'sceneCode' | 'sceneVersion'>) =>
  task.taskId === observed.taskId && task.revision === observed.revision && task.status === observed.status
  && task.sceneCode === observed.sceneCode && task.sceneVersion === observed.sceneVersion;
const sameMetadata = (task: Task, observed: Task) => sameRevision(task, observed) && task.createdAt === observed.createdAt
  && task.updatedAt === observed.updatedAt && task.cancelRequestedAt === observed.cancelRequestedAt;

async function readReceipt(api: Api, taskId: string, runId: string, stepId: string, signal: AbortSignal, check: () => void) {
  check();
  const receipt = await api.business({ taskId, runId, stepId }, signal);
  check();
  if (receipt?.taskId !== taskId || receipt.runId !== runId || receipt.stepId !== stepId
    || receipt.execution !== 'read_only_no_start_no_reconnect_side_effect' || receipt.payment !== 'not_inferred'
    || receipt.fulfillment !== 'not_inferred' || !['order', 'settings'].includes(receipt.kind)
    || !Number.isFinite(Date.parse(receipt.observedAt))) throw unavailable();
  if (receipt.status === 'committed') {
    const exact = receipt.kind === 'order' ? [receipt.order?.id, receipt.order?.quoteId, receipt.order?.status]
      .every(value => typeof value === 'string' && value.length > 0 && value.length <= 191)
      : Number.isSafeInteger(receipt.receipt?.resultRevision) && receipt.receipt.resultRevision > 0
        && receipt.receipt.resultRevision <= 4294967295 && Number.isFinite(Date.parse(receipt.receipt.committedAt));
    if (!exact) throw unavailable();
  } else if (!['unknown', 'not_observed'].includes(receipt.status) || receipt.retryable !== false) throw unavailable();
  return receipt;
}

function committedReceiptKey(receipt: AiTaskBusinessObservationDraft) {
  if (receipt.status !== 'committed') throw Error('AI_REVISION_CONFLICT');
  // Order state may advance independently of this immutable operation's
  // receipt. Do not mistake current fulfillment or payment for its identity.
  return JSON.stringify(receipt.kind === 'order' ? ['order', receipt.order.id, receipt.order.quoteId] : ['settings', receipt.receipt]);
}

async function readProfileReceipt(api: Api, task: Task, signal: AbortSignal, check: () => void,
  reference?: AiTaskProfileReceiptReferenceDraft) {
  check();
  const value = await api.profileReceipt({ view: AI_TASK_PROFILE_RECEIPT.view, taskId: task.taskId, ...(reference && { reference }) }, signal);
  check();
  if (value.taskRevision !== task.revision) throw Error('AI_REVISION_CONFLICT');
  return value;
}

async function readOriginalReceiptDelivery(api: Api, task: Task, signal: AbortSignal, check: () => void) {
  // The Task timeline needs events permission. Receipts have their own original
  // locator and business reader; a failed timeline cannot withhold that proof.
  const readLocators = async () => {
    check();
    const result = await api.businessLocators(task.taskId, signal);
    check();
    if (result.taskRevision !== task.revision) throw Error('AI_REVISION_CONFLICT');
    return result;
  };
  const before = await readLocators();
  // Check a bounded set without claiming it is the latest or complete. One
  // unavailable receipt does not erase a different verified receipt or an
  // unresolved original step on the same Task.
  if (!before.steps.length) return { incomplete: before.incomplete, observations: [] };
  const checks = await Promise.allSettled(before.steps.slice(0, receiptPreviewLimit).map(async ({ runId, stepId }): Promise<Observation | undefined> => {
    const receipt = await readReceipt(api, task.taskId, runId, stepId, signal, check);
    if (receipt.status === 'unknown') return { kind: 'unresolved', observedAt: receipt.observedAt };
    if (receipt.status === 'committed') return { kind: 'original_core_receipt', observedAt: receipt.observedAt,
      ...(receipt.kind === 'settings' && { committedAt: receipt.receipt.committedAt }),
      view: { receipt: originalTaskBusinessReceiptReference(receipt) } };
  }));
  check();
  const after = await readLocators();
  const locatorKey = ({ steps }: AiTaskBusinessLocatorPageDraft) => JSON.stringify(steps.map(step =>
    [step.runId, step.stepId, step.sequence, step.revision, step.status]));
  if (locatorKey(before) !== locatorKey(after)) throw Error('AI_REVISION_CONFLICT');
  let incomplete = before.incomplete || after.incomplete || before.steps.length > receiptPreviewLimit;
  const observations = checks.flatMap(result => {
    if (result.status === 'rejected') { incomplete = true; return []; }
    return result.value ? [result.value] : [];
  });
  return { incomplete, observations };
}

async function readDelivery(api: Api, task: Task, signal: AbortSignal, current: () => boolean, check: () => void) {
  const observations = new Map<AiTaskDeliveryKind, Observation>();
  let incomplete = false;
  const observe = async (operation: () => Promise<void>) => {
    check();
    try { await operation(); }
    catch {
      check();
      // Model/verification/receipt ACLs can be narrower than the Task's. Keep
      // independently verified observations. The final list rechecks Task ACL.
      incomplete = true;
    }
  };
  if (modelScenes.includes(task.sceneCode)) await observe(async () => {
    const snapshot = validateTaskCenterSnapshot(await api.snapshot(task.taskId, signal), task.taskId);
    check();
    if (!sameRevision(task, snapshot)) throw Error('AI_REVISION_CONFLICT');
    const staged = new Map<AiTaskDeliveryKind, Observation>();
    const add = (kind: AiTaskDeliveryKind, observedAt: string, view?: OriginalTaskDetailView) => {
      if (!Number.isFinite(Date.parse(observedAt))) throw unavailable();
      staged.set(kind, { kind, observedAt, view });
    };
    if (task.sceneCode === 'quote_clarification') await observe(async () => {
      const report = await api.verification(task.taskId, signal);
      check();
      if (!sameRevision(task, report.plans.task) || report.plans.task.cursor !== snapshot.cursor) throw Error('AI_REVISION_CONFLICT');
      const modelReferences = new Set<string>();
      for (const criterion of report.criteria) {
        if (criterion.state === 'unknown') add('unresolved', report.observedAt);
        if (criterion.state !== 'verified') continue;
        if (criterion.evidence?.kind === 'source_revalidated_result') {
          const { runId, stepId, resultId } = criterion.evidence;
          modelReferences.add(JSON.stringify([runId, stepId, resultId]));
        }
        if (criterion.evidence?.kind === 'original_input_core_receipt') add('original_saved_output', report.observedAt);
        if (criterion.evidence?.kind === 'original_core_receipt') add('original_core_receipt', report.observedAt);
      }
      if (modelReferences.size) {
        const model = modelReferences.size === 1 && taskCenterModelResults(snapshot).find(({ runId, stepId, resultId }) =>
          modelReferences.has(JSON.stringify([runId, stepId, resultId])));
        add('original_model_output', report.observedAt, model ? { model } : undefined);
      }
    });
    if (!staged.has('original_model_output') && snapshot.steps.some(step => step.resultId)) await observe(async () => {
      const { snapshot: latest, result, resultReference } = await readTaskCenterDetail(api, task.taskId, signal, current);
      check();
      if (taskCenterSnapshotKey(latest) !== taskCenterSnapshotKey(snapshot)) throw Error('AI_REVISION_CONFLICT');
      if (result?.status === 'available' && result.text?.value.trim())
        add('original_model_output', result.observedAt, resultReference && { model: resultReference });
      if (result?.status === 'unknown') add('unresolved', result.observedAt);
    });
    if (staged.size) {
      const latest = validateTaskCenterSnapshot(await api.snapshot(task.taskId, signal), task.taskId);
      check();
      if (taskCenterSnapshotKey(latest) !== taskCenterSnapshotKey(snapshot)) throw Error('AI_REVISION_CONFLICT');
      for (const [kind, observation] of staged) observations.set(kind, observation);
    }
  });
  if (task.sceneCode === 'ordinary_profile_change') await observe(async () => {
    const original = await readProfileReceipt(api, task, signal, check);
    if (original.status === 'unknown') observations.set('unresolved', { kind: 'unresolved', observedAt: original.observedAt });
    if (original.status === 'committed') observations.set('original_core_receipt', { kind: 'original_core_receipt', observedAt: original.observedAt,
      committedAt: original.receipt.committedAt,
      view: { profileReceipt: { runId: original.runId, stepId: original.stepId, receiptId: original.receipt.receiptId,
        resultRevision: original.receipt.resultRevision } } });
  });
  if (receiptScenes.includes(task.sceneCode)) await observe(async () => {
    const receipts = await readOriginalReceiptDelivery(api, task, signal, check);
    if (receipts.incomplete) incomplete = true;
    for (const observation of receipts.observations) {
      const previous = observations.get(observation.kind);
      // A direct receipt has an exact link; a criterion-only summary does
      // not pick a step. For two direct reads retain the actual displayed one.
      if (!previous || observation.view && !previous.view || Date.parse(previous.observedAt) < Date.parse(observation.observedAt))
        observations.set(observation.kind, observation);
    }
  });
  check();
  return { task, observations: [...observations.values()], incomplete };
}

export function createRentalTaskDeliveries(api: Api,
  verifiedSubject: (signal: AbortSignal, current: () => boolean) => string, currentScope: () => string | undefined,
  subscribe: (onChange: () => void) => () => void): AiTaskDeliverySource & { deliveryNavigation: RentalDeliveryNavigation } {
  // Only this source instance can resume a local handle. Keep no result,
  // business receipt or permission here. The server still owns the cursor.
  const boundaries = new Map<string, Boundary>();
  let sweepActive: (() => void) | undefined;
  const retain = (key: string, boundary: Boundary) => {
    sweepActive?.();
    const oldest = boundaries.keys().next();
    if (boundaries.size >= 64 && !oldest.done) boundaries.delete(oldest.value);
    boundaries.set(key, boundary);
    if (sweepActive) { sweepActive(); return; }
    // Retire handles even if nobody visits this source again. A verification
    // gap invalidates the page chain even if the same user is restored.
    const scope = boundary.scope;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sweep = () => {
      if (timer !== undefined) clearTimeout(timer);
      if (currentScope() !== scope) boundaries.clear();
      const now = performance.now();
      let next = Infinity;
      for (const [id, item] of boundaries) {
        if (item.until <= now) boundaries.delete(id);
        else next = Math.min(next, item.until);
      }
      if (boundaries.size) timer = setTimeout(sweep, Math.ceil(next - now));
      else { release(); sweepActive = undefined; }
    };
    const release = subscribe(sweep);
    sweepActive = sweep;
    sweep();
  };
  const readWindow = async (signal: AbortSignal, current: () => boolean, paged: boolean,
    { sceneCode, cursor }: DeliveryPageQuery): Promise<DeliveryPage> => {
    const subject = verifiedSubject(signal, current), scope = currentScope(), started = performance.now();
    if (!scope) throw Error('AI_SCOPE_CHANGED');
    const prior = cursor === undefined ? undefined : boundaries.get(cursor);
    if (cursor !== undefined && (!prior || prior.scope !== scope || prior.sceneCode !== sceneCode || prior.until <= started))
      throw Error('AI_REVISION_CONFLICT');
    let until = Math.min(prior?.until ?? Infinity, started + ORIGINAL_TASK_METADATA_READ_WINDOW_MS);
    const check = () => {
      if (verifiedSubject(signal, current) !== subject || currentScope() !== scope) throw Error('AI_SCOPE_CHANGED');
      if (prior && cursor && boundaries.get(cursor) !== prior) throw Error('AI_REVISION_CONFLICT');
      if (until <= performance.now()) throw Error(prior ? 'AI_REVISION_CONFLICT' : 'AI_RESOURCE_UNAVAILABLE');
    };
    const checkBoundary = async () => {
      if (!prior) return;
      check();
      const query = { taskIds: [prior.task.taskId], initiatorId: subject, limit: 1 };
      const response = await api.list(query, signal);
      check();
      if (!isAiTaskMetadataPage(response, query) || response.nextCursor !== null) throw unavailable();
      const [row] = bindAiTaskMetadataWindow(response, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS).records;
      if (!row || !sameMetadata(prior.task, row.task)) throw Error('AI_REVISION_CONFLICT');
      until = Math.min(until, row.until);
      check();
    };
    // A page consumes all its candidates, including Tasks with no visible
    // delivery. Never advance past an unexamined second preview batch.
    const command = { limit: paged ? AI_TASK_DELIVERY_WINDOW : AI_TASK_DELIVERY_WINDOW * 2,
      initiatorId: subject, statuses: deliveryCandidates, ...(prior && { cursor: prior.cursor }),
      ...(sceneCode !== undefined && { sceneCode }) };
    if (!isAiTaskMetadataQuery(command)) throw Error('AI_INVALID_INPUT');
    await checkBoundary();
    const page = await api.list(command, signal);
    check();
    if (!isAiTaskMetadataPage(page, command)) throw unavailable();
    if (prior && (page.nextCursor === prior.cursor || page.items.some(task => task.taskId === prior.task.taskId)))
      throw Error('AI_REVISION_CONFLICT');
    const candidates: Array<{ task: Task; item?: AiTaskDeliveryItem; links?: Location[] }> = [];
    let incomplete = false, checked = 0;
    // A recent Task may have no delivery yet. Check a second batch only when
    // the earlier reads succeeded and did not fill the preview.
    while (checked < page.items.length && candidates.length < AI_TASK_DELIVERY_WINDOW && !incomplete) {
      const batch = page.items.slice(checked, checked + AI_TASK_DELIVERY_WINDOW);
      const reads = await Promise.allSettled(batch.map(task => readDelivery(api, task, signal, current, check)));
      check();
      checked += batch.length;
      for (const read of reads) {
        if (read.status === 'rejected') { incomplete = true; continue; }
        const { task, observations, incomplete: partial } = read.value;
        if (partial) incomplete = true;
        if (observations.length) candidates.push({ task, item: { task, observations: observations.map(({ kind, observedAt }) => ({ kind, observedAt })) },
          links: observations.flatMap(({ kind, view, committedAt }): Location[] => {
            if (kind === 'unresolved' || !view) return [];
            const query = [...originalTaskDetailQuery(view)], taskId = task.taskId;
            return [kind === 'original_core_receipt' ? { taskId, kind, query, ...(committedAt && { committedAt }) } : { taskId, kind, query }];
          }) });
      }
    }
    // Recheck the same original window, including unprobed candidates that
    // only prove coverage. They never supply a delivery row or a locator.
    candidates.push(...page.items.slice(checked).map(task => ({ task })));
    const fresh = await api.list(command, signal);
    check();
    if (!isAiTaskMetadataPage(fresh, command)) throw unavailable();
    await checkBoundary();
    check();
    const projected = projectAiTaskPreviewMetadata(candidates, page, fresh);
    // Real observations precede unprobed Tasks in the projection. The first
    // omitted candidate bounds the coverage hint if there is no live cursor.
    const shown = projected.items.flatMap(candidate => candidate.item ? [candidate.item] : []).slice(0, AI_TASK_DELIVERY_WINDOW);
    const validity = projected.readValidity;
    const nextCursorUntil = validity?.nextCursorUntil ?? validity?.items[shown.length]?.metadataUntil;
    const shownIds = new Set(shown.map(item => item.task.taskId));
    const result: DeliveryPage = {
      nextCursor: null,
      page: { items: shown, incomplete: incomplete || projected.incomplete,
        hasMore: projected.nextCursor !== null || projected.items.length > shown.length,
        ...(validity && { readValidity: { checkedAt: validity.checkedAt, items: validity.items.slice(0, shown.length),
          ...(nextCursorUntil && { nextCursorUntil }) } }) },
      locations: projected.items.flatMap(candidate => shownIds.has(candidate.task.taskId) ? candidate.links ?? [] : []),
    };
    if (!isAiTaskDeliveryPage(result.page)) throw unavailable();
    if (paged && projected.nextCursor) {
      const task = page.items.at(-1);
      const nextUntil = bindAiTaskPreviewWindow(result.page, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS).continuationUntil;
      if (!task || nextUntil <= performance.now()) throw Error('AI_REVISION_CONFLICT');
      // Old visits may outlive a provider or its policy. A missing handle
      // always restarts the first page, never a broader or guessed cursor.
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
      retain(key, { task: { ...task }, sceneCode, scope, cursor: projected.nextCursor, until: nextUntil });
      result.nextCursor = key;
    }
    return result;
  };
  const readPreview = async (signal: AbortSignal, current: () => boolean, sceneCode?: string): ReturnType<Navigation['readPreview']> => {
    const { page, locations } = await readWindow(signal, current, false, { sceneCode });
    return { page, locations };
  };
  const recheck: Navigation['recheck'] = async (task, location, signal, current) => {
    const subject = verifiedSubject(signal, current);
    const check = () => { if (verifiedSubject(signal, current) !== subject) throw Error('AI_SCOPE_CHANGED'); };
    if (location.taskId !== task.taskId) throw Error('AI_INVALID_INPUT');
    const { model, receipt, profileReceipt } = readOriginalTaskDetailQuery(new URLSearchParams(location.query.map(([key, value]) => [key, value])));
    let until = Infinity;
    const readTask = async () => {
      const query = { taskIds: [task.taskId], initiatorId: subject, limit: 1 };
      check();
      const started = performance.now(), page = await api.list(query, signal);
      check();
      if (!isAiTaskMetadataPage(page, query) || page.nextCursor !== null) throw unavailable();
      const [row] = bindAiTaskMetadataWindow(page, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS).records;
      if (!row) throw Error('AI_ACCESS_DENIED');
      until = Math.min(until, row.until);
      if (!sameMetadata(task, row.task) || until <= performance.now()) throw Error('AI_REVISION_CONFLICT');
    };
    await readTask();
    if (location.kind === 'original_model_output' && model && receipt === undefined) {
      const detail = await readTaskCenterDetail(api, task.taskId, signal, current, undefined, model);
      if (!sameMetadata(task, detail.snapshot) || detail.result?.status !== 'available' || !detail.result.text?.value.trim())
        throw Error('AI_REVISION_CONFLICT');
    } else if (location.kind === 'original_core_receipt' && receipt && model === undefined) {
      const observe = async () => {
        const value = await readReceipt(api, task.taskId, receipt.runId, receipt.stepId, signal, check);
        if (!matchesOriginalTaskBusinessReceipt(receipt, value)
          || receipt.orderId === undefined && receipt.resultRevision === undefined) throw Error('AI_REVISION_CONFLICT');
        if (location.committedAt !== undefined && (value.status !== 'committed' || value.kind !== 'settings'
          || value.receipt.committedAt !== location.committedAt)) throw Error('AI_REVISION_CONFLICT');
        return committedReceiptKey(value);
      };
      if (await observe() !== await observe()) throw Error('AI_REVISION_CONFLICT');
    } else if (location.kind === 'original_core_receipt' && profileReceipt && task.sceneCode === 'ordinary_profile_change') {
      const fresh = await readProfileReceipt(api, task, signal, check, profileReceipt);
      if (fresh.status !== 'committed' || location.committedAt !== undefined && fresh.receipt.committedAt !== location.committedAt) throw Error('AI_REVISION_CONFLICT');
    } else throw Error('AI_INVALID_INPUT');
    await readTask();
    check();
  };
  return { deliveryNavigation: { readPreview, recheck, readPage: (query, signal, current) => readWindow(signal, current, true, query),
    readScenePreview: (scene, signal, current) => readPreview(signal, current, scene) }, async readDeliveries(signal, current) { return (await readPreview(signal, current)).page; } };
}
