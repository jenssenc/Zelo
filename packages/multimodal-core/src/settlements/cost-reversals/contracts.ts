/** 原成本归零的普通准备与确认合同；只追加原成本替代，不确认退款、税票或重写旧金额。 */
import { z } from "zod";
import { BillingEvidence } from "../../billing/contracts";
import { CostAllocationSchema, SettlementId } from "../contracts";
export const PrepareCostReversal = z.object({}).strict();
export const ReverseCost = z.object({ operationId: SettlementId,
  expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1),
  sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/u), evidence: BillingEvidence }).strict();
export type ReverseCost = z.infer<typeof ReverseCost>;
export const CostReversalPreparation = z.object({ enterpriseId: SettlementId, costId: SettlementId,
  original: CostAllocationSchema, expectedRevision: ReverseCost.shape.expectedRevision,
  sourceFingerprint: ReverseCost.shape.sourceFingerprint, amountAfter: z.literal("0.00") }).strict();
export type CostReversalPreparation = z.infer<typeof CostReversalPreparation>;
export const CostReversalView = z.object({ enterpriseId: SettlementId, costId: SettlementId,
  original: CostAllocationSchema, current: CostAllocationSchema, reversible: z.boolean() }).strict();
export type CostReversalView = z.infer<typeof CostReversalView>;
