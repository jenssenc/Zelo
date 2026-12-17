/** 供应商本企业核准的委托应收依据；仅保存可共享原条款、本方发布快照和原价税，不生成计价结果。 */
import { z } from "zod";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { PricingSnapshotSchema, BillingTotals } from "../../billing/contracts";
import { BusinessReference, LegalPartySnapshot, SettlementId } from "../contracts";

export const PROCUREMENT_RECEIVABLE_STORAGE = "procurement_receivable" as const;
const Version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const Evidence = z.string().trim().min(1).max(1600);
export const ProcurementReceivableSource = z.object({
  tenantId: PlatformId, enterpriseId: SettlementId,
  source: z.object({ kind: z.literal("commission"), id: SettlementId, lineId: z.string().trim().min(1).max(80) }).strict(),
  acceptedRevision: Version, commissionVersion: Version, business: BusinessReference,
  tradeId: SettlementId, counterpartyId: SettlementId, seller: LegalPartySnapshot, buyer: LegalPartySnapshot,
  segmentId: SettlementId.nullable(), amounts: BillingTotals, occurredAt: z.string().datetime(), dueAt: z.string().datetime(),
  acceptedAt: z.string().datetime(), acceptedBy: PlatformId, acceptanceEvidence: Evidence
}).strict();
export type ProcurementReceivableSource = z.infer<typeof ProcurementReceivableSource>;
export const PrepareProcurementReceivable = z.object({ ruleId: SettlementId }).strict();
export const ConfirmProcurementReceivable = PrepareProcurementReceivable.extend({
  operationId: SettlementId, expectedAcceptedRevision: Version,
  expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2), sourceFingerprint: Fingerprint,
  externalReference: z.string().trim().min(1).max(191), evidence: Evidence
}).strict();
export const ProcurementReceivableRecord = z.object({
  id: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId, mappingId: SettlementId,
  acceptedRevision: Version, version: Version, replacesId: SettlementId.nullable(),
  basis: ProcurementReceivableSource, mapping: PricingSnapshotSchema, method: z.literal("verified_external"),
  amounts: BillingTotals, sourceFingerprint: Fingerprint, externalReference: z.string().trim().min(1).max(191),
  operationId: SettlementId, confirmedBy: PlatformId, confirmedAt: z.string().datetime(), evidence: Evidence
}).strict();
export type ProcurementReceivableRecord = z.infer<typeof ProcurementReceivableRecord>;
export const ProcurementReceivablePublicRecord = ProcurementReceivableRecord.omit({ tenantId: true });
export const ProcurementReceivablePreparation = z.object({
  enterpriseId: SettlementId, mappingId: SettlementId, basis: ProcurementReceivableSource, mapping: PricingSnapshotSchema,
  sourceFingerprint: Fingerprint, expectedVersion: z.number().int().min(0),
  latest: ProcurementReceivablePublicRecord.nullable(), existingChargeId: SettlementId.nullable()
}).strict();
export type ProcurementReceivablePreparation = z.infer<typeof ProcurementReceivablePreparation>;
export const ProcurementReceivableHistoryQuery = z.object({
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20)
}).strict();
export const ProcurementReceivableHistory = z.object({
  enterpriseId: SettlementId, mappingId: SettlementId, source: ProcurementReceivableSource.shape.source,
  rows: z.array(ProcurementReceivablePublicRecord).max(100), total: z.number().int().min(0)
}).strict();
export const ProcurementReceivableReceipt = z.object({
  operationId: SettlementId, enterpriseId: SettlementId, value: ProcurementReceivablePublicRecord
}).strict();
export type ProcurementReceivableReceipt = z.infer<typeof ProcurementReceivableReceipt>;
export const ProcurementReceivableReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: ProcurementReceivableReceipt }).strict()
]);
export const StoredProcurementReceivableReceipt = z.object({
  operationId: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId, actorId: PlatformId,
  audience: z.literal("operator"), fingerprint: Fingerprint, enterprise: EnterpriseSchema, value: ProcurementReceivableRecord
}).strict();
export type StoredProcurementReceivableReceipt = z.infer<typeof StoredProcurementReceivableReceipt>;
export function procurementReceivableProjection(input: ProcurementReceivableRecord) {
  const { tenantId, ...value } = input;
  return ProcurementReceivablePublicRecord.parse(value);
}
export function procurementReceivablePublicReceipt(input: StoredProcurementReceivableReceipt) {
  return ProcurementReceivableReceipt.parse({ operationId: input.operationId, enterpriseId: input.enterpriseId,
    value: procurementReceivableProjection(input.value) });
}

