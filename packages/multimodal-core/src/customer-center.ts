/** 货主办理导航消费同次本人订单投影；只给出业务定位，不复制费用、客户授权或操作账。 */
import { ClientError, type ClientItem, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "./orders/client";
import { CustomerOrdersPage, type CustomerOrderSchema } from "./orders/projections";
import { EXCEPTIONS_CLIENT_ROUTES } from "./exceptions/client";
import { customerContainerUsageOrderItem } from "./handovers/container-usage/customer-client";
export { customerContainerUsageClientRoutes } from "./handovers/container-usage/customer-client";
export { deliveredUnpackingClientRoutes, deliveredUnpackingDestination } from "./handovers/delivered-unpacking/client";
import { isCustomerTransportTaskPath } from "./orders/customer-transport/task-contracts";
import { readRelationshipRecords, relationships } from "./portal/account-applications/organization-client";
import { RelationshipRecordsQuery } from "./portal/account-applications/organization-contracts";

/** 供原订单读取器在同次投影上装配；目标页仍各自复核本人及业务权限。 */
export function customerOrderItems(order: ReturnType<typeof CustomerOrderSchema.parse>, scope: ClientScope): ClientItem[] {
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  if (order.tenantId !== scope.principal.tenantId || order.customerUserId !== scope.principal.subjectId)
    throw new ClientError("unavailable");
  const params = { enterpriseId: order.enterpriseId, customerId: order.customerId, businessKind: order.kind, businessId: order.id };
  const items: ClientItem[] = [
    { id: "order-finance", title: "本单费用、付款与账单", destination: { routeId: "finance-business", params } },
    { id: "order-invoices", title: "本单发票与开票申请", destination: { routeId: "finance-invoices", params } }
  ];
  if (order.kind === "transport") items.push(
    { id: "cargo-tracking", title: "查看本单货物轨迹", destination: { routeId: "transport-tracking", params: { orderId: order.id } } },
    { id: "transport-exceptions", title: "办理本合同签收与异常", destination: { routeId: EXCEPTIONS_CLIENT_ROUTES.workspace, params: { id: order.id } } },
    { id: "transport-fulfillment", title: "查看本合同履约数量", destination: { routeId: EXCEPTIONS_CLIENT_ROUTES.fulfillment, params: { id: order.id } } }
  );
  const usage = customerContainerUsageOrderItem(order);
  if (usage) items.push(usage);
  return items;
}

const billingScope = RelationshipRecordsQuery.omit({ kind: true }).strict();
export function createCustomerFinanceHub(http: OrdersClientRequest): ClientRoute {
  return { id: "customer-finance", label: { "zh-CN": "账务中心", "en-US": "Billing centre" }, navigation: true,
    async load(request, scope, lifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      // 指定身份的请求不得因参数缺失、任职过期或读取失败回退到本人全部合同。
      if (Object.keys(request.params).some(key => key !== "offset")) {
        const parsed = billingScope.safeParse(request.params);
        if (!parsed.success) throw new ClientError("denied");
        const result = await readRelationshipRecords(http, { ...parsed.data, kind: "order" }, scope, lifetime);
        if (!result.settlements && !result.invoices) throw new ClientError("denied");
        const { enterpriseId, partyId, memberRevision, after } = parsed.data;
        const identity = { enterpriseId, partyId, memberRevision };
        const items: ClientItem[] = [{ id: "identity", title: "切换货主身份", destination: { routeId: relationships } }];
        for (const row of result.rows) {
          if (row.kind !== "order") throw new ClientError("unavailable");
          const params = { enterpriseId, customerId: partyId, businessKind: row.service, businessId: row.id };
          items.push({ id: row.id + ":order", title: row.number + " · 合同与履约",
            detail: result.enterpriseName, destination: { routeId: "transport-order", params: { id: row.id } } });
          if (row.state === "received") continue;
          if (result.settlements) items.push({ id: row.id + ":finance", title: row.number + " · 费用与账单",
            detail: result.enterpriseName, destination: { routeId: "finance-business", params } });
          if (result.invoices) items.push({ id: row.id + ":invoices", title: row.number + " · 发票与申请",
            destination: { routeId: "finance-invoices", params } });
        }
        if (!result.rows.length) items.push({ id: "empty", title: "当前身份暂无本人合同" });
        if (result.next) items.push({ id: "next", title: "下一页",
          destination: { routeId: "customer-finance", params: { ...identity, after: result.next } } });
        if (after) items.push({ id: "first", title: "返回第一页", destination: { routeId: "customer-finance", params: identity } });
        return { title: "账务中心", description: result.customer + " · " + result.enterpriseName, items,
          emptyText: "当前身份暂无本人合同。" };
      }
      const offset = Number(request.params.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new ClientError("denied");
      const page = CustomerOrdersPage.parse(await http.request("/my/transport/records", { method: "get", query: { kind: "order", offset, limit: 20 } }, lifetime));
      lifetime.assertCurrent();
      const items: ClientItem[] = [];
      for (const record of page.rows) {
        if (record.kind !== "order" || record.value.tenantId !== scope.principal.tenantId
          || record.value.customerUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
        const order = record.value, params = { enterpriseId: order.enterpriseId, customerId: order.customerId, businessKind: order.kind, businessId: order.id };
        items.push({ id: `${order.id}:order`, title: `${order.internalNumber} · 合同与履约`,
          destination: { routeId: "transport-order", params: { id: order.id } } });
        if (order.state === "received") continue;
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
  if (/^\/my\/transport\/tasks(?:\/|$)/iu.test(path)) return isCustomerTransportTaskPath(path, method);
  if (path.startsWith("/my/transport/")) return true;
  const id = "[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}",
    customer = `/enterprises/${id}/customers/${id}`;
  const evaluations = method === "get"
    ? ["service-evaluation-preparation", "service-evaluations", `service-evaluations/${id}`, `service-evaluation-operations/${id}`]
    : ["service-evaluations"];
  if (evaluations.some(suffix => new RegExp(`^/my/${suffix}$`, "u").test(path))) return true;
  const messages = method === "get" ? ["inbox", `inbox/${id}`, `inbox/${id}/work-items`, "subscriptions", "support", `support/${id}`, "support-subjects", "support-subject", `(?:inbox|subscription|support)-operations/${id}`, "report-subscriptions", "report-subscription-catalog", `report-subscriptions/${id}`, "report-subscription-controls", `report-subscription-controls/${id}`, `report-subscriptions/${id}/deliveries`, "news-subscription", "news-subscription-control", `publishing-operations/${id}`]
    : ["inbox/state", "subscriptions", "support", `support/${id}/responses`, "report-subscription-drafts", `report-subscriptions/${id}/actions`, "news-subscription"];
  if (messages.some(suffix => new RegExp(`^/my/messages/${suffix}$`, "u").test(path))) return true;
  const portal = method === "get" ? ["content", `content/${id}`, `content/${id}/comments`, `content/${id}/versions/(?:0|[1-9][0-9]*)/target`, "categories", "preferences", `records/(?:comment|report|cooperation)(?:/${id})?`, `cooperation/${id}/progress`, `operations/${id}`]
    : ["preferences", "reads", "comments", `comments/${id}/withdraw`, "reports", "cooperation", `cooperation/${id}`];
  if (portal.some(suffix => new RegExp(`^/my/portal/${suffix}$`, "u").test(path))) return true;
  const reads = ["finance", `finance/statements/${id}(?:/export|/line-review)?`, `finance/statement-reviews/operations/${id}`,
    `finance/movements/${id}`, `finance/operations/${id}`, `finance/payments/${id}`,
    "finance/prepaid-balances", "finance/prepaid-balances/surplus", `finance/prepaid-balances/operations/${id}`, `finance/prepaid-balances/records/${id}(?:/history)?`,
    "finance/refund-applications", `finance/refund-applications/drafts/${id}`, `finance/refund-applications/operations/${id}`, `finance/refund-applications/${id}`,
    "invoices", "invoices/options", `invoices/(?:requests|books)/${id}`, `invoices/requests/${id}/split`, `invoices/books/${id}/files/[A-Za-z0-9._~%-]+`, `invoices/operations/${id}`,
    "benefits/(?:offers|coupons|points|points-ledger)", `benefits/suggestions/${id}/rewards`,
    `benefits/operations/${id}`, `benefits/reservations/${id}/returns`];
  const writes = ["finance/(?:transfers|refund-drafts|payments)", `finance/payments/${id}/confirmation`, `finance/statements/${id}/(?:confirmation|dispute)`,
    `finance/statements/${id}/line-review/decisions`,
    "finance/prepaid-balances", "finance/prepaid-balances/refund-drafts", `finance/prepaid-balances/${id}/(?:confirm|cancel)`,
    "finance/refund-applications", "finance/refund-applications/preview", `finance/refund-applications/${id}/withdraw`,
    "invoices/requests", `invoices/requests/${id}/(?:revision|decision)`, `invoices/books/${id}/downloads`];
  const profile = method === "get" ? ["address-books", "addresses", `addresses/${id}`, `address-operations/${id}`, "account", `account-operations/${id}`,
    "customer-links", `customer-links/operations/${id}`, "account-applications", "account-applications/access",
    "address-directory", "customer-relationships", "customer-relationships/records", "transfer-references", "customer-links/organizations(?:/members)?", `customer-links/organizations/operations/${id}`,
    "verification", `verification/operations/${id}`,
    `account-applications/operations/${id}(?:/versions/[1-9][0-9]{0,15})?`]
    : ["addresses", "address-actions", "account", "customer-links", "customer-links/withdraw",
      "customer-links/organizations/(?:preview|decisions)", "account-applications", "verification",
      "verification/files/(?:uploads|upload-observation|upload-key-observation|upload-completion|inspect)"];
  if (profile.some(suffix => new RegExp(`^/my/profile/${suffix}$`, "u").test(path))) return true;
  return (method === "get" ? reads : writes).some(suffix => new RegExp(`^${customer}/${suffix}$`, "u").test(path))
    || method === "post" && new RegExp(`^/enterprises/${id}/benefits/(?:claim|exchange)$`, "u").test(path);
}
