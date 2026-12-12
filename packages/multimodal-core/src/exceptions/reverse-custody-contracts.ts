/** 原已确认变更的保管答复；不改原委托、价格、位置或数量，也不提供新运输执行依据。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { TransportEvidence, TransportRevision } from "../transport-resources/contracts";
import { PlanSegment } from "../transport-plans/contracts";
import { ReversePlanChangePlanReference, ReversePlanChangePositionFacts, ReversePlanChangePosition } from "./reverse-plan-change-contracts";
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const ReverseCustodyDecision = z.object({ operationId: Id, requestRevision: TransportRevision, enterpriseId: Id,
  agreementHash: hash, preparationHash: hash, positionIds: z.array(Id).min(1).max(10000),
  decision: z.enum(["accept", "reject"]), by: PlatformId, at: z.string().datetime(), evidence: TransportEvidence }).strict();
export type ReverseCustodyDecision = z.infer<typeof ReverseCustodyDecision>;
export const RespondReverseCustody = z.object({ operationId: Id, expectedRevision: TransportRevision,
  expectedPreparationHash: hash, decision: z.enum(["accept", "reject"]), evidence: TransportEvidence }).strict();
export const ReverseCustodyPreparation = z.object({ requestId: Id, requestRevision: TransportRevision, orderId: Id,
  enterpriseId: Id, contractEnterpriseId: Id, sourcePlan: ReversePlanChangePlanReference,
  agreementHash: hash, sourceBasisHash: hash, preparationHash: hash,
  positions: z.array(ReversePlanChangePositionFacts).min(1).max(10000),
  allocations: z.array(z.object({ flowId: Id, segment: PlanSegment, positions: z.array(ReversePlanChangePosition).min(1).max(10000) }).strict()).min(1).max(500),
  decision: ReverseCustodyDecision.nullable(), businessEffect: z.literal("continue_original_custody_only") }).strict();
export type ReverseCustodyPreparation = z.infer<typeof ReverseCustodyPreparation>;
export const ReverseCustodyChoices = z.object({ enterpriseId: Id, commissionId: Id, rows: z.array(z.object({ requestId: Id,
  revision: TransportRevision, state: z.enum(["awaiting", "accepted", "rejected"]), positions: z.number().int().min(1) }).strict()).max(10000) }).strict();
