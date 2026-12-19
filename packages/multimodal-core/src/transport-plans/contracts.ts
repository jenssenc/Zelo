/** 计划、委托与货物位置的闭合合同；计划量不产生实收，草稿不预留，单证草稿不冒充签发。 */
import { z } from "zod";
import { PartyFields } from "../directory-contracts";
import { BillingCalculationLine, BillingCalculationSchema } from "../billing/contracts";
import { CargoQuantityUnit, DemandAllocation } from "../orders/contracts";
import { TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { ProjectShareReference } from "../orders/project-contracts";
import { ReverseExecutionReference } from "./reverse-execution-contracts";
import { ReverseReceivingParty } from "./reverse-execution-contracts";
import { ReversePlanContinuation } from "./reverse-continuation-contracts";
import { ReverseCommissionCustody, ReverseCommissionHandover } from "./reverse-commission-custody-contracts";
import { ContractReverseAllocation, ContractReverseCustody } from "./contract-reverse-custody";

const Id = z.string().uuid(), PlatformId = z.string().min(1).max(191), At = z.string().datetime();
const title = z.string().trim().min(1).max(160), expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, orderId: Id, revision: TransportRevision,
  createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At };
export const PlanSegment = z.object({ id: Id, title, from: TransportReference, to: TransportReference, mode: TransportMode,
  departureFrom: At, departureUntil: At, arrivalUntil: At, handlingEvidence: TransportEvidence }).strict();
export type PlanSegment = z.infer<typeof PlanSegment>;
export const CargoLine = DemandAllocation.extend({ unit: CargoQuantityUnit }).strict();
export type CargoLine = z.infer<typeof CargoLine>;
export const PlanSource = z.object({ flowId: Id, cargo: z.array(CargoLine).min(1).max(100) }).strict();
export type PlanSource = z.infer<typeof PlanSource>;
export const PlanFlow = z.object({ id: Id, title, segmentId: Id, sources: z.array(PlanSource).max(100), cargo: z.array(CargoLine).min(1).max(100) }).strict();
export type PlanFlow = z.infer<typeof PlanFlow>;
export const TransportPlanSchema = z.object({ ...stamp, state: z.enum(["draft", "confirmed", "superseded"]), version: TransportRevision,
  basePlanId: Id.nullable(), orderRevision: TransportRevision, quoteId: Id, quoteVersion: TransportRevision,
  segments: z.array(PlanSegment).min(1).max(100), flows: z.array(PlanFlow).min(1).max(500), evidence: TransportEvidence,
  confirmedBy: PlatformId.nullable(), confirmedAt: At.nullable(), confirmationEvidence: TransportEvidence.nullable() }).strict();
export type TransportPlan = z.infer<typeof TransportPlanSchema>;
/** 逆向组织只引用原实际接回及其唯一收据；原签收和项目首接不重建。 */
export const ReverseUncollectedOrigin = z.object({ incidentId: Id, reportOperationId: Id, closedDeliveryId: Id, closedDeliveryRevision: TransportRevision,
  custodianEnterpriseId: Id.optional(),
  waybillId: Id, waybillRevision: TransportRevision, arrivedAt: At, heldPositionId: Id, heldPositionRevision: TransportRevision,
  holdId: Id, holdRevision: TransportRevision }).strict();
export type ReverseUncollectedOrigin = z.infer<typeof ReverseUncollectedOrigin>;
export const ReversePlanSourceSchema = z.object({ tenantId: PlatformId, enterpriseId: Id, orderId: Id, projectId: Id.nullable(),
  pickupId: Id, pickupRevision: TransportRevision, pickupOperationId: Id, pickupMovementId: Id, incidentId: Id, occurredAt: At,
  customerDecision: z.object({ operationId: Id, revision: TransportRevision, userId: PlatformId, decidedAt: At }).strict(),
  arrangementHash: z.string().regex(/^[a-f0-9]{64}$/), carrier: z.object({ enterpriseId: Id, revision: TransportRevision, legalName: title }).strict(),
  pickupNode: TransportReference,
  receiver: ReverseReceivingParty,
  fees: z.object({ payer: z.enum(["customer", "contract_carrier"]), basis: TransportEvidence }).strict(),
  nodes: z.array(z.object({ reference: TransportReference, title, address: TransportEvidence }).strict()).min(2).max(200),
  segments: z.array(PlanSegment).min(1).max(100), flows: z.array(PlanFlow).min(1).max(500),
  origins: z.array(CargoLine.extend({ positionId: Id, positionRevision: TransportRevision, batchId: Id,
    deliveredPositionId: Id.optional(), deliveredPositionRevision: TransportRevision.optional(), deliveryId: Id.optional(), deliveryRevision: TransportRevision.optional(),
    deliveryMovementId: Id.optional(), deliveryOperationId: Id.optional(), uncollectedOrigin: ReverseUncollectedOrigin.optional() }).strict()).min(1).max(100),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type ReversePlanSource = z.infer<typeof ReversePlanSourceSchema>;
export const ReversePlanAvailabilitySchema = z.object({ orderRevision: TransportRevision, projectRevision: TransportRevision.nullable(),
  positions: z.array(z.object({ positionId: Id, revision: TransportRevision, quantity: TransportQuantity, available: TransportQuantity }).strict()).min(1).max(100) }).strict();
export type ReversePlanAvailability = z.infer<typeof ReversePlanAvailabilitySchema>;
export const ReverseTransportPlanSchema = TransportPlanSchema.omit({ quoteId: true, quoteVersion: true }).extend({
  direction: z.literal("reverse"), source: ReversePlanSourceSchema, availability: ReversePlanAvailabilitySchema, confirmedOperationId: Id.nullable(),
  continuation: ReversePlanContinuation.optional() }).strict();
export type ReverseTransportPlan = z.infer<typeof ReverseTransportPlanSchema>;
export const SaveReverseTransportPlan = z.object({ operationId: Id, id: Id.optional(), expectedRevision: expected,
  pickupId: Id, sourceHash: z.string().regex(/^[a-f0-9]{64}$/), basePlanId: Id.nullable(), changeRequestId: Id.optional(), evidence: TransportEvidence }).strict();
export const ReversePlanPreparation = z.object({ source: ReversePlanSourceSchema, availability: ReversePlanAvailabilitySchema }).strict();
export const SaveTransportPlan = z.object({ operationId: Id, id: Id.optional(), expectedRevision: expected, orderId: Id,
  basePlanId: Id.nullable(), segments: z.array(PlanSegment).min(1).max(100), flows: z.array(PlanFlow).min(1).max(500), evidence: TransportEvidence }).strict();
export const ConfirmTransportPlan = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const CargoBatchSchema = z.object({ ...stamp, state: z.literal("recorded"), lineId: Id, unit: CargoQuantityUnit, title,
  sources: z.array(z.object({ batchId: Id, quantity: TransportQuantity }).strict()).max(100), originMovementId: Id }).strict();
export type CargoBatch = z.infer<typeof CargoBatchSchema>;
export const CargoLocation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("node"), node: TransportReference }).strict(),
  z.object({ kind: z.literal("waybill"), waybillId: Id, phase: z.enum(["loaded", "in_transit", "arrived"]) }).strict(),
  z.object({ kind: z.literal("delivered"), evidenceId: Id }).strict(),
  z.object({ kind: z.literal("returned"), evidenceId: Id }).strict(),
  z.object({ kind: z.literal("lost"), evidenceId: Id }).strict()
]);
export type CargoLocation = z.infer<typeof CargoLocation>;
export const CargoPositionSchema = z.object({ ...stamp, state: z.literal("recorded"), batchId: Id, lineId: Id, unit: CargoQuantityUnit,
  quantity: TransportQuantity, location: CargoLocation, reverseCustody: ContractReverseCustody.optional(), uncollectedReturnId: Id.optional() }).strict();
export type CargoPosition = z.infer<typeof CargoPositionSchema>;
export const CargoMeasurement = z.object({ gross: TransportQuantity.nullable(), tare: TransportQuantity.nullable(), net: TransportQuantity.nullable(),
  weightUnit: z.enum(["kg", "tonne"]), volumeM3: TransportQuantity.nullable(), measuredAt: At, source: title,
  externalReference: z.string().trim().min(1).max(160), evidence: TransportEvidence }).strict();
export type CargoMeasurement = z.infer<typeof CargoMeasurement>;
export const CargoMovementSchema = z.object({ ...stamp, state: z.literal("recorded"), operationId: Id, reverseActorEnterpriseId: Id.optional(),
  movementType: z.enum(["receive", "receive_reversal", "restructure", "load", "unload", "handover", "deliver", "reverse_delivery", "return", "loss"]),
  from: z.array(z.object({ positionId: Id, batchId: Id, lineId: Id, unit: CargoQuantityUnit, quantity: TransportQuantity }).strict()).max(100),
  to: z.array(z.object({ positionId: Id, batchId: Id, lineId: Id, unit: CargoQuantityUnit, quantity: TransportQuantity }).strict()).max(100),
  reversedMovementId: Id.nullable(), source: z.object({ kind: z.enum(["receipt", "batch", "waybill", "handover", "exception"]), id: Id, revision: TransportRevision }).strict(),
  occurredAt: At, evidence: TransportEvidence, measurement: CargoMeasurement.nullable() }).strict();
export type CargoMovement = z.infer<typeof CargoMovementSchema>;
export const CargoReservationSchema = z.object({ ...stamp, state: z.enum(["reserved", "released", "consumed"]), positionId: Id, batchId: Id,
  lineId: Id, unit: CargoQuantityUnit, quantity: TransportQuantity, planId: Id, segmentId: Id, waybillId: Id.nullable(), bookingId: Id.optional(),
  reverseExecution: ReverseExecutionReference.optional(), reverseAllocation: ContractReverseAllocation.optional(), evidence: TransportEvidence, endedAt: At.nullable() }).strict();
export type CargoReservation = z.infer<typeof CargoReservationSchema>;
export const CargoHoldSchema = z.object({ ...stamp, state: z.enum(["frozen", "released"]), positionId: Id, lineId: Id, unit: CargoQuantityUnit,
  quantity: TransportQuantity, reverseResponsibleEnterpriseId: Id.optional(), reason: TransportEvidence, sourceId: Id.nullable(), releaseEvidence: TransportEvidence.nullable(), releasedAt: At.nullable() }).strict();
export type CargoHold = z.infer<typeof CargoHoldSchema>;
export const ReceiveCargo = z.object({ operationId: Id, orderId: Id, expectedOrderRevision: TransportRevision, planId: Id,
  node: TransportReference, cargo: CargoLine, batchTitle: title, receivedAt: At, measurement: CargoMeasurement, evidence: TransportEvidence }).strict();
export const RestructureCargo = z.object({ operationId: Id, orderId: Id,
  sources: z.array(z.object({ positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity }).strict()).min(1).max(100),
  targets: z.array(z.object({ title, quantity: TransportQuantity }).strict()).min(1).max(100), evidence: TransportEvidence }).strict();
export const ReserveCargo = z.object({ operationId: Id, orderId: Id, planId: Id, segmentId: Id,
  positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity, evidence: TransportEvidence }).strict();
export const EndCargoReservation = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const FreezeCargo = z.object({ operationId: Id, positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity,
  releaseReservationIds: z.array(Id).max(100), reason: TransportEvidence }).strict();
export const ReleaseCargoHold = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const CommissionParty = z.object({ id: Id, revision: TransportRevision, legalName: title, registrationCode: z.string().nullable(), linkedEnterpriseId: Id.nullable() }).strict();
/** 采购条款随原委托版本冻结；可选字段仅兼容缺依据历史，不从对客账期补值。 */
export const CommissionSettlementTerm = z.object({ lineId: BillingCalculationLine.shape.lineId, dueAt: At, evidence: TransportEvidence }).strict();
export const CommissionProcurementParties = z.object({
  buyer: z.object({ kind: z.literal("enterprise"), enterpriseId: Id, revision: TransportRevision, legalName: title, registrationCode: z.string().min(1).max(80) }).strict(),
  supplier: z.object({ kind: z.literal("carrier"), entityKind: PartyFields.shape.entityKind, enterpriseId: Id.nullable(), directoryPartyId: Id,
    revision: TransportRevision, enterpriseRevision: TransportRevision.nullable(), legalName: title, registrationCode: z.string().nullable() }).strict()
}).strict();
export const CommissionSchema = z.object({ ...stamp, state: z.enum(["draft", "pending", "accepted", "rejected", "change_requested", "cancel_pending", "cancelled"]),
  projectScope: ProjectShareReference.optional(),
  reverseExecution: ReverseExecutionReference.optional(),
  reverseAcceptance: z.object({ operationId: Id, revision: TransportRevision }).strict().optional(),
  reverseCustodyContinuation: ReverseCommissionCustody.optional(),
  reverseCustodyHandover: ReverseCommissionHandover.optional(),
  planId: Id, segmentId: Id, arrangement: z.enum(["self", "delegated"]), supplier: CommissionParty.nullable(), supplierEnterpriseId: Id.nullable(),
  version: TransportRevision, baseCommissionId: Id.nullable(), cargo: z.array(CargoLine).min(1).max(100), segment: PlanSegment,
  pricingLines: z.array(BillingCalculationLine).max(100), calculation: BillingCalculationSchema.nullable(),
  settlementTerms: z.array(CommissionSettlementTerm).max(100).optional(), procurementParties: CommissionProcurementParties.optional(),
  evidenceRequirements: TransportEvidence, responsibility: TransportEvidence, evidence: TransportEvidence,
  issuedAt: At.nullable(), respondedBy: PlatformId.nullable(), respondedAt: At.nullable(), responseEvidence: TransportEvidence.nullable(),
  responseMethod: z.enum(["platform", "external_evidence", "self_arrangement"]).nullable(),
  externalResponse: z.object({ signedBy: title, signedAt: At, evidence: TransportEvidence }).strict().nullable(), externalConnection: z.literal("not_connected") }).strict();
export type Commission = z.infer<typeof CommissionSchema>;
export const SaveCommission = z.object({ operationId: Id, id: Id.optional(), expectedRevision: expected, orderId: Id, planId: Id, segmentId: Id,
  reverseExecution: ReverseExecutionReference.optional(),
  arrangement: z.enum(["self", "delegated"]), supplierPartyId: Id.nullable(), baseCommissionId: Id.nullable(),
  cargo: z.array(CargoLine).min(1).max(100), pricingLines: z.array(BillingCalculationLine).max(100),
  settlementTerms: z.array(CommissionSettlementTerm).max(100).optional(),
  evidenceRequirements: TransportEvidence, responsibility: TransportEvidence, evidence: TransportEvidence }).strict();
export const IssueCommission = ConfirmTransportPlan;
export const RespondCommission = z.object({ operationId: Id, expectedRevision: TransportRevision,
  decision: z.enum(["accept", "reject", "request_change", "confirm_cancel", "reject_cancel"]), evidence: TransportEvidence,
  signedBy: title.optional(), signedAt: At.optional() }).strict();
export const CancelCommission = ConfirmTransportPlan;
export const ObserveCommission = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save_commission"), command: SaveCommission }).strict(),
  z.object({ action: z.literal("issue_commission"), id: Id, command: IssueCommission }).strict(),
  z.object({ action: z.literal("respond_commission"), id: Id, external: z.boolean(), command: RespondCommission }).strict(),
  z.object({ action: z.literal("cancel_commission"), id: Id, command: CancelCommission }).strict()
]);
export const TransportDocumentDraftSchema = z.object({ ...stamp, state: z.literal("draft"), planId: Id, planRevision: TransportRevision,
  issuerLegalName: title, proposedNumber: z.string().trim().max(80), receivedCargo: z.array(CargoLine).max(100),
  receiptMovementIds: z.array(Id).max(10000), evidence: TransportEvidence, signatureConnection: z.literal("not_connected") }).strict();
export type TransportDocumentDraft = z.infer<typeof TransportDocumentDraftSchema>;
export const SaveTransportDocumentDraft = z.object({ operationId: Id, id: Id.optional(), expectedRevision: expected, orderId: Id, planId: Id,
  proposedNumber: z.string().trim().max(80), evidence: TransportEvidence }).strict();
export const PlanRecordKind = z.enum(["plan", "reverse_plan", "batch", "position", "movement", "reservation", "hold", "commission", "document"]);
export type PlanRecordKind = z.infer<typeof PlanRecordKind>;
export const PlanRecordSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plan"), value: TransportPlanSchema }).strict(), z.object({ kind: z.literal("batch"), value: CargoBatchSchema }).strict(),
  z.object({ kind: z.literal("reverse_plan"), value: ReverseTransportPlanSchema }).strict(),
  z.object({ kind: z.literal("position"), value: CargoPositionSchema }).strict(), z.object({ kind: z.literal("movement"), value: CargoMovementSchema }).strict(),
  z.object({ kind: z.literal("reservation"), value: CargoReservationSchema }).strict(), z.object({ kind: z.literal("hold"), value: CargoHoldSchema }).strict(),
  z.object({ kind: z.literal("commission"), value: CommissionSchema }).strict(), z.object({ kind: z.literal("document"), value: TransportDocumentDraftSchema }).strict()
]);
export type PlanRecord = z.infer<typeof PlanRecordSchema>;
export interface PlanRecordMap { plan: TransportPlan; reverse_plan: ReverseTransportPlan; batch: CargoBatch; position: CargoPosition; movement: CargoMovement;
  reservation: CargoReservation; hold: CargoHold; commission: Commission; document: TransportDocumentDraft }
export type PlanRecordOf<Kind extends PlanRecordKind> = PlanRecordMap[Kind];
export const PlansQuery = z.object({ kind: PlanRecordKind, orderId: Id.optional(), state: z.string().regex(/^[a-z_]+$/).max(32).optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type PlansQuery = z.infer<typeof PlansQuery>;
export const PlansPage = z.object({ rows: z.array(PlanRecordSchema), total: z.number().int().min(0) }).strict();
export const CargoBalance = z.object({ lineId: Id, unit: CargoQuantityUnit, contracted: TransportQuantity, received: TransportQuantity,
  unreceived: TransportQuantity, atNodes: TransportQuantity, inCustody: TransportQuantity, delivered: TransportQuantity, returned: TransportQuantity,
  lost: TransportQuantity, reserved: TransportQuantity, frozen: TransportQuantity, available: TransportQuantity,
  quantitySettled: z.boolean() }).strict();
export const CargoLedger = z.object({ orderId: Id, orderRevision: TransportRevision, balances: z.array(CargoBalance),
  positions: z.array(CargoPositionSchema), reservations: z.array(CargoReservationSchema), holds: z.array(CargoHoldSchema) }).strict();
export const PlansReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, orderId: Id,
  action: z.enum(["save_plan", "confirm_plan", "save_reverse_plan", "confirm_reverse_plan", "receive_cargo", "restructure_cargo", "reserve_cargo", "release_reservation", "freeze_cargo", "release_hold",
    "save_commission", "issue_commission", "respond_commission", "cancel_commission", "save_document"]),
  records: z.array(z.object({ kind: PlanRecordKind, id: Id, revision: TransportRevision, state: z.string().min(1).max(32) }).strict()).min(1).max(500) }).strict();
export type PlansReceipt = z.infer<typeof PlansReceiptSchema>;
export const PlansReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: PlansReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const ObserveReverseTransportPlan = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save_reverse_plan"), command: SaveReverseTransportPlan }).strict(),
  z.object({ action: z.literal("confirm_reverse_plan"), id: Id, command: ConfirmTransportPlan }).strict()
]);
export const PLAN_PERMISSIONS = ["plans:read", "plans:manage", "plans:confirm", "commissions:respond"] as const;
export type PlanPermission = typeof PLAN_PERMISSIONS[number];
