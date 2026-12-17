/** 已确认后继条款的普通只读准备；保存、计划确认和保管交接仍走原服务及唯一收据。 */
import { z } from "zod";
import { PlanFlow, PlanSegment, ReversePlanAvailabilitySchema, ReversePlanSourceSchema } from "./contracts";
import { ReversePlanContinuation } from "./reverse-continuation-contracts";
import { ReversePlanChangeRelease } from "../exceptions/reverse-plan-change-contracts";
import { Id } from "../enterprise-contracts";

export const ReversePlanSuccessorPreparation = z.object({ source: ReversePlanSourceSchema, availability: ReversePlanAvailabilitySchema,
  continuation: ReversePlanContinuation, segments: z.array(PlanSegment).min(1).max(100), flows: z.array(PlanFlow).min(1).max(500),
  requiredReleases: z.array(ReversePlanChangeRelease).max(10000), requiredCustodyContinuations: z.array(Id).max(10000) }).strict();
export type ReversePlanSuccessorPreparation = z.infer<typeof ReversePlanSuccessorPreparation>;
