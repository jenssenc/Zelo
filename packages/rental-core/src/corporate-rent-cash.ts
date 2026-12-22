/** 原企业回款的本单核销投影；冲销撤回核销依据，不是客户退款，也不再次收款。 */
import { createHash } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { assetProfileId } from "./asset-operating-profile";
import { corporatePaymentReceipts, corporateAllocationReversalKey } from "./corporate-payment-receipts";
import type { CorporateRentCash, RentCashEvent } from "./confirmed-rent-cash";

/** Caller supplies the complete, locked and authorized original account. Only
 * this order's legs leave this boundary; aggregate/legacy-unallocated money is
 * never counted as this order's cash or exposed as another workspace's detail. */
export function corporateRentCash(tenantId: string, workspaceId: string, orderId: string,
  customerId: string, currency: string, rows: readonly Prisma.CustomerCorporateCreditLedgerGetPayload<object>[]): CorporateRentCash {
  if (rows.some(row => row.tenantId !== tenantId || row.customerId !== customerId))
    throw new ConflictException("企业现金来源的租户或付款主体不一致");
  const events: RentCashEvent[] = [];
  const instant = (value: Date) => {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new ConflictException("企业现金来源时间缺失");
    return value.toISOString();
  };
  for (const { payment, legs, reversal } of corporatePaymentReceipts(rows)) for (const leg of legs) {
    if (leg.orderId !== orderId) continue;
    const amount = Number(leg.amount);
    if (leg.workspaceId !== workspaceId || leg.currency !== currency || !Number.isFinite(amount)
      || amount <= 0 || amount > 9_999_999_999.99 || Math.round(amount * 100) / 100 !== amount
      || !assetProfileId.safeParse(leg.id).success || !assetProfileId.safeParse(payment.id).success)
      throw new ConflictException("企业本单核销的空间、币种或金额无法核对");
    const paymentAt = instant(payment.createdAt), at = instant(leg.createdAt);
    if (at < paymentAt) throw new ConflictException("企业本单核销早于原回款");
    const reversed = reversal ? rows.find(row => row.idempotencyKey === corporateAllocationReversalKey(leg.id)) : undefined;
    if (reversal && (!reversed || !assetProfileId.safeParse(reversed.id).success || instant(reversed.createdAt) < at))
      throw new ConflictException("企业本单核销冲销无法核对");
    events.push({ id: `corporate:${createHash("sha256").update(leg.id).digest("hex")}`, action: "append", amount, at,
      origin: { kind: "corporate_allocation", paymentId: payment.id, allocationId: leg.id, paymentAt },
      ...(reversed ? { reversal: { id: reversed.id, at: instant(reversed.createdAt) } } : {}) });
  }
  if (events.length > 200 || new Set(events.map(row => row.id)).size !== events.length)
    throw new ConflictException("企业本单核销超过完整核对范围或重复");
  return { customerId, events: events.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)) };
}
