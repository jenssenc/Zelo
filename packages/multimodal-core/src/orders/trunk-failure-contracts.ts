/** 原成团条件的解除依据和后续义务；退款只登记待核原路来源，不生成支付结果或另立资金账。 */
import { z } from "zod";
import { TransportEvidence, TransportQuantity, TransportRevision } from "../transport-resources/contracts";
import { TrunkFormationCondition } from "./trunk-formation-contracts";

const Id = z.string().uuid(), At = z.string().datetime(), Actor = z.string().min(1).max(191);
const Cargo = z.array(z.object({ lineId: Id, unit: z.string().min(1).max(40), quantity: TransportQuantity }).strict()).min(1).max(100);
export const TrunkFailureReference = z.object({ operationId: Id, bookingId: Id, bookingRevision: TransportRevision }).strict();
export type TrunkFailureReference = z.infer<typeof TrunkFailureReference>;
export const TrunkFailureBasis = z.object({ tenantId: Actor, enterpriseId: Id, orderId: Id, orderRevision: TransportRevision,
  projectId: Id, projectRevision: TransportRevision, condition: TrunkFormationCondition, cargo: Cargo,
  failure: TrunkFailureReference, trunkOrderId: Id, trunkOrderRevision: TransportRevision,
  reason: z.enum(["carrier_rejected", "external_rejected"]), occurredAt: At }).strict();
export type TrunkFailureBasis = z.infer<typeof TrunkFailureBasis>;
/** 普通办理只展示原失败定位和发生时间；是否能解除仍由提交事务重核。 */
export const TrunkFailureChoices = z.object({ orderId: Id, orderRevision: TransportRevision,
  rows: z.array(z.object({ failure: TrunkFailureReference, reason: TrunkFailureBasis.shape.reason, occurredAt: At }).strict()).max(1000),
  reasons: z.array(z.string().min(1).max(1000)).max(20) }).strict();
export type TrunkFailureChoices = z.infer<typeof TrunkFailureChoices>;
export const TrunkReleaseAction = z.object({ domain: z.enum(["waybills", "plans"]), operationId: Id,
  kind: z.enum(["waybill", "trip", "commission"]), id: Id, sourceRevision: TransportRevision, resultRevision: TransportRevision }).strict();
/** 只引用货主实际收回的原异常收据；逐行量用于核对历史累计首接，不再次移动货物。 */
export const TrunkOriginReturn = z.object({ dispositionId: Id, dispositionRevision: TransportRevision,
  operationId: Id, movementId: Id, cargo: Cargo }).strict();
export type TrunkOriginReturn = z.infer<typeof TrunkOriginReturn>;
export const TrunkPhysicalDisposition = z.enum(["unstarted_no_custody", "origin_returned_before_departure"]);
export const TrunkTransportRelease = z.object({ actions: z.array(TrunkReleaseAction).max(2000),
  preservedTripIds: z.array(Id).max(1000), physicalDisposition: TrunkPhysicalDisposition,
  originReturns: z.array(TrunkOriginReturn).min(1).max(1000).optional() }).strict().superRefine((value, context) => {
    const returned = value.originReturns;
    if ((value.physicalDisposition === "origin_returned_before_departure") !== Boolean(returned?.length)
      || returned && ["dispositionId", "operationId", "movementId"].some(key =>
        new Set(returned.map(item => item[key as keyof TrunkOriginReturn])).size !== returned.length))
      context.addIssue({ code: "custom", message: "原实物退还须有准确且不重复的原收据，未开始分支不能夹带退还量" });
  });
export type TrunkTransportRelease = z.infer<typeof TrunkTransportRelease>;
export const ReleasedTrunkConditionReference = z.object({ operationId: Id, orderId: Id, orderRevision: TransportRevision,
  projectId: Id, projectRevision: TransportRevision, shareId: Id, shareRevision: z.literal(1) }).strict();
export type ReleasedTrunkConditionReference = z.infer<typeof ReleasedTrunkConditionReference>;
export const ReleaseTrunkFailure = z.object({ operationId: Id, expectedRevision: TransportRevision,
  failure: TrunkFailureReference, evidence: TransportEvidence }).strict();
export type ReleaseTrunkFailure = z.infer<typeof ReleaseTrunkFailure>;
export const TrunkFailureRelease = z.object({ operationId: Id, orderId: Id, previousOrderRevision: TransportRevision,
  resultOrderRevision: TransportRevision, source: TrunkFailureBasis, transport: TrunkTransportRelease,
  sourceShareId: Id, sourceShareRevision: TransportRevision, releasedShare: ReleasedTrunkConditionReference,
  appliedAt: At, appliedBy: Actor, evidence: TransportEvidence, liability: z.literal("without_liability_under_original_condition"),
  refundObligation: z.object({ status: z.literal("pending_original_payment_reconciliation"), method: z.literal("original_payment"),
    amount: z.null(), currency: z.literal("CNY") }).strict() }).strict();
export type TrunkFailureRelease = z.infer<typeof TrunkFailureRelease>;
