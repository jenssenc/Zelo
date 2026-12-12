/** 完整逆向提案的只读准备合同；节点库存、原运单保管和待解除事项分别投影，不产生新的货物或确认。 */
import { z } from "zod";
import { CargoLine, PlanFlow, PlanSegment, ReversePlanSourceSchema } from "../transport-plans/contracts";
import { ReversePlanChangeImpact, ReversePlanChangePendingFacts, ReversePlanChangePlanReference, ReversePlanChangePositionFacts } from "./reverse-plan-change-contracts";
import { Id } from "../enterprise-contracts";
import { TransportRevision } from "../transport-resources/contracts";

export const ReversePlanChangePreparationPending = ReversePlanChangePendingFacts.omit({ destination: true }).extend({
  originalTerminalReceiver: ReversePlanSourceSchema.shape.receiver.nullable()
}).strict();
export const ReversePlanChangePreparation = z.object({ sourcePlan: ReversePlanChangePlanReference,
  orderId: Id, enterpriseId: Id, orderRevision: TransportRevision, projectId: Id.nullable(), projectRevision: TransportRevision.nullable(),
  evaluatedAt: z.string().datetime(), cargo: z.array(CargoLine.extend({ title: z.string() }).strict()).min(1).max(100),
  positions: z.array(ReversePlanChangePositionFacts).max(10000), pending: z.array(ReversePlanChangePreparationPending).max(10000),
  segments: z.array(PlanSegment).max(100), flows: z.array(PlanFlow).max(500), receiver: ReversePlanSourceSchema.shape.receiver,
  requiredReleases: ReversePlanChangeImpact.shape.requiredReleases,
  requiredCustodyContinuations: ReversePlanChangeImpact.shape.requiredCustodyContinuations,
  businessEffect: z.literal("prepare_reverse_plan_change_only") }).strict();
export type ReversePlanChangePreparation = z.infer<typeof ReversePlanChangePreparation>;
export type ReversePlanChangePreparationPending = z.infer<typeof ReversePlanChangePreparationPending>;
