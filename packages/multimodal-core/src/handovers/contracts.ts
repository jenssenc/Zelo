/** 交接与货物检验的原版本合同；实收量、差异与逻辑隔离分开，数量位置仍归原计划账。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoLine, CargoMeasurement } from "../transport-plans/contracts";
import { InspectionEvaluation, InspectionObservation } from "../resource-safety/contracts";
import { InspectionMaterialDraft } from "../resource-safety/material-contracts";
import { TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { StationSchema, StationStaySchema, StationTaskSchema, type Station, type StationStay, type StationTask } from "./station-contracts";
import { ProjectExecutionReference, ProjectTransferSnapshot } from "../transport-plans/project-execution-contracts";
import { ReverseExecutionReference, ReverseTransferSnapshot } from "../transport-plans/reverse-execution-contracts";
import { HandoverExecutionReference } from "./execution-contracts";
import { HandoverWeighingComparison, OriginWeighingTicket, WeighingReceiptFileId, WeighingTicketInput } from "./weighing/contracts";
import { SharedBoxArrival, WholeBoxObservations, WholeBoxTransfer, sameSharedBoxArrival } from "./whole-box-contracts";

const At = z.string().datetime(), title = z.string().trim().min(1).max(160), expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, orderId: Id, operatorEnterpriseId: Id, revision: TransportRevision,
  createdAt: At, updatedAt: At, createdBy: PlatformId, updatedBy: PlatformId };
export const HandoverLine = z.object({ positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity,
  condition: z.enum(["intact", "damaged", "needs_review"]), measurement: CargoMeasurement,
  containerMarks: z.array(z.object({ containerId: Id, seal: title.nullable() }).strict()).max(100), evidence: TransportEvidence,
  originWeighing: OriginWeighingTicket.optional() }).strict();
export type HandoverLine = z.infer<typeof HandoverLine>;
export const HandoverAcceptedLine = z.object({ positionId: Id, acceptedQuantity: TransportQuantity,
  difference: z.enum(["none", "measurement", "reasonable_loss", "shortage", "damage", "excess", "needs_review"]),
  measurement: CargoMeasurement, evidence: TransportEvidence, receiptFileId: WeighingReceiptFileId.optional() }).strict();
export type HandoverAcceptedLine = z.infer<typeof HandoverAcceptedLine>;
export const ExternalHandoverSignature = z.object({ signedBy: title, signedAt: At, evidence: TransportEvidence }).strict();
export const DirectHandoverTarget = z.object({ waybillId: Id, revision: TransportRevision }).strict();
export type DirectHandoverTarget = z.infer<typeof DirectHandoverTarget>;
export const DirectHandoverResult = z.object({ operationId: Id, waybillRevision: TransportRevision }).strict();
export const HandoverSchema = z.object({ ...stamp, state: z.enum(["draft", "submitted", "confirmed", "rejected", "withdrawn", "correction_requested", "reversed"]),
  waybillId: Id, waybillRevision: TransportRevision, node: TransportReference, stationStayId: Id.nullable(), directTarget: DirectHandoverTarget.optional(),
  directResult: DirectHandoverResult.optional(),
  receiverEnterpriseId: Id, receiverCommissionId: Id.nullable(), receiverPartyId: Id.nullable(), receiverLegalName: title,
  projectTransfer: ProjectTransferSnapshot.optional(), reverseTransfer: ReverseTransferSnapshot.optional(),
  wholeBoxTransfer: WholeBoxTransfer.optional(),
  lines: z.array(HandoverLine).min(1).max(100), occurredAt: At, evidence: TransportEvidence,
  photos: z.array(TransportEvidence).max(30), submittedBy: PlatformId.nullable(), submittedAt: At.nullable(),
  decidedBy: PlatformId.nullable(), decidedAt: At.nullable(), receivedAt: At.nullable(), decisionEvidence: TransportEvidence.nullable(),
  externalSignature: ExternalHandoverSignature.nullable(), accepted: z.array(HandoverAcceptedLine).max(100),
  weighingComparisons: z.array(HandoverWeighingComparison).max(100).optional(),
  holdIds: z.array(Id).max(100), movementId: Id.nullable(), destinationPositionIds: z.array(Id).max(100),
  reversedMovementId: Id.nullable(), reversalEvidence: TransportEvidence.nullable(), reversalRequestedBy: PlatformId.nullable(), reversalRequestedAt: At.nullable(),
  reversalDecision: z.enum(["requested", "reversed", "rejected", "withdrawn"]).nullable(),
  reversalSignature: ExternalHandoverSignature.nullable(), resultWaybillRevision: TransportRevision.nullable(), externalConnection: z.literal("not_connected") }).strict();
export type Handover = z.infer<typeof HandoverSchema>;
export const SaveHandover = z.object({ operationId: Id, id: Id.optional(), expectedRevision: expected, waybillId: Id,
  expectedWaybillRevision: TransportRevision, receiverEnterpriseId: Id, receiverCommissionId: Id.nullable(), stationStayId: Id,
  receiverExecution: HandoverExecutionReference.optional(),
  lines: z.array(HandoverLine.omit({ originWeighing: true }).extend({ originWeighing: WeighingTicketInput.optional() }).strict()).max(100),
  occurredAt: At, evidence: TransportEvidence, photos: z.array(TransportEvidence).max(30), sealedBoxes: WholeBoxObservations.optional() }).strict();
export const SaveDirectHandoverSource = SaveHandover.omit({ stationStayId: true, receiverExecution: true }).extend({ directTarget: DirectHandoverTarget }).strict();
export type SaveDirectHandoverSource = z.infer<typeof SaveDirectHandoverSource>;
export const HandoverAction = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const ConfirmHandover = HandoverAction.extend({ lines: z.array(HandoverAcceptedLine).min(1).max(100),
  receivedAt: At, externalSignature: ExternalHandoverSignature.nullable(), sealedBoxes: WholeBoxObservations.optional(),
  sharedBoxCompanions: z.array(z.object({ id: Id, revision: TransportRevision }).strict()).min(1).max(49).optional() }).strict();
export const ReverseHandover = HandoverAction.extend({ externalSignature: ExternalHandoverSignature.nullable() }).strict();
export const RejectHandover = ReverseHandover;
export const QualitySchema = z.object({ ...stamp, state: z.enum(["draft", "recorded"]), positionId: Id, positionRevision: TransportRevision,
  quantity: TransportQuantity, mode: TransportMode, standard: TransportReference, observations: z.array(InspectionObservation).max(100),
  performedAt: At, performedBy: title, evidence: TransportEvidence, previousQualityId: Id.nullable(), rootQualityId: Id, sourceHoldId: Id.nullable(), isolationSourceId: Id,
  evaluation: InspectionEvaluation.nullable(), holdId: Id.nullable(), recordedAt: At.nullable(), isolation: z.enum(["not_evaluated", "not_required", "logical_hold", "released_after_recheck"]),
  externalConnection: z.literal("not_connected"), materialDraft: InspectionMaterialDraft.optional() }).strict();
export type Quality = z.infer<typeof QualitySchema>;
export const SaveQuality = QualitySchema.pick({ orderId: true, positionId: true, quantity: true, mode: true, standard: true, observations: true,
  performedAt: true, performedBy: true, evidence: true, previousQualityId: true, sourceHoldId: true }).extend({ operationId: Id, id: Id.optional(), expectedRevision: expected,
  expectedPositionRevision: TransportRevision }).strict();
/** 接回首段或明确后继根的节点交出：沿原交接与数量账，不虚造到达运单或场站实收。 */
export const PickupHandoverLine = HandoverLine.omit({ containerMarks: true, originWeighing: true }).strict();
export const PickupHandoverAcceptedLine = HandoverAcceptedLine.omit({ receiptFileId: true }).strict();
export const PickupHandoverCorrection = z.object({ requestedRevision: TransportRevision, requestedBy: PlatformId, requestedAt: At,
  requestOperationId: Id, requestEvidence: TransportEvidence, decision: z.enum(["requested", "rejected", "withdrawn", "reversed"]),
  decidedBy: PlatformId.nullable(), decidedAt: At.nullable(), decisionOperationId: Id.nullable(), decisionEvidence: TransportEvidence.nullable(),
  movementId: Id.nullable() }).strict();
export const PickupHandoverSchema = z.object({ ...stamp, state: z.enum(["draft", "submitted", "confirmed", "rejected", "withdrawn", "correction_requested", "reversed"]),
  receiverEnterpriseId: Id, receiverLegalName: title, receiverExecution: HandoverExecutionReference, node: TransportReference,
  lines: z.array(PickupHandoverLine).min(1).max(100), occurredAt: At, evidence: TransportEvidence,
  submittedBy: PlatformId.nullable(), submittedAt: At.nullable(), submissionOperationId: Id.nullable(),
  decidedBy: PlatformId.nullable(), decidedAt: At.nullable(), decisionOperationId: Id.nullable(), decisionEvidence: TransportEvidence.nullable(), receivedAt: At.nullable(),
  correction: PickupHandoverCorrection.optional(),
  accepted: z.array(PickupHandoverAcceptedLine).max(100), holdIds: z.array(Id).max(100), movementId: Id.nullable(), destinationPositionIds: z.array(Id).max(100) }).strict();
export type PickupHandover = z.infer<typeof PickupHandoverSchema>;
export const SavePickupHandover = PickupHandoverSchema.pick({ receiverExecution: true, lines: true, occurredAt: true, evidence: true })
  .extend({ operationId: Id, id: Id.optional(), expectedRevision: expected }).strict();
export const ConfirmPickupHandover = HandoverAction.extend({ receivedAt: At, lines: z.array(PickupHandoverAcceptedLine).min(1).max(100) }).strict();
export const PickupHandoverPreparationQuery = z.object({ flowId: Id.optional() }).strict();
export const PickupHandoverPreparation = z.object({ orderId: Id, node: TransportReference, receiverEnterpriseId: Id, receiverLegalName: title,
  receiverExecution: HandoverExecutionReference,
  flows: z.array(z.object({ id: Id, title }).strict()).optional(),
  positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, title, unit: CargoLine.shape.unit, quantity: TransportQuantity, available: TransportQuantity }).strict()) }).strict();
/** 原保管方只见后继运输的待交范围，不取得新承运方的采购价资或委托读权。 */
export const PickupHandoverSuccessors = z.object({ sourceCommissionId: Id, rows: z.array(z.object({
  commissionId: Id, version: TransportRevision, planId: Id, planVersion: TransportRevision,
  receiverEnterpriseId: Id, receiverLegalName: title, node: TransportReference, cargo: z.array(CargoLine).min(1).max(100)
}).strict()) }).strict();
export const HandoverRecordKind = z.enum(["handover", "pickup_handover", "quality", "station", "stay", "task"]);
export const HandoverRecordSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("handover"), value: HandoverSchema }).strict(), z.object({ kind: z.literal("quality"), value: QualitySchema }).strict(),
  z.object({ kind: z.literal("pickup_handover"), value: PickupHandoverSchema }).strict(),
  z.object({ kind: z.literal("station"), value: StationSchema }).strict(), z.object({ kind: z.literal("stay"), value: StationStaySchema }).strict(), z.object({ kind: z.literal("task"), value: StationTaskSchema }).strict()]);
export type HandoverRecord = z.infer<typeof HandoverRecordSchema>;
export type HandoverRecordKind = z.infer<typeof HandoverRecordKind>;
export interface HandoverRecordMap { pickup_handover: PickupHandover; handover: Handover; quality: Quality; station: Station; stay: StationStay; task: StationTask }
export type HandoverRecordOf<Kind extends HandoverRecordKind> = HandoverRecordMap[Kind];
export const HandoversQuery = z.object({ kind: HandoverRecordKind, receiverCommissionId: Id.optional(), orderId: Id.optional(), waybillId: Id.optional(), stationId: Id.optional(), stayId: Id.optional(), state: title.optional(), sharedBoxAnchorId: Id.optional(),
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
export const ReverseSendingQuery = z.object({ offset: HandoversQuery.shape.offset, limit: HandoversQuery.shape.limit }).strict();
export const ReverseSendingOptions = z.object({ waybillId: Id, waybillRevision: TransportRevision, total: z.number().int().min(0),
  positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, available: TransportQuantity }).strict()),
  rows: z.array(z.object({ id: Id, revision: TransportRevision, receiverEnterpriseId: Id, receiverLegalName: title,
    receiverCommissionId: Id.nullable(), receiverExecution: ReverseExecutionReference, locationCode: title, from: At, until: At }).strict()) }).strict();
export const ReverseReceivingQuery = z.object({ flowId: Id, receiverCommissionId: Id.optional(), waybillId: Id.optional(), offset: HandoversQuery.shape.offset, limit: HandoversQuery.shape.limit }).strict();
export const ReverseReceivingOptions = z.object({ receiverExecution: ReverseExecutionReference, receiverEnterpriseId: Id, node: TransportReference, total: z.number().int().min(0),
  rows: z.array(z.object({ waybillId: Id, waybillRevision: TransportRevision, number: title, state: title, arrivedAt: At.nullable(),
    sourceExecution: ReverseExecutionReference, sourceEnterpriseId: Id, sourceLegalName: title,
    cargo: z.array(z.object({ lineId: Id, title, unit: CargoLine.shape.unit, quantity: TransportQuantity }).strict()),
    positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, quantity: TransportQuantity, available: TransportQuantity }).strict())
  }).strict()) }).strict();
export const ReverseStationTaskQuery = z.object({ process: z.enum(["unload", "load"]), outboundWaybillId: Id.optional() }).strict();
export const ReverseStationTaskPreparation = z.object({ stayId: Id, stayRevision: TransportRevision, stationId: Id, stationRevision: TransportRevision,
  orderId: Id, node: TransportReference, sourceExecution: ReverseExecutionReference, receiverExecution: ReverseExecutionReference,
  process: ReverseStationTaskQuery.shape.process, outboundWaybillId: Id.nullable(),
  outboundWaybills: z.array(z.object({ id: Id, revision: TransportRevision, number: title }).strict()),
  positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, title, unit: CargoLine.shape.unit,
    quantity: TransportQuantity, available: TransportQuantity }).strict()) }).strict();
export const HandoversPage = z.object({ rows: z.array(HandoverRecordSchema), total: z.number().int().min(0) }).strict();
export const HandoversReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, orderId: Id.nullable(), sharedBox: SharedBoxArrival.optional(),
  action: z.enum(["request_pickup_handover_reversal", "reject_pickup_handover_reversal", "withdraw_pickup_handover_reversal", "reverse_pickup_handover", "save_pickup_handover", "submit_pickup_handover", "confirm_pickup_handover", "reject_pickup_handover", "withdraw_pickup_handover", "save_handover", "submit_handover", "confirm_handover", "reject_handover", "withdraw_handover", "request_handover_reversal", "reject_handover_reversal", "withdraw_handover_reversal", "reverse_handover", "save_quality", "record_quality",
    "save_station", "activate_station", "suspend_station", "save_station_stay", "reserve_station_stay", "release_station_stay", "save_station_task", "schedule_station_task",
    "accept_station_task", "start_station_task", "pause_station_task", "resume_station_task", "progress_station_task", "complete_station_task", "cancel_station_task"]),
  records: z.array(z.object({ kind: HandoverRecordKind, id: Id, revision: TransportRevision, state: title }).strict()).min(1).max(100) }).strict();
export type HandoversReceipt = z.infer<typeof HandoversReceiptSchema>;
/** 消息复核使用本票准确历史；共同收据的 orderId 始终是原办理入口，不替代其他票的合同。 */
export function handoverMatchesReceiptOrder(receipt: HandoversReceipt, value: Handover) {
  if (!receipt.sharedBox) return value.orderId === receipt.orderId;
  return receipt.action === "confirm_handover" && value.state === "confirmed" && value.receiverEnterpriseId === receipt.enterpriseId
    && value.wholeBoxTransfer?.confirmationOperationId === receipt.operationId
    && sameSharedBoxArrival(value.wholeBoxTransfer.sharedArrival, receipt.sharedBox);
}
export const HandoversReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: HandoversReceiptSchema }).strict()]);
export const HANDOVERS_PERMISSIONS = ["handovers:read", "handovers:manage", "handovers:confirm", "handovers:inspect"] as const;
export type HandoverPermission = typeof HANDOVERS_PERMISSIONS[number];
