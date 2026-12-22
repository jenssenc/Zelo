/** 四类运单、共享趟次和原始承运单证；计划、占用、实际发到与货物交接分别记录。 */
import { z } from "zod";
import { CargoLine, CargoMeasurement, PlanSegment } from "../transport-plans/contracts";
import { DemandAddress, DemandCargo } from "../orders/contracts";
import { ProjectMode } from "../orders/project-contracts";
import { TransportCapacity, TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { BookingSchema, type Booking } from "./booking-contracts";
import { ProjectExecutionReference, ProjectExecutionBasis } from "../transport-plans/project-execution-contracts";
import { ReverseExecutionReference } from "../transport-plans/reverse-execution-contracts";
import { RailwayService } from "./rail-requests/contracts";

const Id = z.string().uuid(), PlatformId = z.string().min(1).max(191), At = z.string().datetime(), title = z.string().trim().min(1).max(160);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, revision: TransportRevision, createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At };
const expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
export const ExecutionOccurrence = z.object({ occurredAt: At, source: z.enum(["direct_record", "external_evidence"]), originalReference: title,
  evidence: TransportEvidence }).strict();
export type ExecutionOccurrence = z.infer<typeof ExecutionOccurrence>;
export const WaybillAssignment = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("road"), vehicle: TransportReference, trailer: TransportReference.nullable(), drivers: z.array(z.object({ resource: TransportReference, policy: TransportReference }).strict()).min(1).max(4) }).strict(),
  z.object({ mode: z.literal("rail"), schedule: TransportReference, serviceType: z.enum(["dedicated", "express", "mixed"]), wagons: z.array(TransportReference).min(1).max(100) }).strict(),
  z.object({ mode: z.literal("water"), schedule: TransportReference, vessel: TransportReference, voyage: title }).strict(),
  z.object({ mode: z.literal("air"), schedule: TransportReference, quota: TransportReference, airline: title, flight: title }).strict()
]);
export type WaybillAssignment = z.infer<typeof WaybillAssignment>;
export const TripSchema = z.object({ ...stamp, state: z.enum(["draft", "scheduled", "departed", "arrived", "completed", "cancelled"]), number: title,
  assignment: WaybillAssignment, from: TransportReference, to: TransportReference, loadFrom: At, departureAt: At, arrivalAt: At, releaseUntil: At,
  actualDepartureAt: At.nullable(), actualArrivalAt: At.nullable(), actualCarrierPartyId: Id.nullable(), carrierAuthorization: TransportEvidence,
  sourceEvidence: TransportEvidence, observedAt: At, occurrences: z.array(ExecutionOccurrence.extend({ action: z.enum(["depart", "arrive"]), recordedAt: At }).strict()).max(1000),
  externalConnection: z.literal("not_connected") }).strict();
export type Trip = z.infer<typeof TripSchema>;
export const SaveTrip = TripSchema.pick({ number: true, assignment: true, from: true, to: true, loadFrom: true, departureAt: true, arrivalAt: true, releaseUntil: true,
  actualCarrierPartyId: true, carrierAuthorization: true, sourceEvidence: true, observedAt: true }).extend({ operationId: Id, id: Id.optional(), expectedRevision: expected }).strict();
export const WaybillCargoLine = CargoLine.extend({ title, packaging: title, weightTonnes: TransportQuantity.nullable(), volumeM3: TransportQuantity.nullable(),
  pieces: z.number().int().min(0).max(1000000000).nullable(), containerIds: z.array(Id).max(100), containerType: z.string().trim().max(80).nullable() }).strict();
export type WaybillCargoLine = z.infer<typeof WaybillCargoLine>;
const DirectWaybillLoad = z.object({ operationId: Id, tripRevision: TransportRevision,
  handovers: z.array(z.object({ id: Id, revision: TransportRevision }).strict()).min(1).max(100),
  wholeBoxes: z.array(z.object({ container: TransportReference, carrier: TransportReference, grossKg: TransportQuantity,
    volumeM3: TransportQuantity.nullable() }).strict()).min(1).max(100).optional() }).strict();
const WaybillFields = z.object({ ...stamp, operatorEnterpriseId: Id, orderId: Id, orderNumber: title, planId: Id, segmentId: Id, flowId: Id,
  number: title, mode: TransportMode, state: z.enum(["draft", "planned", "loaded", "departed", "arrived", "handover", "completed", "cancelled", "deleted"]),
  tripId: Id.nullable(), cargo: z.array(WaybillCargoLine).min(1).max(100), sender: DemandAddress, receiver: DemandAddress,
  airChargeableWeightKg: TransportQuantity.nullable(), chargeableWeightEvidence: TransportEvidence.nullable(),
  cargoReservationIds: z.array(Id).max(100), custodyPositionIds: z.array(Id).max(100), assignedAt: At.nullable(), acceptedBy: PlatformId.nullable(), acceptedAt: At.nullable(),
  loadedAt: At.nullable(), departedAt: At.nullable(), arrivedAt: At.nullable(),
  loadingMeasurements: z.array(z.object({ lineId: Id, measurement: CargoMeasurement }).strict()).max(100),
  occurrences: z.array(z.object({ action: z.enum(["load", "unload", "depart", "arrive"]), occurredAt: At, recordedAt: At,
    source: z.enum(["direct_record", "external_evidence"]), originalReference: title, evidence: TransportEvidence }).strict()).max(1000),
  railwayService: RailwayService.optional(), railwayBookingId: Id.optional(), directLoad: DirectWaybillLoad.optional(),
  boxCapacityTargets: z.array(TransportReference).min(1).max(700).optional(),
  evidence: TransportEvidence, externalConnection: z.literal("not_connected") }).strict();
const projectDirect = ProjectExecutionReference.extend({ basis: ProjectExecutionBasis.options[0] }).strict(),
  projectCommission = ProjectExecutionReference.extend({ basis: ProjectExecutionBasis.options[1] }).strict();
export const CommissionWaybillSchema = WaybillFields.extend({ commissionId: Id, commissionVersion: TransportRevision, projectExecution: projectCommission.optional(), reverseExecution: z.never().optional() }).strict();
export const DirectContractWaybillSchema = WaybillFields.extend({ commissionId: z.null(), commissionVersion: z.null(), projectExecution: projectDirect, reverseExecution: z.never().optional() }).strict();
export const ReverseWaybillSchema = WaybillFields.extend({ commissionId: Id.nullable(), commissionVersion: TransportRevision.nullable(), projectExecution: z.never().optional(), reverseExecution: ReverseExecutionReference }).strict();
export const WaybillSchema = z.union([CommissionWaybillSchema, DirectContractWaybillSchema, ReverseWaybillSchema]);
export type Waybill = z.infer<typeof WaybillSchema>;
const SaveWaybillFields = WaybillFields.pick({ orderId: true, flowId: true, number: true, cargo: true, sender: true, receiver: true, railwayService: true,
  airChargeableWeightKg: true, chargeableWeightEvidence: true, evidence: true }).extend({ operationId: Id, id: Id.optional(), expectedRevision: expected }).strict();
export const SaveWaybill = z.union([SaveWaybillFields.extend({ commissionId: Id, projectExecution: projectCommission.optional(), reverseExecution: z.never().optional() }).strict(),
  SaveWaybillFields.extend({ commissionId: z.null(), projectExecution: projectDirect, reverseExecution: z.never().optional() }).strict(),
  SaveWaybillFields.extend({ commissionId: Id.nullable(), projectExecution: z.never().optional(), reverseExecution: ReverseExecutionReference }).strict()]);
export const CapacityUse = z.object({ target: TransportReference, unit: TransportCapacity.shape.unit, quantity: TransportQuantity }).strict();
export type CapacityUse = z.infer<typeof CapacityUse>;
export const BoxPlacement = z.object({ containerId: Id, carrier: TransportReference }).strict();
export type BoxPlacement = z.infer<typeof BoxPlacement>;
const BoxCapacityShare = z.object({ container: TransportReference, carrier: TransportReference, quantity: TransportQuantity,
  waybillIds: z.array(Id).min(1) }).strict();
export type BoxCapacityShare = z.infer<typeof BoxCapacityShare>;
export const CapacityReservationSchema = z.object({ ...stamp, state: z.enum(["reserved", "occupied", "released"]), tripId: Id.nullable(), waybillId: Id.nullable(), bookingId: Id.nullable(), railwayAllocationOperationId: Id.optional(),
  target: TransportReference, unit: z.enum(["exclusive", ...TransportCapacity.shape.unit.options]), quantity: TransportQuantity,
  from: At, until: At, releasedAt: At.nullable(), evidence: TransportEvidence, boxShares: z.array(BoxCapacityShare).min(1).optional() }).strict();
export type CapacityReservation = z.infer<typeof CapacityReservationSchema>;
export const AssignWaybill = z.object({ operationId: Id, expectedRevision: TransportRevision, tripId: Id, expectedTripRevision: TransportRevision,
  allocations: z.array(z.object({ positionId: Id, expectedRevision: TransportRevision, lineId: Id, quantity: TransportQuantity }).strict()).min(1).max(100),
  capacities: z.array(CapacityUse).min(1).max(700), boxPlacements: z.array(BoxPlacement).min(1).max(10000).optional(), bookingId: Id.nullable().default(null), railwayAllocationOperationId: Id.optional(), evidence: TransportEvidence }).strict();
export const DirectLoadTargetQuery = AssignWaybill.pick({ expectedRevision: true, tripId: true, expectedTripRevision: true,
  capacities: true, bookingId: true, railwayAllocationOperationId: true, boxPlacements: true }).extend({ waybillId: Id }).strict();
export type DirectLoadTargetQuery = z.infer<typeof DirectLoadTargetQuery>;
export const WaybillAction = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const LoadWaybill = WaybillAction.extend({ occurrence: ExecutionOccurrence, measurements: z.array(z.object({ lineId: Id, measurement: CargoMeasurement }).strict()).min(1).max(100) }).strict();
export const TripOccurrence = WaybillAction.extend({ occurrence: ExecutionOccurrence }).strict();
export const CarrierDocumentSchema = z.object({ ...stamp, operatorEnterpriseId: Id, state: z.literal("recorded"), mode: TransportMode,
  documentType: z.enum(["road_original", "rail_original", "water_original", "air_master", "air_house", "related"]), issuer: title, number: title,
  issuedAt: At, evidence: TransportEvidence, externalConnection: z.literal("not_connected"),
  allocations: z.array(z.object({ waybillId: Id, cargo: z.array(CargoLine).min(1).max(100) }).strict()).min(1).max(100),
  parentDocumentId: Id.nullable() }).strict();
export type CarrierDocument = z.infer<typeof CarrierDocumentSchema>;
export const RegisterCarrierDocument = CarrierDocumentSchema.omit({ id: true, tenantId: true, enterpriseId: true, operatorEnterpriseId: true, revision: true, createdBy: true, createdAt: true,
  updatedBy: true, updatedAt: true, state: true, externalConnection: true }).extend({ operationId: Id }).strict();
export const WaybillRecordKind = z.enum(["trip", "waybill", "capacity", "document", "booking"]);
export type WaybillRecordKind = z.infer<typeof WaybillRecordKind>;
/** 当前到达运单的去向提示，不属于持久化运单，不表示已经转移保管或签收。 */
export const ArrivalRoute = z.enum(["transfer", "destination", "reverse", "review"]);
export const WaybillRecordSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("trip"), value: TripSchema }).strict(),
  z.object({ kind: z.literal("waybill"), value: WaybillSchema, arrivalRoute: ArrivalRoute.optional() }).strict(), z.object({ kind: z.literal("capacity"), value: CapacityReservationSchema }).strict(),
  z.object({ kind: z.literal("document"), value: CarrierDocumentSchema }).strict(), z.object({ kind: z.literal("booking"), value: BookingSchema }).strict()]);
export type WaybillRecord = z.infer<typeof WaybillRecordSchema>;
export interface WaybillRecordMap { trip: Trip; waybill: Waybill; capacity: CapacityReservation; document: CarrierDocument; booking: Booking }
export type WaybillRecordOf<Kind extends WaybillRecordKind> = WaybillRecordMap[Kind];
export const WaybillsQuery = z.object({ kind: WaybillRecordKind, orderId: Id.optional(), tripId: Id.optional(), commissionId: Id.optional(), mode: TransportMode.optional(),
  summary: z.literal("dispatch").optional(),
  bookingType: z.enum(["schedule", "railway_bulk"]).optional(),
  state: z.string().regex(/^[a-z_]+$/).max(32).optional(), search: z.string().trim().max(160).optional(), from: At.optional(), until: At.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type WaybillsQuery = z.infer<typeof WaybillsQuery>;
/** 仅供调度列表，不能作为办理依据或回填原运单。 */
export const DispatchSummary = z.object({ waybillId: Id, revision: TransportRevision, segmentId: Id, segmentTitle: PlanSegment.shape.title,
  contractMode: ProjectMode.optional(), operatorName: title.optional(), arrivalRoute: ArrivalRoute.optional() }).strict();
export const WaybillsPage = z.object({ rows: z.array(WaybillRecordSchema), total: z.number().int().min(0),
  dispatch: z.array(DispatchSummary).max(100).optional() }).strict();
export const WaybillTaskSchema = z.object({ tenantId: PlatformId, enterpriseId: Id, ownerEnterpriseId: Id, orderId: Id, orderNumber: title,
  orderRevision: TransportRevision.optional(), planVersion: TransportRevision.optional(),
  commissionId: Id, commissionRevision: TransportRevision, commissionVersion: TransportRevision, planId: Id, segment: PlanSegment,
  flows: z.array(z.object({ id: Id, title, cargo: z.array(CargoLine), projectExecution: ProjectExecutionReference.optional() }).strict()),
  cargo: z.array(DemandCargo.pick({ lineId: true, title: true, category: true, quantity: true, unit: true, dangerousGoods: true, coldChain: true, oversize: true, specialRequirements: true })),
  evidenceRequirements: TransportEvidence, responsibility: TransportEvidence }).strict();
export const DirectContractTaskQuery = z.object({ planId: Id, segmentId: Id }).strict();
export const DirectContractTaskSchema = WaybillTaskSchema.omit({ commissionId: true, commissionRevision: true, commissionVersion: true }).extend({
  commissionId: z.null(), commissionRevision: z.null(), commissionVersion: z.null(),
  flows: z.array(z.object({ id: Id, title, cargo: z.array(CargoLine), projectExecution: projectDirect }).strict()).min(1)
}).strict();
export const ReverseWaybillTaskQuery = z.object({ segmentId: Id, commissionId: Id.optional() }).strict();
export const ReverseWaybillTaskSchema = DirectContractTaskSchema.omit({ flows: true }).extend({ commissionId: Id.nullable(), commissionRevision: TransportRevision.nullable(), commissionVersion: TransportRevision.nullable(), direction: z.literal("reverse"), pickupId: Id,
  flows: z.array(z.object({ id: Id, title, cargo: z.array(CargoLine), reverseExecution: ReverseExecutionReference }).strict()).min(1),
  receiver: z.object({ node: TransportReference, name: title, authorityEvidence: TransportEvidence }).strict() }).strict();
export const WaybillExecutionTaskSchema = z.union([WaybillTaskSchema, DirectContractTaskSchema, ReverseWaybillTaskSchema]);
export const WaybillTasksQuery = z.object({ side: z.enum(["owner", "supplier"]), offset: WaybillsQuery.shape.offset, limit: WaybillsQuery.shape.limit }).strict();
export const WaybillTasksPage = z.object({ rows: z.array(WaybillTaskSchema), total: z.number().int().min(0) }).strict();
export const WaybillCargoOptions = z.object({ waybillId: Id, revision: TransportRevision, rows: z.array(z.object({ positionId: Id, revision: TransportRevision,
  batchId: Id, lineId: Id, title, unit: CargoLine.shape.unit, available: TransportQuantity, node: TransportReference }).strict()),
  boxes: z.array(z.object({ container: TransportReference, label: z.string().min(1).max(180), teu: TransportQuantity }).strict()).max(10000).optional() }).strict();
export const WaybillDocumentsProjection = z.object({ waybillId: Id, rows: z.array(CarrierDocumentSchema) }).strict();
export const TripCapacityOptions = z.object({ tripId: Id, revision: TransportRevision, rows: z.array(z.object({ target: TransportReference, title,
  dimensions: z.array(z.object({ unit: TransportCapacity.shape.unit, confirmed: TransportQuantity.nullable(), occupied: TransportQuantity }).strict()) }).strict()) }).strict();
export const WaybillReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, requesterUserId: PlatformId.nullable(),
  action: z.enum(["save_trip", "schedule_trip", "cancel_trip", "finish_trip", "save_waybill", "assign_waybill", "load_waybill", "unload_waybill", "depart_trip", "arrive_trip", "cancel_waybill", "delete_draft", "register_document",
    "create_rail_request", "record_rail_arrival", "record_rail_plan", "submit_rail_request", "observe_rail_request", "record_rail_allocation", "record_rail_loading", "request_rail_cancellation", "release_rail_request",
    "request_booking", "offer_booking", "respond_booking", "record_booking_external", "cancel_booking", "reject_booking"]),
  records: z.array(z.object({ kind: WaybillRecordKind, id: Id, revision: TransportRevision, state: z.string().min(1).max(32) }).strict()).min(1).max(2000) }).strict();
export type WaybillReceipt = z.infer<typeof WaybillReceiptSchema>;
export const WaybillReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: WaybillReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const WAYBILL_PERMISSIONS = ["waybills:read", "waybills:manage", "waybills:execute", "waybills:self"] as const;
export type WaybillPermission = typeof WAYBILL_PERMISSIONS[number];
