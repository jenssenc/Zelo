/** Shared original Task observation for the Rental GUI and read-only page.
 * Optional fields never grant access to the Task or replace its exact reader. */
import { bindAiTaskMetadataWindow, isAiTaskMetadataPage, type AiTaskMetadataPageDraft, type AiTaskMetadataQueryDraft } from '@rental-os/platform-contracts';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS } from '@rental-os/platform-admin/core';
import { isTransientRefreshError } from '@rental-os/platform-admin/runtime';
import type { createAiTaskCenterApi } from '@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter';
import { readTaskCenterDetail, readTaskCenterExactModelResult, validateTaskCenterSnapshot,
  type TaskCenterModelResultReference, type TaskCenterReadIssue } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import type { AiTaskSnapshotDraft } from '@rental-os/shared';

type OriginalTaskApi = Pick<ReturnType<typeof createAiTaskCenterApi>, 'list' | 'snapshot' | 'events' | 'result' | 'resultForStep'>;
type ExactResult = { result: Awaited<ReturnType<typeof readTaskCenterExactModelResult>> | null; issue?: TaskCenterReadIssue };
type OriginalTaskDetail = ({ kind: 'detail'; metadataUntil: number; resultReference?: TaskCenterModelResultReference }
  & Omit<Awaited<ReturnType<typeof readTaskCenterDetail>>, 'resultReference'>)
  | { kind: 'summary'; task: AiTaskMetadataPageDraft['items'][number]; metadataUntil: number; issue: TaskCenterReadIssue; exactResult?: ExactResult };

export function originalSourceFailure(source: 'snapshot' | 'events' | 'result', error: unknown): TaskCenterReadIssue | undefined {
  const failure = error as { name?: unknown; code?: unknown; message?: unknown; response?: { status?: number; data?: { code?: unknown } } } | null;
  const status = failure?.response?.status, codes = [failure?.code, failure?.message, failure?.response?.data?.code];
  if (status === 401 || failure?.name === 'AbortError' || codes.includes('ERR_CANCELED') || codes.includes('AI_SCOPE_CHANGED')) return;
  if (status === 403 || codes.includes('AI_ACCESS_DENIED')) return 'not_granted';
  if (source === 'result' && codes.includes('AI_RESULT_UNKNOWN')) return 'unknown';
  if (source === 'result' && (codes.includes('AI_REVISION_CONFLICT') || codes.includes('AI_INVALID_INPUT'))) return 'unavailable';
  if (isTransientRefreshError(error) || codes.includes('AI_STORAGE_UNAVAILABLE') || codes.includes('AI_RESOURCE_UNAVAILABLE')) return 'unavailable';
}

export async function readOriginalTaskMetadata(api: Pick<OriginalTaskApi, 'list'>, taskId: string, subjectId: string,
  signal: AbortSignal, current: () => boolean) {
  const query: AiTaskMetadataQueryDraft = { limit: 1, initiatorId: subjectId, taskIds: [taskId] };
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  check();
  const started = performance.now(), page = await api.list(query, signal);
  check();
  if (!isAiTaskMetadataPage(page, query) || page.nextCursor !== null) throw Error('AI_RESOURCE_UNAVAILABLE');
  const [row] = bindAiTaskMetadataWindow(page, started, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS).records;
  if (!row) throw Error('AI_ACCESS_DENIED');
  // A late response proves neither current visibility nor an access refusal.
  if (row.until <= performance.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
  return row;
}

export function originalTaskMatchesSnapshot(task: AiTaskMetadataPageDraft['items'][number],
  snapshot: Pick<AiTaskSnapshotDraft, keyof AiTaskMetadataPageDraft['items'][number]>) {
  return task.taskId === snapshot.taskId && task.revision === snapshot.revision && task.status === snapshot.status
    && task.sceneCode === snapshot.sceneCode && task.sceneVersion === snapshot.sceneVersion && task.createdAt === snapshot.createdAt
    && task.updatedAt === snapshot.updatedAt && task.cancelRequestedAt === snapshot.cancelRequestedAt;
}

class OriginalSnapshotIssue extends Error {
  constructor(readonly issue: TaskCenterReadIssue) { super('AI_ORIGINAL_SNAPSHOT_UNAVAILABLE'); }
}

export async function readOriginalTaskDetail(api: OriginalTaskApi, taskId: string, subjectId: string, signal: AbortSignal,
  current: () => boolean, selectedResult?: TaskCenterModelResultReference | null): Promise<OriginalTaskDetail> {
  const readMetadata = () => readOriginalTaskMetadata(api, taskId, subjectId, signal, current);
  const readSummary = async (issue: TaskCenterReadIssue): Promise<OriginalTaskDetail> => {
    const { task, until: metadataUntil } = await readMetadata();
    return { kind: 'summary', task, metadataUntil, issue };
  };
  if (selectedResult) {
    const first = await readMetadata();
    const controller = new AbortController(), active = AbortSignal.any([signal, controller.signal]);
    const live = () => !active.aborted && current();
    const readResult = async (): Promise<ExactResult> => {
      let observationExpired = false;
      const resultCurrent = () => {
        if (!live()) return false;
        observationExpired = first.until <= performance.now();
        return !observationExpired;
      };
      try {
        // Pass the entire locator to the original result reader. An event or a
        // general snapshot cannot select, authorize or substitute this result.
        return { result: await readTaskCenterExactModelResult(api, first.task, selectedResult, active, resultCurrent) };
      } catch (error) {
        // Only our own expired observation can downgrade the local guard's
        // interruption. A scope refusal returned by the original port is real.
        const issue = observationExpired ? 'unavailable' : originalSourceFailure('result', error);
        if (!live() || !issue) throw error;
        return { result: null, issue };
      }
    };
    const readSnapshot = async (): Promise<{ snapshot?: AiTaskSnapshotDraft; issue?: TaskCenterReadIssue }> => {
      try {
        if (!live()) throw Error('AI_SCOPE_CHANGED');
        const snapshot = validateTaskCenterSnapshot(await api.snapshot(taskId, active), taskId);
        if (!live()) throw Error('AI_SCOPE_CHANGED');
        return { snapshot };
      } catch (error) {
        const issue = originalSourceFailure('snapshot', error);
        if (!live() || !issue) throw error;
        return { issue };
      }
    };
    try {
      const [exactResult, { snapshot, issue }] = await Promise.all([readResult(), readSnapshot()]);
      const latest = await readMetadata(), metadataUntil = Math.min(first.until, latest.until);
      if (metadataUntil <= performance.now() || !originalTaskMatchesSnapshot(first.task, latest.task)) {
        return { kind: 'summary', task: latest.task, metadataUntil: latest.until, issue: issue ?? 'unavailable',
          exactResult: { result: null, issue: 'unavailable' } };
      }
      if (!snapshot || !originalTaskMatchesSnapshot(latest.task, snapshot))
        return { kind: 'summary', task: latest.task, metadataUntil, issue: issue ?? 'unavailable', exactResult };
      return { kind: 'detail', snapshot, metadataUntil, coverage: 'not_requested', eventIssue: undefined,
        result: exactResult.result, resultIssue: exactResult.issue, resultReference: exactResult.result ? selectedResult : undefined };
    } finally {
      controller.abort();
    }
  }
  let detail: Awaited<ReturnType<typeof readTaskCenterDetail>>;
  try {
    detail = await readTaskCenterDetail({ ...api, async snapshot(id, active) {
      try { return await api.snapshot(id, active); }
      catch (error) {
        const issue = originalSourceFailure('snapshot', error);
        if (!issue) throw error;
        throw new OriginalSnapshotIssue(issue);
      }
    } }, taskId, signal, current, originalSourceFailure, selectedResult);
  } catch (error) {
    // Terminal-step or event access may fail while the same original summary
    // is still accessible. An explicit access.revoked event still propagates.
    if (error instanceof OriginalSnapshotIssue) return readSummary(error.issue);
    if (error instanceof Error && ['AI_REVISION_CONFLICT', 'AI_RESOURCE_UNAVAILABLE'].includes(error.message)) return readSummary('unavailable');
    throw error;
  }
  const { task, until: metadataUntil } = await readMetadata();
  return originalTaskMatchesSnapshot(task, detail.snapshot)
    ? { kind: 'detail' as const, ...detail, metadataUntil }
    : { kind: 'summary' as const, task, metadataUntil, issue: 'unavailable' as const };
}
