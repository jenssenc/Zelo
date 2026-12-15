/** 申请、影响与双方方案确认分别留原版本；合同实施、差额费用、计划和外部占用仍由原领域办理。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoQuantityUnit } from "../orders/contracts";
import { ContractAdjustmentResultReference } from "../orders/contract-adjustment-contracts";
import { TransportChangeCommissionCancellation, TransportChangeCommissionChoice, TransportChangeCommissionSource, TransportChangeCommissionStatus } from "./change-commission-contracts";
import { TransportEvidence as Evidence, TransportQuantity as Quantity, TransportReference, TransportRevision as Revision } from "../transport-resources/contracts";
import { ReversePlanChangeImpact, ReversePlanChangeProposal } from "./reverse-plan-change-contracts";
import { ReverseCustodyDecision } from "./reverse-custody-contracts";
const at = z.string().datetime();
export const TRANSPORT_CHANGE_LABELS = { reroute: "改线", reassign: "改派", rebatch: "调整分批", delay: "调整交付时间", cargo: "变更货物", cancel: "取消或终止", return: "退回" } as const;
export const TransportChangeKind = z.enum(["reroute", "reassign", "rebatch", "delay", "cargo", "cancel", "return", "terminate_returned_delivery"]);
export const transportChangeLabel = (kind: z.infer<typeof TransportChangeKind>) => kind === "terminate_returned_delivery"
  ? "终止本批未履行交付" : TRANSPORT_CHANGE_LABELS[kind];
const UncollectedReturnChangeReference = z.object({ dispositionId: Id, revision: Revision }).strict();
const UncollectedReturnChangeBasis = UncollectedReturnChangeReference.extend({
  pickupDispositionId: Id, incidentId: Id, originalWaybillId: Id, reverseWaybillId: Id, confirmationOperationId: Id, receivedAt: at,
  cargo: z.array(z.object({ lineId: Id, unit: CargoQuantityUnit, quantity: Quantity }).strict()).min(1).max(100)
}).strict();
export type UncollectedReturnChangeBasis = z.infer<typeof UncollectedReturnChangeBasis>;
export const TransportChangeProposal = z.object({ kind: TransportChangeKind, lineIds: z.array(Id).min(1).max(100),
  waybillId: Id.nullable(), targetNode: TransportReference.nullable(), requestedArrivalAt: at.nullable(),
  proposedCarrierEnterpriseId: Id.nullable(), requestedCargo: z.array(z.object({ lineId: Id, quantity: Quantity, description: Evidence }).strict()).max(100),
  description: Evidence, evidence: Evidence, reversePlan: ReversePlanChangeProposal.optional(),
  uncollectedReturn: UncollectedReturnChangeReference.optional() }).strict();
export type TransportChangeProposal = z.infer<typeof TransportChangeProposal>;
export const SupplierChangeScope = z.object({ enterpriseId: Id, waybillId: Id, waybillRevision: Revision,
  commission: z.object({ id: Id, revision: Revision }).strict().nullable(),
  cargo: z.array(z.object({ lineId: Id, title: z.string(), unit: CargoQuantityUnit, quantity: Quantity }).strict()) }).strict();
export const SupplierChangeOptions = SupplierChangeScope.extend({ orderId: Id, orderRevision: Revision }).strict();
export const TransportChangeImpact = z.object({ orderId: Id, orderRevision: Revision, projectId: Id.nullable(), projectRevision: Revision.nullable(),
  evaluatedAt: at, basisHash: z.string().regex(/^[a-f0-9]{64}$/),
  plans: z.array(z.object({ id: Id, revision: Revision, version: Revision }).strict()),
  commissions: z.array(TransportChangeCommissionSource).optional(),
  waybills: z.array(z.object({ id: Id, revision: Revision, number: z.string(), state: z.string(), departedAt: at.nullable(), arrivedAt: at.nullable() }).strict()),
  cargo: z.array(z.object({ lineId: Id, title: z.string(), unit: CargoQuantityUnit, contracted: Quantity, received: Quantity, unreceived: Quantity,
    delivered: Quantity, returned: Quantity, lost: Quantity, atNodes: Quantity, inCustody: Quantity, handedOver: Quantity.optional() }).strict()),
  activeCommitments: z.number().int().min(0), frozenPositions: z.number().int().min(0).nullable(), supplier: SupplierChangeScope.optional(),
  costStatus: z.literal("not_connected"), externalReleaseStatus: z.literal("not_connected"),
  requiredConfirmations: z.array(z.enum(["customer_terms", "contract_carrier", "affected_counterparties"])), warnings: z.array(Evidence),
  reversePlan: ReversePlanChangeImpact.optional(), uncollectedReturn: UncollectedReturnChangeBasis.optional() }).strict();
export type TransportChangeImpact = z.infer<typeof TransportChangeImpact>;
/** 双方核对的是待实施方案；实际合同、费用、运输和释放结果另走原领域，不能由确认记录补造。 */
export const TransportChangeRemainingObligation = z.object({ lineId: Id, title: z.string(), unit: CargoQuantityUnit,
  currentContracted: Quantity, alreadyReceived: Quantity, remainingContracted: Quantity }).strict();
export const TransportChangeAgreementSchema = z.object({ sourceRevision: Revision, previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  impact: TransportChangeImpact, obligations: z.array(TransportChangeRemainingObligation).max(100), costBasis: Evidence, implementationBasis: Evidence,
  noExternalCommitmentsEvidence: Evidence.optional(),
  offeredOperationId: Id, offeredBy: PlatformId, offeredAt: at, evidence: Evidence,
  customerDecision: z.object({ decision: z.enum(["accept", "reject"]), by: PlatformId, at, evidence: Evidence, operationId: Id.optional() }).strict().nullable(),
  executionStatus: z.enum(["not_connected", "contract_applied"]),
  contractExecution: ContractAdjustmentResultReference.extend({ operationId: Id, appliedBy: PlatformId, appliedAt: at, evidence: Evidence }).strict().nullable().optional(),
  commissionExecutions: z.array(TransportChangeCommissionCancellation).optional() }).strict();
export type TransportChangeAgreement = z.infer<typeof TransportChangeAgreementSchema>;
export const TransportChangeRequestSchema = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, operatorEnterpriseId: Id,
  orderId: Id, customerUserId: PlatformId, projectId: Id.optional(), revision: Revision,
  createdBy: PlatformId, createdAt: at, updatedBy: PlatformId, updatedAt: at,
  state: z.enum(["draft", "submitted", "reviewing", "agreement_offered", "agreement_accepted", "rejected", "withdrawn"]), requesterEnterpriseId: Id.nullable(),
  proposal: TransportChangeProposal, impact: TransportChangeImpact, revisionEvidence: Evidence,
  submittedAt: at.nullable(), withdrawnAt: at.nullable(), withdrawalEvidence: Evidence.nullable(),
  response: z.object({ decision: z.enum(["review", "reject"]), by: PlatformId, at, evidence: Evidence }).strict().nullable(),
  agreement: TransportChangeAgreementSchema.nullable().optional(),
  reverseCustodyDecisions: z.array(ReverseCustodyDecision).max(10000).optional() }).strict();
export type TransportChangeRequest = z.infer<typeof TransportChangeRequestSchema>;
export const PreviewTransportChange = z.object({ orderId: Id, expectedOrderRevision: Revision, proposal: TransportChangeProposal }).strict();
export const SaveTransportChange = PreviewTransportChange.extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2) }).strict();
export const SubmitTransportChange = z.object({ operationId: Id, expectedRevision: Revision, expectedBasisHash: z.string().regex(/^[a-f0-9]{64}$/), evidence: Evidence }).strict();
export const RespondTransportChange = z.object({ operationId: Id, expectedRevision: Revision, decision: z.enum(["review", "reject"]), evidence: Evidence }).strict();
export const PreviewTransportChangeAgreement = z.object({ expectedRevision: Revision, costBasis: Evidence, implementationBasis: Evidence, evidence: Evidence,
  noExternalCommitmentsEvidence: Evidence.optional(), remainingObligations: z.array(z.object({ lineId: Id, remainingContracted: Quantity }).strict()).max(100) }).strict();
export const OfferTransportChangeAgreement = PreviewTransportChangeAgreement.extend({ operationId: Id,
  expectedPreviewHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const DecideTransportChangeAgreement = z.object({ operationId: Id, expectedRevision: Revision,
  expectedPreviewHash: z.string().regex(/^[a-f0-9]{64}$/), decision: z.enum(["accept", "reject"]), evidence: Evidence }).strict();
export const TransportChangeAgreementPreparation = z.object({ request: TransportChangeRequestSchema, current: TransportChangeImpact,
  businessEffect: z.literal("prepare_change_terms_only") }).strict();
export const TransportChangeAgreementPreview = z.object({ requestId: Id, requestRevision: Revision, impact: TransportChangeImpact,
  obligations: z.array(TransportChangeRemainingObligation).max(100), costBasis: Evidence, implementationBasis: Evidence, evidence: Evidence,
  noExternalCommitmentsEvidence: Evidence.optional(),
  previewHash: z.string().regex(/^[a-f0-9]{64}$/), businessEffect: z.literal("prepare_change_terms_only") }).strict();
export type TransportChangeAgreementPreview = z.infer<typeof TransportChangeAgreementPreview>;
export const ApplyTransportChangeContract = z.object({ operationId: Id, expectedRevision: Revision, expectedOrderRevision: Revision,
  expectedAgreementHash: z.string().regex(/^[a-f0-9]{64}$/), evidence: Evidence }).strict();
export const TransportChangeContractPreparation = z.object({ request: TransportChangeRequestSchema, current: TransportChangeImpact,
  availability: z.enum(["available", "not_connected", "unsupported", "already_applied", "source_changed"]), basisAccepted: z.boolean(), reasons: z.array(Evidence),
  businessEffect: z.enum(["reduce_unreceived_contract_obligation", "terminate_returned_delivery_obligation"]) }).strict();
export type TransportChangeContractPreparation = z.infer<typeof TransportChangeContractPreparation>;
export const TransportChangeCommissionsPreparation = z.object({ request: TransportChangeRequestSchema, current: TransportChangeImpact,
  choices: z.array(TransportChangeCommissionChoice), previewHash: z.string().regex(/^[a-f0-9]{64}$/), reasons: z.array(Evidence),
  businessEffect: z.literal("cancel_original_unexecuted_commissions") }).strict();
export type TransportChangeCommissionsPreparation = z.infer<typeof TransportChangeCommissionsPreparation>;
export const TransportChangeCommissionsStatus = z.object({ requestId: Id, orderId: Id, projectId: Id.nullable(), requestRevision: Revision,
  rows: z.array(TransportChangeCommissionStatus), businessEffect: z.literal("observe_original_commission_cancellations") }).strict();
export type TransportChangeCommissionsStatus = z.infer<typeof TransportChangeCommissionsStatus>;
