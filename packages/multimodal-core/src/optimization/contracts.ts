/** 优化结果保存原输入版本、候选和选择；建议不产生运力占用，也不改变客户合同。 */
import { z } from "zod";
import { BillingMoney } from "../billing/contracts";
import { TransportEvidence, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { AssignWaybill, CapacityUse } from "../waybills/contracts";

const Id = z.string().uuid(), At = z.string().datetime(), Text = z.string().trim().min(1).max(160);
export const OPTIMIZATION_PERMISSIONS = ["optimization:read", "optimization:manage", "optimization:adopt"] as const;
export type OptimizationPermission = typeof OPTIMIZATION_PERMISSIONS[number];
export const OptimizationMethod = z.literal("dispatch-candidates-v1");
export const OptimizationReference = z.object({ kind: z.enum(["order", "plan", "project_plan", "commission", "waybill", "trip", "transport", "safety", "position", "reservation", "hold", "capacity", "qualification"]),
  id: Id, revision: TransportRevision }).strict();
export type OptimizationReference = z.infer<typeof OptimizationReference>;
export const OptimizationIssue = z.object({ code: Text, message: TransportEvidence }).strict();
export const DispatchCandidate = z.object({ tripId: Id, tripRevision: TransportRevision, number: Text,
  state: z.enum(["eligible", "needs_review", "rejected"]), issues: z.array(OptimizationIssue).max(100),
  departureAt: At, arrivalAt: At, waitingMinutes: z.number().min(0), travelMinutes: z.number().min(0),
  capacities: z.array(CapacityUse).max(700),
  cost: z.object({ status: z.enum(["known", "not_connected", "unavailable"]), currency: z.literal("CNY"), amount: BillingMoney.nullable(),
    evidence: TransportEvidence.nullable(), sourceRevision: Text.nullable() }).strict(),
  references: z.array(OptimizationReference).max(3000), rank: z.number().int().positive().nullable()
}).strict();
export type DispatchCandidate = z.infer<typeof DispatchCandidate>;
export const PreviewDispatch = z.object({ waybillId: Id, expectedWaybillRevision: TransportRevision,
  readyAt: At, handlingMinutes: z.number().int().min(0).max(525600), bufferMinutes: z.number().int().min(0).max(525600),
  handlingEvidence: TransportEvidence, sort: z.enum(["earliest_arrival", "lowest_known_cost"]) }).strict();
export type PreviewDispatch = z.infer<typeof PreviewDispatch>;
export const DispatchPreview = z.object({ method: OptimizationMethod, tenantId: z.string().min(1).max(191), enterpriseId: Id,
  waybillId: Id, waybillRevision: TransportRevision, orderId: Id, planId: Id, projectId: Id.nullable(), evaluatedAt: At,
  request: PreviewDispatch, readyForDepartureAt: At, promisedArrivalAt: At.nullable(), planArrivalAt: At, latestEstimatedArrivalAt: At.nullable(),
  basisHash: z.string().regex(/^[a-f0-9]{64}$/), references: z.array(OptimizationReference).max(10000),
  issues: z.array(OptimizationIssue).max(100), candidates: z.array(DispatchCandidate).max(200),
  coverage: z.enum(["complete", "limited"]), allocations: z.array(AssignWaybill.shape.allocations.element).max(100),
  currentAssignment: z.object({ tripId: Id.nullable(), state: z.string().min(1).max(32) }).strict()
}).strict();
export type DispatchPreview = z.infer<typeof DispatchPreview>;
export const SaveDispatchRun = z.object({ operationId: Id, request: PreviewDispatch, observedBasisHash: DispatchPreview.shape.basisHash,
  evidence: TransportEvidence }).strict();
export const SelectDispatchCandidate = z.object({ operationId: Id, expectedRevision: TransportRevision, tripId: Id,
  observedBasisHash: DispatchPreview.shape.basisHash, evidence: TransportEvidence }).strict();
export const DiscardDispatchRun = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const RecordDispatchResult = DiscardDispatchRun.extend({ assignmentOperationId: Id }).strict();
export const DispatchResult = z.object({ operationId: Id, waybillId: Id, revision: TransportRevision, assignedAt: At,
  recordedBy: z.string().min(1).max(191), sourceActorId: z.string().min(1).max(191) }).strict();
export const DispatchRunSchema = z.object({ id: Id, tenantId: z.string().min(1).max(191), enterpriseId: Id,
  revision: TransportRevision, state: z.enum(["prepared", "selected", "adopted", "discarded"]),
  createdBy: z.string().min(1).max(191), createdAt: At, updatedBy: z.string().min(1).max(191), updatedAt: At,
  preview: DispatchPreview, selectedTripId: Id.nullable(), selectedBy: z.string().min(1).max(191).nullable(), selectedAt: At.nullable(),
  evidence: TransportEvidence, execution: z.enum(["not_submitted", "original_recorded"]), result: DispatchResult.nullable() }).strict();
export type DispatchRun = z.infer<typeof DispatchRunSchema>;
export const OptimizationQuery = z.object({ waybillId: Id.optional(), state: DispatchRunSchema.shape.state.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type OptimizationQuery = z.infer<typeof OptimizationQuery>;
export const OptimizationPage = z.object({ rows: z.array(DispatchRunSchema), total: z.number().int().min(0) }).strict();
export const OptimizationReceiptSchema = z.object({ operationId: Id, tenantId: z.string().min(1).max(191), enterpriseId: Id,
  action: z.enum(["save_dispatch", "select_dispatch", "discard_dispatch", "record_dispatch_result"]),
  runId: Id, revision: TransportRevision, state: DispatchRunSchema.shape.state, waybillId: Id }).strict();
export type OptimizationReceipt = z.infer<typeof OptimizationReceiptSchema>;
export const OptimizationReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: OptimizationReceiptSchema }).strict()
]);
export const AssignmentPreparation = z.object({ runId: Id, runRevision: TransportRevision, waybillId: Id,
  command: AssignWaybill.omit({ operationId: true }), execution: z.literal("not_submitted") }).strict();
export type AssignmentPreparation = z.infer<typeof AssignmentPreparation>;
export const EtaLegInput = z.object({ from: TransportReference, to: TransportReference, handlingMinutes: z.number().int().min(0),
  bufferMinutes: z.number().int().min(0), departures: z.array(z.object({ reference: TransportReference, departureAt: At, arrivalAt: At,
    cutoffAt: At.nullable() }).strict()), travelMinutes: z.number().int().min(0).nullable(), scheduled: z.boolean() }).strict();
export type EtaLegInput = z.infer<typeof EtaLegInput>;
