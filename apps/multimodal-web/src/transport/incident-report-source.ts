/** 普通异常报告的原号定位；复用原客户端解码及当前读权，不把报告当作责任、处置或赔款结果。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type IncidentReportClientFactory = typeof createExceptionsClientPort;
export const incidentReportRoutes = { report: "transport-exception-report", record: "transport-exception" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "report" | "record">;
export const incidentReportAction = "report-transport-incident";
const Id = z.string().uuid(), Revision = z.number().int().positive();
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 完整收据及正文由原客户端解析，这里只取本次报告的定位与核对字段。
const ReceiptLocation = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(), enterpriseId: Id,
  actorEnterpriseId: z.null(), orderId: Id, requesterUserId: z.string(), action: z.literal("report_incident"),
  records: z.tuple([z.object({ kind: z.literal("incident"), id: Id, revision: z.literal(1), state: z.literal("open") })]) }) });
const IncidentLocation = z.object({ kind: z.literal("incident"), value: z.object({ id: Id, tenantId: z.string(), enterpriseId: Id,
  operatorEnterpriseId: Id, orderId: Id, customerUserId: z.string(), createdBy: z.string(), revision: Revision,
  state: z.enum(["open", "resolved"]), deliveryId: z.null(), waybillId: z.null() }) });

export async function readReportedIncident(http: OrdersClientRequest, factory: IncidentReportClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== incidentReportRoutes.report
    || reference.actionId !== incidentReportAction) throw new ClientError("denied");
  const orderId = Id.parse(request.params.id), operationId = Id.parse(reference.operationKey);
  if (reference.targetId !== orderId) throw new ClientError("denied");
  async function original<T>(expectedPath: string, read: (port: ReturnType<IncidentReportClientFactory>) => Promise<T>) {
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
    port => port.readReceipt({ ...reference, routeId: incidentReportRoutes.report }, scope, lifetime));
  if (lookup.value.status === "unknown") return { status: "unknown" } as const;
  if (lookup.value.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ReceiptLocation.parse(lookup.raw), saved = receipt.records[0];
  if (receipt.operationId !== operationId || receipt.orderId !== orderId || receipt.tenantId !== scope.principal.tenantId
    || receipt.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
  const params = { id: saved.id, kind: "incident" }, current = await original(`/my/transport/exceptions/incident/${saved.id}`,
    port => port.record({ params, search: "" }, scope, lifetime));
  const { value } = IncidentLocation.parse(current.raw);
  if (value.id !== saved.id || value.orderId !== orderId || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId
    || value.operatorEnterpriseId !== receipt.enterpriseId || value.customerUserId !== scope.principal.subjectId
    || value.createdBy !== scope.principal.subjectId || value.revision < saved.revision
    || value.revision === saved.revision && value.state !== saved.state) throw new ClientError("unavailable");
  lifetime.assertCurrent();
  // 允许原异常后来已有处理；打开当前获权详情，不从当前状态改写这次报告的历史结果。
  return { status: "recorded", destination: { routeId: incidentReportRoutes.record, params } } as const;
}
