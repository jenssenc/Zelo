/** 用本人收件箱的原接收时间查询；列表、总数、分页及消息详情沿原客户端。 */
import { useId, useState } from "react";
import { ClientError, type ClientRoute } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import { createCustomerCommunicationClientRoutes, CUSTOMER_COMMUNICATION_ROUTES as messages,
  type CustomerCommunicationClientRequest } from "@rental-os/multimodal-core/client-communications";
import { INBOX_BATCH_ROUTE, inboxFilters } from "./inbox-batch";
import { INBOX_DATES_ROUTE, inboxReceivedRange } from "./inbox-received-range";

export { INBOX_DATES_ROUTE } from "./inbox-received-range";

export function customerInboxDatesRoute(http: CustomerCommunicationClientRequest): ClientRoute {
  return { id: INBOX_DATES_ROUTE, label: { "zh-CN": "按接收日期查找消息", "en-US": "Find messages by date" }, searchable: true,
    async load(request, scope, lifetime) {
      lifetime.assertCurrent();
      const range = inboxReceivedRange(request.params.fromDay, request.params.untilDay);
      if (!range) throw new ClientError("unavailable");
      const filters = inboxFilters(request);
      if (request.search) delete filters.offset;
      const { offset: _offset, ...returnFilters } = filters;
      const original = createCustomerCommunicationClientRoutes({ request(path, input, life) {
        life.assertCurrent();
        if (path !== "/my/messages/inbox" || input.method !== "get") throw new ClientError("denied");
        return http.request(path, { ...input, query: { ...input.query, ...range.query } }, life);
      } }).find(route => route.id === messages.inbox);
      if (!original) throw new ClientError("unavailable");
      const page = await original.load({ params: filters, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      const items = page.items.map(item => item.destination?.routeId === messages.inbox
        ? { ...item, destination: { routeId: INBOX_DATES_ROUTE, params: { ...(filters.search ? { search: filters.search } : {}), ...item.destination.params, ...range.params } } }
        : item);
      return { ...page, description: `${range.description}${page.description ?? ""}`, items: [
        { id: "batch-received-date", title: "批量管理筛选结果的当前页", destination: { routeId: INBOX_BATCH_ROUTE, params: { ...filters, ...range.params } } },
        { id: "clear-received-date", title: "清除日期范围，返回消息中心", destination: { routeId: messages.inbox, params: returnFilters } }, ...items] };
    } };
}

export function CustomerInboxDatesForm({ context }: { context: ClientPageSupplementContext }) {
  const { view, page, routeId, generation, request, disabled, locale } = context;
  const heading = useId(), [invalid, setInvalid] = useState(false), en = locale !== "zh-CN";
  const destination = routeId.startsWith("multimodal.") ? `multimodal.${INBOX_DATES_ROUTE}` : INBOX_DATES_ROUTE;
  if (!view.runtime.routes.some(route => route.id === destination)) return null;
  return <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Find by date received" : "按接收日期查找消息"}</h2>
    <form onSubmit={event => {
      event.preventDefault();
      const now = view.getSnapshot();
      if (disabled || now.busy || now.generation !== generation || now.destination?.routeId !== routeId
        || now.page.status !== "ready" || now.page.data !== page || now.session.status !== "authenticated" || now.session.scope.principal.audience !== "client") return;
      const values = new FormData(event.currentTarget), fromDay = String(values.get("fromDay") ?? ""), untilDay = String(values.get("untilDay") ?? "");
      let range: ReturnType<typeof inboxReceivedRange>;
      try { range = inboxReceivedRange(fromDay, untilDay); } catch { setInvalid(true); return; }
      if (!range) { setInvalid(true); return; }
      const { offset: _offset, ...filters } = inboxFilters(request);
      setInvalid(false);
      window.location.hash = clientHash({ routeId: destination, params: { ...filters, ...range.params } });
    }}>
      <p>{en ? "Beijing time (UTC+08:00). You may leave one date blank." : "北京时间（UTC+08:00），起止日期可留空一项。"}</p>
      <label>{en ? "Received from" : "接收起日"}<input name="fromDay" type="date" defaultValue={request.params.fromDay ?? ""} disabled={disabled} /></label>
      <label>{en ? "Received through" : "接收止日"}<input name="untilDay" type="date" defaultValue={request.params.untilDay ?? ""} disabled={disabled} /></label>
      <button type="submit" disabled={disabled}>{en ? "Find messages" : "查找消息"}</button>
      {invalid && <p role="alert">{en ? "Choose at least one date. The start cannot be after the end." : "请至少选择一个有效日期，起日不能晚于止日。"}</p>}
    </form>
  </section>;
}
