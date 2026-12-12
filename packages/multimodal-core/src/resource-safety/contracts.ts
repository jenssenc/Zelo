/** 安全维护及检验的同源合同；技术凭证来自责任方，本模块不操作硬件、不替代专业安全结论。 */
import { z } from "zod";
import { TransportEvidence, TransportMode, TransportReference, TransportRevision, TransportSource } from "../transport-resources/contracts";
import { InspectionMaterialDraft } from "./material-contracts";

const Id = z.string().uuid(), PlatformId = z.string().min(1).max(191), At = z.string().datetime();
export const SafetyDecimal = z.string().regex(/^-?(0|[1-9]\d{0,11})(\.\d{1,6})?$/);
export const SafetyKind = z.enum(["standard", "equipment", "plan", "inspection", "maintenance", "unavailability", "driver_work", "training", "driver_policy"]);
export type SafetyKind = z.infer<typeof SafetyKind>;
export const SafetyTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("transport"), reference: TransportReference }).strict(),
  z.object({ kind: z.literal("equipment"), reference: TransportReference }).strict()
]);
export type SafetyTarget = z.infer<typeof SafetyTarget>;
export const InspectionCriterion = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/), title: z.string().trim().min(1).max(160),
  valueType: z.enum(["decimal", "pass_fail"]), unit: z.string().trim().min(1).max(40),
  minimum: SafetyDecimal.nullable(), maximum: SafetyDecimal.nullable(), required: z.boolean(),
  samplesRequired: z.number().int().min(1).max(10000), method: z.string().trim().min(1).max(1000)
}).strict();
export const InspectionStandard = z.object({
  kind: z.literal("standard"), purpose: z.enum(["resource_safety", "cargo_quality"]),
  cargoCategories: z.array(z.string().trim().min(1).max(100)).max(50), modes: z.array(TransportMode).max(4),
  criteria: z.array(InspectionCriterion).min(1).max(100), samplingMethod: z.string().trim().min(1).max(1000),
  validFrom: At, validUntil: At.nullable(), authorityEvidence: TransportEvidence
}).strict();
export type InspectionStandard = z.infer<typeof InspectionStandard>;
export const StationEquipment = z.object({
  kind: z.literal("equipment"), node: TransportReference, category: z.enum(["handling", "storage", "monitoring", "safety", "other"]),
  registry: z.string().trim().min(1).max(80), identifier: z.string().trim().min(1).max(120),
  specification: z.string().trim().min(1).max(1000), operatorName: z.string().trim().min(1).max(160), operatingEvidence: TransportEvidence
}).strict();
export const InspectionPlan = z.object({
  kind: z.literal("plan"), target: SafetyTarget, standard: TransportReference,
  nextDueAt: At, intervalDays: z.number().int().min(1).max(36500).nullable(), ownerUserId: PlatformId, instruction: TransportEvidence
}).strict();
export const InspectionObservation = z.object({ code: z.string().trim().min(1).max(64), unit: z.string().trim().min(1).max(40),
  values: z.array(z.string().regex(/^(?:pass|fail|-?(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?)$/).nullable()).max(10000), evidence: TransportEvidence }).strict();
export const InspectionOutcome = z.enum(["passed", "needs_review", "failed"]);
export const InspectionEvaluation = z.object({ outcome: InspectionOutcome,
  findings: z.array(z.object({ code: z.string(), outcome: InspectionOutcome, reasons: z.array(z.string()) }).strict()),
  requiresCargoIsolation: z.boolean(), methodVersion: z.literal("criterion-v1") }).strict();
export type InspectionEvaluation = z.infer<typeof InspectionEvaluation>;
export const InspectionExecution = z.object({
  kind: z.literal("inspection"), target: SafetyTarget, plan: TransportReference, performedAt: At, performedBy: z.string().trim().min(1).max(160),
  responsiblePartyId: Id.nullable(), professionalEvidence: TransportEvidence,
  observations: z.array(InspectionObservation).max(100), evaluation: InspectionEvaluation.nullable()
}).strict();
export const MaintenanceJob = z.object({
  kind: z.literal("maintenance"), target: SafetyTarget, failedInspection: TransportReference.nullable(),
  severity: z.enum(["low", "medium", "high", "critical"]), defect: TransportEvidence, ownerUserId: PlatformId,
  plannedFrom: At, plannedUntil: At, emergencyPlan: TransportEvidence,
  startedAt: At.nullable(), completedAt: At.nullable(), completionEvidence: TransportEvidence.nullable(),
  reviewedAt: At.nullable(), reviewedBy: PlatformId.nullable(), reviewInspection: TransportReference.nullable(), reviewEvidence: TransportEvidence.nullable()
}).strict();
export const ResourceUnavailability = z.object({
  kind: z.literal("unavailability"), target: SafetyTarget, from: At, plannedUntil: At.nullable(),
  reason: TransportEvidence, ownerUserId: PlatformId, releasedAt: At.nullable(), releaseEvidence: TransportEvidence.nullable()
}).strict();
export const DriverWorkRecord = z.object({
  kind: z.literal("driver_work"), driver: TransportReference, phase: z.enum(["planned", "actual"]),
  activity: z.enum(["driving", "work", "rest"]), from: At, until: At,
  verified: z.boolean(), verifier: z.string().trim().min(1).max(160).nullable(), verificationEvidence: TransportEvidence.nullable()
}).strict();
export type DriverWorkRecord = z.infer<typeof DriverWorkRecord>;
export const SafetyTraining = z.object({
  kind: z.literal("training"), node: TransportReference, course: z.string().trim().min(1).max(160), instructor: z.string().trim().min(1).max(160),
  participants: z.array(PlatformId).min(1).max(500), heldAt: At, validUntil: At.nullable(), proof: TransportEvidence
}).strict();
export const DriverPolicy = z.object({
  kind: z.literal("driver_policy"), maximumDutyMinutes24h: z.number().int().min(1).max(1440), maximumDrivingMinutes24h: z.number().int().min(1).max(1440),
  minimumRestMinutesBeforeDuty: z.number().int().min(1).max(1440), validFrom: At, validUntil: At.nullable(), authorityEvidence: TransportEvidence
}).strict();
export type DriverPolicy = z.infer<typeof DriverPolicy>;
export const SafetyData = z.discriminatedUnion("kind", [InspectionStandard, StationEquipment, InspectionPlan, InspectionExecution,
  MaintenanceJob, ResourceUnavailability, DriverWorkRecord, SafetyTraining, DriverPolicy]);
export type SafetyData = z.infer<typeof SafetyData>;
export const SafetyState = z.enum(["draft", "active", "recorded", "in_progress", "completed", "reviewed", "retired", "released", "deleted"]);
export const SafetyRecordSchema = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id.nullable(), kind: SafetyKind,
  title: z.string().trim().min(1).max(160), revision: TransportRevision, state: SafetyState, activeVersion: TransportRevision.nullable(),
  data: SafetyData, source: TransportSource, connectionStatus: z.literal("not_connected"),
  createdBy: PlatformId, updatedBy: PlatformId, createdAt: At, updatedAt: At, decisionEvidence: TransportEvidence.nullable(),
  materialDraft: InspectionMaterialDraft.optional() }).strict();
export type SafetyRecord = z.infer<typeof SafetyRecordSchema>;
export const SaveSafetyRecord = z.object({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2),
  enterpriseId: Id.nullable(), title: z.string().trim().min(1).max(160), data: SafetyData, source: TransportSource }).strict();
export const SafetyAction = z.enum(["activate", "record", "retire", "delete_draft", "start", "complete", "review", "release"]);
export type SafetyAction = z.infer<typeof SafetyAction>;
export const DecideSafetyRecord = z.object({ operationId: Id, expectedRevision: TransportRevision, action: SafetyAction, evidence: TransportEvidence,
  occurredAt: At.nullable(), reviewInspection: TransportReference.nullable() }).strict();
export const SafetyQuery = z.object({ enterpriseId: Id.optional(), kind: SafetyKind, state: SafetyState.optional(), targetId: Id.optional(),
  search: z.string().trim().max(160).optional(), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type SafetyQuery = z.infer<typeof SafetyQuery>;
export const SafetyPage = z.object({ rows: z.array(SafetyRecordSchema), total: z.number().int().min(0) }).strict();
export const SafetyReceiptSchema = z.object({ operationId: Id, action: z.enum(["save", ...SafetyAction.options]), safety: SafetyRecordSchema }).strict();
export type SafetyReceipt = z.infer<typeof SafetyReceiptSchema>;
export const SafetyReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: SafetyReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const RESOURCE_SAFETY_PERMISSIONS = ["resource-safety:read", "resource-safety:manage", "resource-safety:review"] as const;
export type ResourceSafetyPermission = typeof RESOURCE_SAFETY_PERMISSIONS[number];
export const SafetyGate = z.object({ state: z.enum(["eligible", "blocked", "needs_review"]), reasons: z.array(z.string()),
  evidence: z.array(TransportReference), evaluatedAt: At, methodVersion: z.literal("resource-safety-v1") }).strict();
export type SafetyGate = z.infer<typeof SafetyGate>;
export const SafetyReadinessQuery = z.object({ from: At, until: At, driverPolicy: TransportReference.optional(), activity: z.enum(["driving", "work"]).optional() }).strict();
export const SafetyImpactLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("not_connected") }).strict(),
  z.object({ status: z.literal("connected"), rows: z.array(z.object({ waybillId: Id, reference: z.string(), state: z.string(), startsAt: At, endsAt: At.nullable() }).strict()) }).strict()
]);
export type SafetyImpactLookup = z.infer<typeof SafetyImpactLookup>;

export function safetyTarget(data: SafetyData): SafetyTarget | undefined {
  if ("target" in data) return data.target;
  if (data.kind === "driver_work") return { kind: "transport", reference: data.driver };
  if (data.kind === "equipment" || data.kind === "training") return { kind: "transport", reference: data.node };
  return undefined;
}
