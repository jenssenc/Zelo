/** 原新建需求收据到当前本人需求；保存不代表提交询价，unknown仅回查原操作号。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type SavedDemandClientFactory = typeof createOrdersClientPort;
export const savedDemandResultRoutes = { transportDraft: "transport-draft", serviceDraft: "service-draft", demand: "transport-demand" } satisfies
  Pick<typeof import("./index").TRANSPORT_CLIENT_ROUTES, "transportDraft" | "serviceDraft" | "demand">;
const Id = z.string().uuid(), Revision = z.number().int().positive();
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
export function savedDemandAction(routeId: string) {
  const route = local(routeId);
  return route === savedDemandResultRoutes.transportDraft ? "save-transport-draft"
    : route === savedDemandResultRoutes.serviceDraft ? "save-service-draft" : undefined;
}
// 完整收据和需求已由原客户端解码；这里只保留本次新草稿的定位和当前本人范围。
const Location = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(),
  enterpriseId: z.null(), requesterUserId: z.string(), action: z.literal("save_demand"),
  records: z.array(z.object({ kind: z.literal("demand"), id: Id, revision: z.literal(1), state: z.literal("draft") })).length(1) }) });
const DemandLocation = z.object({ kind: z.literal("demand"), value: z.object({ id: Id, tenantId: z.string(),
  revision: Revision, requesterUserId: z.string(), createdBy: z.string(),
  state: z.enum(["draft", "submitted", "assigned", "partially_accepted", "accepted", "withdrawn"]),
  payload: z.object({ kind: z.enum(["transport", "service"]) }) }) });

export async function readSavedDemandResult(http: OrdersClientRequest, factory: SavedDemandClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  const routeId = local(reference.routeId), action = savedDemandAction(routeId);
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || !action
    || reference.actionId !== action || reference.targetId !== "new-demand" || request.params.id) throw new ClientError("denied");
  const operationId = Id.parse(reference.operationKey);
  // 原页面可携带用户选定的询价企业；只延续选择，提交时仍由原服务检查该企业及当前范围。
  const targetEnterpriseId = request.params.targetEnterpriseId ? Id.parse(request.params.targetEnterpriseId) : undefined;
  let raw: unknown, calls = 0;
  const result = await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== `/my/transport/operations/${operationId}` || input.method !== "get" || ++calls !== 1)
      throw new ClientError("denied");
    raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
  } }).readReceipt({ ...reference, routeId }, scope, lifetime);
  lifetime.assertCurrent();
  if (calls !== 1) throw new ClientError("unavailable");
  if (result.status === "unknown") return { status: "unknown" } as const;
  if (result.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = Location.parse(raw), saved = receipt.records[0];
  if (receipt.operationId !== operationId || receipt.tenantId !== scope.principal.tenantId || receipt.requesterUserId !== scope.principal.subjectId)
    throw new ClientError("unavailable");
  let demandRaw: unknown, demandReads = 0;
  await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || input.method !== "get") throw new ClientError("denied");
    if (path === `/my/transport/records/demand/${saved.id}`) {
      if (++demandReads !== 1) throw new ClientError("unavailable");
      demandRaw = await http.request(path, input, life); lifetime.assertCurrent(); return demandRaw;
    }
    // 原运输需求已提交时，原客户端还会读取其当前份额；不把后续状态当作原保存时的状态。
    if (path !== `/my/transport/demands/${saved.id}/shares`) throw new ClientError("denied");
    const value = await http.request(path, input, life); lifetime.assertCurrent(); return value;
  } }).demand({ params: { id: saved.id }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const { value } = DemandLocation.parse(demandRaw);
  if (demandReads !== 1 || value.id !== saved.id || value.tenantId !== receipt.tenantId || value.requesterUserId !== receipt.requesterUserId
    || value.createdBy !== scope.principal.subjectId || value.revision < saved.revision
    || value.revision === saved.revision && value.state !== saved.state
    || value.payload.kind !== (routeId === savedDemandResultRoutes.transportDraft ? "transport" : "service")) throw new ClientError("unavailable");
  return { status: "recorded", destination: { routeId: savedDemandResultRoutes.demand,
    params: { id: value.id, ...(value.state === "draft" && targetEnterpriseId ? { targetEnterpriseId } : {}) } } } as const;
}
