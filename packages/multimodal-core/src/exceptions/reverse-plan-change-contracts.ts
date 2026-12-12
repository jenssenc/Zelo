/** 逆向后继方案只引用原确认计划和当前实物；沿原MM09申请/双方确认保存，不建立另一份审批、库存或收据账。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { CargoLine, PlanFlow, PlanSegment, ReversePlanSourceSchema } from "../transport-plans/contracts";
import { ReversePlanOriginalReference, ReversePlanPendingBinding, ReversePlanPositionBinding, ReversePlanRootBinding } from "../transport-plans/reverse-execution-contracts";
import { TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";

export const ReversePlanChangePlanReference = ReversePlanOriginalReference;
export type ReversePlanChangePlanReference = z.infer<typeof ReversePlanChangePlanReference>;
export const ReversePlanChangePosition = ReversePlanPositionBinding;
export const ReversePlanChangeRoot = ReversePlanRootBinding;
export const ReversePlanChangePending = ReversePlanPendingBinding;
export const ReversePlanChangeProposal = z.object({ sourcePlan: ReversePlanChangePlanReference,
  segments: z.array(PlanSegment).max(100), flows: z.array(PlanFlow).max(500), roots: z.array(ReversePlanChangeRoot).max(500),
  pending: z.array(ReversePlanChangePending).max(10000), receiver: ReversePlanSourceSchema.shape.receiver }).strict();
export type ReversePlanChangeProposal = z.infer<typeof ReversePlanChangeProposal>;

export const ReversePlanChangePositionFacts = z.object({ id: Id, revision: TransportRevision, lineId: Id, unit: CargoLine.shape.unit,
  quantity: TransportQuantity, available: TransportQuantity, reserved: TransportQuantity, frozen: TransportQuantity,
  node: TransportReference, custodianEnterpriseId: Id, receivingCommissionId: Id.nullable() }).strict();
export type ReversePlanChangePositionFacts = z.infer<typeof ReversePlanChangePositionFacts>;
export const ReversePlanChangePendingFacts = z.object({ id: Id, revision: TransportRevision, lineId: Id, unit: CargoLine.shape.unit,
  quantity: TransportQuantity, available: TransportQuantity, frozen: TransportQuantity, custodianEnterpriseId: Id,
  waybillId: Id, waybillRevision: TransportRevision, flowId: Id, state: z.enum(["loaded", "departed", "arrived"]),
  to: TransportReference, destination: ReversePlanChangePending.shape.destination }).strict();
export type ReversePlanChangePendingFacts = z.infer<typeof ReversePlanChangePendingFacts>;
export const ReversePlanChangeRelease = z.object({ kind: z.enum(["cargo_reservation", "capacity", "commission"]),
  id: Id, revision: TransportRevision }).strict();
export const ReversePlanChangeImpact = z.object({ sourcePlan: ReversePlanChangePlanReference, orderId: Id,
  projectId: Id.nullable(), orderRevision: TransportRevision, projectRevision: TransportRevision.nullable(),
  cargo: z.array(CargoLine).min(1).max(100), positions: z.array(ReversePlanChangePositionFacts).max(10000),
  pending: z.array(ReversePlanChangePendingFacts).max(10000), retainedWaybillIds: z.array(Id).max(10000),
  requiredReleases: z.array(ReversePlanChangeRelease).max(10000), requiredCustodyContinuations: z.array(Id).max(10000),
  basisHash: z.string().regex(/^[a-f0-9]{64}$/),
  businessEffect: z.literal("prepare_reverse_plan_change_terms_only") }).strict();
export type ReversePlanChangeImpact = z.infer<typeof ReversePlanChangeImpact>;
