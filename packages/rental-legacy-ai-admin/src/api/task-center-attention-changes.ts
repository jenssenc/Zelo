/** Advisory refresh for the original Rental task reader in the current browser.
 * The signal carries no task records or permission and is never persisted. */
import type { AdminRuntime } from '@rental-os/platform-admin/runtime';

export type TaskCenterWorkspace = () => string | undefined;
export type TaskCenterAttentionChange = 'work_changed' | 'receipt_observed';
const local = new EventTarget();
const sender = globalThis.crypto?.randomUUID?.();

function crossTabChange(value: unknown): TaskCenterAttentionChange | undefined {
  // BroadcastChannel also delivers to other subscriptions in this tab. Those
  // listeners have already received the synchronous local invalidation.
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
  listener: (change: TaskCenterAttentionChange) => void): () => void {
  const scope = captureScope(runtime, workspace);
  if (!scope) return () => {};
  const onChange = (change: TaskCenterAttentionChange) => { if (scope.current()) listener(change); };
  const onLocal = (event: Event) => onChange((event as CustomEvent<TaskCenterAttentionChange>).detail);
  const onMessage = (event: MessageEvent) => { const change = crossTabChange(event.data); if (change) onChange(change); };
  const channel = openChannel(scope.channel);
  local.addEventListener(scope.channel, onLocal);
  channel?.addEventListener('message', onMessage);
  return () => {
    local.removeEventListener(scope.channel, onLocal);
    channel?.close();
  };
}

export function captureTaskCenterAttentionChange(runtime: AdminRuntime, workspace?: TaskCenterWorkspace, signal?: AbortSignal) {
  const scope = captureScope(runtime, workspace);
  return (change: TaskCenterAttentionChange = 'work_changed') => {
    if (!scope?.current() || signal?.aborted) return;
    local.dispatchEvent(new CustomEvent(scope.channel, { detail: change }));
    if (!sender) return;
    const channel = openChannel(scope.channel);
    try { channel?.postMessage(`${change === 'receipt_observed' ? 'receipt' : 'refresh'}:${sender}`); }
    catch { /* Local subscribers already received the refresh. */ }
    finally { channel?.close(); }
  };
}
