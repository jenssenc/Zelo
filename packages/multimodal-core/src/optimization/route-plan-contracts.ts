/** 线路候选只准备原计划输入；保存关联和实际采用分别引用原领域不可变版本。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { SaveTransportPlan } from "../transport-plans/contracts";
import { SaveProjectPlan } from "../transport-plans/project-contracts";
import { TransportEvidence, TransportRevision } from "../transport-resources/contracts";
const Hash = z.string().regex(/^[a-f0-9]{64}$/), At = z.string().datetime();
export const PrepareRoutePlan = z.object({ candidateKey: Hash }).strict();
export const RoutePlanPreparation = z.object({ routeSearchId: Id, candidateKey: Hash, basisHash: Hash, orderId: Id,
  savedDraft: z.object({ operationId: Id, planId: Id }).strict().nullable(),
  plan: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("contract"), command: SaveTransportPlan.omit({ operationId: true }) }).strict(),
    z.object({ kind: z.literal("project"), command: SaveProjectPlan.omit({ operationId: true }) }).strict()
  ]) }).strict();
export type RoutePlanPreparation = z.infer<typeof RoutePlanPreparation>;
export const LinkRoutePlan = z.object({ operationId: Id, candidateKey: Hash, observedBasisHash: Hash, draftOperationId: Id, evidence: TransportEvidence }).strict();
export const AdoptRoutePlan = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const RoutePlanLink = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, routeSearchId: Id, candidateKey: Hash,
  revision: TransportRevision, state: z.enum(["prepared", "adopted"]), orderId: Id, projectId: Id.nullable(),
  planKind: z.enum(["contract", "project"]), planId: Id, draftRevision: TransportRevision, draftOperationId: Id,
  selectedBy: PlatformId, selectedAt: At, evidence: TransportEvidence,
  result: z.object({ revision: TransportRevision, confirmedAt: At, confirmedBy: z.array(PlatformId).min(1).max(1000), recordedBy: PlatformId, recordedAt: At, evidence: TransportEvidence }).strict().nullable()
}).strict();
export type RoutePlanLink = z.infer<typeof RoutePlanLink>;
export const RoutePlanLinks = z.array(RoutePlanLink).max(10000);
export const RoutePlanReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, routePlanId: Id, revision: TransportRevision,
  action: z.enum(["link_route_plan", "adopt_route_plan"]), state: RoutePlanLink.shape.state }).strict();
export type RoutePlanReceipt = z.infer<typeof RoutePlanReceipt>;
export const RoutePlanReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: RoutePlanReceipt }).strict()]);
