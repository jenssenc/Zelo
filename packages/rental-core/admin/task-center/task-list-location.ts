/** Browser history carries presentation choices for one original Task list.
 * A new page still reauthorizes the list or exact Task through its own reader. */
import { isAiTaskMetadataQuery, type AiTaskMetadataQueryDraft, type AiTaskReadRelation } from '@rental-os/platform-contracts';
import { ORIGINAL_TASK_METADATA_READ_WINDOW_MS } from '@rental-os/platform-admin/core';
import type { RentalBrowserAdminSession } from '../browser';

export type TaskListFilters = Pick<AiTaskMetadataQueryDraft, 'query' | 'status' | 'sceneCode' | 'createdFrom' | 'createdBefore'>;
export type TaskListAnchor = { cursor?: string; until: number };
export const firstTaskListAnchor: TaskListAnchor = { until: Infinity };
const stateKey = 'rentalOriginalTaskList';
const maximumAnchors = 24;
export const canKeepTaskListAnchors = (cursors: readonly TaskListAnchor[]) => cursors.length <= maximumAnchors + 1;

type TaskListLocation = {
  filters: TaskListFilters;
  cursors: readonly TaskListAnchor[];
  restarted: boolean;
  opened: boolean;
};

export function taskListScope(session: Pick<RentalBrowserAdminSession, 'useAuthStore' | 'currentSessionEpoch'>,
  collection: 'owner' | AiTaskReadRelation): string | undefined {
  const auth = session.useAuthStore.getState();
  if (auth.sessionVerified && auth.token && auth.tenant?.tenantId && auth.currentWorkspaceId && auth.user?.id
    && !auth.user.isSaasAdmin && !auth.user.mustChangePassword) {
    return JSON.stringify([session.currentSessionEpoch(), auth.tenant.tenantId, auth.currentWorkspaceId, auth.user.id, collection]);
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

export function readTaskListLocation(state: unknown, scope: string | undefined, taskId?: string) {
  if (!scope) return;
  const saved = object(object(state)?.[stateKey]);
  if (!saved || saved.scope !== scope || typeof saved.opened !== 'boolean' || saved.taskId !== (taskId ?? null)) return;
  const { filters } = saved;
  if (!isAiTaskMetadataQuery(filters) || Object.keys(filters).some(key => !['query', 'status', 'sceneCode', 'createdFrom', 'createdBefore'].includes(key))
    || Boolean(filters.createdFrom) !== Boolean(filters.createdBefore)) return;

  const cursors = [firstTaskListAnchor], seen = new Set<string>(), now = performance.now();
  const invalid = { filters, opened: saved.opened, cursors: [firstTaskListAnchor], restarted: true };
  if (!Array.isArray(saved.anchors) || saved.anchors.length > maximumAnchors) return invalid;
  // Browser history can survive reload. Only the document that observed an
  // anchor can compare its monotonic deadline.
  if (saved.anchors.length > 0 && saved.timeOrigin !== performance.timeOrigin) return invalid;
  for (const entry of saved.anchors) {
    const anchor = object(entry);
    if (!anchor || typeof anchor.cursor !== 'string' || !anchor.cursor || anchor.cursor.length > 512 || seen.has(anchor.cursor)
      || typeof anchor.until !== 'number' || !(anchor.until >= 0 && anchor.until <= now + ORIGINAL_TASK_METADATA_READ_WINDOW_MS)) return invalid;
    seen.add(anchor.cursor);
    cursors.push({ cursor: anchor.cursor, until: anchor.until });
  }
  if (!(cursors.at(-1)!.until > now)) return invalid;
  return { filters, cursors, opened: saved.opened, restarted: saved.restarted === true };
}

export function taskListLocationState(scope: string | undefined, location: TaskListLocation, taskId?: string) {
  if (!scope) return;
  const { cursors, filters, opened, restarted } = location;
  const overLimit = !canKeepTaskListAnchors(cursors);
  return { [stateKey]: { scope, timeOrigin: performance.timeOrigin, taskId: taskId ?? null, filters, opened,
    anchors: overLimit ? [] : cursors.slice(1), restarted: restarted || overLimit } };
}

/** A Core can retain its own list preferences for the exact reauthorized task. */
export function taskListReturnState(state: unknown, scope: string | undefined, taskId: string) {
  const location = readTaskListLocation(state, scope, taskId);
  return location && taskListLocationState(scope, location, taskId);
}
