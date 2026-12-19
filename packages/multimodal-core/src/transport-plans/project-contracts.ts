/** 项目计划和货物使用原计划表；项目归属与真实合同/保管企业分开，历史单合同合同保持闭合。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { TransportEvidence, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { CargoBalance, CargoBatchSchema, CargoHoldSchema, CargoLine, CargoMeasurement, CargoMovementSchema, CargoPositionSchema, CargoReservationSchema, PlanFlow, PlanSegment, RestructureCargo } from "./contracts";
import { ProjectTransferSnapshot } from "./project-execution-contracts";
const At = z.string().datetime(), expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
const stamp = { id: Id, tenantId: PlatformId, projectId: Id, revision: TransportRevision, createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At };
export const ProjectPlanBinding = z.object({ orderId: Id, orderRevision: TransportRevision, quoteId: Id, quoteVersion: TransportRevision,
  scopeId: Id, scopeRevision: TransportRevision, flowIds: z.array(Id).min(1).max(500) }).strict();
export const ProjectPlanApproval = z.object({ orderId: Id, enterpriseId: Id, orderRevision: TransportRevision, by: PlatformId, at: At, evidence: TransportEvidence }).strict();
export const ProjectPlanSchema = z.object({ ...stamp, state: z.enum(["draft", "confirmed", "superseded"]), version: TransportRevision,
  configurationRevision: TransportRevision, basePlanId: Id.nullable(), segments: z.array(PlanSegment).min(1).max(100), flows: z.array(PlanFlow).min(1).max(500),
  bindings: z.array(ProjectPlanBinding).min(1).max(1000), approvals: z.array(ProjectPlanApproval).max(1000), evidence: TransportEvidence,
  confirmedAt: At.nullable() }).strict();
export type ProjectPlan = z.infer<typeof ProjectPlanSchema>;
export const SaveProjectPlan = z.object({ operationId: Id, projectId: Id, expectedProjectRevision: TransportRevision, id: Id.optional(), expectedRevision: expected,
  basePlanId: Id.nullable(), segments: ProjectPlanSchema.shape.segments, flows: ProjectPlanSchema.shape.flows, bindings: ProjectPlanSchema.shape.bindings, evidence: TransportEvidence }).strict();
export const ConfirmProjectPlan = z.object({ operationId: Id, expectedRevision: TransportRevision, orderIds: z.array(Id).min(1).max(1000), evidence: TransportEvidence }).strict();
export const ProjectBatchSchema = CargoBatchSchema.omit({ enterpriseId: true, orderId: true }).extend({ projectId: Id }).strict();
export const ProjectPositionSchema = CargoPositionSchema.omit({ enterpriseId: true, orderId: true, reverseCustody: true }).extend({ projectId: Id, custodianEnterpriseId: Id, contractId: Id,
  sourceFlowId: Id.nullable(), receivingFlowId: Id.optional(), receivingCommissionId: Id.optional() }).strict();
export const ProjectMovementSchema = CargoMovementSchema.omit({ enterpriseId: true, orderId: true, reverseActorEnterpriseId: true }).extend({ projectId: Id, actorEnterpriseId: Id.nullable(), contractId: Id,
  projectTransfer: ProjectTransferSnapshot.optional() }).strict();
export const ProjectReservationSchema = CargoReservationSchema.omit({ enterpriseId: true, orderId: true, reverseAllocation: true }).extend({ projectId: Id, executorEnterpriseId: Id, contractId: Id,
  flowId: Id.optional(), sourceFlowId: Id.nullable().optional(), commissionId: Id.nullable().optional() }).strict();
export const ProjectHoldSchema = CargoHoldSchema.omit({ enterpriseId: true, orderId: true, reverseResponsibleEnterpriseId: true }).extend({ projectId: Id, responsibleEnterpriseId: Id, contractId: Id,
  projectTransfer: ProjectTransferSnapshot.optional() }).strict();
export type ProjectBatch = z.infer<typeof ProjectBatchSchema>;
export type ProjectPosition = z.infer<typeof ProjectPositionSchema>;
export type ProjectMovement = z.infer<typeof ProjectMovementSchema>;
export type ProjectReservation = z.infer<typeof ProjectReservationSchema>;
export type ProjectHold = z.infer<typeof ProjectHoldSchema>;
export const ProjectPlanRecordKind = z.enum(["plan", "batch", "position", "movement", "reservation", "hold"]);
export type ProjectPlanRecordKind = z.infer<typeof ProjectPlanRecordKind>;
export const ProjectPlanRecordSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("plan"), value: ProjectPlanSchema }).strict(),
  z.object({ kind: z.literal("batch"), value: ProjectBatchSchema }).strict(), z.object({ kind: z.literal("position"), value: ProjectPositionSchema }).strict(),
  z.object({ kind: z.literal("movement"), value: ProjectMovementSchema }).strict(), z.object({ kind: z.literal("reservation"), value: ProjectReservationSchema }).strict(),
  z.object({ kind: z.literal("hold"), value: ProjectHoldSchema }).strict()]);
export type ProjectPlanRecord = z.infer<typeof ProjectPlanRecordSchema>;
export interface ProjectPlanRecordMap { plan: ProjectPlan; batch: ProjectBatch; position: ProjectPosition; movement: ProjectMovement; reservation: ProjectReservation; hold: ProjectHold }
export type ProjectPlanRecordOf<Kind extends ProjectPlanRecordKind> = ProjectPlanRecordMap[Kind];
export const ProjectCargoLedger = z.object({ projectId: Id, projectRevision: TransportRevision, balances: z.array(CargoBalance),
  positions: z.array(ProjectPositionSchema), reservations: z.array(ProjectReservationSchema), holds: z.array(ProjectHoldSchema) }).strict();
export const ReceiveProjectCargo = z.object({ operationId: Id, projectId: Id, planId: Id, orderId: Id, expectedOrderRevision: TransportRevision,
  node: TransportReference, cargo: CargoLine, batchTitle: z.string().trim().min(1).max(160), receivedAt: At, measurement: CargoMeasurement, evidence: TransportEvidence }).strict();
export const ReserveProjectCargo = z.object({ operationId: Id, projectId: Id, planId: Id, orderId: Id, segmentId: Id,
  positionId: Id, expectedRevision: TransportRevision, quantity: TransportQuantity, evidence: TransportEvidence }).strict();
export const RestructureProjectCargo = RestructureCargo.extend({ projectId: Id }).strict();
export const ProjectPlansReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, projectId: Id,
  action: z.enum(["save_project_plan", "confirm_project_plan", "receive_project_cargo", "reserve_project_cargo", "release_project_reservation", "restructure_project_cargo"]),
  records: z.array(z.object({ kind: ProjectPlanRecordKind, id: Id, revision: TransportRevision, state: z.string().min(1).max(32) }).strict()).min(1).max(500) }).strict();
export type ProjectPlansReceipt = z.infer<typeof ProjectPlansReceiptSchema>;
export const ProjectPlansReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: ProjectPlansReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const ProjectPlansOverview = z.object({ projectId: Id, projectRevision: TransportRevision, mode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]),
  visibility: z.enum(["coordination", "contract"]), contracts: z.array(z.object({ orderId: Id, number: z.string(), scopeTitle: z.string(), scopeId: Id, scopeRevision: TransportRevision,
    orderRevision: TransportRevision, quoteId: Id, quoteVersion: TransportRevision, cargo: z.array(CargoLine.extend({ title: z.string().min(1).max(160) })), own: z.boolean() }).strict()),
  plans: z.array(z.object({ id: Id, revision: TransportRevision, version: TransportRevision, state: ProjectPlanSchema.shape.state, contractBasisCurrent: z.boolean(),
    segments: z.array(PlanSegment), flows: z.array(PlanFlow.pick({ id: true, segmentId: true }).extend({
      // 只投影当前可见批次的源头行；旧响应缺失时不能据此开放首接选择。
      title: PlanFlow.shape.title.optional(), cargo: PlanFlow.shape.cargo.optional(),
      originLines: z.array(CargoLine.pick({ lineId: true, unit: true })).optional()
    }).strict()), bindings: z.array(ProjectPlanBinding), approvals: z.array(ProjectPlanApproval) }).strict()) }).strict();
export const ProjectCargoView = z.discriminatedUnion("visibility", [
  z.object({ visibility: z.literal("coordination"), ledger: ProjectCargoLedger }).strict(),
  z.object({ visibility: z.literal("contract"), projectId: Id, positions: z.array(ProjectPositionSchema), reservations: z.array(ProjectReservationSchema), holds: z.array(ProjectHoldSchema) }).strict()
]);
export const ProjectPlanPreparation = SaveProjectPlan.omit({ operationId: true, evidence: true }).extend({ title: z.string(), contractLabels: z.array(z.object({ orderId: Id, label: z.string() }).strict()) }).strict();
