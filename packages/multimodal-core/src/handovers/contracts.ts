/** 交接与货物检验的原版本合同；实收量、差异与逻辑隔离分开，数量位置仍归原计划账。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoLine, CargoMeasurement } from "../transport-plans/contracts";
import { InspectionEvaluation, InspectionObservation } from "../resource-safety/contracts";
import { TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { StationSchema, StationStaySchema, StationTaskSchema, type Station, type StationStay, type StationTask } from "./station-contracts";
import { ProjectExecutionReference, ProjectTransferSnapshot } from "../transport-plans/project-execution-contracts";

const At = z.string().datetime(), title = z.string().trim().min(1).max(160), expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, orderId: Id, operatorEnterpriseId: Id, revision: TransportRevision,
  createdAt: At, updatedAt: At, createdBy: PlatformId, updatedBy: PlatformId };
export const HandoverLine = z.object({ positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity,
  condition: z.enum(["intact", "damaged", "needs_review"]), measurement: CargoMeasurement,
  containerMarks: z.array(z.object({ containerId: Id, seal: title.nullable() }).strict()).max(100), evidence: TransportEvidence }).strict();
export type HandoverLine = z.infer<typeof HandoverLine>;
export const HandoverAcceptedLine = z.object({ positionId: Id, acceptedQuantity: TransportQuantity,
  difference: z.enum(["none", "measurement", "reasonable_loss", "shortage", "damage", "excess", "needs_review"]),
  measurement: CargoMeasurement, evidence: TransportEvidence }).strict();
export type HandoverAcceptedLine = z.infer<typeof HandoverAcceptedLine>;
export const ExternalHandoverSignature = z.object({ signedBy: title, signedAt: At, evidence: TransportEvidence }).strict();
export const HandoverSchema = z.object({ ...stamp, state: z.enum(["draft", "submitted", "confirmed", "rejected", "withdrawn", "correction_requested", "reversed"]),
  waybillId: Id, waybillRevision: TransportRevision, node: TransportReference, stationStayId: Id,
  receiverEnterpriseId: Id, receiverCommissionId: Id.nullable(), receiverPartyId: Id.nullable(), receiverLegalName: title,
  projectTransfer: ProjectTransferSnapshot.optional(),
  lines: z.array(HandoverLine).min(1).max(100), occurredAt: At, evidence: TransportEvidence,
  photos: z.array(TransportEvidence).max(30), submittedBy: PlatformId.nullable(), submittedAt: At.nullable(),
  decidedBy: PlatformId.nullable(), decidedAt: At.nullable(), receivedAt: At.nullable(), decisionEvidence: TransportEvidence.nullable(),
  externalSignature: ExternalHandoverSignature.nullable(), accepted: z.array(HandoverAcceptedLine).max(100),
  holdIds: z.array(Id).max(100), movementId: Id.nullable(), destinationPositionIds: z.array(Id).max(100),
  reversedMovementId: Id.nullable(), reversalEvidence: TransportEvidence.nullable(), reversalRequestedBy: PlatformId.nullable(), reversalRequestedAt: At.nullable(),
  reversalDecision: z.enum(["requested", "reversed", "rejected", "withdrawn"]).nullable(),
  reversalSignature: ExternalHandoverSignature.nullable(), resultWaybillRevision: TransportRevision.nullable(), externalConnection: z.literal("not_connected") }).strict();
export type Handover = z.infer<typeof HandoverSchema>;
export const SaveHandover = z.object({ operationId: Id, id: Id.optional(), expectedRevision: expected, waybillId: Id,
  expectedWaybillRevision: TransportRevision, receiverEnterpriseId: Id, receiverCommissionId: Id.nullable(), stationStayId: Id,
  receiverExecution: ProjectExecutionReference.optional(),
  lines: z.array(HandoverLine).min(1).max(100), occurredAt: At, evidence: TransportEvidence, photos: z.array(TransportEvidence).max(30) }).strict();
export const HandoverAction = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const ConfirmHandover = HandoverAction.extend({ lines: z.array(HandoverAcceptedLine).min(1).max(100),
  receivedAt: At, externalSignature: ExternalHandoverSignature.nullable() }).strict();
export const ReverseHandover = HandoverAction.extend({ externalSignature: ExternalHandoverSignature.nullable() }).strict();
export const RejectHandover = ReverseHandover;
export const QualitySchema = z.object({ ...stamp, state: z.enum(["draft", "recorded"]), positionId: Id, positionRevision: TransportRevision,
  quantity: TransportQuantity, mode: TransportMode, standard: TransportReference, observations: z.array(InspectionObservation).max(100),
  performedAt: At, performedBy: title, evidence: TransportEvidence, previousQualityId: Id.nullable(), rootQualityId: Id, sourceHoldId: Id.nullable(), isolationSourceId: Id,
  evaluation: InspectionEvaluation.nullable(), holdId: Id.nullable(), recordedAt: At.nullable(), isolation: z.enum(["not_evaluated", "not_required", "logical_hold", "released_after_recheck"]),
  externalConnection: z.literal("not_connected") }).strict();
export type Quality = z.infer<typeof QualitySchema>;
export const SaveQuality = QualitySchema.pick({ orderId: true, positionId: true, quantity: true, mode: true, standard: true, observations: true,
  performedAt: true, performedBy: true, evidence: true, previousQualityId: true, sourceHoldId: true }).extend({ operationId: Id, id: Id.optional(), expectedRevision: expected,
  expectedPositionRevision: TransportRevision }).strict();
export const HandoverRecordKind = z.enum(["handover", "quality", "station", "stay", "task"]);
export const HandoverRecordSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("handover"), value: HandoverSchema }).strict(), z.object({ kind: z.literal("quality"), value: QualitySchema }).strict(),
  z.object({ kind: z.literal("station"), value: StationSchema }).strict(), z.object({ kind: z.literal("stay"), value: StationStaySchema }).strict(), z.object({ kind: z.literal("task"), value: StationTaskSchema }).strict()]);
export type HandoverRecord = z.infer<typeof HandoverRecordSchema>;
export type HandoverRecordKind = z.infer<typeof HandoverRecordKind>;
export interface HandoverRecordMap { handover: Handover; quality: Quality; station: Station; stay: StationStay; task: StationTask }
export type HandoverRecordOf<Kind extends HandoverRecordKind> = HandoverRecordMap[Kind];
export const HandoversQuery = z.object({ kind: HandoverRecordKind, orderId: Id.optional(), waybillId: Id.optional(), stationId: Id.optional(), state: title.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type HandoversQuery = z.infer<typeof HandoversQuery>;
export const ProjectReceivingQuery = z.object({ orderId: Id, planId: Id, flowId: Id, commissionId: Id.optional(),
  offset: HandoversQuery.shape.offset, limit: HandoversQuery.shape.limit }).strict();
export const ProjectReceivingOptions = z.object({ receiverExecution: ProjectExecutionReference, node: TransportReference, total: z.number().int().min(0),
  rows: z.array(z.object({ waybillId: Id, waybillRevision: TransportRevision, number: title, state: title, arrivedAt: At.nullable(),
    sourceExecution: ProjectExecutionReference, sourceEnterpriseId: Id, sourceLegalName: title,
    cargo: z.array(z.object({ lineId: Id, title, unit: CargoLine.shape.unit, quantity: TransportQuantity }).strict()),
    positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, quantity: TransportQuantity, available: TransportQuantity }).strict())
  }).strict()) }).strict();
export const HandoversPage = z.object({ rows: z.array(HandoverRecordSchema), total: z.number().int().min(0) }).strict();
export const HandoversReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, orderId: Id.nullable(),
  action: z.enum(["save_handover", "submit_handover", "confirm_handover", "reject_handover", "withdraw_handover", "request_handover_reversal", "reject_handover_reversal", "withdraw_handover_reversal", "reverse_handover", "save_quality", "record_quality",
    "save_station", "activate_station", "suspend_station", "save_station_stay", "reserve_station_stay", "release_station_stay", "save_station_task", "schedule_station_task",
    "accept_station_task", "start_station_task", "pause_station_task", "resume_station_task", "progress_station_task", "complete_station_task", "cancel_station_task"]),
  records: z.array(z.object({ kind: HandoverRecordKind, id: Id, revision: TransportRevision, state: title }).strict()).min(1).max(100) }).strict();
export type HandoversReceipt = z.infer<typeof HandoversReceiptSchema>;
export const HandoversReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: HandoversReceiptSchema }).strict()]);
export const HANDOVERS_PERMISSIONS = ["handovers:read", "handovers:manage", "handovers:confirm", "handovers:inspect"] as const;
export type HandoverPermission = typeof HANDOVERS_PERMISSIONS[number];
