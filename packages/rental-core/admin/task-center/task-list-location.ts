/** Browser history carries presentation choices for one original Task list.
 * A new page still reauthorizes the list or exact Task through its own reader. */
import { useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { isAiTaskMetadataQuery, type AiTaskMetadataQueryDraft, type AiTaskReadRelation } from '@rental-os/platform-contracts';
import { ORIGINAL_TASK_METADATA_READ_WINDOW_MS } from '@rental-os/platform-admin/core';
import type { RentalBrowserAdminSession } from '../browser';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { originalReceiptPagesReturnState } from './original-receipt-page-location';

export type TaskListFilters = Pick<AiTaskMetadataQueryDraft, 'query' | 'status' | 'sceneCode' | 'createdFrom' | 'createdBefore'>;
export type TaskListAnchor = { cursor?: string; until: number };
export const firstTaskListAnchor: TaskListAnchor = { until: Infinity };
const stateKey = 'rentalOriginalTaskList';
const maximumAnchors = 24;
export const canKeepTaskListAnchors = (cursors: readonly TaskListAnchor[]) => cursors.length <= maximumAnchors + 1;

export function isOriginalTaskCursorRejection(error: unknown) {
  if (!error || typeof error !== 'object' || conversationReadAccessDenied(error)) return false;
  const fault = error as { code?: unknown; message?: unknown; response?: { status?: unknown; data?: { code?: unknown } } };
  const status = fault.response?.status;
  if (status !== undefined && status !== 400 && status !== 409) return false;
  const code = fault.response?.data?.code ?? fault.code;
  const rejected = (value: unknown) => value === 'AI_INVALID_INPUT' || value === 'AI_REVISION_CONFLICT';
  return rejected(code) || (code === undefined && rejected(fault.message));
}

/** A rejected continuation retires its request generation before Query or
 * React can run another refresh. The caller retains the applied filters. */
export async function readTaskListPage<T>(anchor: TaskListAnchor, current: () => boolean,
  restart: () => void, read: () => Promise<T>): Promise<T> {
  const check = () => {
    if (!current()) throw Error('AI_SCOPE_CHANGED');
    if (anchor.until > performance.now()) return;
    restart();
    throw Error('AI_REVISION_CONFLICT');
  };
  check();
  let value: T;
  try { value = await read(); }
  catch (error) {
    if (anchor.cursor && current() && isOriginalTaskCursorRejection(error)) restart();
    throw error;
  }
  check();
  return value;
}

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
  const receipts = originalReceiptPagesReturnState(state, scope, taskId);
  return location || receipts ? { ...(location && taskListLocationState(scope, location, taskId)), ...receipts } : undefined;
}

/** Leaving an exact record removes only its Task focus. Filters and valid
 * anchors stay in this member's list; expired anchors restart the first page. */
export function taskListReturnToListState(state: unknown, scope: string | undefined, taskId: string) {
  const location = readTaskListLocation(state, scope, taskId);
  return location && taskListLocationState(scope, location);
}

export type TaskListSearchDraft = { value: string; update(value: string): void };

/** The text being typed belongs to this visible list, outside the keyed reader.
 * Same-address pagination/filter replaces may rebuild that reader. A new visit
 * starts with the applied history filter, never the previous visit's draft. */
export function useTaskListSearchDraft(scope: string | undefined, applied: string, current: () => boolean): TaskListSearchDraft {
  const { pathname, search, hash, key } = useLocation(), navigation = useNavigationType();
  const address = JSON.stringify([pathname, search, hash]);
  type Draft = { scope: string | undefined; address: string; key: string; value?: string };
  const edit = useRef<Draft>({ scope, address, key });
  const [, update] = useState(0);
  const previous = edit.current;
  const sameList = !!scope && previous.scope === scope && previous.address === address;
  if (!sameList || previous.key !== key)
    edit.current = { scope, address, key, value: sameList && navigation === 'REPLACE' ? previous.value : undefined };
  const owner = edit.current;
  return { value: owner.value ?? applied, update(value) {
    if (!scope || edit.current !== owner || !current()) return;
    owner.value = value.slice(0, 160);
    update(revision => revision + 1);
  } };
}
