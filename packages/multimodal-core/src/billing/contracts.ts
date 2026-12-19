/** 计费唯一合同。金额和计量均用十进制字符串；发布版本供报价、采购保存，不表示实际债权或税票。 */
import { z } from "zod";

const Id = z.string().uuid();
const PlatformId = z.string().min(1).max(191);
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const ExpectedRevision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
export const BillingDecimal = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, "填写最多12位整数、6位小数的非负十进制数");
export const BillingMoney = z.string().regex(/^(0|[1-9]\d{0,23})\.\d{2}$/);
export const BillingEvidence = z.string().trim().min(1).max(2000);
export const BillingRounding = z.enum(["half_up", "half_even", "up", "down"]);
export const BillingUnit = z.enum(["tonne", "piece", "container", "vehicle", "trip", "cubic_metre", "chargeable_kg", "tonne_km", "tonne_day", "cubic_metre_day", "container_day", "fixed"]);
export const BillingCategory = z.enum(["transport", "handling", "transfer", "storage", "container", "insurance_service", "waiting", "amendment", "compensation", "other"]);
export const BillingServiceScope = z.enum(["road", "rail", "water", "air", "warehouse", "customs", "handling", "dangerous-goods"]);
export const BillingDirection = z.enum(["sales", "purchase"]);
export const BillingVersionState = z.enum(["draft", "published", "retired", "deleted"]);
export const BILLING_PERMISSIONS = ["billing:read", "billing:manage", "billing:publish", "billing:calculate"] as const;
export type BillingPermission = typeof BILLING_PERMISSIONS[number];

const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, revision: Revision,
  createdBy: PlatformId, updatedBy: PlatformId, createdAt: z.string().datetime(), updatedAt: z.string().datetime() };
const code = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const name = z.string().trim().min(1).max(160);
export const ChargeDefinitionFields = z.object({ code, name, category: BillingCategory, serviceScope: BillingServiceScope.nullable(),
  revenueAccount: z.string().trim().min(1).max(160), expenseAccount: z.string().trim().min(1).max(160), evidence: BillingEvidence }).strict();
export const ChargeDefinitionSchema = ChargeDefinitionFields.extend({ ...stamp, state: z.enum(["draft", "active", "inactive", "deleted"]) }).strict();
export type ChargeDefinition = z.infer<typeof ChargeDefinitionSchema>;
export const SaveChargeDefinition = ChargeDefinitionFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: ExpectedRevision }).strict();
export const ChangeChargeState = z.object({ operationId: Id, expectedRevision: Revision,
  state: z.enum(["active", "inactive", "deleted"]), evidence: BillingEvidence }).strict();

export const TaxProfileFields = z.object({ code, name, sellerPartyId: Id.nullable(), taxpayerIdentity: name,
  taxCategory: name, treatment: z.enum(["standard", "exempt", "external_only"]), rate: BillingDecimal.nullable(),
  rounding: BillingRounding, validFrom: z.string().datetime(), validUntil: z.string().datetime().nullable(), evidence: BillingEvidence }).strict();
export const BillingSellerSnapshot = z.object({ kind: z.enum(["enterprise", "carrier"]), id: Id, revision: Revision,
  legalName: name, registrationCode: z.string().min(1).max(80),
  qualifications: z.array(z.object({ id: Id, revision: Revision, validFrom: z.string(), validUntil: z.string().nullable() }).strict()).max(1000) }).strict();
export const TaxProfileSchema = TaxProfileFields.extend({ ...stamp, version: Revision, state: BillingVersionState,
  seller: BillingSellerSnapshot.nullable(), publishedAt: z.string().datetime().nullable(), publishedBy: PlatformId.nullable() }).strict();
export type TaxProfile = z.infer<typeof TaxProfileSchema>;
const versionCommand = { operationId: Id, id: Id.optional(), expectedRevision: ExpectedRevision, baseVersionId: Id.nullable() };
export const SaveTaxProfile = TaxProfileFields.extend(versionCommand).strict();
export const ChangeBillingVersionState = z.object({ operationId: Id, expectedRevision: Revision,
  decision: z.enum(["publish", "retire", "delete"]), evidence: BillingEvidence }).strict();
export const ChangePricingRuleVersionState = ChangeBillingVersionState.extend({
  retireAt: z.string().datetime().nullable().optional()
}).strict();

export const BillingTier = z.object({ upTo: BillingDecimal.nullable(), unitPrice: BillingDecimal }).strict();
export const BillingPricing = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), amount: BillingDecimal }).strict(),
  z.object({ kind: z.literal("unit"), unitPrice: BillingDecimal }).strict(),
  z.object({ kind: z.literal("tiered"), mode: z.enum(["graduated", "volume"]), tiers: z.array(BillingTier).min(1).max(50) }).strict()
]);
export const BillingStorage = z.object({ startBasis: z.string().trim().min(1).max(300), endBasis: z.string().trim().min(1).max(300),
  freeHours: BillingDecimal, dayRounding: BillingRounding }).strict();
export const PricingRuleFields = z.object({ code, name, direction: BillingDirection, chargeDefinitionId: Id,
  taxProfileId: Id, currency: z.literal("CNY"), unit: BillingUnit,
  quantityScale: z.number().int().min(0).max(6), quantityRounding: BillingRounding, quantityIncrement: BillingDecimal,
  volumetricKgPerCubicMetre: BillingDecimal.nullable(), storage: BillingStorage.nullable(), pricing: BillingPricing,
  minimumAmount: BillingDecimal.nullable(), priceBasis: z.enum(["exclusive", "inclusive"]), amountRounding: BillingRounding,
  validFrom: z.string().datetime(), validUntil: z.string().datetime().nullable(), evidence: BillingEvidence }).strict();
export const PricingSnapshotSchema = z.object({ format: z.literal("multimodal-billing-v1"), ruleId: Id, ruleVersion: Revision,
  publishedRevision: Revision, publishedAt: z.string().datetime(), publishedBy: PlatformId,
  tenantId: PlatformId, enterpriseId: Id, rule: PricingRuleFields,
  charge: ChargeDefinitionSchema, tax: TaxProfileSchema, seller: BillingSellerSnapshot }).strict();
export type PricingSnapshot = z.infer<typeof PricingSnapshotSchema>;
export const PricingRuleSchema = PricingRuleFields.extend({ ...stamp, version: Revision, state: BillingVersionState,
  snapshot: PricingSnapshotSchema.nullable(), publishedAt: z.string().datetime().nullable(), publishedBy: PlatformId.nullable(),
  retireAt: z.string().datetime().nullable().optional() }).strict();
export type PricingRule = z.infer<typeof PricingRuleSchema>;
export const SavePricingRule = PricingRuleFields.extend(versionCommand).strict();

export const BillingQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20), search: z.string().trim().max(160).optional(),
  state: z.enum(["draft", "active", "inactive", "published", "retired"]).optional(),
  category: BillingCategory.optional(), direction: BillingDirection.optional(), code: code.optional(),
  sort: z.enum(["updated_desc", "code_asc", "version_desc"]).default("updated_desc") }).strict();
export type BillingQuery = z.infer<typeof BillingQuery>;
export const ChargeDefinitionPage = z.object({ rows: z.array(ChargeDefinitionSchema), total: z.number().int().min(0) }).strict();
export const TaxProfilePage = z.object({ rows: z.array(TaxProfileSchema), total: z.number().int().min(0) }).strict();
export const PricingRulePage = z.object({ rows: z.array(PricingRuleSchema), total: z.number().int().min(0) }).strict();

export const BillingMeasurements = z.object({ quantity: BillingDecimal.nullable(), weightTonnes: BillingDecimal.nullable(),
  actualWeightKg: BillingDecimal.nullable(), volumeCubicMetres: BillingDecimal.nullable(), distanceKm: BillingDecimal.nullable(),
  storageStart: z.string().datetime().nullable(), storageEnd: z.string().datetime().nullable(), evidence: BillingEvidence }).strict();
export type BillingMeasurements = z.infer<typeof BillingMeasurements>;
export const BillingCalculationLine = z.object({ lineId: z.string().trim().min(1).max(80), ruleId: Id, measurements: BillingMeasurements }).strict();
export type BillingCalculationLine = z.infer<typeof BillingCalculationLine>;
export const CalculateBilling = z.object({ direction: BillingDirection, lines: z.array(BillingCalculationLine).min(1).max(100) }).strict();
export const BillingTotals = z.object({ net: BillingMoney, tax: BillingMoney, gross: BillingMoney }).strict();
export type BillingTotals = z.infer<typeof BillingTotals>;
const calculatedBase = { lineId: z.string(), ruleId: Id, measurements: BillingMeasurements, snapshot: PricingSnapshotSchema.nullable() };
export const BillingCalculatedLine = z.discriminatedUnion("status", [
  z.object({ ...calculatedBase, status: z.literal("ready"), snapshot: PricingSnapshotSchema, unit: BillingUnit,
    quantity: z.string(), chargeableDays: z.string().nullable(), minimumApplied: z.boolean(),
    pricingAmount: BillingMoney, amounts: BillingTotals,
    steps: z.array(z.object({ label: z.string(), quantity: z.string(), unitPrice: BillingDecimal }).strict()).max(50) }).strict(),
  z.object({ ...calculatedBase, status: z.literal("unavailable"), reasons: z.array(z.string()).min(1).max(20), amounts: z.null() }).strict()
]);
export type BillingCalculatedLine = z.infer<typeof BillingCalculatedLine>;
export const BillingCalculationSchema = z.object({ format: z.literal("multimodal-billing-v1"), tenantId: PlatformId, enterpriseId: Id,
  direction: BillingDirection, currency: z.literal("CNY"), calculatedAt: z.string().datetime(),
  status: z.enum(["ready", "incomplete"]), lines: z.array(BillingCalculatedLine), totals: BillingTotals.nullable(), knownTotals: BillingTotals.nullable() }).strict();
export type BillingCalculation = z.infer<typeof BillingCalculationSchema>;
export const BillingResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("charge"), action: z.enum(["save", "state"]), value: ChargeDefinitionSchema, evidence: BillingEvidence }).strict(),
  z.object({ kind: z.literal("tax"), action: z.enum(["save", "publish", "retire", "delete"]), value: TaxProfileSchema, evidence: BillingEvidence }).strict(),
  z.object({ kind: z.literal("rule"), action: z.enum(["save", "publish", "retire", "delete"]), value: PricingRuleSchema, evidence: BillingEvidence }).strict()
]);
export type BillingResult = z.infer<typeof BillingResultSchema>;
