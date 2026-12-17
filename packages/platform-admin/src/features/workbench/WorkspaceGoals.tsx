/** This in-memory shelf outlives only a confirmed workspace switch inside
 * ProtectedLayout. It never holds a conversation, object reference or form. */
import { createContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useAdminRuntime, type AdminSessionSnapshot } from "../../runtime";
import type { ShellContextGroup } from "../../components/animate-sidebar/NativeContextSwitcher";

type Groups = Readonly<Record<string, ShellContextGroup>>;
// A workspace ID alone is ambiguous if another Core has also switched.
export function workspaceScope(groups: Groups | undefined, change?: { coreId: string; target: string }) {
  if (!groups || change && !groups[change.coreId]) return;
  const pairs: [string, string][] = [];
  for (const coreId of Object.keys(groups).sort()) {
    const group = groups[coreId];
    const id = change?.coreId === coreId ? change.target : group.value;
    if (!id || !group.options.some(item => item.id === id)) return;
    pairs.push([coreId, id]);
  }
  return pairs.length ? JSON.stringify(pairs) : undefined;
}

type Goal = { key: string; text: string; roleSkills?: readonly { coreId: string; key: string; version: string }[] };
type Saved = { coreId: string; workspace: string; scope: string; grant: string; goals: readonly Goal[] };
type WorkspaceShelf = {
  saved: readonly Saved[];
  switchTo: (entry: Saved, destination: string, change: () => void | Promise<void>) => Promise<void>;
  retire: (entry: Saved) => void;
};
export const WorkspaceGoalContext = createContext<WorkspaceShelf | null>(null);

function principal(snapshot: AdminSessionSnapshot) {
  const { tenant, user } = snapshot;
  if (!snapshot.sessionVerified || !tenant?.tenantId || !user?.id || user.tenantId !== tenant.tenantId
    || user.mustChangePassword || user.isSaasAdmin) return;
  return JSON.stringify([tenant.tenantId, user.id, user.tenantMembership]);
}

export function WorkspaceGoals({ children, groups, ready }: { children: ReactNode; groups?: Groups; ready: boolean }) {
  const runtime = useAdminRuntime();
  const [shelf, setShelf] = useState<{ destination: string; saved: readonly Saved[] }>();
  const scope = ready ? workspaceScope(groups) : undefined;
  useLayoutEffect(() => {
    if (ready && shelf && !state.current.transition && shelf.destination !== scope) setShelf(undefined);
  }, [ready, scope, shelf]);
  const state = useRef({ owner: principal(runtime.getSession()), epoch: runtime.currentSessionEpoch(),
    transition: undefined as symbol | undefined, active: false });
  useLayoutEffect(() => {
    const live = state.current;
    live.active = true;
    const check = () => {
      const owner = principal(runtime.getSession()), epoch = runtime.currentSessionEpoch();
      if (!owner || owner !== live.owner || (epoch !== live.epoch && (!live.transition || epoch !== live.epoch + 1))) {
        live.transition = undefined;
        setShelf(undefined);
      }
      live.owner = owner;
      if (!live.transition) live.epoch = epoch;
    };
    check();
    const unsubscribe = runtime.subscribe(check);
    return () => { live.active = false; live.transition = undefined; unsubscribe(); };
  }, [runtime]);

  async function switchTo(entry: Saved, destination: string, change: () => void | Promise<void>) {
    const live = state.current, epoch = runtime.currentSessionEpoch(), owner = principal(runtime.getSession());
    if (!live.active || !owner || owner !== live.owner || live.transition || live.epoch !== epoch || scope !== entry.scope)
      throw new DOMException("Workspace changed", "AbortError");
    const attempt = live.transition = Symbol();
    let confirmed = false;
    try {
      await change();
      confirmed = live.transition === attempt && live.active && owner === principal(runtime.getSession())
        && runtime.currentSessionEpoch() === epoch + 1;
    } finally {
      if (live.transition === attempt) {
        live.transition = undefined;
        live.epoch = runtime.currentSessionEpoch();
        if (!confirmed) setShelf(undefined);
        else setShelf(previous => {
          const saved = previous?.destination === entry.scope ? previous.saved.filter(item => item.scope !== entry.scope) : [];
          if (entry.goals.length) saved.push(entry);
          return saved.length ? { destination, saved } : undefined;
        });
      }
    }
  }
  // Do not expose a previous scope while the host is still resolving its switch.
  const live = state.current;
  const visible = live.owner && live.owner === principal(runtime.getSession()) && live.epoch === runtime.currentSessionEpoch()
    && !live.transition && shelf && scope === shelf.destination ? shelf.saved : [];
  return <WorkspaceGoalContext.Provider value={{ saved: visible, switchTo,
    retire: entry => setShelf(previous => previous && { ...previous, saved: previous.saved.filter(item => item !== entry) }) }}>
    {children}
  </WorkspaceGoalContext.Provider>;
}
