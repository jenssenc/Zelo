/** 货主通过原正式报价进入议价，实际权限和原操作恢复沿同一客户宿主。 */
import type { ClientRoute } from "@rental-os/platform-client-contracts";
import { createQuoteNegotiationClientPort, QUOTE_NEGOTIATION_ROUTE as routeId, REQUEST_QUOTE_NEGOTIATION_ACTION as actionId } from "@rental-os/multimodal-core/client-quote-negotiation";
import { action, field, route, text } from "./transport";

export function quoteNegotiationClientRoute(port: ReturnType<typeof createQuoteNegotiationClientPort>) {
  return route(routeId, text("报价议价", "Quotation negotiation"), port.load, false, [action(routeId, actionId,
    text("提交议价诉求", "Send quotation feedback"), [field("request", "希望调整的费用、时限或付款条件", "Requested changes to fees, timing or payment", true, true)], port.prepare, port)]);
}
export function withQuoteNegotiationEntry(original: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await original(request, scope, lifetime); lifetime.assertCurrent();
    return { ...page, items: [{ id: "quote-negotiation", title: "议价与销售答复", destination: { routeId, params: { id: request.params.id } } }, ...page.items] };
  };
}
