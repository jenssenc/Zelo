/** 本人报价议价；沿公共客户路由、读取寿命及原号恢复，不另起身份。 */
import { ClientError, type ClientAction, type ClientLifetime, type ClientOperationReference, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { Id } from "../enterprise-contracts";
import type { OrdersClientRequest } from "../orders/client";
import { CustomerQuoteNegotiationPage, NegotiatedQuoteReference, QuoteNegotiationLookup, QuoteNegotiationQuery, QuoteNegotiationReceipt, RequestQuoteNegotiation } from "./contracts";

export const QUOTE_NEGOTIATION_ROUTE = "transport-quote-negotiations";
export const REQUEST_QUOTE_NEGOTIATION_ACTION = "request-quote-negotiation";
const path = (id: string) => `/my/transport/quotes/${id}/negotiations`;
const active = (scope: ClientScope, lifetime: ClientLifetime) => {
  lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied");
};
export function createQuoteNegotiationClientPort(http: OrdersClientRequest) {
  const load: ClientRoute["load"] = async (request, scope, lifetime) => {
    active(scope, lifetime);
    const id = Id.parse(request.params.id), query = QuoteNegotiationQuery.parse({ offset: Number(request.params.offset ?? 0) });
    const page = CustomerQuoteNegotiationPage.parse(await http.request(path(id), { method: "get", query }, lifetime));
    active(scope, lifetime);
    if (page.quote.id !== id || page.tenantId !== scope.principal.tenantId || page.ownerId !== scope.principal.subjectId) throw new ClientError("unavailable");
    const items = page.rows.flatMap(row => [{ id: row.id, title: "我的议价诉求", status: row.reply ? "已答复" : "待答复", detail: row.request },
      ...(row.reply ? [{ id: `${row.id}-reply`, title: "销售答复", detail: row.reply.text }, ...(row.reply.revised ? [{ id: `${row.id}-quote`,
        title: `查看正式修订报价（第 ${row.reply.revised.version} 版）`, destination: { routeId: "transport-quote", params: { id: row.reply.revised.id } } }] : [])] : [])]);
    const pageLink = (offset: number) => ({ routeId: QUOTE_NEGOTIATION_ROUTE, params: { id, offset: String(offset) } });
    return { title: `第 ${page.quote.version} 版报价的议价`, description: "议价期间仍以正式报价为准；新报价须经审核发送。",
      items: [...items, ...(query.offset > 0 ? [{ id: "previous-page", title: "上一页", destination: pageLink(Math.max(0, query.offset - query.limit)) }] : []),
        ...(page.hasMore ? [{ id: "next-page", title: "下一页", destination: pageLink(query.offset + query.limit) }] : []),
        { id: "original-quote", title: "返回原报价", destination: { routeId: "transport-quote", params: { id } } }],
      emptyText: "尚无议价记录。", actionBasis: page.canRequest ? JSON.stringify(page.quote) : undefined,
      availableActionIds: page.canRequest ? [REQUEST_QUOTE_NEGOTIATION_ACTION] : [] };
  };
  function receiptResult(input: unknown, reference: ClientOperationReference, scope: ClientScope) {
    const receipt = QuoteNegotiationReceipt.parse(input);
    if (receipt.action !== "request" || receipt.revision !== 1 || receipt.operationId !== reference.operationKey
      || receipt.tenantId !== scope.principal.tenantId || receipt.quoteId !== reference.targetId) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "已提交议价诉求。销售答复可在此查看。" } as const;
  }
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    active(scope, lifetime);
    if (reference.coreId !== "multimodal" || reference.routeId !== QUOTE_NEGOTIATION_ROUTE || reference.actionId !== REQUEST_QUOTE_NEGOTIATION_ACTION)
      throw new ClientError("denied");
    const lookup = QuoteNegotiationLookup.parse(await http.request(`${path(Id.parse(reference.targetId))}/operations/${Id.parse(reference.operationKey)}`,
      { method: "get" }, lifetime));
    active(scope, lifetime);
    return lookup.status === "recorded" ? receiptResult(lookup.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare: ClientAction["prepare"] = async (request, values, scope, lifetime) => {
    active(scope, lifetime);
    if (!request.actionBasis) throw new ClientError("unavailable");
    const id = Id.parse(request.params.id), basis = NegotiatedQuoteReference.parse(JSON.parse(request.actionBasis));
    if (basis.id !== id) throw new ClientError("unavailable");
    const body = RequestQuoteNegotiation.parse({ operationId: crypto.randomUUID(), expectedQuoteRevision: basis.revision, request: values.request });
    const reference = Object.freeze({ coreId: "multimodal", routeId: QUOTE_NEGOTIATION_ROUTE, actionId: REQUEST_QUOTE_NEGOTIATION_ACTION, operationKey: body.operationId, targetId: id });
    let dispatched = false;
    return { reference, execute: async current => {
      active(scope, current);
      if (dispatched) return readReceipt(reference, scope, current);
      dispatched = true;
      try {
        const result = await http.request(path(id), { method: "post", body, retryAuthentication: false }, current);
        active(scope, current); return receiptResult(result, reference, scope);
      } catch (error) {
        active(scope, current);
        const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
        if (response?.status === 403 && response.data?.code === "denied" || response?.status === 409
          && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? ""))
          return { status: "rejected", reference, message: "当前报价或权限已变化，请重新读取后办理。" };
        return { status: "unknown", reference };
      }
    } };
  };
  return { load, prepare, readReceipt };
}
