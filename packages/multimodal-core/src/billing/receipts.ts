/** 计费结果追加到原multimodal_operations.billing_result；平台审计只投影原结果的对象、修订和状态。 */
import { z } from "zod";
import { EnterpriseSchema, Id, MultimodalError } from "../contracts";
import { BillingResultSchema, type BillingResult } from "./contracts";
import type { BillingStoredReceipt } from "./ports";
import type { PricingSnapshot } from "./contracts";

export const BillingReceiptSchema = z.object({ operationId: Id, enterprise: EnterpriseSchema, billing: BillingResultSchema }).strict();
export type BillingReceipt = z.infer<typeof BillingReceiptSchema>;
export const BillingReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: BillingReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export function assertBillingSnapshotScope(snapshot: PricingSnapshot, tenantId: string, enterpriseId: string) {
  const records = [snapshot, snapshot.charge, snapshot.tax];
  if (records.some(value => value.tenantId !== tenantId || value.enterpriseId !== enterpriseId)
    || snapshot.rule.chargeDefinitionId !== snapshot.charge.id || snapshot.rule.taxProfileId !== snapshot.tax.id
    || snapshot.tax.sellerPartyId !== (snapshot.seller.kind === "carrier" ? snapshot.seller.id : null)
    || snapshot.seller.kind === "enterprise" && snapshot.seller.id !== enterpriseId)
    throw new MultimodalError("denied", "计费历史快照与原企业、收费项或销售主体不符");
}
export function decodeBillingResult(raw: unknown, tenantId: string, enterpriseId: string): BillingResult | undefined {
  if (raw === null || raw === undefined) return;
  const result = BillingResultSchema.parse(raw);
  if (result.value.tenantId !== tenantId || result.value.enterpriseId !== enterpriseId)
    throw new MultimodalError("denied", "计费原结果与企业范围不符");
  if (result.kind === "rule" && result.value.snapshot) {
    const snapshot = result.value.snapshot;
    assertBillingSnapshotScope(snapshot, tenantId, enterpriseId);
    if (snapshot.ruleId !== result.value.id || snapshot.ruleVersion !== result.value.version)
      throw new MultimodalError("denied", "计费原收据的规则快照引用不符");
  }
  return result;
}
export function billingAuditProjection(receipt: BillingStoredReceipt) {
  const result = decodeBillingResult(receipt.billing, receipt.enterprise.tenantId, receipt.enterprise.id);
  if (!result) return;
  return { targetType: `multimodal-billing-${result.kind}`, targetId: result.value.id,
    revision: result.value.revision, state: `${result.action}:${result.value.state}` };
}
