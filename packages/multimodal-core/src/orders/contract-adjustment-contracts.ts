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
export const ContractQuantityChangeReference = z.object({ requestId: Id, requestRevision: TransportRevision, agreementHash: Hash,
  orderId: Id, orderRevision: TransportRevision }).strict();
export type ContractQuantityChangeReference = z.infer<typeof ContractQuantityChangeReference>;
export const OrderContractAdjustment = ConfirmedContractQuantityChange.omit({ orderRevision: true }).extend({ id: Id, operationId: Id,
  previousOrderRevision: TransportRevision, resultOrderRevision: TransportRevision, status: z.literal("effective"),
  appliedBy: User, appliedAt: At, evidence: TransportEvidence, releasedShare: ProjectContractReleaseResult.optional() }).strict();
export type OrderContractAdjustment = z.infer<typeof OrderContractAdjustment>;
export const ContractAdjustmentResultReference = z.object({ orderId: Id, orderRevision: TransportRevision, adjustmentId: Id,
  requestId: Id, requestRevision: TransportRevision, agreementHash: Hash, releasedShare: ProjectContractReleaseResult.optional() }).strict();
export type ContractAdjustmentResultReference = z.infer<typeof ContractAdjustmentResultReference>;
export const ProjectReleasedContractReference = ContractAdjustmentResultReference.extend({ operationId: Id }).strict();
export type ProjectReleasedContractReference = z.infer<typeof ProjectReleasedContractReference>;
