/** 工作台只投影本人原任务和已核实的事项种类。分页锚点属于原列表，
 * 不能由过滤后的待处理记录拼出。正文和业务操作始终留在原任务。 */
import { CRM_RENEWAL_SCENE, CrmIdSchema, CrmRenewalObservationSchema } from "@rental-os/crm-core/contracts";
import { AI_TASK_ATTENTION_PAGE_SIZE, AI_TASK_DELIVERY_WINDOW, isAiTaskMetadataQuery, projectAiTaskPreviewMetadata,
  type AiTaskAttentionSource, type AiTaskDeliverySource, type AiTaskMetadataQueryDraft } from "@rental-os/platform-contracts";
import type { PlatformAgentTaskSource } from "@rental-os/platform-admin/application";
import type { AdminRuntime } from "@rental-os/platform-admin/runtime";

type Readers = AiTaskAttentionSource & AiTaskDeliverySource & Required<Pick<PlatformAgentTaskSource,
  "readFilteredAttention" | "deliveryNavigation">>;
type Delivery = NonNullable<PlatformAgentTaskSource["deliveryNavigation"]>;
type Filter = Parameters<Readers["readFilteredAttention"]>[0];

export function renewalWork(runtime: AdminRuntime, list: PlatformAgentTaskSource["list"]): Readers {
  async function observe(query: AiTaskMetadataQueryDraft, request: AbortSignal, current: () => boolean) {
    const signal = AbortSignal.any([request, runtime.currentSessionSignal()]);
    const check = () => { if (!current() || signal.aborted) throw Error("AI_SCOPE_CHANGED"); };
    check();
    const page = await list(query, signal, current);
    if (!page.readValidity || page.nextCursor === query.cursor || query.taskIds && page.nextCursor) throw Error("AI_REVISION_CONFLICT");
    const reads = await Promise.allSettled(page.items.map(async task => {
      check();
      const id = CrmIdSchema.parse(task.taskId);
      const row = CrmRenewalObservationSchema.parse(await runtime.request("/cores/crm/agent/renewals/" + encodeURIComponent(id) + "/observation", { signal }));
      if (id !== row.taskId || row.status !== task.status || row.revision !== task.revision || row.visibleUntil <= row.checkedAt
        || row.deliveries.includes("original_saved_output") !== (row.savedDraftRevision !== undefined)
        || new Set(row.deliveries).size !== row.deliveries.length) throw Error("AI_REVISION_CONFLICT");
      return { task, row };
    }));
    check();
    // 事项和收据的可见期可能短于任务标题。末次核权同时覆盖本页中没有成果的任务和续页锚点。
    const fresh = page.items.length ? await list(query, signal, current) : page;
    check();
    if (!fresh.readValidity) throw Error("AI_RESOURCE_UNAVAILABLE");
    const candidates = reads.flatMap(read => read.status === "fulfilled" ? [read.value] : []);
    const deadlines = new Map(candidates.map(({ row }) => [row.taskId, row.visibleUntil]));
    const projected = projectAiTaskPreviewMetadata(candidates, page, { ...fresh, readValidity: {
      ...fresh.readValidity, items: fresh.readValidity.items.map(item => {
        const until = deadlines.get(item.taskId);
        return until && Date.parse(until) < Date.parse(item.metadataUntil) ? { ...item, metadataUntil: until } : item;
      }),
    } });
    const incomplete = projected.incomplete || candidates.length !== reads.length || candidates.some(({ row }) => row.incomplete);
    return { ...projected, incomplete };
  }

  async function pending(query: Filter, signal: AbortSignal, current: () => boolean, taskId?: string) {
    if (!isAiTaskMetadataQuery(query) || taskId && query.cursor) throw Error("AI_INVALID_INPUT");
    const command = taskId ? { taskIds: [CrmIdSchema.parse(taskId)], limit: 1 } : { ...query, limit: AI_TASK_ATTENTION_PAGE_SIZE };
    const { items, readValidity, ...page } = await observe(command, signal, current);
    const entries = items.flatMap(({ task, row }) => row.attention ? [{ task, original: row.attention }] : []);
    return { ...page, items: entries, readValidity: readValidity && { ...readValidity,
      items: readValidity.items.filter((_, index) => items[index].row.attention) } };
  }

  const deliveries: Required<Delivery>["readPage"] = async (query, signal, current) => {
    if (query.sceneCode && query.sceneCode !== CRM_RENEWAL_SCENE.code) throw Error("AI_INVALID_INPUT");
    const { items, readValidity, nextCursor, incomplete } = await observe({ ...query, limit: AI_TASK_DELIVERY_WINDOW }, signal, current);
    const entries = items.flatMap(({ task, row }) => row.deliveries.length ? [{ task,
      observations: row.deliveries.map(kind => ({ kind, observedAt: row.checkedAt })) }] : []);
    // 草稿另行追加版本，任务修订可能不变。只携带版号，正文始终从原任务重新核权读取。
    const locations = items.flatMap(({ task, row }) => row.deliveries.flatMap(kind => {
      if (kind === "unresolved") return [];
      const query: [string, string][] = [["delivery", kind], ["revision", String(task.revision)]];
      if (kind === "original_saved_output") query.push(["draftRevision", String(row.savedDraftRevision)]);
      return [{ taskId: task.taskId, kind, query }];
    }));
    return { locations, nextCursor, page: { items: entries, incomplete, hasMore: nextCursor !== null,
      readValidity: readValidity && { ...readValidity, items: readValidity.items.filter((_, index) => items[index].row.deliveries.length) } } };
  };
  return { attentionKinds: ["input", "approval", "execution", "exception", "handoff"],
    readAttention: ({ taskId, cursor }, signal, current) => pending(cursor ? { cursor } : {}, signal, current, taskId),
    readFilteredAttention: pending,
    readDeliveries: async (signal, current) => (await deliveries({}, signal, current)).page,
    deliveryNavigation: {
      readPage: deliveries,
      readPreview: (signal, current) => deliveries({}, signal, current),
      readScenePreview: (sceneCode, signal, current) => deliveries({ sceneCode }, signal, current),
      async recheck(task, location, signal, current) {
        const page = await observe({ taskIds: [task.taskId], limit: 1 }, signal, current);
        const item = page.items[0];
        if (!item || item.task.taskId !== location.taskId || item.task.status !== task.status || item.task.revision !== task.revision
          || !item.row.deliveries.some(kind => kind === location.kind)
          || location.kind === "original_saved_output" && location.query.find(([key]) => key === "draftRevision")?.[1]
            !== String(item.row.savedDraftRevision)) throw Error("AI_REVISION_CONFLICT");
      },
    } };
}
