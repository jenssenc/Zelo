/** 原订舱保存大宗请车及分批批复；实际运单引用本申请，不复制到场量、库存或外部结果账。 */
import { z } from "zod";
import { Id, PlatformId } from "../../enterprise-contracts";
import { CargoQuantityUnit } from "../../orders/contracts";
import { CargoLine } from "../../transport-plans/contracts";
import { ProjectExecutionReference } from "../../transport-plans/project-execution-contracts";
import { ReverseExecutionReference } from "../../transport-plans/reverse-execution-contracts";
import { TransportCapacity, TransportEvidence, TransportQuantity, TransportReference, TransportRevision } from "../../transport-resources/contracts";

const At = z.string().datetime(), title = z.string().trim().min(1).max(160), count = z.number().int().min(1).max(10000);
export const RailwayService = z.enum(["container_train", "bulk_request"]);
export type RailwayService = z.infer<typeof RailwayService>;
export const RailwayRequestAction = z.enum(["create_rail_request", "record_rail_arrival", "record_rail_plan", "submit_rail_request", "observe_rail_request",
  "record_rail_allocation", "record_rail_loading", "request_rail_cancellation", "release_rail_request"]);
export type RailwayRequestAction = z.infer<typeof RailwayRequestAction>;
const proof = { operationId: Id, userId: PlatformId, recordedAt: At, evidence: TransportEvidence };
export const RailwayExecution = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("commission"), orderId: Id, orderRevision: TransportRevision, commissionId: Id,
    commissionVersion: TransportRevision, planId: Id, planVersion: TransportRevision, flowId: Id }).strict(),
  z.object({ kind: z.literal("project"), orderRevision: TransportRevision, reference: ProjectExecutionReference }).strict(),
  z.object({ kind: z.literal("reverse"), orderRevision: TransportRevision, reference: ReverseExecutionReference }).strict()
]);
export type RailwayExecution = z.infer<typeof RailwayExecution>;
const arrivalLines = z.array(z.object({ positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity }).strict()).min(1).max(100);
export const CreateRailRequest = z.object({ operationId: Id, expectedRevision: z.literal(0), execution: RailwayExecution,
  number: title, occurredAt: At, lines: arrivalLines, contactName: title,
  contactPhone: z.string().trim().min(5).max(40), evidence: TransportEvidence }).strict();
export const RailwayRequestSource = z.object({ tenantId: PlatformId, enterpriseId: Id, operatorEnterpriseId: Id,
  orderId: Id, orderRevision: TransportRevision, orderNumber: title, planId: Id, planVersion: TransportRevision, planRevision: TransportRevision,
  commissionRevision: TransportRevision.optional(),
  segmentId: Id, flowId: Id, from: TransportReference, to: TransportReference,
  departureFrom: At, departureUntil: At, arrivalUntil: At, cargo: z.array(CargoLine.extend({ title }).strict()).min(1).max(100) }).strict();
export const RailwayGoodsLine = z.object({ positionId: Id, positionRevision: TransportRevision, batchId: Id, lineId: Id,
  unit: CargoQuantityUnit, quantity: TransportQuantity }).strict();
export const RailwayGoodsArrival = z.object({ ...proof, occurredAt: At, node: TransportReference,
  lines: z.array(RailwayGoodsLine).min(1).max(100) }).strict();
export const RailwayInternalPlan = z.object({ ...proof, plannedAt: At, number: title, wagonType: title, requestedWagons: count,
  loadingTrack: title, loadingLocation: title, loadingFrom: At, loadingUntil: At }).strict();
export const RailwaySubmission = z.object({ ...proof, provider: title, reference: title, submittedAt: At }).strict();
export const RailwayResponseStatus = z.enum(["pending", "unknown", "approved", "rejected", "cancel_requested", "cancelled"]);
export const RailwayObservation = z.object({ ...proof, provider: title, reference: title, occurredAt: At, status: RailwayResponseStatus }).strict();
const capacities = z.array(z.object({ unit: TransportCapacity.shape.unit, quantity: TransportQuantity }).strict()).min(1).max(7);
export const RailwayAllocation = z.object({ ...proof, allocationReference: title, confirmedAt: At, wagonType: title, confirmedWagons: count,
  loadingTrack: title, loadingLocation: title, schedule: TransportReference, capacities,
  capacityReservationIds: z.array(Id).min(1).max(700) }).strict();
export const RailwayAssignment = z.object({ operationId: Id, waybillId: Id, waybillRevision: TransportRevision, tripId: Id, tripRevision: TransportRevision,
  allocationOperationId: Id, wagons: z.array(TransportReference).min(1).max(100), cargo: z.array(CargoLine).min(1).max(100),
  cargoReservationIds: z.array(Id).min(1).max(100), recordedAt: At, state: z.enum(["allocated", "restored"]),
  restoredOperationId: Id.nullable(), restoredAt: At.nullable() }).strict();
export const RailwayLoading = z.object({ ...proof, occurredAt: At, reportedWagons: count, allocatedWagons: count,
  allocationOperationId: Id, waybillId: Id, correctsOperationId: Id.nullable(),
  assessment: z.enum(["matches_original_allocation", "needs_review"]),
  load: z.object({ operationId: Id, occurredAt: At, waybillRevision: TransportRevision, tripId: Id, tripRevision: TransportRevision,
    wagons: z.array(TransportReference).min(1).max(100) }).strict(),
  document: z.object({ id: Id, revision: TransportRevision, number: title, issuer: title, issuedAt: At }).strict() }).strict();
export const RailwayRequest = z.object({ number: title, origin: CreateRailRequest, source: RailwayRequestSource,
  goods: RailwayGoodsArrival, internalPlan: RailwayInternalPlan.nullable(),
  submission: RailwaySubmission.nullable(), observations: z.array(RailwayObservation).max(1000),
  allocations: z.array(RailwayAllocation).max(100), assignments: z.array(RailwayAssignment).max(1000), loadings: z.array(RailwayLoading).max(1000),
  reservationIds: z.array(Id).max(10000),
  history: z.array(z.object({ operationId: Id, action: z.enum([...RailwayRequestAction.options, "assign_waybill", "unload_waybill", "cancel_waybill"]),
    userId: PlatformId, recordedAt: At, bookingRevision: TransportRevision }).strict()).min(1).max(2000) }).strict();
export type RailwayRequest = z.infer<typeof RailwayRequest>;
export type RailwayObservation = z.infer<typeof RailwayObservation>;
export type RailwayAllocation = z.infer<typeof RailwayAllocation>;
export type RailwayLoading = z.infer<typeof RailwayLoading>;
export type RailwayAssignment = z.infer<typeof RailwayAssignment>;
const command = { operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence };
export const RecordRailArrival = z.object({ ...command, occurredAt: At,
  lines: arrivalLines }).strict();
export const RecordRailPlan = z.object({ ...command, plannedAt: At, number: title, wagonType: title, requestedWagons: count,
  loadingTrack: title, loadingLocation: title, loadingFrom: At, loadingUntil: At }).strict();
export const SubmitRailRequest = z.object({ ...command, provider: z.literal("95306"), reference: title, submittedAt: At }).strict();
export const ObserveRailRequest = z.object({ ...command, provider: title, reference: title, occurredAt: At,
  status: RailwayResponseStatus.exclude(["cancel_requested"]) }).strict();
export const RecordRailAllocation = z.object({ ...command, provider: title, reference: title, allocationReference: title,
  confirmedAt: At, wagonType: title, confirmedWagons: count, loadingTrack: title, loadingLocation: title,
  schedule: TransportReference, capacities }).strict();
export const RecordRailLoading = z.object({ ...command, waybillId: Id, expectedWaybillRevision: TransportRevision,
  occurredAt: At, reportedWagons: count, documentId: Id, correctsOperationId: Id.nullable().default(null) }).strict();
export const RequestRailCancellation = z.object({ ...command, occurredAt: At }).strict();
export const ReleaseRailRequest = z.object(command).strict();
export const RailwayRequestPhase = z.enum(["not_started", "goods_arrived", "internal_plan", "submitted_95306", "awaiting_allocation",
  "allocation_confirmed", "partially_allocated", "allocated", "partially_loaded", "loading_needs_review", "loading_documented",
  "unknown", "cancel_requested", "cancelled", "rejected"]);
export const railwayPhaseLabels: Record<z.infer<typeof RailwayRequestPhase>, string> = { not_started: "尚未建立", goods_arrived: "实货已到场", internal_plan: "内部计划已记录",
  submitted_95306: "95306已提报待批", awaiting_allocation: "待明确配车", allocation_confirmed: "已取得配车批复", partially_allocated: "部分已分派，余量保留",
  allocated: "已分派实际运单", partially_loaded: "部分实装已核对", loading_needs_review: "实装差异待核", loading_documented: "实装与货票已核对",
  unknown: "原结果未知", cancel_requested: "取消待核", cancelled: "原外部已取消", rejected: "原外部已拒绝" };
export const RailwayRequestView = z.object({ bookingId: Id, revision: TransportRevision, number: title, orderId: Id,
  bookingState: z.string().regex(/^[a-z_]+$/).max(32),
  phase: RailwayRequestPhase, request: RailwayRequest.nullable(),
   goodsOptions: z.array(z.object({ positionId: Id, revision: TransportRevision, batchId: Id, lineId: Id, title, unit: CargoQuantityUnit,
    quantity: TransportQuantity, available: TransportQuantity }).strict()).max(100), reasons: z.array(z.string().min(1).max(1000)).max(30) }).strict();
export const RailwayPreparationView = z.object({ source: RailwayRequestSource, goodsOptions: RailwayRequestView.shape.goodsOptions,
  reasons: RailwayRequestView.shape.reasons }).strict();
export const RailwayRequestsPage = z.object({ rows: z.array(RailwayRequestView.omit({ request: true, goodsOptions: true })).max(100),
  total: z.number().int().min(0) }).strict();
export const CustomerRailwayRequest = RailwayRequestView.omit({ request: true, goodsOptions: true }).extend({
  goodsOccurredAt: At.nullable(), internalPlanNumber: title.nullable(), submissionReference: title.nullable(),
  requestedWagonType: title.nullable(), requestedWagons: count.nullable(),
  allocations: z.array(z.object({ reference: title, confirmedAt: At, wagonType: title, confirmedWagons: count }).strict()).max(100),
  loadings: z.array(z.object({ waybillId: Id, occurredAt: At, reportedWagons: count,
    assessment: RailwayLoading.shape.assessment, railwayDocumentNumber: title }).strict()).max(1000)
}).strict();
export const CustomerRailwayRequestsPage = z.object({ orderId: Id, rows: z.array(CustomerRailwayRequest).max(100),
  total: z.number().int().min(0), offset: z.number().int().min(0) }).strict();
export const RailwayRequestsQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const RailwayRecoveryLocator = z.object({ operationId: Id, action: RailwayRequestAction, bookingId: Id.optional() }).strict();
export const ObserveRailwayOperation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create_rail_request"), bookingId: Id.optional(), command: CreateRailRequest }).strict(),
  z.object({ action: z.literal("record_rail_arrival"), bookingId: Id, command: RecordRailArrival }).strict(),
  z.object({ action: z.literal("record_rail_plan"), bookingId: Id, command: RecordRailPlan }).strict(),
  z.object({ action: z.literal("submit_rail_request"), bookingId: Id, command: SubmitRailRequest }).strict(),
  z.object({ action: z.literal("observe_rail_request"), bookingId: Id, command: ObserveRailRequest }).strict(),
  z.object({ action: z.literal("record_rail_allocation"), bookingId: Id, command: RecordRailAllocation }).strict(),
  z.object({ action: z.literal("record_rail_loading"), bookingId: Id, command: RecordRailLoading }).strict(),
  z.object({ action: z.literal("request_rail_cancellation"), bookingId: Id, command: RequestRailCancellation }).strict(),
  z.object({ action: z.literal("release_rail_request"), bookingId: Id, command: ReleaseRailRequest }).strict()
]);
