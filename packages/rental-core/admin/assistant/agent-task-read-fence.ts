/** The original Rental session owns task read identity. Keep one member and
 * workspace for the entire source read, including its follow-up requests. */
import type { RentalBrowserAdminSession } from '../browser';

const inactive = () => new DOMException('原任务来源已失效', 'AbortError');

export function createRentalTaskReadFence(session: RentalBrowserAdminSession) {
  function subject() {
    const auth = session.useAuthStore.getState();
    if (!auth.sessionVerified || !auth.token || !auth.user?.id || auth.user.isSaasAdmin || auth.user.mustChangePassword
      || !auth.tenant?.tenantId || !auth.currentWorkspaceId) return undefined;
    // Retain the current member projection as well as the stable ID during
    // follow-up reads. The original server still owns object authorization.
    return { id: auth.user.id, key: JSON.stringify([session.currentSessionEpoch(), auth.tenant.tenantId,
      auth.currentWorkspaceId, auth.user]) };
  }
  function requireSubject(signal: AbortSignal, current: () => boolean): string {
    const original = subject();
    if (!original || signal.aborted || !current()) throw inactive();
    return original.id;
  }
  async function read<T>(signal: AbortSignal, current: () => boolean,
    observe: (active: AbortSignal, live: () => boolean, subjectId: string) => Promise<T>): Promise<T> {
    const subjectChanged = new AbortController();
    const active = AbortSignal.any([signal, session.currentSessionSignal(), subjectChanged.signal]);
    const original = subject();
    if (!original || active.aborted || !current()) throw inactive();
    const live = () => !active.aborted && current() && subject()?.key === original.key;
    // Another tab's token rotation can temporarily unverify this session
    // without advancing its epoch. Restoring the same member must not revive
    // an observation started before the gap (including its nested reads).
    const stop = session.useAuthStore.subscribe(() => {
      if (subject()?.key !== original.key) subjectChanged.abort();
    });
    active.addEventListener('abort', stop, { once: true });
    try {
      if (!live()) throw inactive();
      const value = await observe(active, live, original.id);
      if (!live()) throw inactive();
      return value;
    }
    catch (error) { if (!live()) throw inactive(); throw error; }
    finally { active.removeEventListener('abort', stop); stop(); }
  }
  return { requireSubject, read };
}
