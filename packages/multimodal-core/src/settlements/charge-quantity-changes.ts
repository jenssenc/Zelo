/** 收费行只关联本合同已实施的数量变化；双方确认的价税差额仍须经原费用入账，数量本身不给出金额。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { fixedTotalQuantityChange, type RevisedFixedTotal } from "../billing/contract-line-pricing";
import { compare, decimal } from "../billing/decimal";
import { assertContractAdjustmentResultIn } from "../exceptions/change-contract-execution";
import type { ExceptionsContext, ExceptionsRepository } from "../exceptions/ports";
import type { OrderContractAdjustment } from "../orders/contract-adjustment-contracts";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import { OrderSchema, type Order } from "../orders/contracts";
import { MultimodalError } from "../contracts";
import type { OrdersContext } from "../orders/ports";
import { ChargeQuantityChangeOption, type Charge, type ChargeAdjustment, type ChargeQuantityChangeReference } from "./contracts";
import type { SettlementContext } from "./context";
import { chargeAmounts, moneyCents, settlementConflict } from "./ledger";
import type { SettlementStore } from "./ports";

const recordedAmountApproval = (charge: Charge) => charge.contractPricing?.kind === "fixed_total" ? charge.contractPricing.revisedTotal : undefined;

export function validRetainedFixedTotals(charge: Charge) {
  const rows = charge.retainedFixedTotals;
  if (!rows) return true;
  const pricing = charge.contractPricing, original = recordedAmountApproval(charge);
  if (charge.state !== "confirmed" || charge.noReceivable || charge.claim || charge.direction !== "receivable"
    || charge.source.kind !== "order" || charge.business.kind !== "transport" || charge.source.id !== charge.business.id
    || !charge.confirmedAt || !charge.confirmedBy || pricing?.kind !== "fixed_total" || pricing.lineId !== charge.source.lineId
    || charge.amountAuthority !== (original ? "verified_external" : "core_calculation")) return false;
  const ids = new Set<string>(), references = new Set(original ? [original.reference] : []);
  let orderRevision = original?.quantityChange.orderRevision ?? 0, chargeRevision = 1, at = Date.parse(charge.confirmedAt);
  for (const row of rows) {
    const value = row.revisedFixedTotal, confirmed = Date.parse(value.confirmedAt), recorded = Date.parse(row.recordedAt);
    if (value.quantityChange.orderId !== charge.business.id || value.quantityChange.orderRevision <= orderRevision
      || ids.has(row.operationId) || references.has(value.reference) || row.chargeRevision <= chargeRevision || row.chargeRevision > charge.revision
      || moneyCents(value.amounts.net) + moneyCents(value.amounts.tax) !== moneyCents(value.amounts.gross)
      || recorded < confirmed || recorded < at || recorded > Date.parse(charge.updatedAt)
      || row.chargeRevision === charge.revision && (row.recordedAt !== charge.updatedAt || row.actorId !== charge.updatedBy)) return false;
    ids.add(row.operationId); references.add(value.reference);
    orderRevision = value.quantityChange.orderRevision; chargeRevision = row.chargeRevision; at = recorded;
  }
  return true;
}

/** 调用方先沿原结算服务核本企业、当前财务岗位与该费用的原业务读权。 */
async function candidatesIn(context: SettlementContext, charge: Charge, adjustments: ChargeAdjustment[]) {
  const { store, access, enterprise } = context, principal = access.principal;
  const basis = charge.contractPricing, revised = basis?.kind === "fixed_total" ? basis.revisedTotal : undefined;
  if (charge.state !== "confirmed" || charge.direction !== "receivable" || charge.source.kind !== "order" || !validRetainedFixedTotals(charge)
    || charge.business.kind !== "transport" || charge.source.id !== charge.business.id
    || charge.amountAuthority !== (revised ? "verified_external" : "core_calculation")
    || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id || access.operationsRead || access.supervisionRead
    || !principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
    || !access.settlementPermissions?.includes("settlements:confirm") || !("orders" in store) || !("exceptions" in store)) return;
  const original = context as SettlementContext & Pick<ExceptionsContext, "store" | "access">;
  const raw = await original.store.orders.get("order", charge.business.id);
  if (!raw) return;
  const order = OrderSchema.parse(raw), quote = order.acceptedQuote;
  if (order.id !== charge.business.id || order.kind !== "transport" || order.tenantId !== charge.tenantId || order.enterpriseId !== charge.enterpriseId
    || !["customer_confirmed", "cancelled"].includes(order.state) || order.customerId !== charge.counterpartyId || !order.acceptedAt || !order.acceptanceEvidence
    || !quote || quote.id !== order.quoteId || quote.version !== order.quoteVersion || quote.state !== "accepted" || quote.tenantId !== order.tenantId
    || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId
    || quote.acceptedAt !== order.acceptedAt || charge.seller.enterpriseId !== enterprise.id || charge.seller.registrationCode !== quote.seller.creditCode
    || charge.buyer.directoryPartyId !== quote.customer.id || charge.buyer.registrationCode !== quote.customer.registrationCode) return;
  const lines = quote.lines.filter(line => line.lineId === charge.source.lineId), [line] = lines;
  // 包干价保持原额或已经按实测入账的行不能因减量再冲一次。本路径办理原约定须重议价格的行。
  if (lines.length !== 1 || line?.contractPricing?.kind !== "fixed_total" || line.contractPricing.quantityReduction !== "review_price") return;
  const priced = quote.calculation?.lines.filter(row => row.lineId === line.lineId);
  if (quote.calculation?.status !== "ready" || quote.calculation.direction !== "sales" || quote.calculation.tenantId !== charge.tenantId
    || quote.calculation.enterpriseId !== enterprise.id || priced?.length !== 1 || priced[0].status !== "ready"
    || requestFingerprint(priced[0]) !== requestFingerprint(charge.billing)
    || basis && (basis.kind !== "fixed_total" || basis.quoteId !== quote.id || basis.quoteVersion !== quote.version
      || basis.quoteRevision !== quote.revision || basis.lineId !== line.lineId)) return;
  const persisted = await original.store.orders.version("quote", quote.id, quote.revision);
  if (!persisted || requestFingerprint(persisted) !== requestFingerprint(quote)) return;
  effectiveOrderAllocations(order);
  const scope = new Set(line.demandLineIds);
  return { original, order, rows: (order.contractAdjustments ?? []).flatMap(change => {
    const reduced = change.lines.filter(item => scope.has(item.lineId) && compare(decimal(item.quantity), decimal(item.previousQuantity)) < 0);
    if (!reduced.length || change.tenantId !== order.tenantId || change.enterpriseId !== order.enterpriseId || change.orderId !== order.id
      || revised && change.resultOrderRevision <= revised.quantityChange.orderRevision) return [];
    const posted = adjustments.find(entry => entry.recordedBasis?.quantityChange?.adjustmentId === change.id);
    const retained = charge.retainedFixedTotals?.find(entry => entry.revisedFixedTotal.quantityChange.orderRevision >= change.resultOrderRevision);
    const option = ChargeQuantityChangeOption.parse({ reference: fixedTotalQuantityChange(change),
      appliedAt: change.appliedAt, lines: reduced, postedAdjustmentId: posted?.id ?? null, ...(retained ? { retainedOperationId: retained.operationId } : {}) });
    return [{ change, option }];
  }) };
}

export async function readChargeQuantityChangesIn(context: SettlementContext, charge: Charge, adjustments: ChargeAdjustment[]) {
  return (await candidatesIn(context, charge, adjustments))?.rows.map(row => row.option);
}

export async function assertChargeQuantityChangeIn(context: SettlementContext, charge: Charge, adjustments: ChargeAdjustment[],
  reference: ChargeQuantityChangeReference, occurredAt: string) {
  const source = await candidatesIn(context, charge, adjustments);
  const found = source?.rows.find(row => requestFingerprint(row.option.reference) === requestFingerprint(reference));
  if (!source || !found) return settlementConflict("原合同减量不属于本费用行，或原价格约定不适用本次冲减");
  if (found.option.postedAdjustmentId) return settlementConflict("本费用已按同一次原合同减量入账，请查看原费用调整");
  if (found.option.retainedOperationId) return settlementConflict("本次减量已纳入双方维持总价的核定，请查看原核定收据");
  if (Date.parse(occurredAt) < Date.parse(found.change.appliedAt)) return settlementConflict("价税差额发生时间不能早于原合同减量生效时间");
  await assertAppliedChargeQuantityChangeIn(source.original, source.order, found.change, reference);
  return found.option.reference;
}

export async function assertLatestFixedTotalRetentionIn(context: SettlementContext, charge: Charge, adjustments: ChargeAdjustment[], approval: RevisedFixedTotal) {
  const source = await candidatesIn(context, charge, adjustments), latest = source?.rows.at(-1);
  if (!source || !latest || latest.option.postedAdjustmentId || latest.option.retainedOperationId
    || charge.contractPricing?.kind !== "fixed_total" || requestFingerprint(latest.option.reference) !== requestFingerprint(approval.quantityChange)
    || Date.parse(approval.confirmedAt) < Date.parse(source.order.acceptedAt!)
    || recordedAmountApproval(charge)?.reference === approval.reference
    || charge.retainedFixedTotals?.some(row => row.revisedFixedTotal.reference === approval.reference))
    return settlementConflict("须使用本费用最新尚未核价的已实施减量及本次双方确认凭据");
  if (requestFingerprint(chargeAmounts(charge, adjustments)) !== requestFingerprint(approval.amounts))
    return settlementConflict("双方核准总价与原账当前价税不同，请办理实际费用差额，不能登记为维持总价");
  await assertAppliedChargeQuantityChangeIn(source.original, source.order, latest.change, approval.quantityChange);
}

/** 逐行结单只读本企业的最新减量及原财务证据；金额不重算成另一笔费用。 */
export async function hasCurrentFixedTotalReviewIn(original: Pick<ExceptionsContext, "store" | "access"> & { store: SettlementStore },
  order: Order, change: OrderContractAdjustment, charge: Charge) {
  const reference = fixedTotalQuantityChange(change), expected = requestFingerprint(reference);
  const latest = charge.retainedFixedTotals?.at(-1), initial = recordedAmountApproval(charge);
  if (!validRetainedFixedTotals(charge)) return false;
  if (latest && requestFingerprint(latest.revisedFixedTotal.quantityChange) === expected) {
    const stored = await original.store.receipt(latest.operationId), result = stored?.settlement;
    if (!stored || stored.operationId !== latest.operationId || stored.actorId !== latest.actorId
      || stored.enterprise.tenantId !== charge.tenantId || stored.enterprise.id !== charge.enterpriseId
      || result?.kind !== "charge" || result.adjustment !== null || "deductionBasis" in result && result.deductionBasis || result.evidence !== latest.evidence
      || result.value.id !== charge.id || result.value.tradeId !== charge.tradeId || result.value.revision !== latest.chargeRevision
      || result.value.tenantId !== charge.tenantId || result.value.enterpriseId !== charge.enterpriseId || result.value.sourceFingerprint !== charge.sourceFingerprint
      || !validRetainedFixedTotals(result.value) || requestFingerprint(result.value.retainedFixedTotals?.at(-1) ?? null) !== requestFingerprint(latest)) return false;
  } else if (!initial || requestFingerprint(initial.quantityChange) !== expected) {
    const adjustments = await original.store.settlements.adjustments(charge.enterpriseId, charge.id);
    const matches = adjustments.filter(value => value.recordedBasis?.quantityChange?.adjustmentId === change.id);
    if (matches.length !== 1) return false;
    const [credit] = matches, basis = credit.recordedBasis!;
    if (credit.kind !== "credit" || moneyCents(credit.amounts.gross) <= 0n || credit.tenantId !== charge.tenantId || credit.enterpriseId !== charge.enterpriseId
      || credit.chargeId !== charge.id || basis.chargeRevision >= charge.revision || basis.tradeId !== charge.tradeId || basis.counterpartyId !== charge.counterpartyId
      || basis.business.kind !== charge.business.kind || basis.business.id !== charge.business.id || basis.direction !== charge.direction
      || basis.basis.kind !== "counterparty_confirmation" || Date.parse(credit.occurredAt) < Date.parse(change.appliedAt)
      || requestFingerprint(basis.quantityChange) !== expected) return false;
  }
  try {
    await assertAppliedChargeQuantityChangeIn(original, order, change, reference);
    return true;
  } catch (error) {
    if (error instanceof MultimodalError && ["state_conflict", "not_found", "revision_conflict"].includes(error.code)) return false;
    throw error;
  }
}

export async function assertAppliedChargeQuantityChangeIn(original: Pick<OrdersContext, "store" | "access">
  & { store: { exceptions: Pick<ExceptionsRepository, "operation"> } }, order: Order, change: OrderContractAdjustment, reference: ChargeQuantityChangeReference) {
  const { operationId, ...result } = reference;
  if (order.tenantId !== original.access.tenantId || requestFingerprint(fixedTotalQuantityChange(change)) !== requestFingerprint(reference))
    return settlementConflict("原合同减量号或修订与当前收费行不一致");
  const observed = await original.store.exceptions.operation(operationId);
  if (observed.status !== "recorded") return settlementConflict("缺少本次合同减量的原实施收据");
  const receipt = observed.receipt, [record] = receipt.records;
  if (receipt.action !== "apply_change_contract" || receipt.operationId !== operationId || receipt.tenantId !== order.tenantId
    || receipt.enterpriseId !== order.enterpriseId || receipt.actorEnterpriseId !== order.enterpriseId || receipt.orderId !== order.id
    || receipt.requesterUserId !== order.customerUserId || receipt.actorId !== change.appliedBy
    || !receipt.contractAdjustment || requestFingerprint(receipt.contractAdjustment) !== requestFingerprint(result)
    || receipt.records.length !== 1 || !record || record.kind !== "change_request" || record.id !== reference.requestId
    || record.revision !== reference.requestRevision + 1 || record.state !== "agreement_accepted")
    return settlementConflict("原合同、减量版本与原实施收据不一致");
  await assertContractAdjustmentResultIn(original, result, operationId);
  const applied = await original.store.orders.version("order", order.id, reference.orderRevision);
  const immutable = applied?.contractAdjustments?.find(change => change.id === reference.adjustmentId);
  if (!immutable || requestFingerprint(immutable) !== requestFingerprint(change)) return settlementConflict("原订单不可变减量与本次核对不一致");
}
