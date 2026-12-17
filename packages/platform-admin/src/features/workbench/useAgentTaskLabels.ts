/** Optional source labels are tied to the exact visible metadata observation.
 * A label failure or expiry cannot remove still-authorized task metadata. */
import { useId, useRef } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { PlatformAgentTaskSource } from './agent-task-sources';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, agentTaskSourceReadFailure } from './agent-task-sources';
import { useAdminRuntime } from '../../runtime';
import { useAgentTaskReadExpiry } from './useAgentTaskReadExpiry';

type LabelPort = NonNullable<PlatformAgentTaskSource['taskLabels']>;
type Basis = Parameters<LabelPort['read']>[0][number];
type ReadGroup = { key: string; source: PlatformAgentTaskSource; observation: object; current(): boolean;
  records: readonly { task: Basis; until: number }[] };
const maxLabels = 20;
const basisKey = (task: Basis) => JSON.stringify([task.taskId, task.revision, task.sceneCode, task.sceneVersion]);
type LabelRead = { values: Map<string, { label: string; until: number }>; incomplete: boolean };

export function useAgentTaskLabels(groups: readonly (ReadGroup | undefined)[]) {
  const runtime = useAdminRuntime(), reader = useId();
  const tokens = useRef({ next: 0, byObservation: new WeakMap<object, number>() });
  const entries = groups.map(group => {
    const port = group?.source.taskLabels;
    if (!group || !port) return;
    let token = tokens.current.byObservation.get(group.observation);
    if (token === undefined) tokens.current.byObservation.set(group.observation, token = ++tokens.current.next);
    const records = group.records.filter(record => port.scenes.includes(record.task.sceneCode) && record.until > performance.now()).slice(0, maxLabels);
    if (!records.length) return;
    return { group, port, records, key: ['agent-task-labels', reader, group.key, token, records.map(record => basisKey(record.task))] };
  });
  const queries = useQueries({ queries: entries.map((entry, index) => ({
    queryKey: entry?.key ?? ['agent-task-labels', reader, 'disabled', index], enabled: !!entry,
    retry: false as const, staleTime: Infinity, gcTime: 0, networkMode: 'always' as const, refetchOnWindowFocus: false as const,
    refetchOnReconnect: false as const, structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<LabelRead> => {
      if (!entry) throw Error('AI_SCOPE_CHANGED');
      const { group, port, records } = entry, active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const current = () => !active.aborted && group.source.taskLabels === port && group.current();
      if (!current()) throw Error('AI_SCOPE_CHANGED');
      const started = performance.now(), usable = records.filter(record => record.until > started);
      if (!usable.length) return { values: new Map(), incomplete: false };
      const tasks = usable.map(({ task: { taskId, revision, sceneCode, sceneVersion } }) => ({ taskId, revision, sceneCode, sceneVersion }));
      const response = await port.read(tasks, active, current);
      if (!current()) throw Error('AI_SCOPE_CHANGED');
      const checkedAt = Date.parse(response?.checkedAt), originals = new Map(usable.map(record => [basisKey(record.task), record.until]));
      if (!Number.isFinite(checkedAt) || !Array.isArray(response.items) || response.items.length > tasks.length
        || typeof response.incomplete !== 'boolean') throw Error('AI_RESOURCE_UNAVAILABLE');
      const values: LabelRead['values'] = new Map();
      for (const item of response.items) {
        if (!item || typeof item.label !== 'string' || !item.label.trim() || item.label.length > 160
          || /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(item.label)) throw Error('AI_RESOURCE_UNAVAILABLE');
        const key = basisKey(item), originalUntil = originals.get(key), expires = Date.parse(item.until);
        if (originalUntil === undefined || values.has(key) || !Number.isFinite(expires) || expires <= checkedAt)
          throw Error('AI_RESOURCE_UNAVAILABLE');
        values.set(key, { label: item.label, until: Math.min(originalUntil, started + Math.min(AGENT_TASK_METADATA_READ_WINDOW_MS, expires - checkedAt)) });
      }
      return { values, incomplete: response.incomplete };
    },
  })) });
  const now = performance.now();
  const entryCurrent = (entry: (typeof entries)[number]) => !!entry && entry.group.source.taskLabels === entry.port && entry.group.current();
  const observed = queries.map((query, index) => entryCurrent(entries[index]) && query.isSuccess && !query.isFetching ? query.data : undefined);
  const deadline = Math.min(...observed.flatMap(item => [...(item?.values.values() ?? [])].filter(record => record.until > now).map(record => record.until)));
  useAgentTaskReadExpiry(deadline, () => {});
  return queries.map((query, index) => {
    const entry = entries[index], read = observed[index];
    const failed = entry && agentTaskSourceReadFailure(entry.group.source, query.error) === 'failed';
    const expired = entry?.records.some(record => record.until > now && (read?.values.get(basisKey(record.task))?.until ?? Infinity) <= now);
    return {
      label(task: Basis) {
        const record = read?.values.get(basisKey(task));
        return record && record.until > performance.now() && entryCurrent(entry) ? record.label : undefined;
      },
      incomplete: entryCurrent(entry) && query.fetchStatus === 'idle' && (failed === true || read?.incomplete === true || expired === true),
      async retry() {
        if (entryCurrent(entry)) await query.refetch({ cancelRefetch: false, throwOnError: true });
      },
    };
  });
}
