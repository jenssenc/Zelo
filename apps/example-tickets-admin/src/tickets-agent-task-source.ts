/** Shared Agent adapter for the selected Tickets host's original tasks, work items and deliveries.
 * Its transport does not prepare tasks or guess a conversation from a ticket. */
import { CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION } from "@rental-os/core-contracts/ai";
import { TICKETS_AI_TASK_ATTENTION, TICKETS_AI_TASK_HTTP, TICKETS_START_TOOL, matchesTicketsOriginalReceipt,
  type TicketsAiTaskResponses } from "@rental-os/example-tickets-core/ai-http";
import { bindAiTaskMetadataWindow, isAiTaskAttentionPage, isAiTaskDeliveryPage, isAiTaskMetadataPage, isAiTaskMetadataQuery,
  type AiTaskAttentionQuery, type AiTaskAttentionSource, type AiTaskDeliverySource, type AiTaskMetadataQueryDraft } from "@rental-os/platform-contracts";
import type { PlatformAgentTaskSource } from "@rental-os/platform-admin/application";
import { ORIGINAL_TASK_METADATA_READ_WINDOW_MS } from "@rental-os/platform-admin/core";
import type { AdminRuntime } from "@rental-os/platform-admin/runtime";
import { watchTicketsTaskChanges } from "./tickets-task-changes";
import { readTicketsHistoryState, readTicketsReceiptQuery, ticketsHistoryRecordQuery, ticketsHistoryScope, ticketsHistoryState, ticketsTaskAttentionRecordQuery,
  ticketsTaskReceiptQuery } from "./tickets-task-history-location";

export const ticketsAgentTaskSource = { coreId: "example-tickets", id: "original-agent-tasks", pageId: "ai-tasks" } as const;
const ticketsTaskSceneLabel = { default: "开始处理工单", translations: { "en-US": "Start handling a ticket" } } as const;

export function ticketsTaskSearchScenes(query: string) {
  const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase();
  const term = normalize(query);
  return term && [ticketsTaskSceneLabel.default, ...Object.values(ticketsTaskSceneLabel.translations)].some(name => normalize(name).includes(term))
    ? [TICKETS_START_TOOL.scene] : [];
}

type ReadAction = "taskList" | "taskAttention" | "taskDeliveries" | "taskDeliveryPreview" | "taskLabels" | "result";
type ReadLifetime = { active: AbortSignal; subjectId: string; tenantId: string; check(): void };

export function createTicketsAgentTaskSource(runtime: AdminRuntime): PlatformAgentTaskSource & AiTaskAttentionSource & AiTaskDeliverySource {
  async function withinRead<T>(signal: AbortSignal, current: () => boolean, observe: (lifetime: ReadLifetime) => Promise<T>) {
    const { tenant, user } = runtime.getSession(), epoch = runtime.currentSessionEpoch(), member = JSON.stringify(user);
    const subjectId = user?.id, tenantId = tenant?.tenantId;
    if (!subjectId || !tenantId) throw Error("AI_SCOPE_CHANGED");
    const changed = new AbortController();
    const active = AbortSignal.any([signal, runtime.currentSessionSignal(), changed.signal]);
    const sameMember = () => {
      try {
        const now = runtime.getSession();
        return epoch === runtime.currentSessionEpoch() && now.sessionVerified && now.tenant?.tenantId === tenantId
          && now.user?.id === subjectId && !now.user.isSaasAdmin && !now.user.mustChangePassword && JSON.stringify(now.user) === member;
      } catch { return false; }
    };
    const check = () => { if (active.aborted || !sameMember() || !current()) throw Error("AI_SCOPE_CHANGED"); };
    check();
    // A cross-tab refresh can briefly withdraw verification without changing
    // the session epoch. Restoring the same member cannot revive this read.
    const stop = runtime.subscribe(() => { if (!sameMember()) changed.abort(); });
    active.addEventListener("abort", stop, { once: true });
    try {
      check();
      const value = await observe({ active, check, subjectId, tenantId });
      check();
      return value;
    } catch (error) {
      check();
      throw error;
    } finally {
      active.removeEventListener("abort", stop);
      stop();
    }
  }
  async function read<Action extends ReadAction>(action: Action, value: unknown,
    { active, check }: ReadLifetime): Promise<TicketsAiTaskResponses[Action]> {
    check();
    const route = TICKETS_AI_TASK_HTTP[action], data = route.body.safeParse(value);
    if (!data.success) throw Error("AI_INVALID_INPUT");
    const raw = await runtime.request<unknown>(`/cores/${ticketsAgentTaskSource.coreId}${route.path}`, {
      method: "post", data: data.data, signal: active, retryAuthentication: false,
    });
    check();
    const parsed = route.response.safeParse(raw);
    if (!parsed.success) throw Error("AI_RESOURCE_UNAVAILABLE");
    return parsed.data as TicketsAiTaskResponses[Action];
  }
  async function readList(query: AiTaskMetadataQueryDraft, lifetime: ReadLifetime) {
    if (!isAiTaskMetadataQuery(query)) throw Error("AI_INVALID_INPUT");
    const { initiatorId, relation, ...request } = query;
    if (relation !== undefined) throw Error("AI_INVALID_INPUT");
    if (initiatorId !== undefined && initiatorId !== lifetime.subjectId) throw Error("AI_ACCESS_DENIED");
    const page = await read("taskList", request, lifetime);
    if (!isAiTaskMetadataPage(page, query)) throw Error("AI_RESOURCE_UNAVAILABLE");
    return page;
  }
  function readAttention(query: AiTaskAttentionQuery | Parameters<NonNullable<PlatformAgentTaskSource['readFilteredAttention']>>[0],
    signal: AbortSignal, current: () => boolean) {
    return withinRead(signal, current, async lifetime => {
      const page = await read("taskAttention", query, lifetime);
      if (!isAiTaskAttentionPage(page, query, TICKETS_AI_TASK_ATTENTION.attentionKinds, TICKETS_AI_TASK_ATTENTION))
        throw Error("AI_RESOURCE_UNAVAILABLE");
      return page;
    });
  }
  function returnView(state: unknown, taskId: string) {
    const scope = ticketsHistoryScope(runtime), view = readTicketsHistoryState(state, scope, taskId);
    if (scope && view) return { scope, view };
  }
  return { ...ticketsAgentTaskSource, ...TICKETS_AI_TASK_ATTENTION, relations: ["initiator"],
    list: (query, signal, current) => withinRead(signal, current, lifetime => readList(query, lifetime)),
    registeredSceneSearch: true, originalRecordOnly: true,
    label: { default: "本人任务", translations: { "en-US": "Tasks I started" } },
    sceneLabels: { [TICKETS_START_TOOL.scene]: ticketsTaskSceneLabel },
    taskLabels: { scenes: [TICKETS_START_TOOL.scene], read: (tasks, signal, current) =>
      withinRead(signal, current, lifetime => read("taskLabels", { tasks }, lifetime)) },
    subscribeAttentionChanges: listener => watchTicketsTaskChanges(runtime, listener),
    taskAttentionRecordQuery: ticketsTaskAttentionRecordQuery,
    taskListReturnState(state, taskId) {
      const restored = returnView(state, taskId);
      return restored && ticketsHistoryState(restored.scope, restored.view, taskId);
    },
    taskRecordReturnQuery(state, taskId) {
      const restored = returnView(state, taskId);
      return restored && ticketsHistoryRecordQuery(restored.view);
    },
    readAttention, readFilteredAttention: readAttention,
    readDeliveries: (signal, current) => withinRead(signal, current, async lifetime => {
      const page = await read("taskDeliveries", {}, lifetime);
      if (!isAiTaskDeliveryPage(page)) throw Error("AI_RESOURCE_UNAVAILABLE");
      return page;
    }),
    deliveryNavigation: {
      readPreview: (signal, current) => withinRead(signal, current, async lifetime => {
        const { tenantId, subjectId } = lifetime;
        let value: TicketsAiTaskResponses["taskDeliveryPreview"];
        try { value = await read("taskDeliveryPreview", { includeCommitTime: true }, lifetime); }
        catch (error) {
          // The only optional input is the time projection. A legacy strict
          // request parser may reject it; permission and other failures stand.
          const response = (error as { response?: { status?: number; data?: { code?: unknown } } } | null)?.response;
          if (response?.status !== 400 || response.data?.code !== "AI_INVALID_INPUT") throw error;
          value = await read("taskDeliveryPreview", {}, lifetime);
        }
        if (!isAiTaskDeliveryPage(value.page)) throw Error("AI_RESOURCE_UNAVAILABLE");
        return { page: value.page, locations: value.receiptReferences.map(({ committedAt, ...reference }) => ({ taskId: reference.taskId,
          kind: "original_core_receipt", query: [ticketsTaskReceiptQuery({ ...reference, tenantId, subjectId })],
          ...(committedAt && { committedAt }) })) };
      }),
      recheck: (task, location, signal, current) => withinRead(signal, current, async lifetime => {
        if (location.taskId !== task.taskId || location.kind !== "original_core_receipt") throw Error("AI_INVALID_INPUT");
        const query = new URLSearchParams([["taskId", task.taskId], ...location.query.map(([key, value]) => [key, value])]);
        const reference = readTicketsReceiptQuery(query, task.taskId);
        if (!reference || reference.tenantId !== lifetime.tenantId || reference.subjectId !== lifetime.subjectId) throw Error("AI_SCOPE_CHANGED");
        let until = Infinity;
        const readTask = async () => {
          const request = { taskIds: [task.taskId], limit: 1 }, started = performance.now();
          const page = await read("taskList", request, lifetime);
          if (!isAiTaskMetadataPage(page, request) || page.nextCursor !== null) throw Error("AI_RESOURCE_UNAVAILABLE");
          const [row] = bindAiTaskMetadataWindow(page, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS).records;
          if (!row) throw Error("AI_ACCESS_DENIED");
          until = Math.min(until, row.until);
          if (until <= performance.now() || JSON.stringify(row.task) !== JSON.stringify(task)) throw Error("AI_REVISION_CONFLICT");
        };
        await readTask();
        const result = await read("result", { taskId: task.taskId }, lifetime);
        const receipt = result.originalReceipt;
        if (!receipt || result.taskRevision !== task.revision || result.taskStatus !== task.status || !matchesTicketsOriginalReceipt(result, reference)
          || receipt.ticket.tenantId !== lifetime.tenantId || location.committedAt !== undefined && receipt.ticket.updatedAt !== location.committedAt)
          throw Error("AI_REVISION_CONFLICT");
        await readTask();
        lifetime.check();
      }),
    },
    workspace: (taskId, signal, current) => withinRead(signal, current, async lifetime => {
      const started = performance.now();
      const page = await readList({ taskIds: [taskId], limit: 1 }, lifetime);
      if (page.nextCursor !== null) throw Error("AI_RESOURCE_UNAVAILABLE");
      const row = bindAiTaskMetadataWindow(page, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS).records[0];
      if (!row) throw Error("AI_ACCESS_DENIED");
      if (!(row.until > performance.now())) throw Error("AI_SCOPE_CHANGED");
      const { task } = row;
      return { referenceVersion: CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION, taskId: task.taskId,
        sceneCode: task.sceneCode, sceneVersion: task.sceneVersion, conversation: null, execution: "read_only_no_start_no_dispatch" };
    }),
  };
}
