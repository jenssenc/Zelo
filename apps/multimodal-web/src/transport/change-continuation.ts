/** 货主变更申请保存后的原号定位和续办；申请、方案确认、合同实施与退款分别读取原结果。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type ChangeClientFactory = typeof createExceptionsClientPort;
export const changeRoutes = { record: "transport-exception", workspace: "transport-exceptions", changeDraft: "transport-change-draft",
  changeSubmit: "transport-change-submit", changeWithdraw: "transport-change-withdraw", changeAgreement: "transport-change-agreement" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "record" | "workspace" | "changeDraft" | "changeSubmit" | "changeWithdraw" | "changeAgreement">;
export const changeSaveAction = "save-transport-change";
const routes = changeRoutes, Id = z.string().uuid(), Revision = z.number().int().positive(), Hash = z.string().regex(/^[a-f0-9]{64}$/);
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 原客户端先完成完整合同解码，这里只提取定位及核对本次结果所需的字段。
const ReceiptLocation = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(), enterpriseId: Id,
  actorEnterpriseId: z.null(), orderId: Id, requesterUserId: z.string(), action: z.literal("save_change_request"),
  records: z.tuple([z.object({ kind: z.literal("change_request"), id: Id, revision: z.literal(1), state: z.literal("draft") })]) }) });
const ChangeLocation = z.object({ kind: z.literal("change_request"), value: z.object({ id: Id, tenantId: z.string(), enterpriseId: Id,
  operatorEnterpriseId: Id, orderId: Id, customerUserId: z.string(), createdBy: z.string(), requesterEnterpriseId: z.null(), revision: Revision,
  state: z.enum(["draft", "submitted", "reviewing", "agreement_offered", "agreement_accepted", "rejected", "withdrawn"]), impact: z.object({ orderId: Id }) }) });
const FormSource = z.object({ id: Id, orderId: Id, kind: z.literal("change_request"), revision: Revision,
  state: z.enum(["draft", "submitted", "reviewing", "agreement_offered"]), impactHash: Hash, agreementHash: Hash.optional() });

export async function readSavedChangeResult(http: OrdersClientRequest, factory: ChangeClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== routes.changeDraft
    || reference.actionId !== changeSaveAction) throw new ClientError("denied");
  const orderId = Id.parse(request.params.id), operationId = Id.parse(reference.operationKey);
  if (reference.targetId !== orderId) throw new ClientError("denied");
  async function original<T>(expectedPath: string, read: (port: ReturnType<ChangeClientFactory>) => Promise<T>, statusPath?: string) {
    let raw: unknown;
    const seen = new Set<string>();
    const value = await read(factory({ async request(path, input, life) {
      lifetime.assertCurrent();
      if (life !== lifetime || input.method !== "get" || path !== expectedPath && path !== statusPath || seen.has(path)) throw new ClientError("denied");
      seen.add(path);
      const result = await http.request(path, input, life); lifetime.assertCurrent();
      if (path === expectedPath) raw = result;
      return result;
    } }));
    lifetime.assertCurrent();
    if (!seen.has(expectedPath)) throw new ClientError("unavailable");
    return { value, raw };
  }
  const lookup = await original(`/my/transport/exception-operations/${operationId}`,
    port => port.readReceipt({ ...reference, routeId: routes.changeDraft }, scope, lifetime));
  if (lookup.value.status === "unknown") return { status: "unknown" } as const;
  if (lookup.value.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ReceiptLocation.parse(lookup.raw), saved = receipt.records[0];
  if (receipt.operationId !== operationId || receipt.orderId !== orderId || receipt.tenantId !== scope.principal.tenantId
    || receipt.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
  const params = { id: saved.id, kind: "change_request" }, current = await original(`/my/transport/exceptions/change_request/${saved.id}`,
    port => port.record({ params, search: "" }, scope, lifetime), `/my/transport/change-requests/${saved.id}/commissions-status`);
  const { value } = ChangeLocation.parse(current.raw);
  if (value.id !== saved.id || value.orderId !== orderId || value.impact.orderId !== orderId || value.tenantId !== receipt.tenantId
    || value.enterpriseId !== receipt.enterpriseId || value.operatorEnterpriseId !== receipt.enterpriseId
    || value.customerUserId !== scope.principal.subjectId || value.createdBy !== scope.principal.subjectId
    || value.revision < saved.revision || value.revision === saved.revision && value.state !== saved.state) throw new ClientError("unavailable");
  lifetime.assertCurrent();
  // 原详情提供当前可办理入口；保存结果不等于已经正式提交，更不表示实施、退款或原委托取消完成。
  return { status: "recorded", destination: { routeId: routes.record, params } } as const;
}

export function withCustomerChangeContinuation(factory: ChangeClientFactory): ChangeClientFactory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    const form = (kind: "changeSubmit" | "changeWithdraw" | "changeAgreement"): ClientRoute["load"] => async (request, scope, lifetime) => {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id), record = await port.record({ params: { id, kind: "change_request" }, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      const returns = record.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
      if (returns.length !== 1) throw new ClientError("unavailable");
      const orderId = Id.parse(returns[0].destination?.params?.id), links: ClientItem[] = [
        { id: "change-current-record", title: "查看本次申请与后续办理", destination: { routeId: routes.record, params: { id, kind: "change_request" } } },
        { id: "change-current-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: orderId } } }
      ];
      if (!record.items.some(item => item.destination?.routeId === routes[kind] && item.destination.params?.id === id)) {
        return { ...record, description: "当前申请已不适用此办理入口。请查看原申请；方案确认、合同实施、货物退回和退款分别核对，结果不明时只查询原操作。",
          actionBasis: undefined, availableActionIds: [], items: [...record.items, ...links] };
      }
      const page = await port[kind](request, scope, lifetime);
      lifetime.assertCurrent();
      let raw: unknown;
      try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = FormSource.safeParse(raw);
      if (!basis.success || basis.data.id !== id || basis.data.orderId !== orderId
        || kind === "changeSubmit" && basis.data.state !== "draft"
        || kind === "changeAgreement" && (basis.data.state !== "agreement_offered" || !basis.data.agreementHash)) throw new ClientError("unavailable");
      return { ...page, items: [...page.items, ...links] };
    };
    return { ...port, changeSubmit: form("changeSubmit"), changeWithdraw: form("changeWithdraw"), changeAgreement: form("changeAgreement") };
  };
}
