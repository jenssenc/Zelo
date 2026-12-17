
/** One explicit current-facts/manual navigation lifetime. No storage, new
 * original request, model dispatch, allowed-action calculation or write port. */
import { aiTaskOrderHandoffQuery, aiTaskOrderHandoffResponse, type AiTaskOrderHandoffQuery, type AiTaskOrderHandoffResponse,
  type AiOrderSceneTaskMaterialV2, type AiWorkspaceScope } from '@rental-os/shared';
import type { OriginalOrderWorkbenchDestination } from './quote-workbench-return';
type View = { frame: AiTaskOrderHandoffResponse | null; evidence: AiOrderSceneTaskMaterialV2 | null;
  busy: 'read' | 'open' | 'evidence' | null; error: unknown; evidenceError: boolean; changedOrder: boolean };
export function createOrderHumanHandoffSession(input: { query: AiTaskOrderHandoffQuery; scope: AiWorkspaceScope;
  current(): boolean; changed(): void; verify?(signal: AbortSignal): Promise<void>; validate?(value: AiTaskOrderHandoffResponse): void;
  api: { read(query: AiTaskOrderHandoffQuery, signal: AbortSignal): Promise<AiTaskOrderHandoffResponse>;
    readEvidence?(frame: AiTaskOrderHandoffResponse, signal: AbortSignal): Promise<AiOrderSceneTaskMaterialV2> } }) {
  const query = aiTaskOrderHandoffQuery.parse(structuredClone(input.query)), scope = structuredClone(input.scope);
  let active = true, generation = 0, request: AbortController | null = null;
  let failedRead: { generation: number; error: unknown } | null = null;
  const empty = (): View => ({ frame: null, evidence: null, busy: null, error: null, evidenceError: false, changedOrder: false });
  let view: View = empty();
  const current = () => active && input.current();
  const assert = (owner = generation) => { if (!current() || owner !== generation || request?.signal.aborted) throw Error('AI_SCOPE_CHANGED'); };
  const publish = (patch: Partial<View>) => { if (current()) { view = { ...view, ...patch }; input.changed(); } };
  const fetch = async (signal: AbortSignal, owner: number, expected?: OriginalOrderWorkbenchDestination) => {
    assert(owner); await input.verify?.(signal); assert(owner);
    const value = aiTaskOrderHandoffResponse.parse(structuredClone(await input.api.read(query, signal))); assert(owner);
    if (value.taskId !== query.taskId || (query.runId !== undefined && value.runId !== query.runId)
      || value.scope.tenantId !== scope.tenantId || value.scope.workspaceId !== scope.workspaceId
      || value.next.manual.orderId !== value.order.id || value.next.manual.scope.tenantId !== value.scope.tenantId
      || value.next.manual.scope.workspaceId !== value.scope.workspaceId) throw Error('AI_SCOPE_CHANGED');
    input.validate?.(value); await input.verify?.(signal); assert(owner);
    if (expected && (value.runId !== expected.runId || value.order.id !== expected.orderId
      || value.origin.inputRef !== expected.inputRef || value.origin.contentHash !== expected.contentHash)) throw Error('AI_REVISION_CONFLICT');
    return value;
  };
  const run = async <T>(kind: NonNullable<View['busy']>, action: (signal: AbortSignal, owner: number) => Promise<T>) => {
    assert(); if (view.busy) throw Error('AI_OPERATION_BUSY'); const owner = ++generation, controller = new AbortController(); request = controller;
    failedRead = null;
    publish({ busy: kind, error: null, evidenceError: false });
    try { return await action(controller.signal, owner); }
    catch (error) {
      if (generation === owner && current()) {
        failedRead = { generation: owner, error };
        publish({ frame: null, evidence: null, error: kind === 'evidence' ? null : error, evidenceError: kind === 'evidence' });
      }
      throw error;
    }
    finally {
      if (request === controller) {
        request = null;
        // Releasing this request's busy flag is not publication of material.
        // A hidden pane must not stay locked when its original read finishes.
        if (active && generation === owner) { view = { ...view, busy: null }; input.changed(); }
      }
    }
  };
  const basis = (value: AiTaskOrderHandoffResponse) => JSON.stringify({ taskId: value.taskId, runId: value.runId,
    scope: value.scope, origin: value.origin, order: { id: value.order.id, orderNo: value.order.orderNo, status: value.order.status, version: value.order.version } });
  return Object.freeze({ get view() { return view; }, isCurrent: current,
    // A late failure from a cleared page cannot retract its successor's facts.
    isCurrentFailure: (error: unknown) => current() && failedRead?.generation === generation && failedRead.error === error,
    async read(expected?: OriginalOrderWorkbenchDestination) {
      return run('read', async (signal, owner) => {
        publish({ frame: null, evidence: null, changedOrder: false });
        const value = await fetch(signal, owner, expected); assert(owner);
        publish({ frame: value });
      });
    },
    async evidence() {
      assert(); const frame = view.frame && structuredClone(view.frame), readEvidence = input.api.readEvidence;
      if (!frame || !readEvidence) throw Error('AI_RESOURCE_UNAVAILABLE');
      return run('evidence', async (signal, owner) => {
        publish({ evidence: null }); await input.verify?.(signal); assert(owner);
        const value = structuredClone(await readEvidence.call(input.api, frame, signal)); assert(owner);
        if (value.task.state !== 'observed' || value.task.taskId !== frame.taskId || value.task.runId !== frame.runId
          || value.original.inputRef !== frame.origin.inputRef || value.original.contentHash !== frame.origin.contentHash
          || value.material.payload.orderId !== frame.order.id || value.material.payload.orderVersion !== frame.order.version
          || value.material.payload.scope.tenantId !== scope.tenantId || value.material.payload.scope.workspaceId !== scope.workspaceId) throw Error('AI_SCOPE_CHANGED');
        await input.verify?.(signal); assert(owner); publish({ evidence: value });
      });
    },
    async open(navigate: (value: AiTaskOrderHandoffResponse) => void | Promise<void>, expected?: OriginalOrderWorkbenchDestination) {
      assert(); const frame = view.frame && structuredClone(view.frame); if (!frame) throw Error('AI_RESOURCE_UNAVAILABLE');
      return run('open', async (signal, owner) => {
        publish({ evidence: null });
        const latest = await fetch(signal, owner, expected); assert(owner);
        if (basis(latest) !== basis(frame)) { publish({ frame: latest, changedOrder: true }); return false; }
        publish({ frame: latest, changedOrder: false }); assert(owner);
        // The host callback owns the registered destination. Navigation ends
        // this old view lifetime; its destination rechecks original permissions.
        await navigate(latest); return true;
      });
    },
    clear() { generation++; request?.abort(); request = null; failedRead = null; view = empty(); if (active) input.changed(); },
    activate() { active = true; generation++; failedRead = null; view = empty(); input.changed(); },
    dispose() { active = false; generation++; request?.abort(); request = null; failedRead = null; view = empty(); }
  });
}
