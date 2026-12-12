/** 履约未决事项只取原本人投影的记录号；数量、完成状态与办理动作仍由原服务和详情页决定。 */
import { z } from "zod";
import { ClientError, type ClientItem } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";

type ExceptionsFactory = typeof createExceptionsClientPort;
const routes = { fulfillment: "transport-fulfillment", record: "transport-exception" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "fulfillment" | "record">;
const Id = z.string().uuid(), Ids = z.array(Id).refine(values => new Set(values).size === values.length);
const Cursor = z.string().min(1).max(100);
const pageSize = 20;
// 原客户端先完整解码 FulfillmentStatus；这里仅保留当前页所需的原记录定位，不复制履约规则。
const Pending = z.object({ orderId: Id, openIncidentIds: Ids, pendingDispositionIds: Ids,
  pendingChangeRequestIds: Ids, pendingClaimIds: Ids, pendingEmergencyIds: Ids, pendingOriginReturnDispositionIds: Ids.optional() });
const groups = [
  { field: "openIncidentIds", kind: "incident", title: "未办结异常" },
  { field: "pendingDispositionIds", kind: "disposition", title: "待定数量处置" },
  { field: "pendingChangeRequestIds", kind: "change_request", title: "待定变更申请" },
  { field: "pendingClaimIds", kind: "claim", title: "待定客户索赔" },
  { field: "pendingEmergencyIds", kind: "emergency", title: "未核结应急事项" },
  { field: "pendingOriginReturnDispositionIds", kind: "disposition", title: "起点退还后的合同处理待核" }
] as const;

export function withCustomerFulfillmentWorkItems(factory: ExceptionsFactory): ExceptionsFactory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    return { ...port, async fulfillment(request, scope, lifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const orderId = Id.parse(request.params.id), after = Cursor.optional().parse(request.params.workItemsAfter),
        before = Cursor.optional().parse(request.params.workItemsBefore);
      if (after && before) throw new ClientError("unavailable");
      let raw: unknown, requested = false;
      const page = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (requested || life !== lifetime || path !== "/my/transport/fulfillment" || input.method !== "get" || input.query?.orderId !== orderId)
          throw new ClientError("denied");
        requested = true;
        raw = await http.request(path, input, life); lifetime.assertCurrent();
        return raw;
      } }, navigation).fulfillment(request, scope, lifetime);
      lifetime.assertCurrent();
      const source = Pending.parse(raw);
      if (source.orderId !== orderId) throw new ClientError("unavailable");
      // 用原记录锚点翻页。前一页有记录办结时，固定偏移会跳过仍待办的记录。
      const rows = groups.flatMap(group => [...(source[group.field] ?? [])].sort().map((id, index) => ({
        id: `fulfillment-work-${group.field}-${id}`, title: `${group.title} ${index + 1}`,
        destination: { routeId: routes.record, params: { kind: group.kind, id } }
      })));
      const cursor = after ?? before;
      if (!rows.length && !cursor) return page;
      const items: ClientItem[] = [{ id: "fulfillment-work-summary", title: "本合同其他未决事项",
        detail: `当前共 ${rows.length} 项。进入原记录核对处理进度及当前可办事项；方案同意、实物退回和资金结果分别核实。` }];
      const pager = (direction: "first" | "before" | "after", title: string, anchor?: string): ClientItem => ({
        id: `fulfillment-work-page-${direction}`, title, destination: { routeId: routes.fulfillment,
          params: { id: orderId, ...(anchor ? { [direction === "before" ? "workItemsBefore" : "workItemsAfter"]: anchor } : {}) } } });
      const at = cursor ? rows.findIndex(row => row.id === cursor) : -1;
      const start = before ? Math.max(0, at - pageSize) : at + 1;
      const end = before ? at : Math.min(start + pageSize, rows.length);
      if (cursor && (at < 0 || end <= start)) {
        items.push({ id: "fulfillment-work-changed", title: "未决事项已变化，请从第一页重新查看" }, pager("first", "查看当前未决事项"));
      } else {
        items.push(...rows.slice(start, end));
        if (start > 0) items.push(pager("before", "上一页未决事项", rows[start].id));
        if (end < rows.length) items.push(pager("after", "下一页未决事项", rows[end - 1].id));
      }
      return { ...page, items: [...page.items, ...items] };
    } };
  };
}
