/** 整条已确认计划的ETA按原货物流衔接；预计时间不改变合同承诺、班期或实际发到事实。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { TransportEvidence, TransportMode, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { PlanFlow, PlanSegment } from "../transport-plans/contracts";
const At = z.string().datetime(), Text = z.string().trim().min(1).max(160), Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const EtaReference = z.object({ kind: z.enum(["order", "plan", "project_plan", "project", "transport", "waybill", "trip"]),
  id: Id, revision: TransportRevision }).strict();
export type EtaReference = z.infer<typeof EtaReference>;
export const EtaTimingBasis = z.object({ segmentId: Id, route: TransportReference, legIndex: z.number().int().min(0).max(29),
  bufferMinutes: z.number().int().min(0).max(525600), evidence: TransportEvidence }).strict();
export const PreviewPlanEta = z.object({ orderId: Id, expectedOrderRevision: TransportRevision, planId: Id, expectedPlanRevision: TransportRevision,
  timing: z.array(EtaTimingBasis).min(1).max(100) }).strict();
export type PreviewPlanEta = z.infer<typeof PreviewPlanEta>;
export const PreparePlanEta = z.object({ orderId: Id }).strict();
export const EtaTimingChoice = z.object({ route: TransportReference, legIndex: z.number().int().min(0).max(29), title: Text,
  handlingMinutes: z.number().int().min(0).nullable(), travelMinutes: z.number().int().min(0).nullable() }).strict();
export const EtaPlanSource = z.object({ planId: Id, revision: TransportRevision, version: TransportRevision, projectId: Id.nullable(),
  visibility: z.enum(["contract", "coordination"]), segments: z.array(PlanSegment.extend({ fromTitle: Text, toTitle: Text,
    timingChoices: z.array(EtaTimingChoice) }).strict()).max(100),
  flows: z.array(PlanFlow.extend({ hasHiddenSources: z.boolean() }).strict()).max(500) }).strict();
export type EtaPlanSource = z.infer<typeof EtaPlanSource>;
export const PlanEtaPreparation = z.object({ enterpriseId: Id, orderId: Id, orderRevision: TransportRevision, orderNumber: Text,
  plans: z.array(EtaPlanSource), issues: z.array(TransportEvidence).max(100) }).strict();
export type PlanEtaPreparation = z.infer<typeof PlanEtaPreparation>;
export const EtaFlow = z.object({ flowId: Id, segmentId: Id, title: Text, mode: TransportMode, from: TransportReference, to: TransportReference,
  segmentTitle: Text, fromTitle: Text, toTitle: Text, cargo: PlanFlow.shape.cargo, sources: PlanFlow.shape.sources, hasHiddenSources: z.boolean(),
  sourceFlowIds: z.array(Id).max(100), readyAt: At.nullable(), handlingMinutes: z.number().int().min(0).nullable(), bufferMinutes: z.number().int().min(0),
  departureAt: At.nullable(), arrivalAt: At.nullable(), waitingMinutes: z.number().min(0).nullable(), travelMinutes: z.number().min(0).nullable(),
  status: z.enum(["actual", "estimated", "needs_review"]), basis: z.enum(["actual_arrival", "assigned_trip", "next_schedule", "registered_road_time", "unavailable"]),
  plannedArrivalAt: At, late: z.boolean().nullable(), schedule: TransportReference.nullable(), tripIds: z.array(Id).max(1000),
  issues: z.array(TransportEvidence).max(100), references: z.array(EtaReference).max(5000) }).strict();
export type EtaFlow = z.infer<typeof EtaFlow>;
export const PlanEtaPreview = z.object({ tenantId: PlatformId, enterpriseId: Id, orderId: Id, projectId: Id.nullable(), planId: Id,
  orderNumber: Text, planVersion: TransportRevision,
  request: PreviewPlanEta, method: z.literal("original-plan-eta-v1"), evaluatedAt: At, basisHash: Hash,
  visibility: z.enum(["contract", "coordination"]), coverage: z.enum(["complete", "limited"]),
  promisedArrivalAt: At.nullable(), plannedArrivalAt: At, latestEstimatedArrivalAt: At.nullable(), late: z.boolean().nullable(),
  status: z.enum(["actual", "estimated", "needs_review"]), flows: z.array(EtaFlow).max(500), issues: z.array(TransportEvidence).max(100),
  references: z.array(EtaReference).max(100000) }).strict();
export type PlanEtaPreview = z.infer<typeof PlanEtaPreview>;
export const SavePlanEta = z.object({ operationId: Id, request: PreviewPlanEta, observedBasisHash: Hash, evidence: TransportEvidence }).strict();
export const PlanEtaObservation = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: z.literal(1),
  createdBy: PlatformId, createdAt: At, preview: PlanEtaPreview, evidence: TransportEvidence }).strict();
export type PlanEtaObservation = z.infer<typeof PlanEtaObservation>;
export const PlanEtaQuery = z.object({ orderId: Id.optional(), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type PlanEtaQuery = z.infer<typeof PlanEtaQuery>;
export const PlanEtaPage = z.object({ rows: z.array(PlanEtaObservation), total: z.number().int().min(0) }).strict();
export const PlanEtaReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, etaId: Id, revision: z.literal(1), action: z.literal("save_plan_eta") }).strict();
export type PlanEtaReceipt = z.infer<typeof PlanEtaReceipt>;
export const PlanEtaReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: PlanEtaReceipt }).strict()]);
