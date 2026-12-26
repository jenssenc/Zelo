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
    if (basis?.id !== request.params.id || source?.id !== basis.id) throw new ClientError("unavailable");
    if (source.revision !== basis.revision) return { title: "议价依据已变更", availableActionIds: [], emptyText: "请从原报价重查。",
      items: page.items.filter(item => item.id === "original-quote"), description: "请返回原报价核对最新版本和成交状态，再查看销售答复。" };
    const validity = original.items.find(item => item.id === "validity");
    const deadline = Date.parse(validity?.detail ?? "");
    if (!validity || !Number.isFinite(deadline) || deadline <= Date.now()) return { ...page, availableActionIds: [],
      description: "本版报价已到截止时间或有效期无法核实。可查看原诉求和答复，重新议价请核对新报价。" };
    return { ...page, items: [...original.items.filter(item => ["seller", "quote-version", "project-mode", "contract-scope", "total", "validity"].includes(item.id)), ...page.items] };
  };
  return route(routeId, text("报价议价", "Quotation negotiation"), load, false, [action(routeId, actionId,
    text("提交议价诉求", "Send quotation feedback"), [
      field("request", "议价诉求与原因", "Request and reason", true, true),
      field("expectedPrice", "期望价格与计价单位（选填）", "Target price and unit", false, false, 120),
      field("conditions", "期望调整的时限、付款或服务条件（选填）", "Requested terms", false, true, 800),
    ], (request, values, scope, life) => {
      const message = negotiationText(values);
      if (!values.request?.trim() || message.length > 2000) throw new ClientError("unavailable");
      return port.prepare(request, { request: message }, scope, life);
    }, port)]);
}

/** 原议价合同只接收一份诉求原文。预览与提交使用同一文本，不以期望价生成销售报价。 */
export function negotiationText(values: Readonly<Record<string, string>>) {
  return [values.request?.trim(), values.expectedPrice?.trim() && "期望价格及单位为「" + values.expectedPrice.trim() + "」",
    values.conditions?.trim() && "希望调整的条件为「" + values.conditions.trim() + "」"].filter(Boolean).join("\n");
}
export function withQuoteNegotiationEntry(original: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await original(request, scope, lifetime); lifetime.assertCurrent();
    return { ...page, items: [{ id: "quote-negotiation", title: "议价与销售答复", destination: { routeId, params: { id: request.params.id } } }, ...page.items] };
  };
}
