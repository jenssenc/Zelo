/** Advisory refresh for the original Rental task reader in the current browser.
 * The signal carries no task records or permission and is never persisted. */
import type { AdminRuntime } from '@rental-os/platform-admin/runtime';

export type TaskCenterWorkspace = () => string | undefined;
export type TaskCenterAttentionChange = 'work_changed' | 'receipt_observed';
export type TaskCenterAttentionListener = (change: TaskCenterAttentionChange, origin: 'same_document' | 'other_document') => void;
const local = new EventTarget();
const sender = globalThis.crypto?.randomUUID?.();

function crossTabChange(value: unknown): TaskCenterAttentionChange | undefined {
  // BroadcastChannel also delivers to other subscriptions in this tab. Those
  // listeners have already received the local invalidation.
  const message = typeof value === 'string' && /^(refresh|receipt):([0-9a-f-]{36})$/u.exec(value);
  if (message && message[2] !== sender) return message[1] === 'receipt' ? 'receipt_observed' : 'work_changed';
}

function captureScope(runtime: AdminRuntime, workspace?: TaskCenterWorkspace) {
  const identity = () => {
    const { sessionVerified, tenant, user } = runtime.getSession();
    const workspaceId = workspace?.();
    if (sessionVerified && tenant?.tenantId && user?.id && !user.isSaasAdmin && !user.mustChangePassword && workspaceId)
      return { channel: 'zelo:rental:task-attention:' + JSON.stringify([tenant.tenantId, workspaceId, user.id]), member: JSON.stringify(user) };
  };
  try {
    const bound = identity(), epoch = runtime.currentSessionEpoch(), session = runtime.currentSessionSignal();
    if (!bound || session.aborted || typeof window === 'undefined') return;
    return { channel: bound.channel, current: () => {
      try {
        if (session.aborted || epoch !== runtime.currentSessionEpoch()) return false;
        const now = identity();
        return now?.channel === bound.channel && now.member === bound.member;
      }
      catch { return false; }
    } };
  } catch { return undefined; }
}

function openChannel(name: string) {
  try { return typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : undefined; }
  catch { return undefined; }
}

export function watchTaskCenterAttentionChanges(runtime: AdminRuntime, workspace: TaskCenterWorkspace,
  listener: TaskCenterAttentionListener): () => void {
  const scope = captureScope(runtime, workspace);
  if (!scope) return () => {};
  const onLocal = (event: Event) => {
    if (scope.current()) listener((event as CustomEvent<TaskCenterAttentionChange>).detail, 'same_document');
  };
  const onMessage = (event: MessageEvent) => {
    const change = crossTabChange(event.data);
    if (change && scope.current()) listener(change, 'other_document');
  };
  const channel = openChannel(scope.channel);
  local.addEventListener(scope.channel, onLocal);
  channel?.addEventListener('message', onMessage);
  return () => {
    local.removeEventListener(scope.channel, onLocal);
    channel?.close();
  };
}

function notifyScope(scope: ReturnType<typeof captureScope>, change: TaskCenterAttentionChange) {
  if (!scope?.current()) return;
  local.dispatchEvent(new CustomEvent(scope.channel, { detail: change }));
  if (!sender || !scope.current()) return;
  const channel = openChannel(scope.channel);
  try { channel?.postMessage(`${change === 'receipt_observed' ? 'receipt' : 'refresh'}:${sender}`); }
  catch { /* Local subscribers already received the refresh. */ }
  finally { channel?.close(); }
}

export function captureTaskCenterAttentionChange(runtime: AdminRuntime, workspace?: TaskCenterWorkspace, signal?: AbortSignal) {
  const scope = captureScope(runtime, workspace);
  return (change: TaskCenterAttentionChange = 'work_changed') => {
    if (signal?.aborted || !scope?.current()) return;
    // Let the original Promise consumer validate its reply before a local
    // subscriber retires the observation used to read it.
    window.setTimeout(() => { if (!signal?.aborted) notifyScope(scope, change); }, 0);
  };
}

function captureRefresh(runtime: AdminRuntime, workspace: TaskCenterWorkspace | undefined, signal: AbortSignal,
  change: TaskCenterAttentionChange, abortWithView: boolean) {
  const scope = signal.aborted ? undefined : captureScope(runtime, workspace);
  let retired = false, finished = false, stop: (() => void) | undefined, delivery: number | undefined;
  const retire = () => {
    retired = true;
    if (abortWithView) signal.removeEventListener('abort', retire);
    if (delivery !== undefined) { window.clearTimeout(delivery); delivery = undefined; }
    const unsubscribe = stop;
    stop = undefined;
    try { unsubscribe?.(); } catch { /* The refresh is only advisory. */ }
  };
  if (scope) {
    // The same member may regain verification without an epoch change. An
    // already retired hint must stay retired, including while a reply is in flight.
    try {
      if (abortWithView) signal.addEventListener('abort', retire, { once: true });
      stop = runtime.subscribe(() => { if (!scope.current()) retire(); });
      if (retired || abortWithView && signal.aborted || !scope.current()) retire();
    } catch { retire(); }
  }
  return (refresh: boolean) => {
    if (finished) return;
    finished = true;
    if (!refresh || retired || !scope?.current()) { retire(); return; }
    // Keep the captured identity guarded until delivery. The operation reply
    // is returned first; the notification itself carries no result.
    delivery = window.setTimeout(() => {
      delivery = undefined;
      try { notifyScope({ channel: scope.channel, current: () => !retired && scope.current() }, change); }
      finally { retire(); }
    }, 0);
  };
}

/** A read may prompt a recheck only after it proves a matching receipt. A
 * failed, interrupted or empty read releases its scope without a hint. */
export async function observeTaskCenterReceipt<T>(runtime: AdminRuntime, workspace: TaskCenterWorkspace | undefined, signal: AbortSignal,
  read: () => Promise<T>, confirmed: (value: T) => boolean): Promise<T> {
  const finish = captureRefresh(runtime, workspace, signal, 'receipt_observed', true);
  try {
    const value = await read();
    finish(confirmed(value));
    return value;
  } finally { finish(false); }
}

/** An already attempted write may commit after its view abandons the request.
 * Let the original source recheck under the still-current member and space;
 * a late or ambiguous reply never supplies a receipt or an execution result. */
export function captureTaskCenterWriteRefresh(runtime: AdminRuntime, workspace: TaskCenterWorkspace | undefined, signal: AbortSignal) {
  const finish = captureRefresh(runtime, workspace, signal, 'work_changed', false);
  return {
    settled: () => finish(true),
    failed(error: unknown) {
      const fault = error as { message?: string; code?: string; response?: { status?: number; data?: { code?: string } } } | null;
      const code = fault?.response?.data?.code ?? fault?.code ?? fault?.message, status = fault?.response?.status;
      finish(status !== 429 && (status === undefined || status >= 500 || status === 403 || status === 404 || status === 409 || status === 410
        || code === 'AI_ACCESS_DENIED' || code === 'AI_REVISION_CONFLICT' || code === 'AI_RESULT_UNKNOWN'));
    },
  };
}
