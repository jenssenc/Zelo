/** 运力预测保存准确窗口、同单位来源和完整性；接口不能接收前端自报的需求/容量总额。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { TransportCapacity, TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
const At = z.string().datetime(), Hash = z.string().regex(/^[a-f0-9]{64}$/), Text = z.string().trim().min(1).max(160);
const Decimal = z.string().regex(/^(0|[1-9]\d*)(\.\d{1,8})?$/), Signed = z.string().regex(/^-?(0|[1-9]\d*)(\.\d{1,8})?$/);
export const ForecastWindow = z.object({ from: At, until: At }).strict();
export const ForecastCoverage = z.enum(["complete", "incomplete", "not_connected"]);
export const ForecastReference = z.object({ kind: z.enum(["order", "plan", "project_plan", "commission", "waybill", "trip", "transport", "capacity", "booking", "safety", "forecast"]),
  id: Id, revision: TransportRevision }).strict();
export type ForecastReference = z.infer<typeof ForecastReference>;
export const ForecastTask = z.enum(["all", "self", "commission", "direct_contract"]);
export const ForecastScope = z.object({ mode: TransportMode, unit: TransportCapacity.shape.unit, region: Text.nullable(),
  route: z.object({ from: TransportReference, to: TransportReference }).strict().nullable(), task: ForecastTask, window: ForecastWindow }).strict();
export type ForecastScope = z.infer<typeof ForecastScope>;
export const PreviewCapacityForecast = z.object({ scope: ForecastScope }).strict();
export const ForecastDemandFact = z.object({ key: Text, title: Text, task: ForecastTask.exclude(["all"]), reference: ForecastReference,
  projectId: Id.nullable(), orderId: Id, segmentId: Id, flowId: Id.nullable(), lineId: Id, at: At,
  mode: TransportMode, unit: TransportCapacity.shape.unit, quantity: TransportQuantity.nullable(), dispatchedQuantity: TransportQuantity.nullable(), pendingQuantity: TransportQuantity.nullable(),
  region: Text.nullable(), route: z.object({ from: TransportReference, to: TransportReference }).strict(), evidence: TransportEvidence,
  references: z.array(ForecastReference).max(10000) }).strict();
export type ForecastDemandFact = z.infer<typeof ForecastDemandFact>;
export const ForecastCapacityFact = z.object({ key: Text, title: Text, reference: ForecastReference, mode: TransportMode, unit: TransportCapacity.shape.unit,
  resourceKey: Text, resourceKeys: z.array(Text).min(1).max(200), at: At, window: ForecastWindow, region: Text.nullable(), route: z.object({ from: TransportReference, to: TransportReference }).strict().nullable(),
  declared: TransportQuantity.nullable(), confirmed: TransportQuantity.nullable(), unavailable: TransportQuantity.nullable(),
  occupied: TransportQuantity.nullable(), awaitingConfirmation: TransportQuantity.nullable(), evidence: TransportEvidence,
  references: z.array(ForecastReference).max(10000) }).strict();
export type ForecastCapacityFact = z.infer<typeof ForecastCapacityFact>;
export const ForecastPeriodSource = z.object({ window: ForecastWindow, coverage: ForecastCoverage,
  demand: z.array(ForecastDemandFact).max(20000), evidence: TransportEvidence }).strict();
export const CapacityForecastSource = z.object({ tenantId: PlatformId, enterpriseId: Id, scope: ForecastScope, observedAt: At, sourceVersion: Text,
  scopeReferences: z.array(ForecastReference).max(10),
  unmappedCapacityReferences: z.array(ForecastReference).max(20000).default([]),
  demandCoverage: ForecastCoverage, capacityCoverage: ForecastCoverage, demand: z.array(ForecastDemandFact).max(20000),
  capacities: z.array(ForecastCapacityFact).max(10000), periods: z.array(ForecastPeriodSource).length(4),
  historicalForecasts: z.array(z.object({ reference: ForecastReference, scope: ForecastScope, predicted: Decimal, madeAt: At }).strict()).max(100),
  missing: z.array(TransportEvidence).max(100) }).strict();
export type CapacityForecastSource = z.infer<typeof CapacityForecastSource>;
export const CapacityForecastPreview = z.object({ tenantId: PlatformId, enterpriseId: Id, scope: ForecastScope, method: z.literal("four-period-mean-v1"),
  basisHash: Hash, evaluatedAt: At, sourceVersion: Text, status: z.enum(["estimated", "insufficient_samples", "incomplete_source"]),
  confirmedDemand: Decimal.nullable(), dispatchedDemand: Decimal.nullable(), pendingDemand: Decimal.nullable(), baseline: Decimal.nullable(), expectedDemand: Decimal.nullable(), sampleCount: z.number().int().min(0).max(4),
  periods: z.array(z.object({ window: ForecastWindow, coverage: ForecastCoverage, quantity: Decimal.nullable(), references: z.array(ForecastReference).max(20000) }).strict()).length(4),
  supply: z.object({ declared: Decimal.nullable(), confirmed: Decimal.nullable(), unavailable: Decimal.nullable(), totalAvailable: Decimal.nullable(),
    occupied: Decimal.nullable(), remaining: Decimal.nullable(), awaitingConfirmation: Decimal.nullable() }).strict(),
  gap: Signed.nullable(), alert: z.enum(["shortage", "surplus", "balanced", "needs_review"]),
  errors: z.array(z.object({ reference: ForecastReference, window: ForecastWindow, predicted: Decimal, actual: Decimal.nullable(), error: Signed.nullable() }).strict()).max(100),
  missing: z.array(TransportEvidence).max(100), references: z.array(ForecastReference).max(100000),
  demandDetails: z.array(ForecastDemandFact).max(20000), capacityDetails: z.array(ForecastCapacityFact).max(10000) }).strict();
export type CapacityForecastPreview = z.infer<typeof CapacityForecastPreview>;
export const ForecastOutcome = z.object({ forecastId: Id, forecastRevision: TransportRevision, evaluatedAt: At, basisHash: Hash,
  status: z.enum(["ready", "unresolved"]),
  tasks: z.array(z.object({ key: Text, title: Text, reference: ForecastReference, expected: TransportQuantity.nullable(),
    completed: Decimal.nullable(), state: z.enum(["completed", "cancelled", "unresolved"]) }).strict()).max(20000),
  capacities: z.array(z.object({ title: Text, reference: ForecastReference, state: z.enum(["completed", "cancelled", "unresolved"]) }).strict()).max(10000),
  references: z.array(ForecastReference).max(100000), missing: z.array(TransportEvidence).max(100) }).strict();
export type ForecastOutcome = z.infer<typeof ForecastOutcome>;
export const CapacityForecastSchema = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: TransportRevision,
  state: z.enum(["open", "handling", "resolved"]), preview: CapacityForecastPreview, createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At,
  evidence: TransportEvidence, handling: z.array(z.object({ by: PlatformId, at: At, action: z.enum(["supplement", "reroute", "reschedule", "decline", "observe"]), evidence: TransportEvidence }).strict()).max(100),
  resolution: z.object({ forecastId: Id, revision: TransportRevision, basisHash: Hash, by: PlatformId, at: At, evidence: TransportEvidence }).strict().nullable(),
  closure: z.object({ outcome: ForecastOutcome, by: PlatformId, at: At, evidence: TransportEvidence }).strict().nullable() }).strict();
export type CapacityForecast = z.infer<typeof CapacityForecastSchema>;
export const CapacityForecastQuery = z.object({ state: CapacityForecastSchema.shape.state.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type CapacityForecastQuery = z.infer<typeof CapacityForecastQuery>;
export const SaveCapacityForecast = z.object({ operationId: Id, request: PreviewCapacityForecast, observedBasisHash: Hash, evidence: TransportEvidence }).strict();
export const HandleCapacityForecast = z.object({ operationId: Id, expectedRevision: TransportRevision, action: CapacityForecastSchema.shape.handling.element.shape.action, evidence: TransportEvidence }).strict();
export const ResolveCapacityForecast = z.object({ operationId: Id, expectedRevision: TransportRevision, replacementId: Id, expectedReplacementRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const PreviewForecastClosure = z.object({ expectedRevision: TransportRevision }).strict();
export const CloseCapacityForecast = PreviewForecastClosure.extend({ operationId: Id, observedBasisHash: Hash, evidence: TransportEvidence }).strict();
export const CapacityForecastReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, forecastId: Id, revision: TransportRevision,
  state: CapacityForecastSchema.shape.state, action: z.enum(["save_forecast", "handle_forecast", "resolve_forecast", "close_forecast"]) }).strict();
export type CapacityForecastReceipt = z.infer<typeof CapacityForecastReceipt>;
export const CapacityForecastReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: CapacityForecastReceipt }).strict()]);
export const CapacityForecastPage = z.object({ rows: z.array(CapacityForecastSchema), total: z.number().int().min(0) }).strict();
