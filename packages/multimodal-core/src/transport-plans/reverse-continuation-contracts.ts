/** 后继只保存原变更确认和实物绑定；父计划、原签收/接回及唯一收据保持各自原记录，不复制库存或另建审批。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { TransportRevision } from "../transport-resources/contracts";
import { ReversePlanOriginalReference, ReversePlanPendingBinding, ReversePlanRootBinding, ReverseReceivingParty } from "./reverse-execution-contracts";

export const ReversePlanContinuation = z.object({ requestId: Id, requestRevision: TransportRevision,
  agreementHash: z.string().regex(/^[a-f0-9]{64}$/), offeredOperationId: Id, acceptedOperationId: Id,
  sourcePlan: ReversePlanOriginalReference, sourceBasisHash: z.string().regex(/^[a-f0-9]{64}$/),
  roots: z.array(ReversePlanRootBinding).max(500), pending: z.array(ReversePlanPendingBinding).max(10000),
  retainedWaybillIds: z.array(Id).max(10000), receiver: ReverseReceivingParty,
  custodyDecisions: z.array(z.object({ enterpriseId: Id, operationId: Id, requestRevision: TransportRevision,
    preparationHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).max(10000).optional() }).strict();
export type ReversePlanContinuation = z.infer<typeof ReversePlanContinuation>;
