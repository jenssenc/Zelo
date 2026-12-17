/** 财务逐原费用/差额确认成本期间；金额守恒，不生成费用、抵扣、收入或资金流水。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { EnterpriseSchema, PlatformId, Revision } from "../../enterprise-contracts";
import { BusinessReference, SettlementId, SignedSettlementMoney } from "../contracts";

export const CostPeriodWindow = z.object({ from: z.string().datetime(), until: z.string().datetime(), timeZone: z.string().min(1).max(80) }).strict();
export type CostPeriodWindow = z.infer<typeof CostPeriodWindow>;
export const CostPeriodLine = CostPeriodWindow.extend({ sourceKind: z.enum(["charge", "adjustment"]), sourceId: SettlementId,
  cost: SignedSettlementMoney, deductibleTax: SignedSettlementMoney }).strict();
export const ConfirmCostPeriods = z.object({ operationId: SettlementId, previousId: SettlementId.nullable(),
  sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/), decisionReference: z.string().trim().min(1).max(160),
  accountingBasis: z.string().trim().min(1).max(500), lines: z.array(CostPeriodLine).min(1).max(600), evidence: BillingEvidence }).strict();
export const CostPeriodSource = z.object({ sourceKind: z.enum(["charge", "adjustment"]), sourceId: SettlementId,
  name: z.string(), occurredAt: z.string().datetime(), gross: SignedSettlementMoney, tax: SignedSettlementMoney }).strict();
export const CostPeriodTaxConfirmation = z.object({ operationId: SettlementId, revision: Revision,
  deductibleTax: BillingMoney, coveredAdjustments: z.array(SettlementId) }).strict();
export const CostPeriodApproval = ConfirmCostPeriods.extend({ id: SettlementId, revision: Revision, tenantId: PlatformId,
  enterpriseId: SettlementId, chargeId: SettlementId, chargeRevision: Revision, business: BusinessReference, counterpartyId: SettlementId,
  approvedBy: PlatformId, approvedAt: z.string().datetime(), sources: z.array(CostPeriodSource).min(1), taxConfirmation: CostPeriodTaxConfirmation }).strict();
export type CostPeriodApproval = z.infer<typeof CostPeriodApproval>;
export const CostPeriodView = z.object({ tenantId: PlatformId, enterpriseId: SettlementId, chargeId: SettlementId, chargeRevision: Revision,
  chargeName: z.string(), sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/), sources: z.array(CostPeriodSource),
  taxConfirmation: CostPeriodTaxConfirmation.nullable(), cost: BillingMoney.nullable(), missing: z.array(z.string()),
  latest: CostPeriodApproval.nullable() }).strict();
export type CostPeriodView = z.infer<typeof CostPeriodView>;
export const CostPeriodReceipt = z.object({ operationId: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId, value: CostPeriodApproval }).strict();
export type CostPeriodReceipt = z.infer<typeof CostPeriodReceipt>;
export const StoredCostPeriodReceipt = CostPeriodReceipt.extend({ actorId: PlatformId, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), enterprise: EnterpriseSchema }).strict();
export type StoredCostPeriodReceipt = z.infer<typeof StoredCostPeriodReceipt>;
export const CostPeriodLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: CostPeriodReceipt }).strict()]);
const projectionIdentity = { tenantId: PlatformId, enterpriseId: SettlementId, chargeId: SettlementId,
  sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/), approvalId: SettlementId, approvalRevision: Revision };
export const CostPeriodProjection = z.discriminatedUnion("status", [
  z.object({ ...projectionIdentity, status: z.literal("confirmed"), decisionReference: ConfirmCostPeriods.shape.decisionReference,
    accountingBasis: ConfirmCostPeriods.shape.accountingBasis, approvedAt: CostPeriodApproval.shape.approvedAt,
    lines: z.array(CostPeriodLine).max(600) }).strict(),
  z.object({ ...projectionIdentity, status: z.literal("incomplete"), missing: z.array(z.string()).min(1) }).strict()
]);
export type CostPeriodProjection = z.infer<typeof CostPeriodProjection>;
