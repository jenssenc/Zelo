/** 收入确认仅留存原履约引用与当次净额上限；不是收入、到账、税票或最终义务完成。 */
import { z } from "zod";
import { Id, Revision } from "../../enterprise-contracts";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";

export const RevenuePerformanceReference = z.object({ kind: z.enum(["service_delivery", "transport_delivery", "project_handover", "commission_handover"]),
  id: Id, revision: Revision, completedAt: z.string().datetime(), operationId: Id.optional() }).strict();
export type RevenuePerformanceReference = z.infer<typeof RevenuePerformanceReference>;
/** 销售引用成交报价，受托收入引用原接受委托；供应商不得填采购方内部报价。 */
export const RevenuePerformanceContractReference = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("quote"), id: Id, version: Revision, revision: Revision }).strict(),
  z.object({ kind: z.literal("commission"), id: Id, version: Revision, acceptedRevision: Revision }).strict()
]);
export const RevenuePerformanceBasis = z.object({ format: z.literal("multimodal-revenue-performance-v1"),
  chargeId: Id, chargeRevision: Revision, orderId: Id, orderRevision: Revision.optional(),
  contract: RevenuePerformanceContractReference, source: RevenuePerformanceReference,
  maximumRecognizableNet: BillingMoney, sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  approval: z.object({ id: Id, revision: Revision }).strict().optional() }).strict();
export type RevenuePerformanceBasis = z.infer<typeof RevenuePerformanceBasis>;
export const RevenuePerformanceOption = z.object({ basis: RevenuePerformanceBasis, evidence: BillingEvidence }).strict();
export type RevenuePerformanceOption = z.infer<typeof RevenuePerformanceOption>;
export const RevenuePerformanceParams = z.object({ enterpriseId: Id, chargeId: Id }).strict();
export const RevenuePerformancePreview = z.object({ enterpriseId: Id, chargeId: Id, chargeRevision: Revision,
  status: z.enum(["ready", "not_complete", "unavailable"]), options: z.array(RevenuePerformanceOption).max(1),
  availableNet: BillingMoney.nullable(),
  reasons: z.array(z.string().min(1).max(1000)).max(20), sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type RevenuePerformancePreview = z.infer<typeof RevenuePerformancePreview>;
