/** 核准外部费用的原依据合同；金额、比例或实际计量凭据留原文，不创建成本账、资金或本法人采购票。 */
import { z } from "zod";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { BusinessReference, CostAllocationFields, SettlementId } from "../contracts";

export const DIRECT_COST_BASIS_STORAGE = "direct_cost_basis" as const;
export const directCostCategoryLabels = { labour: "人工", fuel: "燃油", toll: "通行", handling: "装卸", other: "其他直接成本" };
export const directCostBasisLabels = { ratio: "经确认固定比例", weight: "实际重量", volume: "实际体积", distance: "实际里程" };
const Version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const ExpectedVersion = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
export const DirectCostMeasurements = z.object({
  unit: z.enum(["kg", "tonne", "m3", "km"]),
  rows: z.array(z.object({ business: BusinessReference, quantity: CostAllocationFields.shape.items.element.shape.weight,
    sourceReference: z.string().trim().min(1).max(191), measuredAt: z.string().datetime(), evidence: BillingEvidence }).strict()).min(1).max(100)
}).strict();
export const DirectCostBasisFields = z.object({
  externalReference: z.string().trim().min(1).max(191),
  description: z.string().trim().min(1).max(160),
  currency: z.literal("CNY"),
  category: CostAllocationFields.shape.category,
  grossAmount: BillingMoney,
  inputTax: BillingMoney.nullable(),
  deductibleTax: BillingMoney.nullable(),
  taxStatus: CostAllocationFields.shape.taxStatus,
  taxEvidence: BillingEvidence.nullable(),
  basis: CostAllocationFields.shape.basis,
  items: CostAllocationFields.shape.items,
  measurements: DirectCostMeasurements.optional(),
  remainderBusinessId: SettlementId,
  occurredAt: z.string().datetime(),
  evidence: BillingEvidence
}).strict();
export type DirectCostBasisFields = z.infer<typeof DirectCostBasisFields>;
export const PrepareDirectCostBasis = DirectCostBasisFields.extend({ basisId: SettlementId.optional() }).strict();
export const ConfirmDirectCostBasis = DirectCostBasisFields.extend({ operationId: SettlementId,
  expectedVersion: ExpectedVersion, sourceFingerprint: Fingerprint }).strict();
export const DirectCostPreparationBasis = z.object({
  previousId: SettlementId.nullable(), expectedVersion: ExpectedVersion,
  previousCost: z.object({ id: SettlementId, sourceId: SettlementId, revision: Version }).strict().nullable(),
  businesses: z.array(z.object({ tenantId: PlatformId, enterpriseId: SettlementId, business: BusinessReference,
    direction: z.enum(["receivable", "payable"]), counterpartyId: SettlementId }).strict()).min(1).max(100)
}).strict();
export type DirectCostPreparationBasis = z.infer<typeof DirectCostPreparationBasis>;
export const DirectCostBasisRecord = z.object({ id: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId,
  basisId: SettlementId, version: Version, replacesId: SettlementId.nullable(), operationId: SettlementId,
  fields: DirectCostBasisFields, costAmount: BillingMoney, preparation: DirectCostPreparationBasis,
  sourceFingerprint: Fingerprint, confirmedBy: PlatformId, confirmedAt: z.string().datetime() }).strict();
export type DirectCostBasisRecord = z.infer<typeof DirectCostBasisRecord>;
export const DirectCostBasisPublicRecord = DirectCostBasisRecord.omit({ tenantId: true,
  preparation: true, sourceFingerprint: true, operationId: true });
export type DirectCostBasisPublicRecord = z.infer<typeof DirectCostBasisPublicRecord>;
export const DirectCostBasisPosting = z.object({ sourceId: SettlementId, replacesId: SettlementId.nullable(),
  amount: BillingMoney, category: CostAllocationFields.shape.category, taxStatus: CostAllocationFields.shape.taxStatus,
  basis: CostAllocationFields.shape.basis, items: CostAllocationFields.shape.items, remainderBusinessId: SettlementId,
  occurredAt: z.string().datetime(), evidence: BillingEvidence }).strict();
export const DirectCostBasisView = z.object({ enterpriseId: SettlementId, basisId: SettlementId,
  value: DirectCostBasisPublicRecord, postedCostId: SettlementId.nullable(), posting: DirectCostBasisPosting,
  postingBlockedReason: z.string().nullable(), originalSource: DirectCostBasisPublicRecord.nullable() }).strict();
export type DirectCostBasisView = z.infer<typeof DirectCostBasisView>;
export const DirectCostBasisPreparation = z.object({ enterpriseId: SettlementId, basisId: SettlementId,
  expectedVersion: ExpectedVersion, sourceFingerprint: Fingerprint, fields: DirectCostBasisFields,
  costAmount: BillingMoney, allocations: z.array(z.object({ business: BusinessReference, amount: BillingMoney }).strict()).min(1).max(100),
  previousCostId: SettlementId.nullable(), current: DirectCostBasisPublicRecord.nullable() }).strict();
export type DirectCostBasisPreparation = z.infer<typeof DirectCostBasisPreparation>;
export const DirectCostBasisHistoryQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const DirectCostBasisHistory = z.object({ enterpriseId: SettlementId, basisId: SettlementId,
  rows: z.array(DirectCostBasisPublicRecord).max(100), total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();
export const DirectCostBasisReceipt = z.object({ operationId: SettlementId, enterpriseId: SettlementId,
  value: DirectCostBasisPublicRecord }).strict();
export type DirectCostBasisReceipt = z.infer<typeof DirectCostBasisReceipt>;
export const DirectCostBasisReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: DirectCostBasisReceipt }).strict()
]);
export const StoredDirectCostBasisReceipt = z.object({ operationId: SettlementId, tenantId: PlatformId,
  enterpriseId: SettlementId, actorId: PlatformId, audience: z.literal("operator"), fingerprint: Fingerprint,
  enterprise: EnterpriseSchema, value: DirectCostBasisRecord }).strict();
export type StoredDirectCostBasisReceipt = z.infer<typeof StoredDirectCostBasisReceipt>;
export function directCostBasisProjection(input: DirectCostBasisRecord): DirectCostBasisPublicRecord {
  const { tenantId, preparation, sourceFingerprint, operationId, ...value } = input;
  return DirectCostBasisPublicRecord.parse(value);
}
export function directCostBasisPublicReceipt(input: StoredDirectCostBasisReceipt): DirectCostBasisReceipt {
  return DirectCostBasisReceipt.parse({ operationId: input.operationId, enterpriseId: input.enterpriseId,
    value: directCostBasisProjection(input.value) });
}
