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

type ReadAction = "taskList" | "taskAttention" | "taskDeliveries" | "taskDeliveryPreview" | "result";

export function createTicketsAgentTaskSource(runtime: AdminRuntime): PlatformAgentTaskSource & AiTaskAttentionSource & AiTaskDeliverySource {
  function fence(signal: AbortSignal, current: () => boolean) {
    const { tenant, user } = runtime.getSession(), epoch = runtime.currentSessionEpoch(), member = JSON.stringify(user);
    const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
    const check = () => {
      const now = runtime.getSession();
      if (active.aborted || !current() || epoch !== runtime.currentSessionEpoch() || !now.sessionVerified || !user?.id || !tenant?.tenantId
        || now.tenant?.tenantId !== tenant.tenantId || now.user?.id !== user.id || now.user.isSaasAdmin || now.user.mustChangePassword
        || JSON.stringify(now.user) !== member) throw Error("AI_SCOPE_CHANGED");
    };
    check();
    return { active, check, subjectId: user?.id, tenantId: tenant?.tenantId };
  }
  async function read<Action extends ReadAction>(action: Action, value: unknown,
    { active, check }: ReturnType<typeof fence>): Promise<TicketsAiTaskResponses[Action]> {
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
  async function list(query: AiTaskMetadataQueryDraft, signal: AbortSignal, current: () => boolean) {
    if (!isAiTaskMetadataQuery(query)) throw Error("AI_INVALID_INPUT");
    const { initiatorId, relation, sceneCode, ...request } = query;
    if (relation !== undefined) throw Error("AI_INVALID_INPUT");
    const lifetime = fence(signal, current);
    if (initiatorId !== undefined && initiatorId !== lifetime.subjectId) throw Error("AI_ACCESS_DENIED");
    const page = await read("taskList", request, lifetime);
    if (!isAiTaskMetadataPage(page, { ...query, sceneCode: TICKETS_START_TOOL.scene })) throw Error("AI_RESOURCE_UNAVAILABLE");
    // This producer's formal response admits only the one registered scene.
    // A different valid scene therefore matches no task in any page, not just
    // this page. Still perform the original read first: unavailable authority
    // or a failed transport must never become a successful empty collection.
    if (sceneCode !== undefined && sceneCode !== TICKETS_START_TOOL.scene) return { items: [], nextCursor: null };
    return page;
  }
  async function readAttention(query: AiTaskAttentionQuery | Parameters<NonNullable<PlatformAgentTaskSource['readFilteredAttention']>>[0],
    signal: AbortSignal, current: () => boolean) {
    const page = await read("taskAttention", query, fence(signal, current));
    if (!isAiTaskAttentionPage(page, query, TICKETS_AI_TASK_ATTENTION.attentionKinds, TICKETS_AI_TASK_ATTENTION))
      throw Error("AI_RESOURCE_UNAVAILABLE");
    return page;
  }
  function returnView(state: unknown, taskId: string) {
    const scope = ticketsHistoryScope(runtime), view = readTicketsHistoryState(state, scope, taskId);
    if (!scope || !view) return;
    const selection = view.receipt ?? view.attention, { tenant, user } = runtime.getSession();
    if (selection && (selection.tenantId !== tenant?.tenantId || selection.subjectId !== user?.id)) return;
    return { scope, view };
  }
  return { ...ticketsAgentTaskSource, ...TICKETS_AI_TASK_ATTENTION, relations: ["initiator"], list, registeredSceneSearch: true,
    label: { default: "本人任务", translations: { "en-US": "Tasks I started" } },
    sceneLabels: { [TICKETS_START_TOOL.scene]: ticketsTaskSceneLabel },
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
    async readDeliveries(signal, current) {
      const page = await read("taskDeliveries", {}, fence(signal, current));
      if (!isAiTaskDeliveryPage(page)) throw Error("AI_RESOURCE_UNAVAILABLE");
      return page;
    },
    deliveryNavigation: {
      async readPreview(signal, current) {
        const lifetime = fence(signal, current), { tenantId, subjectId } = lifetime;
        if (!tenantId || !subjectId) throw Error("AI_SCOPE_CHANGED");
        const value = await read("taskDeliveryPreview", {}, lifetime);
        if (!isAiTaskDeliveryPage(value.page)) throw Error("AI_RESOURCE_UNAVAILABLE");
        return { page: value.page, locations: value.receiptReferences.map(reference => ({ taskId: reference.taskId,
          kind: "original_core_receipt", query: [ticketsTaskReceiptQuery({ ...reference, tenantId, subjectId })] })) };
      },
      async recheck(task, location, signal, current) {
        if (location.taskId !== task.taskId || location.kind !== "original_core_receipt") throw Error("AI_INVALID_INPUT");
        const query = new URLSearchParams([["taskId", task.taskId], ...location.query.map(([key, value]) => [key, value])]);
        const reference = readTicketsReceiptQuery(query, task.taskId), lifetime = fence(signal, current);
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
        if (result.taskRevision !== task.revision || result.taskStatus !== task.status || !matchesTicketsOriginalReceipt(result, reference)
          || result.originalReceipt?.ticket.tenantId !== lifetime.tenantId) throw Error("AI_REVISION_CONFLICT");
        await readTask();
        lifetime.check();
      },
    },
    async workspace(taskId, signal, current) {
      const started = performance.now();
      const page = await list({ taskIds: [taskId], limit: 1 }, signal, current);
      if (page.nextCursor !== null) throw Error("AI_RESOURCE_UNAVAILABLE");
      const row = bindAiTaskMetadataWindow(page, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS).records[0];
      if (!row) throw Error("AI_ACCESS_DENIED");
      if (!(row.until > performance.now()) || signal.aborted || !current()) throw Error("AI_SCOPE_CHANGED");
      const { task } = row;
      return { referenceVersion: CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION, taskId: task.taskId,
        sceneCode: task.sceneCode, sceneVersion: task.sceneVersion, conversation: null, execution: "read_only_no_start_no_dispatch" };
    },
  };
}
