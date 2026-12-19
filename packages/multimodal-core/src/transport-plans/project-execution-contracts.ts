/** 执行依据只定位真实直接合同或原双边委托；不是客户可写授权，也不携带第二份货物量。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { TransportRevision } from "../transport-resources/contracts";
export const ProjectExecutionBasis = z.discriminatedUnion("kind", [z.object({ kind: z.literal("direct_contract") }).strict(),
  z.object({ kind: z.literal("commission"), id: Id, version: TransportRevision }).strict()]);
export type ProjectExecutionBasis = z.infer<typeof ProjectExecutionBasis>;
export const ProjectExecutionReference = z.object({ projectId: Id, orderId: Id, planId: Id, planVersion: TransportRevision, flowId: Id, basis: ProjectExecutionBasis }).strict();
export type ProjectExecutionReference = z.infer<typeof ProjectExecutionReference>;
export const ProjectHandoverRoute = z.object({ source: ProjectExecutionReference, receiver: ProjectExecutionReference }).strict();
export type ProjectHandoverRoute = z.infer<typeof ProjectHandoverRoute>;
export const ProjectTransferSnapshot = ProjectHandoverRoute.extend({ sourceEnterpriseId: Id, receiverEnterpriseId: Id }).strict();
export type ProjectTransferSnapshot = z.infer<typeof ProjectTransferSnapshot>;
