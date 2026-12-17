/** 蓝票保留原金额，红票抵减一次；蓝票与原蓝票行的红冲占用分别计算，未知外发不释放。 */
import type { BillingTotals } from "../billing/contracts";
import { add, compare, decimal, divide, exact, money, multiply, fromMoney } from "../billing/decimal";
import { moneyCents, positiveMoney, requireBalancedAmounts, requirePositiveAmount, settlementConflict, signedMoney } from "../settlements/ledger";
import { InvoiceQuotaSchema, RedInvoiceQuotaSchema, type InvoiceAllocation, type InvoiceBasis, type InvoiceBook, type InvoiceObservation, type InvoiceRequest } from "./contracts";
export const invoiceConflict = settlementConflict;
export const invoiceHeld = (value: InvoiceRequest) => ["approved", "issuing", "unknown"].includes(value.state);
export const amountFields = ["net", "tax", "gross"] as const;
export function sumInvoiceAmounts(values: BillingTotals[]): BillingTotals {
  for (const value of values) requireBalancedAmounts(value);
  return Object.fromEntries(amountFields.map(field => [field, positiveMoney(values.reduce((sum, value) => sum + moneyCents(value[field]), 0n))])) as BillingTotals;
}
export const sameInvoiceAmounts = (left: BillingTotals, right: BillingTotals) => amountFields.every(field => left[field] === right[field]);
export const withinInvoiceAmounts = (value: BillingTotals, limit: BillingTotals) => amountFields.every(field => moneyCents(value[field]) <= moneyCents(limit[field]));
export function validateInvoiceAmounts(value: BillingTotals, tax: InvoiceBasis["tax"], external = false, priceBasis?: InvoiceBasis["priceBasis"]) {
  requireBalancedAmounts(value); requirePositiveAmount(value.gross);
  if (tax.treatment === "standard") {
    if (tax.rate === null || compare(decimal(tax.rate), exact(1n)) > 0) invoiceConflict("普通计税须为已核实的0至1税率");
    if (!external) {
      if (!priceBasis) invoiceConflict("原开票依据未保存含税或未税计价口径，须核实后追加版本，不能套用当前配置");
      const valid = priceBasis === "inclusive"
        ? money(divide(fromMoney(value.gross), add(exact(1n), decimal(tax.rate!))), tax.rounding) === value.net
        : money(multiply(fromMoney(value.net), decimal(tax.rate!)), tax.rounding) === value.tax;
      if (!valid) invoiceConflict("申请价税与原计价税基、精度和舍入快照不符");
    }
  } else {
    if (tax.rate !== null) invoiceConflict("特殊或免税口径不能套用普通税率");
    if (tax.treatment === "exempt" && value.tax !== "0.00") invoiceConflict("免税申请税额须为零");
  }
}
export function invoiceQuota(basis: Pick<InvoiceBasis, "chargeId" | "eligible">, allocations: InvoiceAllocation[], requests: InvoiceRequest[], books: InvoiceBook[], observations: InvoiceObservation[], excludingRequestId?: string, excludingBookId?: string) {
  const lines = allocations.filter(value => value.chargeId === basis.chargeId && value.bookId !== excludingBookId);
  const blue = sumInvoiceAmounts(lines.filter(value => value.colour === "blue").map(value => value.amounts)), red = sumInvoiceAmounts(lines.filter(value => value.colour === "red").map(value => value.amounts));
  const reserved = sumInvoiceAmounts(requests.filter(value => value.id !== excludingRequestId && value.colour === "blue" && invoiceHeld(value)).flatMap(value => value.lines)
    .filter(value => value.chargeId === basis.chargeId).map(value => value.amounts));
  const available = Object.fromEntries(amountFields.map(field => [field, signedMoney(moneyCents(basis.eligible[field]) - moneyCents(blue[field]) + moneyCents(red[field]) - moneyCents(reserved[field]))]));
  const frozen = books.some(value => value.id !== excludingBookId && value.state === "quarantined" && value.affectedChargeIds.includes(basis.chargeId))
    || observations.some(value => value.state === "pending" && value.registration.affectedChargeIds.includes(basis.chargeId));
  const reasons = [...(frozen ? ["有关真实票据存在待核差异，暂停该费用继续开具"] : []), ...(Object.values(available).some(value => value.startsWith("-")) ? ["已开票或在途额度超过调整后业务价税，待处理红冲或原请求"] : [])];
  return InvoiceQuotaSchema.parse({ chargeId: basis.chargeId, eligible: basis.eligible, blue, red, reserved, available, frozen, reasons });
}
export function redInvoiceQuota(original: InvoiceAllocation, allocations: InvoiceAllocation[], requests: InvoiceRequest[], excludingRequestId?: string, excludingBookId?: string) {
  if (original.colour !== "blue") invoiceConflict("红冲只能关联原有效蓝票分配");
  const red = sumInvoiceAmounts(allocations.filter(value => value.colour === "red" && value.bookId !== excludingBookId && value.originalAllocationId === original.id).map(value => value.amounts));
  const reserved = sumInvoiceAmounts(requests.filter(value => value.id !== excludingRequestId && value.colour === "red" && invoiceHeld(value))
    .flatMap(value => value.lines).filter(value => value.originalAllocationId === original.id).map(value => value.amounts));
  const available = Object.fromEntries(amountFields.map(field => [field, signedMoney(moneyCents(original.amounts[field]) - moneyCents(red[field]) - moneyCents(reserved[field]))]));
  return RedInvoiceQuotaSchema.parse({ allocationId: original.id, original: original.amounts, red, reserved, available });
}
export function assertInvoiceQuota(amounts: BillingTotals, quota: { available: { net: string; tax: string; gross: string }; frozen?: boolean }) {
  if (quota.frozen || amountFields.some(field => quota.available[field].startsWith("-") || moneyCents(amounts[field]) > moneyCents(quota.available[field]))) invoiceConflict("本次价税超过原可用额度，或费用因真实票据差异已冻结");
}
