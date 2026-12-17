/** 应急后补确认后的原记录续办；保全确认、争议及企业核结各自沿原状态，不办理改约、数量或资金。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { EXCEPTIONS_CLIENT_ROUTES, ExceptionsClientPort } from "@rental-os/multimodal-core/client-exceptions";

const routes = { record: "transport-exception", workspace: "transport-exceptions", decide: "transport-emergency-decide" } satisfies
  { record: typeof EXCEPTIONS_CLIENT_ROUTES.record; workspace: typeof EXCEPTIONS_CLIENT_ROUTES.workspace;
    decide: typeof EXCEPTIONS_CLIENT_ROUTES.emergencyDecide };
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const Id = z.string().uuid();
const FormSource = z.object({ id: Id, orderId: Id, kind: z.literal("emergency"), revision: z.number().int().positive(),
  state: z.enum(["pending_confirmation", "disputed"]) });

export function withCustomerEmergencyContinuation(port: ExceptionsClientPort): ExceptionsClientPort {
  const emergencyDecide: ClientRoute["load"] = async (request, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const id = Id.parse(request.params.id), record = await port.record({ params: { id, kind: "emergency" }, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    const returns = record.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
    if (returns.length !== 1) throw new ClientError("unavailable");
    const orderId = Id.parse(returns[0].destination?.params?.id), links: ClientItem[] = [
      { id: "emergency-current-record", title: "查看本次保全事实及处理结果", destination: { routeId: routes.record, params: { id, kind: "emergency" } } },
      { id: "emergency-current-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: orderId } } }
    ];
    if (!record.items.some(item => item.destination?.routeId === routes.decide && item.destination.params?.id === id)) {
      // 原结果刷新继续展示当前记录；当前状态不能证明之前unknown的操作结果，也不能触发重提。
      return { ...record, description: "本项当前已不适用后补确认。请核对原记录及企业核结进度；保全确认不批准改约、货物处置或费用，结果不明时只查原操作。",
        actionBasis: undefined, availableActionIds: [], items: [...record.items, ...links] };
    }
    const page = await port.emergencyDecide(request, scope, lifetime);
    lifetime.assertCurrent();
    let raw: unknown;
    try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
    const basis = FormSource.safeParse(raw);
    if (!basis.success || basis.data.id !== id || basis.data.orderId !== orderId) throw new ClientError("unavailable");
    return { ...page, items: [...page.items, ...links] };
  };
  return { ...port, emergencyDecide };
}
