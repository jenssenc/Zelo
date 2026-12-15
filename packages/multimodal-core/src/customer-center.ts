/** 货主财务导航消费原本人订单投影；只给出业务定位，不复制费用、客户授权或操作账。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "./orders/client";
import { CustomerOrdersPage } from "./orders/projections";

export function createCustomerFinanceHub(http: OrdersClientRequest): ClientRoute {
  return { id: "customer-finance", label: { "zh-CN": "账务中心", "en-US": "Billing centre" }, navigation: true,
    async load(request, scope, lifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const offset = Number(request.params.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new ClientError("denied");
      const page = CustomerOrdersPage.parse(await http.request("/my/transport/records", { method: "get", query: { kind: "order", offset, limit: 20 } }, lifetime));
      lifetime.assertCurrent();
      const items: ClientItem[] = [];
      for (const record of page.rows) {
        if (record.kind !== "order" || record.value.tenantId !== scope.principal.tenantId
          || record.value.customerUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
        const order = record.value, params = { enterpriseId: order.enterpriseId, customerId: order.customerId, businessKind: order.kind, businessId: order.id };
        items.push({ id: `${order.id}:finance`, title: `${order.internalNumber} · 费用与账单`,
          detail: order.acceptedQuote?.seller.legalName, destination: { routeId: "finance-business", params } },
        { id: `${order.id}:invoices`, title: `${order.internalNumber} · 发票与申请`, destination: { routeId: "finance-invoices", params } });
      }
      if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: "customer-finance", params: { offset: String(Math.max(0, offset - 20)) } } });
      if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId: "customer-finance", params: { offset: String(offset + 20) } } });
      return { title: "账务中心", description: "按本人的已确认订单核对费用、提交付款凭证和办理开票申请。", items, emptyText: "当前尚无可办理账务的本人订单。" };
    } };
}

/** 浏览器仅允许已登记客户入口；企业/客户参数仍由服务端逐业务复权。 */
export function isMultimodalCustomerPath(path: string, method: "get" | "post") {
  if (/[?#\\\s]/u.test(path) || path.includes("..")) return false;
  if (path.startsWith("/my/transport/")) return true;
  const id = "[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}",
    customer = `/enterprises/${id}/customers/${id}`;
  const messages = method === "get" ? ["inbox", `inbox/${id}`, "subscriptions", "support", `support/${id}`, "support-subjects", "support-subject", `(?:inbox|subscription|support)-operations/${id}`, "report-subscriptions", "report-subscription-catalog", `report-subscriptions/${id}`, "news-subscription", `publishing-operations/${id}`]
    : ["inbox/state", "subscriptions", "support", `support/${id}/responses`, "report-subscription-drafts", `report-subscriptions/${id}/actions`, "news-subscription"];
  if (messages.some(suffix => new RegExp(`^/my/messages/${suffix}$`, "u").test(path))) return true;
  const portal = method === "get" ? ["content", `content/${id}`, `content/${id}/comments`, `content/${id}/versions/[1-9][0-9]*/target`, "categories", "preferences", `records/(?:comment|report|cooperation)(?:/${id})?`, `cooperation/${id}/progress`, `operations/${id}`]
    : ["preferences", "reads", "comments", `comments/${id}/withdraw`, "reports", "cooperation", `cooperation/${id}`];
  if (portal.some(suffix => new RegExp(`^/my/portal/${suffix}$`, "u").test(path))) return true;
  const reads = ["finance", `finance/statements/${id}(?:/export)?`, `finance/movements/${id}`, `finance/operations/${id}`, `finance/payments/${id}`,
    "invoices", "invoices/options", `invoices/(?:requests|books)/${id}`, `invoices/books/${id}/files/[A-Za-z0-9._~%-]+`, `invoices/operations/${id}`,
    "benefits/(?:offers|coupons|points)", `benefits/operations/${id}`];
  const writes = ["finance/(?:transfers|refund-drafts|payments)", `finance/payments/${id}/confirmation`, `finance/statements/${id}/(?:confirmation|dispute)`, "invoices/requests", `invoices/books/${id}/downloads`];
  const profile = method === "get" ? ["address-books", "addresses", `addresses/${id}`, `address-operations/${id}`, "account", `account-operations/${id}`]
    : ["addresses", "address-actions", "account"];
  if (profile.some(suffix => new RegExp(`^/my/profile/${suffix}$`, "u").test(path))) return true;
  return (method === "get" ? reads : writes).some(suffix => new RegExp(`^${customer}/${suffix}$`, "u").test(path))
    || method === "post" && new RegExp(`^/enterprises/${id}/benefits/(?:claim|exchange)$`, "u").test(path);
}
