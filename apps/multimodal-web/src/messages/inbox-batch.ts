/** 批量操作只修改用户明确选中的本人接收记录，并用原操作号核对提交结果。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference,
  type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { createCustomerCommunicationClientRoutes, CUSTOMER_COMMUNICATION_ROUTES as inbox,
  type CustomerCommunicationClientRequest } from "@rental-os/multimodal-core/client-communications";
import { INBOX_DATES_ROUTE, inboxReceivedRange } from "./inbox-received-range";

export const INBOX_BATCH_ROUTE = "message-inbox-batch";
const destinations = { archive: "message-inbox-batch-archive", clear: "message-inbox-batch-clear" } as const;
const labels = { archive: "归档所选消息", clear: "清空本人所选消息" } as const;
type Operation = keyof typeof destinations;
const label = (text: string) => ({ "zh-CN": text, "en-US": text });
const Id = z.string().uuid();
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const Snapshot = z.object({ id: Id, revision: Revision, receivedAt: z.string().datetime() });
const Selection = z.array(z.tuple([Id, Revision, Snapshot.shape.receivedAt])).max(20);
const InboxRows = z.object({ rows: z.array(Snapshot.extend({ title: z.string() })).max(20) });
const StateReceipt = z.object({ operationId: Id, tenantId: z.string(), enterpriseId: z.null(), communications: z.object({ kind: z.literal("messages"),
  actorAudience: z.literal("client"), id: Id, revision: Revision, action: z.enum(["archive", "clear"]),
  targets: z.array(z.object({ id: Id, revision: Revision })).min(1).max(20) }) });
const ReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: StateReceipt }), z.object({ status: z.literal("unavailable") })]);
const targetPattern = /^消息 [1-9][0-9]? 条：[a-f0-9]{64}$/;

export function inboxFilters(request: ClientPageRequest): Record<string, string> {
  const { state, topic, offset, search } = request.params;
  return { state: state ?? "inbox", ...(topic ? { topic } : {}), ...(offset ? { offset } : {}), ...((request.search || search) ? { search: request.search || search } : {}) };
}
function unique<T extends { id: string }>(rows: readonly T[]) {
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new ClientError("unavailable");
  return rows;
}
function selected(request: ClientPageRequest) {
  return unique(Selection.parse(JSON.parse(request.params.selected ?? "[]")).map(([id, revision, receivedAt]) => ({ id, revision, receivedAt })));
}
function snapshots(rows: readonly z.infer<typeof Snapshot>[]) { return rows.map(row => Snapshot.parse(row)); }
function selectionParam(rows: readonly z.infer<typeof Snapshot>[]) { return JSON.stringify(rows.map(({ id, revision, receivedAt }) => [id, revision, receivedAt])); }
function cutoff(rows: readonly z.infer<typeof Snapshot>[]) {
  return new Date(Math.max(...rows.map(row => Date.parse(row.receivedAt)))).toISOString();
}
function current(scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
}
async function groupKey(rows: readonly { id: string; revision: number }[]) {
  const value = rows.map(row => `${row.id}:${row.revision}`).sort().join("\n");
  const hashed = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return `消息 ${rows.length} 条：${Array.from(new Uint8Array(hashed), value => value.toString(16).padStart(2, "0")).join("")}`;
}

async function readInbox(http: CustomerCommunicationClientRequest, request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) {
  current(scope, lifetime);
  const range = inboxReceivedRange(request.params.fromDay, request.params.untilDay), filters = inboxFilters(request);
  let source: unknown;
  const route = createCustomerCommunicationClientRoutes({ async request(path, input, life) {
    if (input.method !== "get" || path !== "/my/messages/inbox") throw new ClientError("denied");
    source = await http.request(path, range ? { ...input, query: { ...input.query, ...range.query } } : input, life);
    return source;
  } }).find(route => route.id === inbox.inbox);
  if (!route) throw new ClientError("unavailable");
  const page = await route.load({ params: filters, search: "" }, scope, lifetime);
  current(scope, lifetime);
  const rows = unique(InboxRows.parse(source).rows);
  // 批量确认和准备都再次核对原范围，拒绝超出日期的意外投影。
  if (range) {
    const from = range.query.from ? Date.parse(range.query.from) : -Infinity;
    const until = range.query.until ? Date.parse(range.query.until) : Infinity;
    if (rows.some(row => { const at = Date.parse(row.receivedAt); return !Number.isFinite(at) || at < from || at > until; }))
      throw new ClientError("unavailable");
  }
  const routedFilters: Record<string, string> = { ...filters };
  if (range) Object.assign(routedFilters, range.params);
  return { page, rows, range, filters: routedFilters };
}

const sameSnapshot = (left: z.infer<typeof Snapshot>, right: z.infer<typeof Snapshot>) => left.id === right.id
  && left.revision === right.revision && left.receivedAt === right.receivedAt;
function selectionOnPage(request: ClientPageRequest, rows: readonly z.infer<typeof Snapshot>[]) {
  const requested = selected(request);
  const live = snapshots(rows.filter(row => requested.some(snapshot => sameSnapshot(row, snapshot))));
  return { live, stale: requested.length !== live.length };
}
function validateReference(reference: ClientOperationReference, operation: Operation) {
  if (reference.coreId !== "multimodal" || reference.routeId !== destinations[operation] || reference.actionId !== operation || !targetPattern.test(reference.targetId))
    throw new ClientError("denied");
  return Id.parse(reference.operationKey);
}
async function validateReceipt(raw: unknown, scope: ClientScope, reference: ClientOperationReference, operation: Operation, lifetime: ClientLifetime): Promise<void> {
  const receipt = StateReceipt.parse(raw), value = receipt.communications;
  unique(value.targets);
  if (!value.targets.length || receipt.operationId !== reference.operationKey || receipt.tenantId !== scope.principal.tenantId || value.action !== operation
    || value.id !== value.targets[0].id || value.revision !== value.targets[0].revision || await groupKey(value.targets) !== reference.targetId) throw new ClientError("unavailable");
  current(scope, lifetime);
}
const rejected = (error: unknown) => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["state_conflict", "revision_conflict"].includes(response.data?.code ?? "");
};

function batchAction(http: CustomerCommunicationClientRequest, operation: Operation): ClientAction {
  const message = operation === "archive" ? "原归档结果已记录。" : "所选消息已从本人的消息列表清空。";
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime);
    const id = validateReference(reference, operation);
    const result = ReceiptLookup.parse(await http.request(`/my/messages/inbox-operations/${id}`, { method: "get" }, lifetime));
    current(scope, lifetime);
    if (result.status !== "recorded") return { status: "unknown", reference };
    await validateReceipt(result.receipt, scope, reference, operation, lifetime);
    return { status: "recorded", reference, message };
  };
  return { id: operation, label: label(labels[operation]), readReceipt, async prepare(request, _values, scope, lifetime) {
    const { rows } = await readInbox(http, request, scope, lifetime);
    const { live, stale } = selectionOnPage(request, rows);
    if (stale || !live.length || request.actionBasis !== JSON.stringify(live) || operation === "archive" && request.params.state === "archived") throw new ClientError("unavailable");
    const items = live.map(row => ({ id: row.id, expectedRevision: row.revision }));
    const operationId = crypto.randomUUID();
    const reference = Object.freeze({ coreId: "multimodal", routeId: destinations[operation], actionId: operation, operationKey: operationId,
      targetId: await groupKey(items.map(item => ({ id: item.id, revision: item.expectedRevision + 1 }))) });
    current(scope, lifetime);
    let sent = false;
    return { reference, async execute(nextLifetime) {
      current(scope, nextLifetime);
      if (sent) return readReceipt(reference, scope, nextLifetime);
      sent = true;
      try {
        const result = await http.request("/my/messages/inbox/state", { method: "post", retryAuthentication: false,
          body: { operationId, action: operation, items } }, nextLifetime);
        await validateReceipt(result, scope, reference, operation, nextLifetime);
        return { status: "recorded", reference, message };
      } catch (error) {
        current(scope, nextLifetime);
        return rejected(error) ? { status: "rejected", reference, message: "所选消息未更新，请按当前列表重新选择。" } : { status: "unknown", reference };
      }
    } };
  } };
}

export function customerInboxBatchRoutes(http: CustomerCommunicationClientRequest): ClientRoute[] {
  return [{ id: INBOX_BATCH_ROUTE, label: label("批量管理消息"), async load(request, scope, lifetime) {
    const { page, rows, range, filters } = await readInbox(http, request, scope, lifetime);
    const { live, stale } = selectionOnPage(request, rows), ids = new Set(live.map(row => row.id));
    const items: ClientItem[] = [{ id: "inbox", title: "返回消息列表", destination: { routeId: range ? INBOX_DATES_ROUTE : inbox.inbox, params: filters } }];
    for (const row of rows) {
      const next = ids.has(row.id) ? live.filter(value => value.id !== row.id) : [...live, Snapshot.parse(row)];
      items.push({ id: row.id, title: `${ids.has(row.id) ? "取消选择" : "选择"}：${row.title}`, detail: row.receivedAt,
        status: ids.has(row.id) ? "已选" : undefined, destination: { routeId: INBOX_BATCH_ROUTE, params: { ...filters, selected: selectionParam(next) } } });
    }
    for (const item of page.items) if ((item.id === "previous" || item.id === "next") && item.destination?.routeId === inbox.inbox) {
      items.push({ ...item, destination: { routeId: INBOX_BATCH_ROUTE, params: { ...item.destination.params, ...range?.params } } });
    }
    if (live.length) for (const operation of ["archive", "clear"] as const) {
      if (operation === "archive" && filters.state === "archived") continue;
      items.push({ id: operation, title: `核对${labels[operation]}（${live.length} 条）`,
        destination: { routeId: destinations[operation], params: { ...filters, selected: selectionParam(live) } } });
    }
    return { title: "批量管理本人消息", description: `${range?.description ?? ""}仅选择当前页接收记录，切页会清空选择。已选 ${live.length} 条。${stale ? "有记录已变化，请重新选择。" : ""}`,
      items, emptyText: "当前页没有可处理的消息。" };
  } }, ...(["archive", "clear"] as const).map(operation => ({ id: destinations[operation], label: label(labels[operation]), actions: [batchAction(http, operation)],
    async load(request, scope, lifetime) {
      const { rows, range, filters } = await readInbox(http, request, scope, lifetime);
      const { live, stale } = selectionOnPage(request, rows);
      const allowed = !stale && live.length > 0 && !(operation === "archive" && filters.state === "archived");
      const items: ClientItem[] = [{ id: "choose-again", title: "返回批量选择",
        destination: { routeId: INBOX_BATCH_ROUTE, params: { ...filters, selected: selectionParam(live) } } }];
      if (!allowed) return { title: labels[operation], description: "当前页已没有完整的原选择，请返回列表核对。", items, emptyText: "没有可确认的消息。" };
      for (const target of live) items.push({ id: target.id, title: rows.find(row => row.id === target.id)!.title, detail: target.receivedAt });
      return { title: `核对${labels[operation]}`, description: `${range?.description ?? ""}仅处理下列 ${live.length} 条本人接收记录；接收截止 ${cutoff(live)}。${operation === "clear"
        ? "确认后这些消息不再出现在本人的消息列表，其他收件人和业务证据不受影响。" : "归档后可在已归档列表移回收件箱。"}`,
        items, emptyText: "没有可确认的消息。", actionBasis: JSON.stringify(live) };
    }
  } satisfies ClientRoute))];
}
