/** 原期限和合同应收催付的只读判断；不重算到期条款，不提交付款或发送通知。 */
import { MultimodalError } from "../contracts";
import { BillingMoney } from "../billing/contracts";
import { ChargeCollection, type BusinessReference, type Charge, type ChargeBalance, type ChargeDue, type MoneyMovement } from "./contracts";
import type { SettlementContext } from "./context";
import { moneyCents, movementBalance, positiveMoney, settlementConflict, signedMoney } from "./ledger";
import { paymentDebtHeld } from "./payment-orders/rules";
import type { PaymentOrder } from "./payment-orders/contracts";
import type { SettlementRepository, SettlementSources, SettlementStore } from "./ports";
import { readStatementDisputeCoverageIn } from "./statement-disputes/exposure";
import type { StatementDisputeRepository } from "./statement-disputes/ports";

export function chargeDueInstant(basis: ChargeDue["basis"]) {
  const date = new Date(basis.localDueAt), zone = basis.timeZone;
  if (!Number.isFinite(date.getTime()) || zone !== "UTC" && !zone.includes("/")) return settlementConflict("须填写有明确时区和偏移的原到期时刻");
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date).map(part => [part.type, part.value]));
  } catch { return settlementConflict("原结算期限的业务时区无效"); }
  const local = `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  if (local !== basis.localDueAt.slice(0, 19)) return settlementConflict("原到期时刻的偏移与所填业务时区不一致");
  return date.toISOString();
}

export function assertChargeDue(charge: Charge, value: ChargeDue) {
  if (charge.state !== "confirmed" || charge.dueAt !== null || !charge.confirmedAt || charge.source.kind === "claim"
    || value.chargeId !== charge.id || value.tradeId !== charge.tradeId || value.tenantId !== charge.tenantId || value.enterpriseId !== charge.enterpriseId
    || value.chargeRevision > charge.revision || Date.parse(value.createdAt) < Date.parse(charge.confirmedAt)
    || value.updatedAt !== value.createdAt || value.updatedBy !== value.createdBy || (value.revision === 1) !== (value.previousId === null)
    || value.previousId === value.id || value.dueAt !== chargeDueInstant(value.basis)) return settlementConflict("结算期限核准与原已确认费用或版本不一致");
}

export async function readChargeDue(repository: SettlementRepository, charge: Charge, cutoff?: string) {
  if (charge.dueAt !== null || charge.state !== "confirmed" || charge.source.kind === "claim") return null;
  const value = await repository.chargeDue(charge.enterpriseId, charge.id, cutoff);
  if (!value) return null;
  assertChargeDue(charge, value);
  if (cutoff && Date.parse(value.createdAt) > Date.parse(cutoff)) return settlementConflict("结算期限核准晚于报告截止时间");
  return value;
}

const sameBusiness = (left: BusinessReference | null, right: BusinessReference) => left?.kind === right.kind && left.id === right.id;
const businessKey = (value: BusinessReference) => `${value.kind}:${value.id}`;
type ReceiptIssue = { issue: "bank_evidence" | "unallocated_receipt"; reviewMovementId: string };

/** 调用方须先逐笔按原业务复权；缓存只在该次同 Native 观察内共用。 */
export function createChargeCollectionReaderIn(context: SettlementContext, sources: Pick<SettlementSources, "prepaid">, cutoff: string) {
  const { store, access, enterprise } = context, repository = store.settlements;
  const observed = Date.parse(cutoff), contractMovements = new Map<string, Promise<MoneyMovement[]>>(), bankIssues = new Map<string, Promise<ReceiptIssue | null>>();
  const advances = new Map<string, Promise<PaymentOrder[]>>();
  function movements(business: BusinessReference) {
    const key = businessKey(business);
    let found = contractMovements.get(key);
    if (!found) { found = repository.businessMovements(enterprise.id, business); contractMovements.set(key, found); }
    return found;
  }
  function scopedItems(orders: readonly PaymentOrder[], charge: Charge, chargeId: string | null) {
    if (new Set(orders.map(order => order.id)).size !== orders.length) return settlementConflict("原付款明细重复");
    return orders.flatMap(order => {
      const items = order.items.filter(item => item.enterpriseId === enterprise.id && item.contract.business.id === charge.business.id
        && item.debts.some(line => line.chargeId === chargeId));
      if (order.tenantId !== access.tenantId || order.currency !== charge.currency || !items.length || items.some(item =>
        !sameBusiness(item.contract.business, charge.business) || item.customerId !== charge.counterpartyId || item.contract.customerId !== charge.counterpartyId
        || item.contract.enterpriseId !== enterprise.id || item.contract.tenantId !== access.tenantId)) return settlementConflict("原付款明细越出本合同往来范围");
      return items;
    });
  }
  async function bankIssue(charge: Charge): Promise<ReceiptIssue | null> {
    const linked = await movements(charge.business);
    if (new Set(linked.map(value => value.id)).size !== linked.length || linked.some(value => value.tenantId !== access.tenantId || value.enterpriseId !== enterprise.id))
      return settlementConflict("原合同款项读数越出本企业或存在重复");
    // 跨合同或未指定合同的余额没有本合同的用途依据，不能作为本次催付的银行事实。
    const receipts = linked.filter(value => !value.claim && value.kind === "receipt" && value.counterpartyId === charge.counterpartyId
      && value.currency === charge.currency && sameBusiness(value.business, charge.business));
    const pending = receipts.find(value => value.state === "unknown") ?? receipts.find(value => value.state === "pending");
    if (pending) return { issue: "bank_evidence", reviewMovementId: pending.id };
    for (const receipt of receipts.filter(value => value.state === "confirmed")) {
      const [allocations, refunds] = await Promise.all([repository.allocations(enterprise.id, { movementId: receipt.id }), repository.movementRefunds(enterprise.id, receipt.id)]);
      const bankAvailable = moneyCents(movementBalance(receipt, allocations, refunds).availableAmount);
      if (!bankAvailable) continue;
      const purpose = await sources.prepaid?.funding(context, receipt.id);
      if (!purpose || purpose.movementId !== receipt.id || !/^[a-f0-9]{64}$/.test(purpose.sourceFingerprint)
        || !BillingMoney.safeParse(purpose.purposeHeldAmount).success || !BillingMoney.safeParse(purpose.availableUnallocatedAmount).success
        || moneyCents(purpose.purposeHeldAmount) + moneyCents(purpose.availableUnallocatedAmount) !== bankAvailable)
        return settlementConflict("缺原用途确认，无法判断本合同到账是否可核销");
      if (moneyCents(purpose.availableUnallocatedAmount) > 0n) return { issue: "unallocated_receipt", reviewMovementId: receipt.id };
    }
    return null;
  }
  async function review(charge: Charge, balance: ChargeBalance, dueAt: string | null): Promise<ChargeCollection | null> {
    if (charge.state !== "confirmed" || charge.direction !== "receivable" || charge.source.kind === "claim" || charge.claim) return null;
    const base = { chargeId: charge.id, chargeRevision: charge.revision, cutoff, dueAt, outstandingGross: balance.outstandingGross };
    const status = (value: "not_due" | "due_unconfirmed" | "no_outstanding" | "awaiting_payment" | "disputed" | "unavailable") =>
      ChargeCollection.parse({ ...base, status: value });
    const verify = (issue: "payment_result" | "bank_evidence" | "unallocated_receipt", reviewMovementId: string | null = null) =>
      ChargeCollection.parse({ ...base, status: "verify_original", issue, reviewMovementId });
    const gross = moneyCents(balance.amounts.gross), paid = moneyCents(balance.settledGross), outstanding = gross - paid;
    if (charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id || balance.chargeId !== charge.id
      || !Number.isFinite(observed) || signedMoney(outstanding) !== balance.outstandingGross) return status("unavailable");
    if (outstanding <= 0n) return status("no_outstanding");
    try {
      const orders = await repository.paymentOrders.debtOrders(enterprise.id, charge.business.id, charge.id);
      const key = `${businessKey(charge.business)}:${charge.counterpartyId}`;
      let advance = advances.get(key);
      if (!advance) { advance = repository.paymentOrders.debtOrders(enterprise.id, charge.business.id, null); advances.set(key, advance); }
      const advanceItems = scopedItems(await advance, charge, null);
      const items = scopedItems(orders, charge, charge.id);
      if ([...items, ...advanceItems].some(item => !item.debtApplied && ["processing", "unknown", "succeeded"].includes(item.state))) return verify("payment_result");
      let bank = bankIssues.get(key);
      if (!bank) { bank = bankIssue(charge); bankIssues.set(key, bank); }
      const issue = await bank;
      if (issue) return verify(issue.issue, issue.reviewMovementId);

      let uncontested = gross;
      const disputes = (store as SettlementStore & { statementDisputes?: StatementDisputeRepository }).statementDisputes;
      if (disputes) uncontested = moneyCents((await readStatementDisputeCoverageIn(context, disputes, charge)).exposure.uncontestedGross);
      else if ((await repository.statementsForCharge(enterprise.id, charge.id)).length) return status("unavailable");
      const eligible = uncontested - paid;
      if (eligible <= 0n) return status("disputed");
      // 原合同待付预收未归属任何费用，先沿原单核对，不把它重复分摊到每笔待收。
      if (advanceItems.some(item => !item.debtApplied && item.state === "pending")) return status("awaiting_payment");
      const available = eligible - paymentDebtHeld(orders, enterprise.id, charge.business.id, charge.id);
      if (available <= 0n) return status("awaiting_payment");
      if (dueAt === null) return status("due_unconfirmed");
      if (Date.parse(dueAt) > observed) return status("not_due");
      return ChargeCollection.parse({ ...base, status: "due", reminderGross: positiveMoney(available) });
    } catch (error) {
      if (!(error instanceof MultimodalError) || error.code !== "state_conflict") throw error;
      return status("unavailable");
    }
  }
  return { review, movements };
}
