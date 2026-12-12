/** 理赔财务依据的纯合同；原确认金额、发布快照及实际价税分开留据，不代表付款或税票。 */
import { z } from "zod";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { BillingCalculatedLine, BillingMeasurements, BillingTotals } from "../../billing/contracts";
import { ClaimFeeBasisSchema } from "../../exceptions/claim-contracts";
import { SettlementId } from "../contracts";

export const CLAIM_ACCOUNTING_STORAGE = "claim_accounting" as const;
const Version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
const Evidence = z.string().trim().min(1).max(1600);
export const PrepareClaimAccounting = z.object({ ruleId: SettlementId, measurements: BillingMeasurements }).strict();
export const ConfirmClaimAccounting = PrepareClaimAccounting.extend({ operationId: SettlementId,
  expectedClaimRevision: Version, expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2),
  sourceFingerprint: Fingerprint, amounts: BillingTotals,
  externalReference: z.string().trim().min(1).max(191), evidence: Evidence }).strict();
export const ClaimAccountingRecord = z.object({ id: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId,
  claimId: SettlementId, claimRevision: Version, version: Version, replacesId: SettlementId.nullable(),
  basis: ClaimFeeBasisSchema, billing: BillingCalculatedLine,
  method: z.enum(["published_rule", "verified_external"]), amounts: BillingTotals,
  sourceFingerprint: Fingerprint, externalReference: z.string().trim().min(1).max(191),
  operationId: SettlementId, confirmedBy: PlatformId, confirmedAt: z.string().datetime(), evidence: Evidence }).strict();
export type ClaimAccountingRecord = z.infer<typeof ClaimAccountingRecord>;
export const ClaimAccountingPublicRecord = ClaimAccountingRecord.omit({ tenantId: true });
export const ClaimAccountingPreparation = z.object({ enterpriseId: SettlementId, claimId: SettlementId,
  basis: ClaimFeeBasisSchema, calculation: BillingCalculatedLine, sourceFingerprint: Fingerprint,
  expectedVersion: z.number().int().min(0), latest: ClaimAccountingPublicRecord.nullable(),
  existingChargeId: SettlementId.nullable() }).strict();
export type ClaimAccountingPreparation = z.infer<typeof ClaimAccountingPreparation>;
export const ClaimAccountingHistoryQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const ClaimAccountingHistory = z.object({ enterpriseId: SettlementId, claimId: SettlementId,
  rows: z.array(ClaimAccountingPublicRecord).max(100), total: z.number().int().min(0) }).strict();
export const ClaimAccountingReceipt = z.object({ operationId: SettlementId, enterpriseId: SettlementId,
  value: ClaimAccountingPublicRecord }).strict();
export type ClaimAccountingReceipt = z.infer<typeof ClaimAccountingReceipt>;
export const ClaimAccountingReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: ClaimAccountingReceipt }).strict()
]);
export const StoredClaimAccountingReceipt = z.object({ operationId: SettlementId, tenantId: PlatformId,
  enterpriseId: SettlementId, actorId: PlatformId, audience: z.literal("operator"), fingerprint: Fingerprint,
  enterprise: EnterpriseSchema, value: ClaimAccountingRecord }).strict();
export type StoredClaimAccountingReceipt = z.infer<typeof StoredClaimAccountingReceipt>;

export function claimAccountingProjection(input: ClaimAccountingRecord) {
  const { tenantId, ...value } = input;
  return ClaimAccountingPublicRecord.parse(value);
}
export function claimAccountingPublicReceipt(input: StoredClaimAccountingReceipt): ClaimAccountingReceipt {
  return ClaimAccountingReceipt.parse({ operationId: input.operationId, enterpriseId: input.enterpriseId,
    value: claimAccountingProjection(input.value) });
}
