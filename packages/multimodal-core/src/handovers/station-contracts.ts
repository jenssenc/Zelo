/** 场站经营能力与原公共节点分离；存储预留不产生货物实收，作业量不增加客户托运量。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoQuantityUnit } from "../orders/contracts";
import { SafetyGate } from "../resource-safety/contracts";
import { TransportEvidence, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { ProjectTransferSnapshot } from "../transport-plans/project-execution-contracts";
import { ReverseTransferSnapshot } from "../transport-plans/reverse-execution-contracts";
import { HandoverExecutionReference } from "./execution-contracts";
import { SharedBoxArrival } from "./whole-box-contracts";

const At = z.string().datetime(), title = z.string().trim().min(1).max(160), expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, operatorEnterpriseId: Id, revision: TransportRevision,
  createdAt: At, updatedAt: At, createdBy: PlatformId, updatedBy: PlatformId };
const QualificationReference = z.object({ id: Id, revision: TransportRevision }).strict();
export const StationCapacity = z.object({ unit: z.enum(["tonne", "m3", "teu"]), quantity: TransportQuantity }).strict();
export type StationCapacity = z.infer<typeof StationCapacity>;
export const StationProcess = z.enum(["unload", "sort", "pack", "load", "rework"]);
export const StationSchema = z.object({ ...stamp, orderId: z.null(), state: z.enum(["draft", "active", "suspended"]), title, node: TransportReference,
  operatingEvidence: TransportEvidence, contact: title, windows: z.array(z.object({ from: At, until: At }).strict()).min(1).max(366),
  storage: z.array(StationCapacity).min(1).max(3), handling: z.array(z.object({ process: StationProcess, unit: CargoQuantityUnit, perHour: TransportQuantity }).strict()).min(1).max(40),
  evidence: TransportEvidence, connectionStatus: z.literal("not_connected") }).strict();
export type Station = z.infer<typeof StationSchema>;
export const SaveStation = StationSchema.pick({ title: true, node: true, operatingEvidence: true, contact: true, windows: true, storage: true, handling: true, evidence: true })
  .extend({ operationId: Id, id: Id.optional(), expectedRevision: expected }).strict();
export const StationStaySchema = z.object({ ...stamp, orderId: Id, stationId: Id, stationRevision: TransportRevision, node: TransportReference,
  state: z.enum(["draft", "reserved", "received", "released"]), waybillId: Id, receiverCommissionId: Id.nullable(),
  sharedBox: SharedBoxArrival.optional(),
  projectTransfer: ProjectTransferSnapshot.optional(), reverseTransfer: ReverseTransferSnapshot.optional(),
  from: At, until: At, locationCode: title, reservedCapacity: z.array(StationCapacity).min(1).max(3),
  occupiedCapacity: z.array(StationCapacity).max(3), handoverId: Id.nullable(), positionIds: z.array(Id).max(100),
  receivedAt: At.nullable(), releasedAt: At.nullable(), qualificationEvidence: z.array(QualificationReference).max(100), evidence: TransportEvidence }).strict();
export type StationStay = z.infer<typeof StationStaySchema>;
export const SaveStationStay = StationStaySchema.pick({ stationId: true, waybillId: true, receiverCommissionId: true, from: true, until: true,
  locationCode: true, reservedCapacity: true, evidence: true }).extend({ operationId: Id, id: Id.optional(), expectedRevision: expected, expectedStationRevision: TransportRevision,
    receiverExecution: HandoverExecutionReference.optional(), sharedBoxId: Id.optional() }).strict();
export const StationTaskLine = z.object({ positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity }).strict();
export const StationTaskSchema = z.object({ ...stamp, orderId: Id, stationId: Id, stationRevision: TransportRevision, stayId: Id,
  projectTransfer: ProjectTransferSnapshot.optional(), reverseTransfer: ReverseTransferSnapshot.optional(),
  outboundWaybillId: Id.nullable(), qualityId: Id.nullable(),
  state: z.enum(["draft", "scheduled", "accepted", "running", "paused", "completed", "cancelled"]), process: StationProcess,
  unit: CargoQuantityUnit, lines: z.array(StationTaskLine).min(1).max(100), from: At, until: At, priority: z.number().int().min(1).max(5),
  assignedUserIds: z.array(PlatformId).min(1).max(50), equipment: z.array(TransportReference).min(1).max(50), training: z.array(TransportReference).min(1).max(100),
  predecessorIds: z.array(Id).max(100), completed: z.array(z.object({ positionId: Id, quantity: TransportQuantity }).strict()).max(100),
  scheduleStatus: z.enum(["within_window", "overrun"]), scheduleIssues: z.array(z.string().min(1).max(500)).max(30),
  safetyReview: z.object({ evaluatedAt: At, qualifications: z.array(QualificationReference).max(100), equipmentEvidence: z.array(TransportReference).max(1000), node: SafetyGate }).strict().nullable(),
  occurrences: z.array(z.object({ operationId: Id, action: z.enum(["accept", "start", "pause", "resume", "progress", "complete", "cancel"]),
    occurredAt: At, recordedAt: At, userId: PlatformId, evidence: TransportEvidence }).strict()).max(1000), evidence: TransportEvidence }).strict();
export type StationTask = z.infer<typeof StationTaskSchema>;
export const SaveStationTask = StationTaskSchema.pick({ stayId: true, outboundWaybillId: true, qualityId: true, process: true, unit: true, lines: true, from: true, until: true, priority: true,
  assignedUserIds: true, equipment: true, training: true, predecessorIds: true, evidence: true }).extend({ operationId: Id, id: Id.optional(), expectedRevision: expected }).strict();
export const StationAction = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const StationTaskAction = StationAction.extend({ occurredAt: At }).strict();
export const StationTaskProgress = StationTaskAction.extend({ completed: z.array(z.object({ positionId: Id, quantity: TransportQuantity }).strict()).max(100) }).strict();
