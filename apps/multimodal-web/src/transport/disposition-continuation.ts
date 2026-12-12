/** 原处置确认页在保存后续读当前记录；接受方案、实际收回和原号结果各自保持原业务语义。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { EXCEPTIONS_CLIENT_ROUTES, ExceptionsClientPort } from "@rental-os/multimodal-core/client-exceptions";

const routes = { record: "transport-exception", workspace: "transport-exceptions", decide: "transport-disposition-decide",
  originReturn: "transport-origin-return-confirm", reverseReturn: "transport-reverse-return-confirm" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "record" | "workspace" | "decide" | "originReturn" | "reverseReturn">;
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const Id = z.string().uuid();
const FormSource = z.object({ id: Id, orderId: Id, kind: z.literal("disposition"), revision: z.number().int().positive(),
  state: z.enum(["proposed", "accepted"]), originReturn: z.boolean().optional(), reverseReturn: z.boolean().optional() });
type Form = "decide" | "originReturn" | "reverseReturn";

export function withCustomerDispositionContinuation(port: ExceptionsClientPort): ExceptionsClientPort {
  const form = (kind: Form): ClientRoute["load"] => async (request, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const id = Id.parse(request.params.id), record = await port.record({ params: { id, kind: "disposition" }, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    const returns = record.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
    if (returns.length !== 1) throw new ClientError("unavailable");
    const orderId = Id.parse(returns[0].destination?.params?.id), links: ClientItem[] = [
      { id: "disposition-current-record", title: "查看本项处置及当前结果", destination: { routeId: routes.record, params: { id, kind: "disposition" } } },
      { id: "disposition-current-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: orderId } } }
    ];
    const available = record.items.some(item => item.destination?.routeId === routes[kind] && item.destination.params?.id === id);
    if (!available) {
      // 原页面在操作后刷新；不再可办只表示当前阶段变化，不能用现状推定刚才的unknown结果。
      return { ...record, description: "当前处置已不适用此办理入口。请核对下方原记录；同意方案不代表已实际执行，结果不明时只查询原操作。",
        actionBasis: undefined, availableActionIds: [], items: [...record.items, ...links] };
    }
    const page = await port[kind](request, scope, lifetime);
    lifetime.assertCurrent();
    let raw: unknown;
    try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
    const source = FormSource.safeParse(raw);
    if (!source.success || source.data.id !== id || source.data.orderId !== orderId
      || source.data.state !== (kind === "decide" ? "proposed" : "accepted")
      || kind === "originReturn" && !source.data.originReturn || kind === "reverseReturn" && !source.data.reverseReturn)
      throw new ClientError("unavailable");
    return { ...page, items: [...page.items, ...links] };
  };
  return { ...port, decide: form("decide"), originReturn: form("originReturn"), reverseReturn: form("reverseReturn") };
}
