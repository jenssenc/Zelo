/** In-memory draft withdrawal only. A retained handle is not read authority;
 * original questions and proposals must be read again before restoring edits. */
const tasks = new WeakMap<AbortSignal, Map<string, AbortController>>();
const clearSession = (event: Event) => {
  if (!(event.target instanceof AbortSignal)) return;
  const owned = tasks.get(event.target);
  tasks.delete(event.target);
  owned?.forEach(controller => controller.abort());
};

export function reviewDraftSignal(session: AbortSignal, identity: string, taskId: string): AbortSignal {
  let owned = tasks.get(session);
  if (!owned) {
    owned = new Map(); tasks.set(session, owned);
    if (!session.aborted) session.addEventListener('abort', clearSession, { once: true });
  }
  const key = JSON.stringify([identity, taskId]);
  let controller = owned.get(key);
  if (!controller) {
    controller = new AbortController(); owned.set(key, controller);
    if (session.aborted) controller.abort();
  }
  return controller.signal;
}

export function withdrawReviewDrafts(session: AbortSignal, identity: string, taskId: string): void {
  const owned = tasks.get(session), key = JSON.stringify([identity, taskId]), controller = owned?.get(key);
  // A later authorized mount receives a fresh lifetime. Old readers and
  // unmount cleanup retain the aborted handle and cannot re-park withdrawn edits.
  owned?.delete(key);
  controller?.abort();
}
