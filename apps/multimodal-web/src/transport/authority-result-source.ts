/** 从原收货授权操作定位当前本人可读的授权；只读原号和原记录，不授予签收权或重派动作。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type ReceiptAuthorityClientFactory = typeof createExceptionsClientPort;
export const receiptAuthorityResultRoutes = { authority: "transport-receipt-authority", record: "transport-exception",
  workspace: "transport-exceptions" } satisfies Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "authority" | "record" | "workspace">;
export const receiptAuthorityResultAction = "grant-receipt-authority";
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const Id = z.string().uuid();
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 完整收据和记录由原客户端解码；这里只取导航需要的同源定位，不复制业务或授权合同。
const ReceiptLocation = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id,
  tenantId: z.string(), enterpriseId: Id, actorEnterpriseId: z.null(), orderId: Id, requesterUserId: z.string(),
  action: z.literal("grant_authority"), records: z.array(z.object({ kind: z.literal("authority"), id: Id,
    revision: z.literal(1), state: z.literal("active") })).length(1) }) });
const AuthorityLocation = z.object({ kind: z.literal("authority"), value: z.object({ id: Id, tenantId: z.string(),
  enterpriseId: Id, operatorEnterpriseId: Id, orderId: Id, customerUserId: z.string(), createdBy: z.string(),
  revision: z.number().int().positive(), state: z.enum(["active", "revoked"]), method: z.literal("customer_platform") }) });

export async function readReceiptAuthorityResult(http: OrdersClientRequest, factory: ReceiptAuthorityClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal"
    || local(reference.routeId) !== receiptAuthorityResultRoutes.authority || reference.actionId !== receiptAuthorityResultAction)
    throw new ClientError("denied");
  const orderId = Id.parse(request.params.id), operationId = Id.parse(reference.operationKey);
  if (reference.targetId !== orderId) throw new ClientError("denied");
  const fixedReference = { ...reference, routeId: receiptAuthorityResultRoutes.authority };
  async function original<T>(expectedPath: string, read: (port: ReturnType<ReceiptAuthorityClientFactory>) => Promise<T>) {
    let raw: unknown, calls = 0;
    const value = await read(factory({ async request(path, input, life) {
      lifetime.assertCurrent();
      if (life !== lifetime || path !== expectedPath || input.method !== "get" || ++calls !== 1) throw new ClientError("denied");
      raw = await http.request(path, input, life);
      lifetime.assertCurrent(); return raw;
    } }));
    lifetime.assertCurrent();
    if (calls !== 1) throw new ClientError("unavailable");
    return { value, raw };
  }
  const lookup = await original(`/my/transport/exception-operations/${operationId}`,
    port => port.readReceipt(fixedReference, scope, lifetime));
  if (lookup.value.status === "unknown") return { status: "unknown" } as const;
  if (lookup.value.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ReceiptLocation.parse(lookup.raw), saved = receipt.records[0];
  if (receipt.operationId !== operationId || receipt.orderId !== orderId || receipt.tenantId !== scope.principal.tenantId
    || receipt.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
  const params = { kind: "authority", id: saved.id };
  const record = await original(`/my/transport/exceptions/authority/${saved.id}`,
    port => port.record({ params, search: "" }, scope, lifetime));
  const { value } = AuthorityLocation.parse(record.raw);
  if (value.id !== saved.id || value.orderId !== orderId || value.tenantId !== receipt.tenantId
    || value.enterpriseId !== receipt.enterpriseId || value.operatorEnterpriseId !== receipt.enterpriseId
    || value.customerUserId !== scope.principal.subjectId || value.createdBy !== scope.principal.subjectId
    || value.revision < saved.revision || value.revision === saved.revision && value.state !== saved.state)
    throw new ClientError("unavailable");
  lifetime.assertCurrent();
  // 后来撤销仍可打开原记录查看；历史授予成功不代表当前仍能签收。
  return { status: "recorded", destinations: {
    authority: { routeId: receiptAuthorityResultRoutes.record, params },
    deliveries: { routeId: receiptAuthorityResultRoutes.workspace, params: { id: orderId, kind: "delivery" } },
    order: { routeId: orderRoute, params: { id: orderId } }
  } } as const;
}
