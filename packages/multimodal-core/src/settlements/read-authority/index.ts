/** 营运详情返回前核全部原关联；客户仍由其原本人／成员入口和窄投影单独复权。 */
import type { z } from "zod";
import { MultimodalError } from "../../contracts";
import type { ChargeDetailSchema, MovementDetailSchema } from "../contracts";
import type { SettlementContext } from "../context";
import type { SettlementSources } from "../ports";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
const deny = (): never => { throw new MultimodalError("denied", "财务详情包含越出原对象的关联记录"); };
export async function assertChargeDetailRead(context: SettlementContext, sources: Partial<SettlementSources>, detail: z.infer<typeof ChargeDetailSchema>) {
  if (detail.charge.tenantId !== context.access.tenantId || detail.charge.enterpriseId !== context.enterprise.id) deny();
  await assertSettlementReceiptAuthority(context, sources, { kind: "charge", value: detail.charge, adjustment: null, evidence: detail.charge.evidence });
  if (detail.adjustments.some(value => value.chargeId !== detail.charge.id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId)
    || detail.revenues.some(value => value.chargeId !== detail.charge.id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId)
    || detail.allocations.some(value => value.chargeId !== detail.charge.id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId)) deny();
  if (detail.allocations.length) await assertSettlementReceiptAuthority(context, sources, { kind: "allocation", values: detail.allocations });
}
export async function assertMovementDetailRead(context: SettlementContext, sources: Partial<SettlementSources>, detail: z.infer<typeof MovementDetailSchema>) {
  if (detail.movement.tenantId !== context.access.tenantId || detail.movement.enterpriseId !== context.enterprise.id) deny();
  await assertSettlementReceiptAuthority(context, sources, { kind: "movement", value: detail.movement, evidence: detail.movement.voucherEvidence });
  if (detail.allocations.some(value => value.movementId !== detail.movement.id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId)
    || detail.refunds.some(value => value.movementId !== detail.movement.id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId)
    || detail.funding.movementId !== detail.movement.id) deny();
  if (detail.allocations.length) await assertSettlementReceiptAuthority(context, sources, { kind: "allocation", values: detail.allocations });
  for (const refund of detail.refunds) await assertSettlementReceiptAuthority(context, sources, { kind: "refund", value: refund, reversals: [] });
}
