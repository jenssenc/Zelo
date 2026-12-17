/** One visible conversation follows only its original Task snapshot. It has no
 * model, approval, continuation or business port. Failure stops this lifetime;
 * an explicit refresh can reauthorize the task without replaying execution. */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AiTaskSnapshotDraft } from '@rental-os/shared';
import { TASK_CENTER_FOLLOW_LIMITS, taskCenterSnapshotKey, taskCenterSnapshotTerminal,
  validateTaskCenterSnapshotProgress } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';

type Status = 'watching' | 'paused' | 'ended' | 'limit' | 'unavailable';
type Window = { owner: string; active: boolean; reads: number; deadline: number; request: AbortController | null;
  snapshot: AiTaskSnapshotDraft | null };
export function useNativeTaskObservation({ owner, snapshot, suspended, current, signal, read, onSnapshot, onVerified, onFailure }: {
  owner: string | null; snapshot?: AiTaskSnapshotDraft; suspended: boolean; current(): boolean; signal: AbortSignal;
  read(signal: AbortSignal): Promise<AiTaskSnapshotDraft>; onSnapshot(snapshot: AiTaskSnapshotDraft): void;
  onVerified(snapshot: AiTaskSnapshotDraft): void; onFailure(error: unknown): void;
}) {
  const latest = useRef({ owner, snapshot, suspended, current, signal, read, onSnapshot, onVerified, onFailure });
  latest.current = { owner, snapshot, suspended, current, signal, read, onSnapshot, onVerified, onFailure };
  const boundary = useRef<Window | null>(null), mounted = useRef(false);
  const [state, setState] = useState<{ owner: string | null; status: Status; epoch: number }>({ owner: null, status: 'paused', epoch: 0 });
  const stop = (status: Status) => {
    const held = boundary.current, selectedOwner = latest.current.owner;
    if (held) { held.active = false; held.request?.abort(); }
    if (mounted.current) setState(previous => previous.owner === selectedOwner && previous.status === status
      ? previous : { ...previous, owner: selectedOwner, status });
  };
  const start = (explicit = true) => {
    const value = latest.current;
    if (!mounted.current || !value.owner || value.suspended || value.signal.aborted || !value.current()) return;
    if (boundary.current?.owner === value.owner && (!explicit || boundary.current.active)) return;
    if (!explicit && value.snapshot && taskCenterSnapshotTerminal(value.snapshot)) { stop('ended'); return; }
    boundary.current?.request?.abort();
    boundary.current = { owner: value.owner, active: true, reads: 0,
      deadline: performance.now() + TASK_CENTER_FOLLOW_LIMITS.durationMs, request: null, snapshot: value.snapshot ? structuredClone(value.snapshot) : null };
    setState(previous => ({ owner: value.owner, status: 'watching', epoch: previous.epoch + 1 }));
  };
  useEffect(() => {
    mounted.current = true;
    // The first committed render owns the read; StrictMode rehearsal cancels
    // this frame before it can arm a polling window or spend a read.
    const frame = requestAnimationFrame(() => start(false));
    const close = () => stop('paused');
    document.addEventListener('visibilitychange', close); window.addEventListener('offline', close); signal.addEventListener('abort', close);
    return () => { mounted.current = false; cancelAnimationFrame(frame); boundary.current?.request?.abort();
      if (boundary.current) boundary.current.active = false;
      document.removeEventListener('visibilitychange', close); window.removeEventListener('offline', close); signal.removeEventListener('abort', close); };
  }, [owner, signal]);
  useEffect(() => {
    if (suspended) { boundary.current?.request?.abort(); return; }
    if (!owner || boundary.current?.owner === owner) return;
    const frame = requestAnimationFrame(() => start(false));
    return () => cancelAnimationFrame(frame);
  }, [suspended, owner]);
  const terminal = !!snapshot && taskCenterSnapshotTerminal(snapshot);
  useEffect(() => {
    const held = boundary.current;
    if (terminal && held && held.owner === owner && held.active) stop('ended');
  }, [owner, terminal]);
  const query = useQuery<AiTaskSnapshotDraft>({ queryKey: ['ai-native-conversation-snapshot', owner, state.epoch],
    enabled: !!owner && !suspended && state.owner === owner && state.status === 'watching' && current(),
    // Resuming after a manual read must not reuse the global fresh cache.
    // The original window still owns the remaining reads and deadline.
    retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    refetchInterval: query => {
      const held = boundary.current;
      // The query marks exhaustion before dispatching another read.
      return query.state.status === 'error' || !held?.active || held.owner !== owner
        || query.state.data && taskCenterSnapshotTerminal(query.state.data)
        ? false : TASK_CENTER_FOLLOW_LIMITS.intervalMs;
    },
    queryFn: async ({ signal: querySignal }) => {
      const held = boundary.current;
      const active = () => mounted.current && held !== null && held === boundary.current && held.active && held.owner === latest.current.owner
        && held.owner === owner && !latest.current.suspended && !querySignal.aborted && !latest.current.signal.aborted && latest.current.current();
      if (!held || !active()) throw Error('AI_SCOPE_CHANGED');
      if (held.reads >= TASK_CENTER_FOLLOW_LIMITS.maxReads || performance.now() >= held.deadline) {
        stop('limit'); if (!held.snapshot) throw Error('AI_RESOURCE_UNAVAILABLE'); return held.snapshot;
      }
      const controller = new AbortController(); held.request = controller; held.reads++;
      const requestMs = Math.min(TASK_CENTER_FOLLOW_LIMITS.requestMs, Math.max(1, Math.ceil(held.deadline - performance.now())));
      const activeSignal = AbortSignal.any([querySignal, controller.signal, latest.current.signal, AbortSignal.timeout(requestMs)]);
      try {
        const value = validateTaskCenterSnapshotProgress(await latest.current.read(activeSignal), held.snapshot);
        if (!active() || activeSignal.aborted) throw Error('AI_SCOPE_CHANGED');
        if (performance.now() >= held.deadline) { stop('limit'); if (!held.snapshot) throw Error('AI_RESOURCE_UNAVAILABLE'); return held.snapshot; }
        validateTaskCenterSnapshotProgress(value, latest.current.snapshot);
        held.snapshot = structuredClone(value);
        if (taskCenterSnapshotKey(value) !== (latest.current.snapshot && taskCenterSnapshotKey(latest.current.snapshot))) latest.current.onSnapshot(value);
        latest.current.onVerified(value);
        if (taskCenterSnapshotTerminal(value)) stop('ended');
        else if (held.reads >= TASK_CENTER_FOLLOW_LIMITS.maxReads || performance.now() >= held.deadline) stop('limit');
        return value;
      } catch (error) {
        if (active() && !controller.signal.aborted) {
          if (performance.now() >= held.deadline) stop('limit');
          else { stop('unavailable'); latest.current.onFailure(error); }
        }
        throw error;
      } finally { if (held.request === controller) held.request = null; }
    },
  });
  return { status: state.owner === owner ? state.status : 'paused' as Status, reading: query.isFetching,
    pause: () => stop('paused'), resume: () => start() };
}
