/** 附加／迟来费用的财务核准合同；原条件、双方确认和价税留据，实际费用与收付款仍走原账。 */
import { z } from "zod";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { BillingTotals, PricingSnapshotSchema } from "../../billing/contracts";
import { BusinessReference, ChargeSchema, FinancialProjectSnapshot, LegalPartySnapshot, SettlementDirection, SettlementId, FeeSourceReference } from "../contracts";

export const ADDITIONAL_CHARGE_STORAGE = "additional_charge_basis" as const;
const Version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const Evidence = z.string().trim().min(1).max(1600);
const Reference = z.string().trim().min(1).max(160);
const At = z.string().datetime();
export const AdditionalChargeOrigin = z.object({ kind: z.enum(["order", "service", "commission"]), id: SettlementId }).strict();
export type AdditionalChargeOrigin = z.infer<typeof AdditionalChargeOrigin>;
export const AdditionalChargeContractReference = z.object({ kind: z.enum(["quote", "commission"]), id: SettlementId, version: Version, revision: Version }).strict();
export const AdditionalCommissionCancellation = z.object({ revision: Version, effectiveAt: At, recordedAt: At, fingerprint: Fingerprint }).strict();
export type AdditionalCommissionCancellation = z.infer<typeof AdditionalCommissionCancellation>;
export const AdditionalChargeContract = z.object({ tenantId: PlatformId, enterpriseId: SettlementId,
  origin: AdditionalChargeOrigin, business: BusinessReference, direction: SettlementDirection, counterpartyId: SettlementId,
  seller: LegalPartySnapshot, buyer: LegalPartySnapshot, contract: AdditionalChargeContractReference,
  acceptedAt: At, acceptanceEvidence: Evidence, originalFingerprint: Fingerprint,
  segmentId: SettlementId.nullable(), project: FinancialProjectSnapshot.nullable(), cancellation: AdditionalCommissionCancellation.optional() }).strict();
export type AdditionalChargeContract = z.infer<typeof AdditionalChargeContract>;
export const AdditionalChargeAgreement = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("contract_term"), reference: Reference, lineKey: Reference, terms: Evidence }).strict(),
  z.object({ kind: z.literal("counterparty_confirmation"), reference: Reference, lineKey: Reference, terms: Evidence,
    confirmedBy: z.string().trim().min(1).max(160), confirmedAt: At, confirmationEvidence: Evidence }).strict()
]);
export const AdditionalChargeDetails = z.object({ category: z.enum(["waiting", "empty_run", "storage", "container", "amendment", "other"]),
  description: z.string().trim().min(1).max(300), appliesWhen: Evidence, startedAt: At, endedAt: At.nullable(),
  startEvidence: Evidence, endEvidence: Evidence.nullable(), freeRule: Evidence, rateOrActualBasis: Evidence,
  occurredAt: At, dueAt: At, dueEvidence: Evidence, agreement: AdditionalChargeAgreement, amounts: BillingTotals }).strict();
export type AdditionalChargeDetails = z.infer<typeof AdditionalChargeDetails>;
export const PrepareAdditionalCharge = z.object({ origin: AdditionalChargeOrigin, direction: SettlementDirection,
  counterpartyId: SettlementId, ruleId: SettlementId, details: AdditionalChargeDetails }).strict();
export const ConfirmAdditionalCharge = PrepareAdditionalCharge.extend({ operationId: SettlementId,
  expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2), sourceFingerprint: Fingerprint, evidence: Evidence }).strict();
export const AdditionalChargeRecord = z.object({ id: SettlementId, basisId: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId,
  version: Version, replacesId: SettlementId.nullable(), basis: AdditionalChargeContract, source: FeeSourceReference,
  mapping: PricingSnapshotSchema, details: AdditionalChargeDetails, sourceFingerprint: Fingerprint,
  operationId: SettlementId, confirmedBy: PlatformId, confirmedAt: At, evidence: Evidence }).strict();
export type AdditionalChargeRecord = z.infer<typeof AdditionalChargeRecord>;
export const AdditionalChargePublicRecord = AdditionalChargeRecord.omit({ tenantId: true });
export const AdditionalChargePreparation = z.object({ enterpriseId: SettlementId, basisId: SettlementId,
  basis: AdditionalChargeContract, source: FeeSourceReference, mapping: PricingSnapshotSchema, details: AdditionalChargeDetails,
  expectedVersion: z.number().int().min(0), sourceFingerprint: Fingerprint,
  latest: AdditionalChargePublicRecord.nullable(), existingChargeId: SettlementId.nullable() }).strict();
export type AdditionalChargePreparation = z.infer<typeof AdditionalChargePreparation>;
export const AdditionalChargeHistoryQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const AdditionalChargeListQuery = AdditionalChargeHistoryQuery.extend({ sourceKind: AdditionalChargeOrigin.shape.kind,
  sourceId: SettlementId, direction: SettlementDirection, counterpartyId: SettlementId }).strict();
export const AdditionalChargeList = z.object({ enterpriseId: SettlementId, origin: AdditionalChargeOrigin, business: BusinessReference,
  direction: SettlementDirection, counterpartyId: SettlementId, total: z.number().int().min(0),
  rows: z.array(z.object({ value: AdditionalChargePublicRecord,
    charge: ChargeSchema.pick({ id: true, revision: true, state: true }).nullable() }).strict()).max(100) }).strict();
export const AdditionalChargeHistory = z.object({ enterpriseId: SettlementId, basisId: SettlementId,
  rows: z.array(AdditionalChargePublicRecord).max(100), total: z.number().int().min(0) }).strict();
export const AdditionalChargeReceipt = z.object({ operationId: SettlementId, enterpriseId: SettlementId, value: AdditionalChargePublicRecord }).strict();
export type AdditionalChargeReceipt = z.infer<typeof AdditionalChargeReceipt>;
export const AdditionalChargeReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: AdditionalChargeReceipt }).strict()
]);
export const StoredAdditionalChargeReceipt = z.object({ operationId: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId,
  actorId: PlatformId, audience: z.literal("operator"), fingerprint: Fingerprint, enterprise: EnterpriseSchema, value: AdditionalChargeRecord }).strict();
export type StoredAdditionalChargeReceipt = z.infer<typeof StoredAdditionalChargeReceipt>;
export function additionalChargeProjection(input: AdditionalChargeRecord) {
  const { tenantId, ...value } = input;
  return AdditionalChargePublicRecord.parse(value);
}
export function additionalChargePublicReceipt(input: StoredAdditionalChargeReceipt): AdditionalChargeReceipt {
  return AdditionalChargeReceipt.parse({ operationId: input.operationId, enterpriseId: input.enterpriseId, value: additionalChargeProjection(input.value) });
}
