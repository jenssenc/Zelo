/** Invalidate previews for the selected Tickets tenant and member. The signal
 * has no task IDs, facts or decision; recipients re-read the original ports. */
import type { AdminRuntime } from '@rental-os/platform-admin/runtime';

const local = new EventTarget();
const tabSignal = globalThis.crypto?.randomUUID ? `changed:${globalThis.crypto.randomUUID()}` : undefined;

function member(runtime: AdminRuntime) {
  const { sessionVerified, tenant, user } = runtime.getSession();
  if (sessionVerified && tenant?.tenantId && user?.id && !user.isSaasAdmin && !user.mustChangePassword)
    return { channel: `zelo:tickets:task:${JSON.stringify([tenant.tenantId, user.id])}`, subject: JSON.stringify(user) };
}

function scope(runtime: AdminRuntime) {
  try {
    const original = member(runtime), epoch = runtime.currentSessionEpoch(), signal = runtime.currentSessionSignal();
    if (!original || signal.aborted) return;
    return { ...original, signal, current: () => {
      try {
        if (signal.aborted || epoch !== runtime.currentSessionEpoch()) return false;
        const now = member(runtime);
        return now?.channel === original.channel && now.subject === original.subject;
      } catch { return false; }
    } };
  } catch { return undefined; }
}

function broadcast(name: string) {
  try { return tabSignal && typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : undefined; }
  catch { return undefined; }
}

export function watchTicketsTaskChanges(runtime: AdminRuntime, listener: () => void) {
  const bound = scope(runtime);
  if (!bound) return () => {};
  const channel = broadcast(bound.channel);
  const change = () => { if (bound.current()) listener(); };
  const receive = ({ data }: MessageEvent) => {
    // Listeners in this document already received the synchronous signal.
    if (typeof data === 'string' && data !== tabSignal && /^changed:[0-9a-f-]{36}$/u.test(data)) change();
  };
  const stop = () => {
    local.removeEventListener(bound.channel, change);
    channel?.removeEventListener('message', receive);
    channel?.close();
    bound.signal.removeEventListener('abort', stop);
  };
  local.addEventListener(bound.channel, change);
  channel?.addEventListener('message', receive);
  bound.signal.addEventListener('abort', stop, { once: true });
  return stop;
}

export function captureTicketsTaskChange(runtime: AdminRuntime, signal: AbortSignal) {
  const bound = scope(runtime);
  return () => {
    if (signal.aborted || !bound?.current()) return;
    local.dispatchEvent(new Event(bound.channel));
    const channel = broadcast(bound.channel);
    try { channel?.postMessage(tabSignal); }
    catch { /* Local invalidation already ran. */ }
    finally { channel?.close(); }
  };
}
