/** 权益结果写入原操作账扩展列；客户只取本人的最小投影，不能看到发行预算、其他客户范围或企业私有依据。 */
import { z } from "zod";
import { EnterpriseSchema, Id, MultimodalError } from "../contracts";
import { BenefitsResultSchema, CouponDiscount, Points, PointsExchangeSnapshotSchema, type CouponIssue } from "./contracts";
import type { BenefitsStoredReceipt } from "./ports";
export const BenefitsReceiptSchema = z.object({ operationId: Id, enterprise: EnterpriseSchema, benefits: BenefitsResultSchema }).strict();
export type BenefitsReceipt = z.infer<typeof BenefitsReceiptSchema>;
export const CustomerCouponSchema = z.object({ id: Id, enterpriseId: Id, customerId: Id, name: z.string(),
  ruleId: Id, ruleVersion: z.number().int(), discount: CouponDiscount, minimumEligibleGross: z.string(), stacking: z.enum(["exclusive", "stackable"]),
  cancellationReturn: z.enum(["never", "full_unconsumed"]).nullable(), state: z.enum(["available", "reserved", "consumed", "expired", "revoked"]),
  validFrom: z.string().datetime(), validUntil: z.string().datetime(), pointsExchange: PointsExchangeSnapshotSchema.nullable().optional() }).strict();
export const CustomerCouponPage = z.object({ rows: z.array(CustomerCouponSchema), total: z.number().int().min(0) }).strict();
export const CustomerPointsBalanceSchema = z.object({ customerId: Id, userId: z.string(), available: Points, recoverable: Points,
  grants: z.array(z.object({ id: Id, ruleId: Id, ruleVersion: z.number().int(), name: z.string(), available: Points,
    validUntil: z.string().datetime().nullable(), exchanges: z.array(z.object({ couponRuleId: Id, requiredPoints: Points }).strict()) }).strict()) }).strict();
export const CustomerBenefitsReceiptSchema = z.object({ operationId: Id, coupon: CustomerCouponSchema }).strict();
export function customerCoupon(value: CouponIssue, at: Date) {
  return CustomerCouponSchema.parse({ id: value.id, enterpriseId: value.enterpriseId, customerId: value.customerId, name: value.rule.name,
    ruleId: value.ruleId, ruleVersion: value.rule.version, discount: value.rule.discount, minimumEligibleGross: value.rule.minimumEligibleGross,
    stacking: value.rule.stacking, cancellationReturn: value.rule.cancellationReturn,
    state: ["available", "reserved"].includes(value.state) && Date.parse(value.validUntil) <= at.getTime() ? "expired" : value.state,
    validFrom: value.rule.validFrom, validUntil: value.validUntil, pointsExchange: value.pointsExchange ?? null });
}
export function customerBenefitsReceipt(receipt: BenefitsReceipt, userId: string, customerId: string, _at: Date) {
  const result = receipt.benefits;
  if (result.kind !== "coupon" || result.value.customerId !== customerId || result.value.recipientId !== userId
    || !["claim", "exchange"].includes(result.action) || result.value.source !== result.action || result.value.sourceId !== receipt.operationId)
    throw new MultimodalError("denied", "该权益收据不能向当前客户公开");
  // 原操作返回其当时快照，不能因读取日期推进而改写领取或兑换结果；当前有效性由本人券列表展示。
  return CustomerBenefitsReceiptSchema.parse({ operationId: receipt.operationId, coupon: customerCoupon(result.value, new Date(result.value.updatedAt)) });
}
export function decodeBenefitsResult(raw: unknown, tenantId: string, enterpriseId: string) {
  if (raw === null || raw === undefined) return;
  const result = BenefitsResultSchema.parse(raw);
  if ("value" in result && (result.value.tenantId !== tenantId || result.value.enterpriseId !== enterpriseId))
    throw new MultimodalError("denied", "权益原结果范围不符");
  if (result.kind === "coupon" && (result.value.rule.tenantId !== tenantId || result.value.rule.enterpriseId !== enterpriseId
    || result.value.ruleId !== result.value.rule.id || result.value.ruleCode !== result.value.rule.code))
    throw new MultimodalError("denied", "原券规则快照不属于同企业原发行版本");
  if (result.kind === "coupon" && result.value.pointsExchange && result.value.source !== "exchange")
    throw new MultimodalError("denied", "原券兑换快照与发行来源不符");
  return result;
}
export function benefitsAuditProjection(receipt: BenefitsStoredReceipt) {
  const result = decodeBenefitsResult(receipt.benefits, receipt.enterprise.tenantId, receipt.enterprise.id);
  if (!result) return;
  return { targetType: `multimodal-benefits-${result.kind}`, targetId: "value" in result ? result.value.id : receipt.enterprise.id,
    revision: "value" in result ? result.value.revision : receipt.enterprise.revision,
    state: "value" in result ? `${result.action}:${result.value.state}` : result.action };
}
