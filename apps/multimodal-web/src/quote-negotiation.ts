/** 货主通过原正式报价进入议价，实际权限和原操作恢复沿同一客户宿主。 */
import { ClientError, type ClientRoute } from "@rental-os/platform-client-contracts";
import { createQuoteNegotiationClientPort, QUOTE_NEGOTIATION_ROUTE as routeId, REQUEST_QUOTE_NEGOTIATION_ACTION as actionId } from "@rental-os/multimodal-core/client-quote-negotiation";
import { action, field, route, text } from "./transport";

export function quoteNegotiationClientRoute(port: ReturnType<typeof createQuoteNegotiationClientPort>, quote: ClientRoute["load"]) {
  const load: ClientRoute["load"] = async (request, scope, lifetime) => {
    const page = await port.load(request, scope, lifetime);
    lifetime.assertCurrent();
    if (!page.availableActionIds?.includes(actionId)) return page;
    // 原议价页只提供所议版本和是否可请求。截止时间取同一报价修订，不能把销售答复当作续期。
    const original = await quote({ params: { id: request.params.id }, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    const basis = JSON.parse(page.actionBasis ?? "null"), source = JSON.parse(original.actionBasis ?? "null");
    if (basis?.id !== request.params.id || source?.id !== basis.id || source.revision !== basis.revision) throw new ClientError("stale");
    const validity = original.items.find(item => item.id === "validity");
    const deadline = Date.parse(validity?.detail ?? "");
    if (!validity || !Number.isFinite(deadline) || deadline <= Date.now()) return { ...page, availableActionIds: [],
      description: "本版报价已到截止时间或有效期无法核实。可查看原诉求和答复，重新议价请核对新报价。" };
    return { ...page, items: [...original.items.filter(item => ["seller", "quote-version", "project-mode", "total", "validity"].includes(item.id)), ...page.items] };
  };
  return route(routeId, text("报价议价", "Quotation negotiation"), load, false, [action(routeId, actionId,
    text("提交议价诉求", "Send quotation feedback"), [field("request", "希望调整的费用、时限或付款条件", "Requested changes to fees, timing or payment", true, true)], port.prepare, port)]);
}
export function withQuoteNegotiationEntry(original: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await original(request, scope, lifetime); lifetime.assertCurrent();
    return { ...page, items: [{ id: "quote-negotiation", title: "议价与销售答复", destination: { routeId, params: { id: request.params.id } } }, ...page.items] };
  };
}
