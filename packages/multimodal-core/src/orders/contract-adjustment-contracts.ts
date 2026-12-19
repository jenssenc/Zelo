/** 合同数量调整追加到原订单版本；只扣未履行义务，原报价、签约主体、实物及账票不由本记录覆盖。 */
import { z } from "zod";
import { TransportEvidence, TransportQuantity, TransportRevision } from "../transport-resources/contracts";

const Id = z.string().uuid(), User = z.string().min(1).max(191), At = z.string().datetime(), Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const ContractAdjustmentLine = z.object({ lineId: Id, unit: z.string().trim().min(1).max(40),
  previousQuantity: TransportQuantity, quantity: TransportQuantity, receivedQuantity: TransportQuantity }).strict();
export const ContractAdjustmentConfirmation = z.object({ by: User, at: At, evidence: TransportEvidence }).strict();
export const ProjectContractReleaseSource = z.object({ projectId: Id, projectRevision: TransportRevision,
  sourceShareId: Id, sourceShareRevision: TransportRevision }).strict();
export const ProjectContractReleaseResult = z.object({ projectId: Id, projectRevision: TransportRevision,
  shareId: Id, shareRevision: TransportRevision }).strict();
export const ConfirmedContractQuantityChange = z.object({ tenantId: User, enterpriseId: Id, orderId: Id, customerUserId: User,
  requestId: Id, requestRevision: TransportRevision, agreementHash: Hash, sourceBasisHash: Hash, orderRevision: TransportRevision,
  kind: z.enum(["cancel", "cargo"]), lines: z.array(ContractAdjustmentLine).min(1).max(100),
  enterpriseConfirmation: ContractAdjustmentConfirmation, customerConfirmation: ContractAdjustmentConfirmation,
  costBasis: TransportEvidence, implementationBasis: TransportEvidence, noExternalCommitmentsEvidence: TransportEvidence.optional(),
  projectRelease: ProjectContractReleaseSource.optional() }).strict();
export type ConfirmedContractQuantityChange = z.infer<typeof ConfirmedContractQuantityChange>;
/** 实退只终止原末段未履行交付；本记录不减少原承运量，也不形成重订份额。 */
export const ReturnedDeliveryReference = z.object({ dispositionId: Id, dispositionRevision: TransportRevision, confirmationOperationId: Id }).strict();
export const ConfirmedReturnedDeliveryTermination = ConfirmedContractQuantityChange.omit({ kind: true, lines: true, projectRelease: true, noExternalCommitmentsEvidence: true }).extend({
  kind: z.literal("terminate_returned_delivery"), returnedDelivery: ReturnedDeliveryReference,
  lines: z.array(ContractAdjustmentLine.pick({ lineId: true, unit: true, quantity: true })).min(1).max(100)
}).strict();
export type ConfirmedReturnedDeliveryTermination = z.infer<typeof ConfirmedReturnedDeliveryTermination>;
export type ConfirmedContractChange = ConfirmedContractQuantityChange | ConfirmedReturnedDeliveryTermination;
export const ContractQuantityChangeReference = z.object({ requestId: Id, requestRevision: TransportRevision, agreementHash: Hash,
  orderId: Id, orderRevision: TransportRevision }).strict();
export type ContractQuantityChangeReference = z.infer<typeof ContractQuantityChangeReference>;
export const OrderContractAdjustment = ConfirmedContractQuantityChange.omit({ orderRevision: true }).extend({ id: Id, operationId: Id,
  previousOrderRevision: TransportRevision, resultOrderRevision: TransportRevision, status: z.literal("effective"),
  appliedBy: User, appliedAt: At, evidence: TransportEvidence, releasedShare: ProjectContractReleaseResult.optional() }).strict();
export type OrderContractAdjustment = z.infer<typeof OrderContractAdjustment>;
export const OrderReturnedDeliveryTermination = ConfirmedReturnedDeliveryTermination.omit({ orderRevision: true }).extend({ id: Id, operationId: Id,
  previousOrderRevision: TransportRevision, resultOrderRevision: TransportRevision, status: z.literal("effective"),
  appliedBy: User, appliedAt: At, evidence: TransportEvidence }).strict();
export type OrderReturnedDeliveryTermination = z.infer<typeof OrderReturnedDeliveryTermination>;
export const ContractAdjustmentResultReference = z.object({ orderId: Id, orderRevision: TransportRevision, adjustmentId: Id,
  requestId: Id, requestRevision: TransportRevision, agreementHash: Hash, releasedShare: ProjectContractReleaseResult.optional(),
  returnedDelivery: ReturnedDeliveryReference.optional() }).strict();
export type ContractAdjustmentResultReference = z.infer<typeof ContractAdjustmentResultReference>;
export const ProjectReleasedContractReference = ContractAdjustmentResultReference.extend({ operationId: Id }).strict();
export type ProjectReleasedContractReference = z.infer<typeof ProjectReleasedContractReference>;
