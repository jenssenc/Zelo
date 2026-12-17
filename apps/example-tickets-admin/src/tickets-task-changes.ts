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

type BoundScope = NonNullable<ReturnType<typeof scope>>;

function publishChange(bound: BoundScope | undefined) {
  if (!bound?.current()) return;
  local.dispatchEvent(new Event(bound.channel));
  if (!bound.current()) return;
  const channel = broadcast(bound.channel);
  try { channel?.postMessage(tabSignal); }
  catch { /* Local invalidation already ran. */ }
  finally { channel?.close(); }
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
  return () => { if (!signal.aborted) publishChange(bound); };
}

/** A sent write may finish after the view cancels its wait. Refresh only the
 * captured member's readers and release the hint on any verification gap. */
export function captureTicketsTaskWriteRefresh(runtime: AdminRuntime, signal: AbortSignal) {
  const bound = signal.aborted ? undefined : scope(runtime);
  let retired = !bound, unsubscribe: (() => void) | undefined;
  const retire = () => {
    retired = true;
    bound?.signal.removeEventListener('abort', retire);
    const stop = unsubscribe;
    unsubscribe = undefined;
    try { stop?.(); } catch { /* The advisory cannot affect the write. */ }
  };
  if (bound) {
    try {
      bound.signal.addEventListener('abort', retire, { once: true });
      unsubscribe = runtime.subscribe(() => { if (!bound.current()) retire(); });
      if (retired || !bound.current()) retire();
    } catch { retire(); }
  }
  const finish = (refresh: boolean) => {
    const publish = refresh && !retired;
    retire();
    if (publish) publishChange(bound);
  };
  return {
    settled: () => finish(true),
    failed(error: unknown) {
      const status = (error as { response?: { status?: number } } | null)?.response?.status;
      // No response or an upstream failure may hide a commit; a conflict,
      // disappearance or denial can also invalidate an observed work item.
      finish(status === undefined || status >= 500 || status === 401 || status === 403
        || status === 404 || status === 409 || status === 410);
    },
  };
}
