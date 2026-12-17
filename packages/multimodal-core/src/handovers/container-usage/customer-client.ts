/** 原客户会话下的订单用箱页；只读已经确认归属的原周期。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { z } from "zod";
import { Id } from "../../enterprise-contracts";
import type { OrdersClientRequest } from "../../orders/client";
import type { CustomerOrderSchema } from "../../orders/projections";
import { CustomerContainerUsage } from "./customer-contracts";

const pageId = "transport-order-container-usage";
const handling = { in_use: "用箱中，尚未归还", awaiting_receipt: "已呈交，待场站实收", return_rejected: "场站拒收，尚未归还", returned: "实际归还已确认" };
const delivery = { not_confirmed: "未确认货物交付", partially_delivered: "部分货物已交付", delivered: "合同货物已交付" };
const condition = { intact: "完好", damaged: "箱损", needs_review: "箱况待核" };
const obligation = { return: "本单有还箱责任", expense: "本单约定了用箱费用", return_and_expense: "本单有还箱责任及约定用箱费用" };

export function customerContainerUsageOrderItem(order: Pick<z.infer<typeof CustomerOrderSchema>, "id" | "kind" | "acceptedQuote">): ClientItem | undefined {
  if (order.kind !== "transport" || order.acceptedQuote?.state !== "accepted" || !order.acceptedQuote.terms.containerReturnTerms?.length) return;
  return { id: "container-usage", title: "用箱与归还", destination: { routeId: pageId, params: { orderId: Id.parse(order.id) } } };
}
export function customerContainerUsageClientRoutes(http: OrdersClientRequest): readonly ClientRoute[] {
  return [{ id: pageId, label: { "zh-CN": "用箱与归还", "en-US": "Container use and return" }, async load(request, scope, lifetime) {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const orderId = Id.parse(request.params.orderId), value = CustomerContainerUsage.parse(await http.request(`/my/transport/orders/${orderId}/container-usage`, { method: "get" }, lifetime));
    lifetime.assertCurrent(); if (value.orderId !== orderId) throw new ClientError("unavailable");
    const time = (date: string) => new Date(date).toLocaleString("zh-CN");
    const items: ClientItem[] = [{ id: "delivery", title: "货物交付", status: delivery[value.delivery] }];
    if (value.status !== "available") items.push({ id: "usage-pending", title: "本单用箱", detail: value.status === "not_agreed"
      ? "原成交报价未约定可查的还箱责任或用箱费用。" : "原装箱与本单用箱周期尚无法核对。" });
    for (const row of value.rows) items.push({ id: row.id, title: `${row.box.registry} ${row.box.identifier} · ${row.box.containerType}`, status: handling[row.state],
      detail: [obligation[row.term.responsibility], `${row.term.reference}（${row.term.version}）：${row.term.evidence}`, `实际提用：${time(row.issued.occurredAt)}`,
        `归还场站：${row.returnStation}；约定期限：${time(row.dueAt)}`, row.freeUntil && `免用期至：${time(row.freeUntil)}`,
        row.presentation && `责任方呈交：${time(row.presentation.occurredAt)}`, row.decision && `${row.decision.result === "receive" ? "场站实收" : "场站拒收"}：${time(row.decision.occurredAt)}；${condition[row.decision.condition]}`,
        row.term.responsibility !== "return" && "实际收费及费用状态请核对原账单。"].filter(Boolean).join("；") });
    items.push({ id: "order", title: "返回本运输合同", destination: { routeId: "transport-order", params: { id: orderId } } });
    return { title: "用箱与归还", emptyText: "本单暂无用箱记录。", items };
  } }];
}
