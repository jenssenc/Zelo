/** 原合同范围内的替代路径观察；建议不修改合同、计划、采购承诺或资源占用。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { BillingMoney } from "../billing/contracts";
import { TransportEvidence, TransportMode, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { OptimizationReference, DispatchCandidate } from "./contracts";
const At = z.string().datetime(), Text = z.string().trim().min(1).max(160);
export const RouteWeights = z.object({ arrival: z.number().int().min(0).max(100), cost: z.number().int().min(0).max(100), transfers: z.number().int().min(0).max(100) }).strict();
export const PreviewRouteSearch = z.object({ orderId: Id, expectedOrderRevision: TransportRevision,
  preference: z.object({ id: Id, revision: TransportRevision }).strict().optional(),
  sort: z.enum(["earliest_arrival", "lowest_known_cost", "fewest_transfers", "weighted"]), weights: RouteWeights.nullable(),
  maxLegs: z.number().int().min(1).max(12), bufferMinutes: z.number().int().min(0).max(525600), evidence: TransportEvidence }).strict();
export type PreviewRouteSearch = z.infer<typeof PreviewRouteSearch>;
export const RouteLegObservation = z.object({ route: TransportReference, legIndex: z.number().int().min(0).max(29), routeTitle: Text,
  mode: TransportMode, from: TransportReference, to: TransportReference, fromTitle: Text, toTitle: Text,
  readyAt: At.nullable(), departureAt: At.nullable(), arrivalAt: At.nullable(), handlingMinutes: z.number().int().min(0).nullable(),
  bufferMinutes: z.number().int().min(0), waitingMinutes: z.number().min(0).nullable(), travelMinutes: z.number().min(0).nullable(),
  schedule: TransportReference.nullable(), trip: z.object({ id: Id, revision: TransportRevision }).strict().nullable(),
  state: z.enum(["eligible", "needs_review", "rejected"]), issues: z.array(TransportEvidence).max(100), references: z.array(OptimizationReference).max(10000) }).strict();
export type RouteLegObservation = z.infer<typeof RouteLegObservation>;
export const RouteCandidate = z.object({ key: z.string().regex(/^[a-f0-9]{64}$/), legs: z.array(RouteLegObservation).min(1).max(12),
  state: z.enum(["eligible", "needs_review", "rejected"]), arrivalAt: At.nullable(), transfers: z.number().int().min(0).max(11),
  handlingMinutes: z.number().min(0).nullable(), waitingMinutes: z.number().min(0).nullable(), travelMinutes: z.number().min(0).nullable(),
  cost: DispatchCandidate.shape.cost, rank: z.number().int().positive().nullable(), score: z.number().min(0).nullable(), issues: z.array(TransportEvidence).max(100) }).strict();
export type RouteCandidate = z.infer<typeof RouteCandidate>;
export const RouteSearchPreview = z.object({ tenantId: PlatformId, enterpriseId: Id, orderId: Id, orderNumber: Text, orderRevision: TransportRevision,
  projectId: Id.nullable(), request: PreviewRouteSearch, evaluatedAt: At, method: z.literal("original-route-search-v1"), basisHash: z.string().regex(/^[a-f0-9]{64}$/),
  from: TransportReference, to: TransportReference, readyFrom: At, requestedArrivalAt: At, promisedArrivalAt: At.nullable(),
  originalServiceRoute: TransportReference.nullable(), originalSalesAmount: BillingMoney.nullable(),
  candidates: z.array(RouteCandidate).max(100), rejectedLegs: z.array(RouteLegObservation).max(200),
  coverage: z.enum(["complete_within_limits", "limited"]), expanded: z.number().int().min(0),
  limits: z.object({ maxLegs: z.number().int().positive(), candidates: z.literal(100), expansions: z.literal(5000), departuresPerLeg: z.literal(10) }).strict(),
  issues: z.array(TransportEvidence).max(100), references: z.array(OptimizationReference).max(100000) }).strict();
export type RouteSearchPreview = z.infer<typeof RouteSearchPreview>;
export const SaveRouteSearch = z.object({ operationId: Id, request: PreviewRouteSearch, observedBasisHash: z.string().regex(/^[a-f0-9]{64}$/), evidence: TransportEvidence }).strict();
export const RouteSearchObservation = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: z.literal(1), createdBy: PlatformId, createdAt: At,
  preview: RouteSearchPreview, evidence: TransportEvidence }).strict();
export type RouteSearchObservation = z.infer<typeof RouteSearchObservation>;
export const RouteSearchQuery = z.object({ orderId: Id.optional(), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type RouteSearchQuery = z.infer<typeof RouteSearchQuery>;
export const RouteSearchPage = z.object({ rows: z.array(RouteSearchObservation), total: z.number().int().min(0) }).strict();
export const RouteSearchReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, routeSearchId: Id, revision: z.literal(1), action: z.literal("save_route_search") }).strict();
export type RouteSearchReceipt = z.infer<typeof RouteSearchReceipt>;
export const RouteSearchReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: RouteSearchReceipt }).strict()]);
