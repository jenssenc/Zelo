/** 企业排序默认值是已确认版本的建议配置，不产生经营委托或自动执行权。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { TransportEvidence, TransportRevision } from "../transport-resources/contracts";
import { RouteWeights } from "./route-contracts";
export const RoutePreferenceDefinition = z.object({ sort: z.enum(["earliest_arrival", "lowest_known_cost", "fewest_transfers", "weighted"]), weights: RouteWeights.nullable(),
  maxLegs: z.number().int().min(1).max(12), bufferMinutes: z.number().int().min(0).max(525600) }).strict();
export const RoutePreference = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: TransportRevision,
  definition: RoutePreferenceDefinition, confirmedBy: PlatformId, confirmedAt: z.string().datetime(), evidence: TransportEvidence }).strict();
export type RoutePreference = z.infer<typeof RoutePreference>;
export const RoutePreferenceLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("not_configured") }).strict(), z.object({ status: z.literal("configured"), value: RoutePreference }).strict()]);
export const SaveRoutePreference = z.object({ operationId: Id, expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2), definition: RoutePreferenceDefinition, evidence: TransportEvidence }).strict();
export const RoutePreferenceReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, routePreferenceId: Id, revision: TransportRevision,
  action: z.literal("save_route_preference") }).strict();
export type RoutePreferenceReceipt = z.infer<typeof RoutePreferenceReceipt>;
export const RoutePreferenceReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: RoutePreferenceReceipt }).strict()]);
