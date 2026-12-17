/** 签收与异常的闭合合同；纸签代录与异体核验分开，数量沿原位置账，收货授权不扩展客户/企业身份。 */
import { z } from "zod";
import { ReverseReturnHandover, ReverseReturnConfirmation } from "./reverse-return-contracts";
import { OriginReturnConfirmation } from "./origin-return-contracts";
import { ContractAdjustmentResultReference } from "../orders/contract-adjustment-contracts";
import { ContractDeliveryMethod, DeliveryPaymentCheck } from "../orders/contracts";
import { TransportChangeCommissionCancellation } from "./change-commission-contracts";
import { TransportChangeRequestSchema, type TransportChangeRequest } from "./change-contracts";
import { InsurancePolicySchema, type InsurancePolicy } from "./insurance-contracts";
import { TransportClaimSchema, type TransportClaim } from "./claim-contracts";
import { EmergencyPlanSchema, TransportEmergencySchema, type EmergencyPlan, type TransportEmergency } from "./emergency-contracts";
import { ReverseTransportArrangementInput, ReverseTransportArrangementSchema } from "./reverse-arrangement-contracts";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoMeasurement, CargoLine, CargoPositionSchema, CargoHoldSchema } from "../transport-plans/contracts";
import { ProjectExecutionReference } from "../transport-plans/project-execution-contracts";
import type { FileAssetSummary } from "@rental-os/platform-contracts/files";
import type { AttachmentProof } from "../attachments/contracts";
import { TransportEvidence as Evidence, TransportQuantity as Quantity, TransportReference, TransportRevision as Revision } from "../transport-resources/contracts";
import { WholeBoxObservation, WholeBoxObservations, WholeBoxTransfer } from "../handovers/whole-box-contracts";

const At = z.string().datetime(), title = z.string().trim().min(1).max(160);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, operatorEnterpriseId: Id, orderId: Id, customerUserId: PlatformId, projectId: Id.optional(),
  revision: Revision, createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At };
export const ExceptionAction = z.object({ operationId: Id, expectedRevision: Revision, evidence: Evidence }).strict();
export const PickupIdentification = z.object({ credentialType: z.enum(["identity_card", "driver_license", "passport"]),
  credentialSuffix: z.string().trim().regex(/^[A-Za-z0-9]{4}$/),
  vehiclePlate: z.string().trim().regex(/^[A-Za-z0-9\u3400-\u4DBF\u4E00-\u9FFF][A-Za-z0-9\u3400-\u4DBF\u4E00-\u9FFF-]{3,15}$/) }).strict();
export const PICKUP_CREDENTIAL_LABELS = { identity_card: "身份证", driver_license: "驾驶证", passport: "护照" } as const;
export const ReceiptAuthoritySchema = z.object({ ...stamp, state: z.enum(["active", "revoked"]), signerName: title,
  signerUserId: PlatformId.nullable(), lineIds: z.array(Id).min(1).max(100), validFrom: At, validUntil: At,
  pickup: PickupIdentification.optional(),
  basis: z.enum(["contract_receiver", "customer_delegation"]), authorityEvidence: Evidence,
  method: z.enum(["customer_platform", "external_customer_document"]), customerSignedBy: title,
  customerSignedAt: At, identityEvidence: Evidence, revokedAt: At.nullable(), revokeEvidence: Evidence.nullable(),
  externalConnection: z.literal("not_connected") }).strict();
export type ReceiptAuthority = z.infer<typeof ReceiptAuthoritySchema>;
export const GrantReceiptAuthority = z.object({ operationId: Id, orderId: Id, expectedOrderRevision: Revision, signerName: title,
  signerUserId: PlatformId.nullable(), lineIds: z.array(Id).min(1).max(100), validFrom: At, validUntil: At,
  basis: ReceiptAuthoritySchema.shape.basis, authorityEvidence: Evidence, customerSignedBy: title, customerSignedAt: At, identityEvidence: Evidence,
  pickup: PickupIdentification.optional() }).strict();
export const DeliveryOfferedLine = z.object({ positionId: Id, expectedRevision: Revision, quantity: Quantity }).strict();
export const DeliveryBoxTransfer = WholeBoxTransfer.pick({ basis: true, boxes: true }).strict();
export type DeliveryBoxTransfer = z.infer<typeof DeliveryBoxTransfer>;
export const DeliveryBoxOption = WholeBoxObservation.pick({ registry: true, identifier: true }).extend({ container: TransportReference,
  containerType: title, lines: z.array(DeliveryOfferedLine).min(1).max(100) }).strict();
export type DeliveryBoxOption = z.infer<typeof DeliveryBoxOption>;
export const DeliveryActualLine = z.object({ positionId: Id, delivered: Quantity, refused: Quantity, shortage: Quantity,
  damagedDelivered: Quantity, measurement: CargoMeasurement.nullable(), evidence: Evidence }).strict();
export type DeliveryActualLine = z.infer<typeof DeliveryActualLine>;
export const DeliverySignature = z.object({ authorityId: Id, authorityRevision: Revision, signerName: title,
  signerUserId: PlatformId.nullable(), method: z.enum(["customer_platform", "external_receipt"]), signedAt: At,
  signatureEvidence: Evidence, identityEvidence: Evidence }).strict();
export type DeliverySignature = z.infer<typeof DeliverySignature>;
/** 本批的放货授权由合同责任企业签发；签发本身不是交付或外部单证。 */
export const DeliveryRelease = z.object({ operationId: Id, deliveryRevision: Revision, authorityId: Id, authorityRevision: Revision,
  issuedBy: PlatformId, issuedAt: At, evidence: Evidence }).strict();
export const IssueDeliveryRelease = ExceptionAction.extend({ authorityId: Id, expectedAuthorityRevision: Revision }).strict();
export const VerifyDeliveryPickup = ExceptionAction.extend({ signerName: title, pickup: PickupIdentification }).strict();
export const DeliveryPickupCheck = z.object({ operationId: Id, deliveryRevision: Revision, releaseOperationId: Id,
  vehiclePlate: PickupIdentification.shape.vehiclePlate, checkedBy: PlatformId, checkedAt: At, evidence: Evidence }).strict();
/** 原文件摘要的必要历史投影；类型沿AttachmentProof，合同加载不装配商户等领域的文件权威。 */
export const DeliveryReceiptFileProof = z.object({ fileId: z.string().trim().min(1).max(191) satisfies z.ZodType<FileAssetSummary["id"]>,
  fileName: z.string().min(1).max(255), mimeType: z.string().min(1), sizeBytes: z.number().int().positive(),
  version: At, sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict() satisfies z.ZodType<AttachmentProof>;
export const DeliveryProxyVerification = z.object({ decision: z.enum(["verify", "dispute"]), method: z.enum(["customer_platform", "upstream_enterprise"]),
  by: PlatformId, enterpriseId: Id.nullable(), at: At, sourceRevision: Revision, previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  authorityId: Id.nullable(), authorityRevision: Revision.nullable(), document: DeliveryReceiptFileProof.nullable(), evidence: Evidence }).strict();
export const DeliveryProxyDocumentStatus = z.object({ tenantId: PlatformId, orderId: Id, deliveryId: Id,
  status: z.enum(["not_connected", "unavailable", "available"]), proof: DeliveryReceiptFileProof.nullable(), evidence: Evidence }).strict();
export type DeliveryProxyDocumentStatus = z.infer<typeof DeliveryProxyDocumentStatus>;
export const DeliveryProxySchema = z.object({ recordedOperationId: Id, recordedBy: PlatformId, recordedEnterpriseId: Id, recordedAt: At,
  signedBy: title, signedAt: At, node: TransportReference, receiptFileId: DeliveryReceiptFileProof.shape.fileId.optional(),
  signatureEvidence: Evidence, identityEvidence: Evidence, authorityEvidence: Evidence,
  reason: Evidence, evidence: Evidence, lines: z.array(DeliveryActualLine).min(1).max(100), verification: DeliveryProxyVerification.nullable() }).strict();
export type DeliveryProxy = z.infer<typeof DeliveryProxySchema>;
export const DeliverySchema = z.object({ ...stamp, state: z.enum(["offered", "proxy_pending_verify", "proxy_disputed", "confirmed", "cancelled"]), waybillId: Id, waybillRevision: Revision,
  projectExecution: ProjectExecutionReference.optional(), wholeBoxTransfer: DeliveryBoxTransfer.optional(),
  planId: Id, planRevision: Revision, node: TransportReference, occurredAt: At, evidence: Evidence,
  lines: z.array(DeliveryOfferedLine).min(1).max(100), holdIds: z.array(Id).max(100),
  actual: z.array(DeliveryActualLine).max(100), signature: DeliverySignature.nullable(), proxy: DeliveryProxySchema.nullable().optional(),
  release: DeliveryRelease.nullable().optional(),
  customerPickup: z.literal(true).optional(), pickupCheck: DeliveryPickupCheck.optional(),
  movementId: Id.nullable(), deliveredPositionIds: z.array(Id).max(100), incidentIds: z.array(Id).max(300),
  resultWaybillRevision: Revision.optional(),
  nonCollectionIncidentId: Id.optional(),
  cancelledAt: At.nullable(), cancelEvidence: Evidence.nullable() }).strict();
export type Delivery = z.infer<typeof DeliverySchema>;
export const OfferDelivery = z.object({ operationId: Id, waybillId: Id, expectedWaybillRevision: Revision,
  occurredAt: At, evidence: Evidence, lines: z.array(DeliveryOfferedLine).max(100), sealedBoxes: WholeBoxObservations.optional() }).strict();
export const ConfirmDelivery = ExceptionAction.extend({ authorityId: Id, expectedAuthorityRevision: Revision, signedAt: At,
  signatureEvidence: Evidence, identityEvidence: Evidence, lines: z.array(DeliveryActualLine).min(1).max(100), sealedBoxes: WholeBoxObservations.optional() }).strict();
export const RecordDeliveryProxy = ExceptionAction.extend({ receiptFileId: DeliveryReceiptFileProof.shape.fileId, signedBy: title, signedAt: At, signatureEvidence: Evidence, identityEvidence: Evidence,
  authorityEvidence: Evidence, reason: Evidence, lines: z.array(DeliveryActualLine).min(1).max(100) }).strict();
export const VerifyDeliveryProxy = ExceptionAction.extend({ decision: z.enum(["verify", "dispute"]), previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  authorityId: Id.nullable(), expectedAuthorityRevision: Revision.nullable() }).strict();
export const DeliveryProxyVerificationPreview = z.object({ delivery: DeliverySchema, authorities: z.array(ReceiptAuthoritySchema), document: DeliveryProxyDocumentStatus,
  source: z.object({ orderId: Id, orderRevision: Revision, projectId: Id.nullable(), waybillId: Id, waybillRevision: Revision,
    planId: Id, planRevision: Revision, commissionId: Id.nullable(), commissionRevision: Revision.nullable(),
    positions: z.array(z.object({ id: Id, revision: Revision }).strict()), holds: z.array(z.object({ id: Id, revision: Revision }).strict()) }).strict(),
  lines: z.array(z.object({ positionId: Id, lineId: Id, title, unit: CargoLine.shape.unit, quantity: Quantity, actual: DeliveryActualLine }).strict()).min(1).max(100),
  previewHash: z.string().regex(/^[a-f0-9]{64}$/), businessEffect: z.literal("verify_original_proxy_before_delivery") }).strict();
export type DeliveryProxyVerificationPreview = z.infer<typeof DeliveryProxyVerificationPreview>;
export const DeliveryConfirmationPreview = z.object({ delivery: DeliverySchema, authority: ReceiptAuthoritySchema,
  order: z.object({ id: Id, revision: Revision, enterpriseId: Id, customerUserId: PlatformId, projectId: Id.nullable() }).strict(),
  waybill: z.object({ id: Id, revision: Revision, planId: Id, planRevision: Revision }).strict(),
  lines: z.array(z.object({ positionId: Id, positionRevision: Revision, lineId: Id, title, unit: CargoLine.shape.unit, quantity: Quantity,
    holdId: Id, holdRevision: Revision, actual: DeliveryActualLine }).strict()).min(1).max(100),
  businessEffect: z.literal("record_actual_delivery"), liability: z.literal("undetermined") }).strict();
export type DeliveryConfirmationPreview = z.infer<typeof DeliveryConfirmationPreview>;
export const IncidentKind = z.enum(["refusal", "shortage", "damage", "delay", "loss", "return", "other"]);
export const IncidentAffected = z.object({ positionId: Id, lineId: Id, unit: CargoLine.shape.unit, quantity: Quantity, holdId: Id.nullable() }).strict();
const nonCollectionFacts = { reason: z.enum(["recipient_absent", "uncollected"]), waitingSince: At,
  contactOutcome: z.enum(["reached", "unreachable"]), cargoCondition: z.enum(["intact", "damaged", "unknown"]) };
export const DELIVERY_NON_COLLECTION_LABELS = {
  reason: { recipient_absent: "收货人未到场", uncollected: "无人提货" },
  contactOutcome: { reached: "已取得联系", unreachable: "联系未果" },
  cargoCondition: { intact: "外观完好", damaged: "发现破损", unknown: "货况待核" }
} as const;
export const DeliveryNonCollection = z.object({ ...nonCollectionFacts, offerRevision: Revision, waybillRevision: Revision,
  arrivedAt: At, node: TransportReference, reportOperationId: Id.optional() }).strict();
const NonCollectionSupervisionStep = z.object({ operationId: Id, recordedAt: At, userId: PlatformId,
  nextFollowUpAt: At.nullable(), evidence: Evidence }).strict();
const NonCollectionSupervisionRecord = z.object({
  request: NonCollectionSupervisionStep.extend({ proposalId: Id, proposalRevision: Revision }).strict(),
  handler: NonCollectionSupervisionStep.nullable()
}).strict();
export const TakeNonCollectionSupervision = ExceptionAction.extend({ nextFollowUpAt: At.nullable() }).strict();
export const RequestNonCollectionSupervision = TakeNonCollectionSupervision.extend({ proposalId: Id, expectedProposalRevision: Revision }).strict();
export const IncidentSchema = z.object({ ...stamp, state: z.enum(["open", "resolved"]), category: IncidentKind,
  deliveryId: Id.nullable(), waybillId: Id.nullable(), occurredAt: At, description: Evidence, evidence: Evidence,
  nonCollection: DeliveryNonCollection.optional(), supervision: NonCollectionSupervisionRecord.optional(),
  affected: z.array(IncidentAffected).max(100), resolutionIds: z.array(Id).max(1000),
  resolvedAt: At.nullable(), resolutionEvidence: Evidence.nullable(), liability: z.literal("undetermined") }).strict();
export type Incident = z.infer<typeof IncidentSchema>;
export const ReportIncident = z.object({ operationId: Id, orderId: Id, waybillId: Id.nullable(), category: IncidentKind,
  occurredAt: At, description: Evidence, evidence: Evidence }).strict();
export const ReportOperatorIncident = ReportIncident.extend({ nonCollection: z.object({ ...nonCollectionFacts,
  deliveryId: Id, expectedDeliveryRevision: Revision }).strict().optional() }).strict();
export const IncidentDraftSource = z.object({ orderId: Id, orderRevision: Revision, waybillId: Id.nullable(), waybillRevision: Revision.nullable(),
  operatorEnterpriseId: Id, projectId: Id.nullable() }).strict();
export const IncidentDraftSchema = z.object({ ...stamp, state: z.enum(["draft", "submitted", "withdrawn"]), requesterEnterpriseId: Id.nullable(),
  source: IncidentDraftSource, waybillId: Id.nullable(), category: IncidentKind, occurredAt: At, description: Evidence, evidence: Evidence,
  submittedIncidentId: Id.nullable(), submittedAt: At.nullable(), withdrawnAt: At.nullable(), submissionEvidence: Evidence.nullable(), withdrawalEvidence: Evidence.nullable() }).strict();
export type IncidentDraft = z.infer<typeof IncidentDraftSchema>;
export const SaveIncidentDraft = ReportIncident.extend({ id: Id.optional(), expectedRevision: z.number().int().min(0),
  expectedOrderRevision: Revision, expectedWaybillRevision: Revision.nullable() }).strict();
export const IncidentDraftPreview = z.object({ draft: IncidentDraftSchema, current: IncidentDraftSource, previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  businessEffect: z.literal("report_only"), liability: z.literal("undetermined") }).strict();
export const SubmitIncidentDraft = ExceptionAction.extend({ previewHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const DispositionKind = z.enum(["release", "confirmed_loss", "reverse_delivery", "confirmed_return", "origin_return", "reverse_uncollected"]);
export const isReversePickupKind = (kind: unknown): kind is "reverse_delivery" | "reverse_uncollected" => kind === "reverse_delivery" || kind === "reverse_uncollected";
const UncollectedUnloadMeasurements = z.array(z.object({ positionId: Id, measurement: CargoMeasurement }).strict()).min(1).max(100);
export const DispositionLine = z.object({ positionId: Id, expectedRevision: Revision, quantity: Quantity, holdId: Id.nullable() }).strict();
export const DispositionReference = z.object({ id: Id, revision: Revision }).strict();
export const DispositionSchema = z.object({ ...stamp, state: z.enum(["proposed", "accepted", "rejected", "executed", "withdrawn", "superseded"]), incidentId: Id,
  kind: DispositionKind, lines: z.array(DispositionLine).min(1).max(100), reason: Evidence, evidence: Evidence,
  node: TransportReference.nullable(), reversePlanId: Id.nullable(), reverseWaybillId: Id.nullable(),
  reverseArrangement: ReverseTransportArrangementSchema.optional(), reversePickupDispositionId: Id.optional(),
  originReturnConfirmation: OriginReturnConfirmation.optional(),
  uncollectedUnloadMeasurements: UncollectedUnloadMeasurements.optional(),
  reverseReturnHandover: ReverseReturnHandover.optional(), reverseReturnConfirmation: ReverseReturnConfirmation.optional(),
  resultWaybill: z.object({ id: Id, revision: Revision, state: z.enum(["arrived", "completed"]) }).strict().optional(),
  uncollectedForwardWaybill: z.object({ id: Id, revision: Revision }).strict().optional(),
  customerDecision: z.object({ decision: z.enum(["accept", "reject"]), userId: PlatformId, decidedAt: At, evidence: Evidence, operationId: Id.optional() }).strict().nullable(),
  occurredAt: At.nullable(), movementId: Id.nullable(), targetPositionIds: z.array(Id).max(100),
  executionEvidence: Evidence.nullable(), counterpartyReceipt: z.object({ signedBy: title, signedAt: At, identityEvidence: Evidence, evidence: Evidence }).strict().nullable(),
  withdrawal: z.object({ by: PlatformId, at: At, evidence: Evidence }).strict().nullable().optional(),
  supersedes: DispositionReference.nullable().optional(),
  supersededBy: DispositionReference.extend({ operationId: Id, by: PlatformId, at: At, evidence: Evidence }).strict().nullable().optional() }).strict();
export type Disposition = z.infer<typeof DispositionSchema>;
export const NonCollectionSupervisionPreparation = z.object({ incidentId: Id, incidentRevision: Revision, enterpriseId: Id,
  canRequest: z.boolean(), canTakeOver: z.boolean(),
  proposals: z.array(z.object({ id: Id, revision: Revision, kind: DispositionKind, createdAt: At }).strict()).max(1000) }).strict();
export const ProposeDisposition = z.object({ operationId: Id, incidentId: Id, expectedIncidentRevision: Revision, kind: DispositionKind,
  lines: z.array(DispositionLine).min(1).max(100), reason: Evidence, evidence: Evidence, node: TransportReference.nullable(),
  reversePlanId: Id.nullable(), reverseWaybillId: Id.nullable(), reverseArrangement: ReverseTransportArrangementInput.optional(),
  reversePickupDispositionId: Id.optional(), supersedes: DispositionReference.optional() }).strict();
export const DecideDisposition = ExceptionAction.extend({ decision: z.enum(["accept", "reject"]) }).strict();
export const ExecuteDisposition = ExceptionAction.extend({ occurredAt: At, counterpartyReceipt: DispositionSchema.shape.counterpartyReceipt,
  uncollectedUnloadMeasurements: UncollectedUnloadMeasurements.optional() }).strict();
export const UncollectedCustodyWork = z.object({ enterpriseId: Id, deliveryId: Id, waybillId: Id,
  unloads: z.array(z.object({ id: Id, revision: Revision, signer: title, lines: z.array(z.object({ positionId: Id, title,
    unit: CargoLine.shape.unit, quantity: Quantity }).strict()).min(1).max(100) }).strict()).max(1000),
  handoffs: z.array(z.object({ commissionId: Id, supplierEnterpriseId: Id, custodyDispositionId: Id }).strict()).max(1000) }).strict();
export const ExceptionRecordKind = z.enum(["authority", "delivery", "incident", "incident_draft", "disposition", "change_request", "policy", "claim", "emergency_plan", "emergency"]);
export type ExceptionRecordKind = z.infer<typeof ExceptionRecordKind>;
export const ExceptionRecordSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("authority"), value: ReceiptAuthoritySchema }).strict(),
  z.object({ kind: z.literal("delivery"), value: DeliverySchema }).strict(),
  z.object({ kind: z.literal("incident"), value: IncidentSchema }).strict(),
  z.object({ kind: z.literal("incident_draft"), value: IncidentDraftSchema }).strict(),
  z.object({ kind: z.literal("disposition"), value: DispositionSchema }).strict(),
  z.object({ kind: z.literal("change_request"), value: TransportChangeRequestSchema }).strict(),
  z.object({ kind: z.literal("policy"), value: InsurancePolicySchema }).strict(),
  z.object({ kind: z.literal("claim"), value: TransportClaimSchema }).strict(),
  z.object({ kind: z.literal("emergency_plan"), value: EmergencyPlanSchema }).strict(),
  z.object({ kind: z.literal("emergency"), value: TransportEmergencySchema }).strict()
]);
export type ExceptionRecord = z.infer<typeof ExceptionRecordSchema>;
export interface ExceptionRecordMap { authority: ReceiptAuthority; delivery: Delivery; incident: Incident; incident_draft: IncidentDraft; disposition: Disposition; change_request: TransportChangeRequest; policy: InsurancePolicy; claim: TransportClaim; emergency_plan: EmergencyPlan; emergency: TransportEmergency }
export type ExceptionRecordOf<K extends ExceptionRecordKind> = ExceptionRecordMap[K];
export const ExceptionsQuery = z.object({ orderId: Id, kind: ExceptionRecordKind.optional(), state: z.string().regex(/^[a-z_]+$/).max(32).optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type ExceptionsQuery = z.infer<typeof ExceptionsQuery>;
/** 企业可按原运单收窄已有签收查询；客户查询保留原合同范围。 */
export const OperatorExceptionsQuery = ExceptionsQuery.extend({ waybillId: Id.optional().describe("仅与 kind=delivery 同用，读取本运单原签收") });
export type OperatorExceptionsQuery = z.infer<typeof OperatorExceptionsQuery>;
export const ExceptionsPage = z.object({ rows: z.array(ExceptionRecordSchema), total: z.number().int().min(0) }).strict();
export const ExceptionsReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, actorEnterpriseId: Id.nullable(),
  orderId: Id, requesterUserId: PlatformId, incidentId: Id.optional(), action: z.enum(["grant_authority", "revoke_authority", "offer_delivery", "issue_delivery_release", "verify_delivery_pickup", "confirm_delivery", "cancel_delivery", "record_delivery_proxy", "verify_delivery_proxy",
    "report_incident", "request_non_collection_supervision", "take_non_collection_supervision", "save_incident_draft", "submit_incident_draft", "withdraw_incident_draft", "propose_disposition", "withdraw_disposition", "decide_disposition", "execute_disposition", "execute_uncollected_unload", "confirm_origin_return", "handover_reverse_return", "confirm_reverse_return", "resolve_incident", "save_change_request", "submit_change_request", "withdraw_change_request", "respond_change_request", "offer_change_agreement", "decide_change_agreement", "apply_change_contract", "apply_change_commissions", "respond_reverse_custody",
    "save_policy", "verify_policy", "cancel_policy", "withdraw_policy", "submit_claim", "offer_claim", "decide_claim", "withdraw_claim", "reject_claim",
    "save_emergency_plan", "activate_emergency_plan", "retire_emergency_plan", "record_emergency", "decide_emergency", "close_emergency"]),
  contractAdjustment: ContractAdjustmentResultReference.optional(),
  commissionCancellations: z.array(TransportChangeCommissionCancellation).min(1).max(100).optional(),
  records: z.array(z.object({ kind: ExceptionRecordKind, id: Id, revision: Revision, state: z.string().min(1).max(32) }).strict()).min(1).max(400) }).strict();
export type ExceptionsReceipt = z.infer<typeof ExceptionsReceiptSchema>;
export const ExceptionsReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: ExceptionsReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const DeliveryProxyObservation = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: ExceptionsReceiptSchema }).strict(), z.object({ status: z.literal("unknown") }).strict()]);
export const EXCEPTION_PERMISSIONS = ["exceptions:read", "exceptions:manage", "exceptions:confirm"] as const;
export type ExceptionPermission = typeof EXCEPTION_PERMISSIONS[number];
export const FulfillmentBalanceSchema = z.object({ lineId: Id, unit: CargoLine.shape.unit, contracted: Quantity, received: Quantity, unreceived: Quantity,
  delivered: Quantity, returned: Quantity, lost: Quantity, atNodes: Quantity, inCustody: Quantity, handedOver: Quantity.optional(),
  terminatedDelivery: Quantity.optional(), requiredDelivery: Quantity.optional() }).strict();
const ProjectReleaseStatus = z.enum(["cleared", "pending_transport"]);
const DeliveryTerminationStatus = z.enum(["transport_cleared", "pending_transport"]);
export const ProjectFulfillmentStatusSchema = z.object({ projectId: Id, quantitySettled: z.boolean(), fulfillmentComplete: z.boolean(),
  balances: z.array(FulfillmentBalanceSchema), contracts: z.array(z.object({ orderId: Id, enterpriseId: Id, number: title,
    quantitySettled: z.boolean(), fulfillmentComplete: z.boolean(), projectReleaseStatus: ProjectReleaseStatus.optional(),
    deliveryTerminationStatus: DeliveryTerminationStatus.optional() }).strict()) }).strict();
export type ProjectFulfillmentStatus = z.infer<typeof ProjectFulfillmentStatusSchema>;
export const FulfillmentStatusSchema = z.object({ orderId: Id, quantitySettled: z.boolean(), fulfillmentComplete: z.boolean(),
  projectId: Id.optional(), project: ProjectFulfillmentStatusSchema.optional(), projectReleaseStatus: ProjectReleaseStatus.optional(),
  pendingOriginReturnDispositionIds: z.array(Id).optional(),
  pendingUncollectedReturnDispositionIds: z.array(Id).optional(),
  deliveryTerminationStatus: DeliveryTerminationStatus.optional(),
  openIncidentIds: z.array(Id), pendingDeliveryIds: z.array(Id), pendingDispositionIds: z.array(Id), pendingChangeRequestIds: z.array(Id), pendingClaimIds: z.array(Id), pendingEmergencyIds: z.array(Id), balances: z.array(FulfillmentBalanceSchema) }).strict();
export type FulfillmentStatus = z.infer<typeof FulfillmentStatusSchema>;
export const DeliveryOptionsSchema = z.object({ orderId: Id, paymentCheck: DeliveryPaymentCheck.optional(), deliveryMethod: ContractDeliveryMethod.optional(), rows: z.array(z.object({ waybillId: Id, waybillRevision: Revision, number: title,
  arrivedAt: At, node: TransportReference, boxes: z.array(DeliveryBoxOption).max(100).optional(), positions: z.array(z.object({ positionId: Id, revision: Revision, batchId: Id, lineId: Id,
    title, unit: CargoLine.shape.unit, available: Quantity }).strict()) }).strict()) }).strict();
/** 签收表单只读原货物位置与当前有效授权；不把选择项或页面时间当作正式签收权。 */
export const DeliveryPreparationSchema = z.object({ delivery: DeliverySchema, evaluatedAt: At, paymentCheck: DeliveryPaymentCheck.optional(),
  lines: z.array(z.object({ positionId: Id, lineId: Id, title, unit: CargoLine.shape.unit, quantity: Quantity }).strict()).min(1).max(100),
  authorities: z.array(ReceiptAuthoritySchema) }).strict();
export type DeliveryPreparation = z.infer<typeof DeliveryPreparationSchema>;
export const DispositionPreparationSchema = z.object({ disposition: DispositionSchema, lines: DeliveryPreparationSchema.shape.lines }).strict();
export type DispositionPreparation = z.infer<typeof DispositionPreparationSchema>;
/** 本异常可提出处置的原合同量；跨合同保管量和其他异常原件不进入页面选择。 */
export const DispositionOptionsSchema = z.object({ orderId: Id, incidentId: Id, incidentRevision: Revision, projectId: Id.optional(),
  positions: z.array(CargoPositionSchema.pick({ id: true, revision: true, batchId: true, lineId: true, unit: true, quantity: true, location: true }).extend({ title }).strict()),
  holds: z.array(CargoHoldSchema.pick({ id: true, revision: true, positionId: true, lineId: true, unit: true, quantity: true, sourceId: true, state: true, reason: true })) }).strict();
