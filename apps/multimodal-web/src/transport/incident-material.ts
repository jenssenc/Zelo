/** 本人异常材料的原号定位与表单续办；原客户端负责完整解码、准备和提交，导航不认定责任或重做操作。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type IncidentMaterialClientFactory = typeof createExceptionsClientPort;
export const incidentMaterialRoutes = { record: "transport-exception", workspace: "transport-exceptions", incidentDraft: "transport-incident-draft",
  incidentEdit: "transport-incident-draft-edit", incidentSubmit: "transport-incident-draft-submit", incidentWithdraw: "transport-incident-draft-withdraw" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "record" | "workspace" | "incidentDraft" | "incidentEdit" | "incidentSubmit" | "incidentWithdraw">;
export const incidentMaterialSaveAction = "save-transport-incident-draft";
const routes = incidentMaterialRoutes, Id = z.string().uuid(), Revision = z.number().int().positive();
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 完整收据和业务记录由原客户端解析；这里只保留本次导航的最小原定位。
const ReceiptLocation = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(), enterpriseId: Id,
  actorEnterpriseId: z.null(), orderId: Id, requesterUserId: z.string(), action: z.literal("save_incident_draft"),
  records: z.array(z.object({ kind: z.literal("incident_draft"), id: Id, revision: z.literal(1), state: z.literal("draft") })).length(1) }) });
const DraftLocation = z.object({ kind: z.literal("incident_draft"), value: z.object({ id: Id, tenantId: z.string(), enterpriseId: Id,
  operatorEnterpriseId: Id, orderId: Id, customerUserId: z.string(), createdBy: z.string(), requesterEnterpriseId: z.null(),
  revision: Revision, state: z.enum(["draft", "submitted", "withdrawn"]), source: z.object({ orderId: Id, operatorEnterpriseId: Id }) }) });
const FormSource = z.object({ id: Id, orderId: Id, kind: z.literal("incident_draft"), revision: Revision, state: z.literal("draft") });

export async function readSavedIncidentMaterial(http: OrdersClientRequest, factory: IncidentMaterialClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== routes.incidentDraft
    || reference.actionId !== incidentMaterialSaveAction) throw new ClientError("denied");
  const orderId = Id.parse(request.params.id), operationId = Id.parse(reference.operationKey);
  if (reference.targetId !== orderId) throw new ClientError("denied");
  async function original<T>(expectedPath: string, read: (port: ReturnType<IncidentMaterialClientFactory>) => Promise<T>) {
    let raw: unknown, calls = 0;
    const value = await read(factory({ async request(path, input, life) {
      lifetime.assertCurrent();
      if (life !== lifetime || path !== expectedPath || input.method !== "get" || ++calls !== 1) throw new ClientError("denied");
      raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
    } }));
    lifetime.assertCurrent();
    if (calls !== 1) throw new ClientError("unavailable");
    return { value, raw };
  }
  const lookup = await original(`/my/transport/exception-operations/${operationId}`,
    port => port.readReceipt({ ...reference, routeId: routes.incidentDraft }, scope, lifetime));
  if (lookup.value.status === "unknown") return { status: "unknown" } as const;
  if (lookup.value.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ReceiptLocation.parse(lookup.raw), saved = receipt.records[0];
  if (receipt.operationId !== operationId || receipt.orderId !== orderId || receipt.tenantId !== scope.principal.tenantId
    || receipt.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
  const params = { id: saved.id, kind: "incident_draft" }, current = await original(`/my/transport/exceptions/incident_draft/${saved.id}`,
    port => port.record({ params, search: "" }, scope, lifetime));
  const { value } = DraftLocation.parse(current.raw);
  if (value.id !== saved.id || value.orderId !== orderId || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId
    || value.customerUserId !== scope.principal.subjectId || value.createdBy !== scope.principal.subjectId
    || value.source.orderId !== orderId || value.source.operatorEnterpriseId !== value.operatorEnterpriseId
    || value.revision < saved.revision || value.revision === saved.revision && value.state !== saved.state) throw new ClientError("unavailable");
  lifetime.assertCurrent();
  // 后续正式提交或撤回仍打开原材料当前详情，由原详情提供可办入口，不把保存当成正式报告。
  return { status: "recorded", destination: { routeId: routes.record, params } } as const;
}

export function withCustomerIncidentMaterialContinuation(factory: IncidentMaterialClientFactory): IncidentMaterialClientFactory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    const form = (kind: "incidentEdit" | "incidentSubmit" | "incidentWithdraw"): ClientRoute["load"] => async (request, scope, lifetime) => {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id), record = await port.record({ params: { id, kind: "incident_draft" }, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      const returns = record.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
      if (returns.length !== 1) throw new ClientError("unavailable");
      const orderId = Id.parse(returns[0].destination?.params?.id), links: ClientItem[] = [
        { id: "incident-material-record", title: "查看本次异常材料与报告进度", destination: { routeId: routes.record, params: { id, kind: "incident_draft" } } },
        { id: "incident-material-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: orderId } } }
      ];
      if (!record.items.some(item => item.destination?.routeId === routes[kind] && item.destination.params?.id === id)) {
        // 原提交/撤回结果触发页面重读；当前材料状态只决定可办入口，unknown仍须查询原操作。
        return { ...record, description: "当前材料已不适用此办理入口。请查看原材料及关联异常；正式报告不代表责任已认定，结果不明时只查询原操作。",
          actionBasis: undefined, availableActionIds: [], items: [...record.items, ...links] };
      }
      const page = await port[kind](request, scope, lifetime);
      lifetime.assertCurrent();
      let raw: unknown;
      try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = FormSource.safeParse(raw);
      if (!basis.success || basis.data.id !== id || basis.data.orderId !== orderId) throw new ClientError("unavailable");
      return { ...page, items: [...page.items, ...links] };
    };
    return { ...port, incidentEdit: form("incidentEdit"), incidentSubmit: form("incidentSubmit"), incidentWithdraw: form("incidentWithdraw") };
  };
}
