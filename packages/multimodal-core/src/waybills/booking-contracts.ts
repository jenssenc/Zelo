/** 班期预订保留客户原申请、明确提议、客户接受与外部确认；外部未知保持原占用，不能另换申请号重做。 */
import { z } from "zod";
import { RailwayRequest, CustomerRailwayRequest } from "./rail-requests/contracts";
import { compare, decimal, fixed, subtract } from "../billing/decimal";
import { ProjectCargo, ProjectShareReference } from "../orders/project-contracts";
import { TransportCapacity, TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision, TransportSource } from "../transport-resources/contracts";

const Id = z.string().uuid(), PlatformId = z.string().min(1).max(191), At = z.string().datetime(), title = z.string().trim().min(1).max(160);
export const BookingFailureReference = z.object({ operationId: Id, bookingId: Id, bookingRevision: TransportRevision }).strict();
export const BookingCapacity = z.object({ unit: TransportCapacity.shape.unit, quantity: TransportQuantity }).strict();
export const BookingScheduleSnapshot = z.object({ reference: TransportReference, title, code: title, mode: TransportMode,
  from: TransportReference, to: TransportReference, departureAt: At, arrivalAt: At, cutoffAt: At.nullable() }).strict();
export const BookingContractReference = z.object({ orderId: Id, orderRevision: TransportRevision }).strict();
export const BookingContractSnapshot = BookingContractReference.extend({ ...ProjectShareReference.shape, projectRevision: TransportRevision,
  orderNumber: title, projectNumber: title, scopeTitle: title, segmentId: Id, mode: z.enum(["rail", "water", "air"]),
  quoteId: Id, quoteVersion: TransportRevision, from: TransportReference, to: TransportReference, fromAt: At, untilAt: At,
  cargo: z.array(ProjectCargo).min(1).max(100) }).strict();
export type BookingContractSnapshot = z.infer<typeof BookingContractSnapshot>;
export const BookingContractSource = BookingContractSnapshot.extend({ requestOperationId: Id }).strict();
export const BookingPreviewQuery = z.object({ version: TransportRevision, orderId: Id.optional(), orderRevision: TransportRevision.optional(),
  offset: z.number().int().min(0).max(1000000).default(0) }).strict().refine(value => Boolean(value.orderId) === Boolean(value.orderRevision), "合同及版本须同时选择");
export const BookingOffer = z.object({ version: TransportRevision, schedule: BookingScheduleSnapshot, capacities: z.array(BookingCapacity).min(1).max(7),
  terms: TransportEvidence, validUntil: At, offeredAt: At, offeredBy: PlatformId, evidence: TransportEvidence }).strict();
export const BookingExternalObservation = z.object({ status: z.enum(["pending", "unknown", "confirmed", "rejected", "cancelled", "cancel_rejected"]),
  provider: title, reference: title, occurredAt: At, recordedAt: At, evidence: TransportEvidence }).strict();
export const BookingSchema = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, requesterUserId: PlatformId, revision: TransportRevision,
  createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At,
  state: z.enum(["submitted", "offered", "accepted", "pending_external", "unknown", "confirmed", "rejected", "cancel_requested", "cancelled", "allocated"]),
  requestedSchedule: BookingScheduleSnapshot.nullable(), railwayRequest: RailwayRequest.optional(), contractSource: BookingContractSource.optional(), failureOperation: BookingFailureReference.optional(), requested: z.array(BookingCapacity).min(1).max(7), cargoDescription: TransportEvidence, customerRequirements: TransportEvidence,
  contactName: title, contactPhone: z.string().trim().min(5).max(40), offer: BookingOffer.nullable(), acceptedOfferVersion: TransportRevision.nullable(),
  customerDecision: z.object({ decision: z.enum(["accept", "decline"]), decidedAt: At, evidence: TransportEvidence }).strict().nullable(),
  capacityReservationIds: z.array(Id).max(10000), observations: z.array(BookingExternalObservation).max(1000), cancellationEvidence: TransportEvidence.nullable(),
  linkedWaybillId: Id.nullable(), evidence: TransportEvidence, externalConnection: z.literal("not_connected") }).strict();
export type Booking = z.infer<typeof BookingSchema>;
export const RequestBooking = BookingSchema.pick({ requested: true, cargoDescription: true, customerRequirements: true, contactName: true, contactPhone: true, evidence: true })
  .extend({ operationId: Id, schedule: TransportReference, contract: BookingContractReference.optional() }).strict();
export const OfferBooking = z.object({ operationId: Id, expectedRevision: TransportRevision, schedule: TransportReference,
  capacities: z.array(BookingCapacity).min(1).max(7), terms: TransportEvidence, validUntil: At, evidence: TransportEvidence }).strict();
export const RespondBooking = z.object({ operationId: Id, expectedRevision: TransportRevision, offerVersion: TransportRevision,
  decision: z.enum(["accept", "decline"]), evidence: TransportEvidence }).strict();
export const RecordBookingExternal = BookingExternalObservation.omit({ recordedAt: true }).extend({ operationId: Id, expectedRevision: TransportRevision }).strict();
export const BookingAction = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const OriginalBookingFailure = BookingFailureReference.extend({ tenantId: PlatformId, enterpriseId: Id, requesterUserId: PlatformId,
  contractSource: BookingContractSource, reason: z.enum(["carrier_rejected", "external_rejected"]), occurredAt: At,
  evidence: TransportEvidence, external: BookingExternalObservation.nullable() }).strict();
export type OriginalBookingFailure = z.infer<typeof OriginalBookingFailure>;
export const BookingQuery = z.object({ state: BookingSchema.shape.state.optional(), orderId: Id.optional(), bookingType: z.enum(["schedule", "railway_bulk"]).optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type BookingQuery = z.infer<typeof BookingQuery>;
export const CustomerBooking = BookingSchema.omit({ createdBy: true, updatedBy: true, capacityReservationIds: true, failureOperation: true, offer: true, railwayRequest: true }).extend({
  railwayRequest: CustomerRailwayRequest.optional(),
  offer: BookingOffer.omit({ offeredBy: true }).nullable(), unfulfilled: z.array(BookingCapacity).max(7) }).strict();
export function bookingGaps(value: Pick<Booking, "requested" | "offer">) {
  return value.offer ? value.requested.flatMap(requested => {
    const offered = value.offer!.capacities.find(candidate => candidate.unit === requested.unit)?.quantity ?? "0";
    return compare(decimal(requested.quantity), decimal(offered)) > 0 ? [{ unit: requested.unit, quantity: fixed(subtract(decimal(requested.quantity), decimal(offered)), 6, "down").replace(/\.?0+$/, "") }] : [];
  }) : [];
}
export const CustomerBookingsPage = z.object({ rows: z.array(CustomerBooking), total: z.number().int().min(0) }).strict();
export const BookingPreview = z.object({ schedule: BookingScheduleSnapshot, enterpriseId: Id, enterpriseName: title,
  contract: BookingContractSnapshot.nullable().optional(), contractChoices: z.object({ rows: z.array(BookingContractSnapshot).max(20),
    offset: z.number().int().min(0), total: z.number().int().min(0), reasons: z.array(z.string()) }).strict().optional(),
  capacities: z.array(TransportCapacity).max(7), source: TransportSource.pick({ provider: true, observedAt: true, confirmation: true }), externalConnection: z.literal("not_connected") }).strict();
export const CustomerBookingReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, requesterUserId: PlatformId,
  action: z.enum(["request_booking", "respond_booking", "cancel_booking"]), records: z.array(z.object({ kind: z.literal("booking"), id: Id,
    revision: TransportRevision, state: BookingSchema.shape.state }).strict()).length(1) }).strict();
export const CustomerBookingReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: CustomerBookingReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
