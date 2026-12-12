/** 班期申请结果沿原收据定位本人原申请；不重新预览旧班期、不重发申请、不推定已订妥。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createBookingsClientPort } from "@rental-os/multimodal-core/client-bookings";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type BookingResultClientFactory = typeof createBookingsClientPort;
export const bookingResultAction = "request-booking";
export const bookingResultRoutes = { request: "transport-booking-request", booking: "transport-booking" } as const;
const Id = z.string().uuid(), Revision = z.number().int().positive();
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 完整响应先经原客户端解码；这里只提取同源定位，避免在浏览器复制预订业务合同。
const ReceiptLocation = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(),
  enterpriseId: Id, requesterUserId: z.string(), action: z.literal("request_booking"),
  records: z.array(z.object({ kind: z.literal("booking"), id: Id, revision: z.literal(1), state: z.literal("submitted") })).length(1) }) });
const BookingLocation = z.object({ id: Id, tenantId: z.string(), enterpriseId: Id, requesterUserId: z.string(),
  revision: Revision, state: z.string(), requestedSchedule: z.object({ reference: z.object({ id: Id, version: Revision }) }).nullable(),
  contractSource: z.object({ orderId: Id, orderRevision: Revision, requestOperationId: Id }).optional(),
  railwayRequest: z.unknown().optional() });

export async function readRequestedBookingResult(http: OrdersClientRequest, factory: BookingResultClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal"
    || local(reference.routeId) !== bookingResultRoutes.request || reference.actionId !== bookingResultAction
    || reference.targetId !== "new-booking") throw new ClientError("denied");
  const scheduleId = Id.parse(request.params.id), scheduleVersion = Revision.parse(Number(request.params.version)),
    operationId = Id.parse(reference.operationKey);
  const contract = request.params.orderId ? { id: Id.parse(request.params.orderId), revision: Revision.parse(Number(request.params.orderRevision)) } : undefined;
  if (!contract && request.params.orderRevision != null) throw new ClientError("unavailable");
  let rawReceipt: unknown, receiptCalls = 0;
  const result = await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== `/my/transport/booking-operations/${operationId}` || input.method !== "get" || ++receiptCalls !== 1)
      throw new ClientError("denied");
    rawReceipt = await http.request(path, input, life); lifetime.assertCurrent(); return rawReceipt;
  } }).readReceipt({ ...reference, routeId: bookingResultRoutes.request }, scope, lifetime);
  lifetime.assertCurrent();
  if (receiptCalls !== 1) throw new ClientError("unavailable");
  if (result.status === "unknown") return { status: "unknown" } as const;
  if (result.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ReceiptLocation.parse(rawReceipt), saved = receipt.records[0];
  if (receipt.operationId !== operationId || receipt.tenantId !== scope.principal.tenantId || receipt.requesterUserId !== scope.principal.subjectId)
    throw new ClientError("unavailable");
  let rawBooking: unknown, bookingCalls = 0;
  await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== `/my/transport/bookings/${saved.id}` || input.method !== "get" || ++bookingCalls !== 1)
      throw new ClientError("denied");
    rawBooking = await http.request(path, input, life); lifetime.assertCurrent(); return rawBooking;
  } }).booking({ params: { id: saved.id }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const booking = BookingLocation.parse(rawBooking);
  if (bookingCalls !== 1 || booking.id !== saved.id || booking.tenantId !== receipt.tenantId
    || booking.requesterUserId !== receipt.requesterUserId || booking.enterpriseId !== receipt.enterpriseId
    || booking.revision < saved.revision || booking.revision === saved.revision && booking.state !== saved.state
    || booking.railwayRequest != null || booking.requestedSchedule?.reference.id !== scheduleId
    || booking.requestedSchedule.reference.version !== scheduleVersion
    || (contract ? booking.contractSource?.orderId !== contract.id || booking.contractSource.orderRevision !== contract.revision
      || booking.contractSource.requestOperationId !== operationId : booking.contractSource != null)) throw new ClientError("unavailable");
  // 原申请快照不随班期改版消失；后来变更或取消仍只打开当前获权的原申请。
  return { status: "recorded", destination: { routeId: bookingResultRoutes.booking, params: { id: booking.id } } } as const;
}
