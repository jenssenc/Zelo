/** 货主预订专用合同与企业处理入口；本人收据和企业运输收据分开投影，宿主提供原Guard与事务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { TransportRevision } from "../transport-resources/contracts";
import { BookingAction, BookingPreview, BookingQuery, CustomerBooking, CustomerBookingReceipt, CustomerBookingReceiptLookup, CustomerBookingsPage,
  OfferBooking, RecordBookingExternal, RequestBooking, RespondBooking } from "./booking-contracts";
import { WaybillReceiptSchema, type WaybillPermission } from "./contracts";
import type { MultimodalWaybillsService } from "./service";

const id = z.object({ id: z.string().uuid() }).strict(), owned = id.extend({ enterpriseId: z.string().uuid() });
const version = z.object({ version: TransportRevision }).strict(), operation = z.object({ operationId: z.string().uuid() }).strict();
const read = { method: "GET", permission: "waybills:self", audience: "client", purpose: "business", startsNewBusiness: false } as const;
const write = { ...read, method: "POST", response: CustomerBookingReceipt } as const;
const manage = { method: "POST", permission: "waybills:manage", purpose: "business", startsNewBusiness: false, params: owned, response: WaybillReceiptSchema } as const;
type Endpoint<Response extends z.ZodTypeAny> = { readonly method: "GET" | "POST"; readonly path: string; readonly permission: WaybillPermission;
  readonly audience?: "client"; readonly purpose: "business" | "original_receipt"; readonly startsNewBusiness: boolean; readonly summary: string; readonly response: Response };
type ClientWrite<Body extends z.ZodTypeAny> = Endpoint<typeof CustomerBookingReceipt> & { body: Body };
type Manage<Body extends z.ZodTypeAny> = Endpoint<typeof WaybillReceiptSchema> & { body: Body; params: typeof owned };
export type BookingHttp = {
  customerBookingPreview: Endpoint<typeof BookingPreview> & { params: typeof id; query: typeof version };
  customerBookingsPage: Endpoint<typeof CustomerBookingsPage> & { query: typeof BookingQuery };
  customerBookingGet: Endpoint<typeof CustomerBooking> & { params: typeof id };
  customerBookingRequest: ClientWrite<typeof RequestBooking>;
  customerBookingRespond: ClientWrite<typeof RespondBooking> & { params: typeof id };
  customerBookingCancel: ClientWrite<typeof BookingAction> & { params: typeof id };
  customerBookingReceipt: Endpoint<typeof CustomerBookingReceiptLookup> & { params: typeof operation };
  bookingOffer: Manage<typeof OfferBooking>; bookingExternal: Manage<typeof RecordBookingExternal>;
  bookingCancel: Manage<typeof BookingAction>; bookingReject: Manage<typeof BookingAction>;
};
export const MULTIMODAL_BOOKINGS_HTTP: BookingHttp = {
  customerBookingPreview: { ...read, path: "my/transport/booking-schedules/:id", params: id, query: version, response: BookingPreview, summary: "读取所选公开班期的原版本和来源" },
  customerBookingsPage: { ...read, path: "my/transport/bookings", query: BookingQuery, response: CustomerBookingsPage, summary: "读取本人原班期申请" },
  customerBookingGet: { ...read, path: "my/transport/bookings/:id", params: id, response: CustomerBooking, summary: "读取本人申请、企业提议和外部核对结果" },
  customerBookingRequest: { ...write, startsNewBusiness: true, path: "my/transport/bookings", body: RequestBooking, summary: "提交班期申请，不推定已确认或已占容量" },
  customerBookingRespond: { ...write, startsNewBusiness: true, path: "my/transport/bookings/:id/respond", params: id, body: RespondBooking, summary: "明确接受或拒绝企业本版本容量提议" },
  customerBookingCancel: { ...write, path: "my/transport/bookings/:id/cancel", params: id, body: BookingAction, summary: "申请取消本人预订，外部未知保留占用" },
  customerBookingReceipt: { ...read, purpose: "original_receipt", path: "my/transport/booking-operations/:operationId", params: operation, response: CustomerBookingReceiptLookup, summary: "只核对本人原预订办理结果" },
  bookingOffer: { ...manage, startsNewBusiness: true, path: "enterprises/:enterpriseId/bookings/:id/offer", body: OfferBooking, summary: "提出真实可供份额，等待原客户接受" },
  bookingExternal: { ...manage, path: "enterprises/:enterpriseId/bookings/:id/external", body: RecordBookingExternal, summary: "沿同一外部原申请登记确认或未知结果" },
  bookingCancel: { ...manage, path: "enterprises/:enterpriseId/bookings/:id/cancel", body: BookingAction, summary: "请求取消外部原预订，不推定已释放" },
  bookingReject: { ...manage, path: "enterprises/:enterpriseId/bookings/:id/reject", body: BookingAction, summary: "拒绝尚未接受的原预订申请" }
};
function numbers(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit", "version"]) if (typeof value[key] === "string" && /^\d+$/.test(value[key] as string)) value[key] = Number(value[key]); return value;
}
export function createBookingsHttpHandlers(service: MultimodalWaybillsService) {
  const bookings = service.bookings;
  return {
    customerBookingPreview: (principal: CorePrincipal, params: unknown, query: unknown) => bookings.preview(principal, { id: id.parse(params).id, version: version.parse(numbers(query)).version }),
    customerBookingsPage: (principal: CorePrincipal, query: unknown) => bookings.page(principal, numbers(query)),
    customerBookingGet: (principal: CorePrincipal, params: unknown) => bookings.get(principal, id.parse(params).id),
    customerBookingRequest: async (principal: CorePrincipal, body: unknown) => CustomerBookingReceipt.parse(await bookings.request(principal, body)),
    customerBookingRespond: async (principal: CorePrincipal, params: unknown, body: unknown) => CustomerBookingReceipt.parse(await bookings.respond(principal, id.parse(params).id, body)),
    customerBookingCancel: async (principal: CorePrincipal, params: unknown, body: unknown) => CustomerBookingReceipt.parse(await bookings.cancel(principal, id.parse(params).id, body)),
    customerBookingReceipt: (principal: CorePrincipal, params: unknown) => bookings.receipt(principal, operation.parse(params).operationId),
    bookingOffer: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return bookings.offer(principal, value.enterpriseId, value.id, body); },
    bookingExternal: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return bookings.external(principal, value.enterpriseId, value.id, body); },
    bookingCancel: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return bookings.cancel(principal, value.id, body, value.enterpriseId); },
    bookingReject: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return bookings.cancel(principal, value.id, body, value.enterpriseId, true); }
  };
}
