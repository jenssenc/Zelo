/** 从完整最终义务与原资金逐行准备余款方案；空账、缺金额和部分来源不能推出可结转额。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { ChargeSchema, RefundSchema, type Refund } from "../contracts";
import { activeRefund, allocationRefundHeld, allocationRemaining, chargeAmounts, moneyCents, netAllocated, positiveMoney } from "../ledger";
import { paymentDebtHeld } from "../payment-orders/rules";
import { RefundApplication } from "../refund-applications/contracts";
import { FinalPrepaidBasis, PrepaidAssessment, PrepaidSelection, type PrepaidCorrection } from "./contracts";
import type { PrepaidContext, PrepaidOptions, PrepaidRepositories } from "./ports";
import { assertPrepaidActor, assertPrepaidBusiness, assertPrepaidRecord, prepaidDenied, samePrepaidBusiness } from "./authority";
import { assertPrepaidBankEvidence, prepaidFundsIn } from "./funds";
import { prepaidConflict } from "./integrity";
import type { z } from "zod";

type Correction = z.infer<typeof PrepaidCorrection>;
const ordered = <T extends { id: string }>(values: T[]) => [...values].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const sameIds = (a: string[], b: string[]) => requestFingerprint([...a].sort()) === requestFingerprint([...b].sort());

async function refundIntentIn<Native extends object>(context: PrepaidContext, joined: PrepaidRepositories<Native>, selection: PrepaidSelection, chargeIds: Set<string>, trustedRefundSourceId?: string) {
  const repository = context.store.settlements, facts: Array<Refund | RefundApplication> = [], reasons: string[] = [];
  let complete = true, total: number | undefined, offset = 0;
  const seen = new Set<string>();
  const relevant = async (refund: Refund) => {
    if (refund.tenantId !== context.access.tenantId || refund.enterpriseId !== selection.enterpriseId) return prepaidDenied();
    const movement = await repository.movement(selection.enterpriseId, refund.movementId);
    if (!movement || movement.id !== refund.movementId || movement.tenantId !== refund.tenantId || movement.enterpriseId !== refund.enterpriseId
      || movement.kind !== "receipt" || movement.counterpartyId !== selection.customerId) return prepaidDenied();
    let matches = samePrepaidBusiness(movement.business, selection.business) && moneyCents(refund.unallocatedAmount) > 0n;
    for (const line of refund.allocations) {
      const allocation = await repository.allocation(selection.enterpriseId, line.allocationId);
      if (!allocation || allocation.id !== line.allocationId || allocation.tenantId !== refund.tenantId || allocation.enterpriseId !== refund.enterpriseId
        || allocation.kind !== "allocate" || allocation.movementId !== movement.id) return prepaidDenied();
      if (chargeIds.has(allocation.chargeId)) matches = true;
    }
    return matches;
  };
  const pending = (refund: Refund) => !["succeeded", "cancelled"].includes(refund.state)
    || refund.state === "succeeded" && (!refund.resultReference || !refund.resultEvidence || !refund.resultAt || !refund.resultBy);
  do {
    const page = await joined.refundApplications.closureCandidates({ enterpriseId: selection.enterpriseId,
      customerId: selection.customerId, business: selection.business }, offset, 100);
    if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && page.total !== total
      || page.rows.length !== Math.min(100, Math.max(0, page.total - offset))) prepaidConflict("原退款意图的完整范围或分页计数已变化");
    total = page.total;
    for (const candidate of page.rows) {
      const key = `${candidate.kind}:${candidate.id}`;
      if (seen.has(key)) prepaidConflict("原退款意图范围出现重复记录"); seen.add(key);
      if (candidate.kind === "refund") {
        const raw = await repository.refund(selection.enterpriseId, candidate.id);
        if (!raw) { complete = false; reasons.push("原退款记录缺失，余款处置待核"); continue; }
        const refund = RefundSchema.parse(raw);
        if (refund.id !== candidate.id) return prepaidDenied();
        facts.push(refund);
        if (await relevant(refund) && pending(refund) && refund.changeSourceId !== trustedRefundSourceId) reasons.push(`原退款${refund.id}尚有草稿、在途或未处理结果`);
      } else {
        const raw = await joined.refundApplications.get(selection.enterpriseId, candidate.id);
        if (!raw) { complete = false; reasons.push("原退款申请缺失，余款处置待核"); continue; }
        const application = RefundApplication.parse(raw), current = await repository.refund(selection.enterpriseId, application.refundId);
        if (application.id !== candidate.id || application.tenantId !== context.access.tenantId || application.enterpriseId !== selection.enterpriseId
          || application.customerId !== null && application.customerId !== selection.customerId || application.refundId !== application.draft.id
          || application.refundRevision !== application.draft.revision || application.draft.state !== "draft"
          || application.draftHash !== requestFingerprint(application.draft)) return prepaidDenied();
        facts.push(application);
        if (!current) { complete = false; reasons.push(`退款申请${application.id}缺原办理记录`); continue; }
        const refund = RefundSchema.parse(current);
        if (refund.id !== application.refundId) return prepaidDenied();
        if (!await relevant(application.draft) && !await relevant(refund)) continue;
        if (application.draft.changeSourceId === trustedRefundSourceId && refund.changeSourceId === trustedRefundSourceId) continue;
        if (application.state === "submitted" || application.state === "returned" || application.state === "handled" && pending(refund)
          || application.state === "withdrawn" && !["draft", "cancelled", "succeeded"].includes(refund.state))
          reasons.push(`原退款申请${application.id}尚未完成意图处置`);
      }
    }
    offset += page.rows.length;
  } while (offset < total!);
  return { complete, facts: ordered(facts), reasons };
}

export async function assessPrepaidIn<Native extends object>(context: PrepaidContext, joined: PrepaidRepositories<Native>, options: PrepaidOptions<Native>, input: unknown,
  trustedRefundSourceId?: string): Promise<PrepaidAssessment> {
  const selection = PrepaidSelection.parse(input), { runner } = options, repository = context.store.settlements;
  if (selection.enterpriseId !== context.enterprise.id) return prepaidDenied();
  await assertPrepaidActor(context, runner); await assertPrepaidBusiness(context, runner, selection.customerId, selection.business);
  const movement = await repository.movement(selection.enterpriseId, selection.movementId);
  if (!movement || movement.id !== selection.movementId || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== selection.enterpriseId
    || movement.kind !== "receipt" || movement.counterpartyId !== selection.customerId || !samePrepaidBusiness(movement.business, selection.business)) return prepaidDenied();
  const rawBasis = await options.finalBasisIn(context, selection, joined), basis = rawBasis ? FinalPrepaidBasis.parse(rawBasis) : null;
  if (basis && (basis.tenantId !== context.access.tenantId || basis.enterpriseId !== selection.enterpriseId || basis.customerId !== selection.customerId
    || !samePrepaidBusiness(basis.business, selection.business))) return prepaidDenied();
  if (trustedRefundSourceId && basis?.refundSourceId !== trustedRefundSourceId) return prepaidDenied();
  if (!basis?.complete) {
    await assertPrepaidActor(context, runner); await assertPrepaidBusiness(context, runner, selection.customerId, selection.business);
    return PrepaidAssessment.parse({ ...selection, accountId: movement.accountId, status: "incomplete", maximumAmount: null, unallocatedAmount: null, corrections: [],
      sourceFingerprint: requestFingerprint({ selection, basis }), sourceUpdatedAt: basis?.finalizedAt ?? null, finalBasis: basis,
      reasons: ["原最终计量、收费义务、变更及迟来费用范围尚未确认完整"] });
  }
  if (!basis.movementIds.includes(selection.movementId) || Date.parse(basis.finalizedAt!) > runner.clock().getTime())
    prepaidConflict("该原预付款不在已发生的最终结算范围内");
  const charges = ordered((await repository.businessCharges(selection.enterpriseId, selection.business))
    .filter(value => value.direction === "receivable" && value.counterpartyId === selection.customerId).map(value => ChargeSchema.parse(value)));
  const boundMovements = ordered((await repository.businessMovements(selection.enterpriseId, selection.business))
    .filter(value => value.kind === "receipt" && value.counterpartyId === selection.customerId && samePrepaidBusiness(value.business, selection.business)));
  if (!sameIds(charges.map(value => value.id), basis.chargeIds) || !sameIds(boundMovements.map(value => value.id), basis.movementIds))
    prepaidConflict("原最终义务范围与实际费用或合同预付款集合不一致");
  const reasons: string[] = [], financialFacts: unknown[] = [], times = [basis.finalizedAt!];
  let finalGross = 0n;
  for (const current of boundMovements) {
    if (current.tenantId !== context.access.tenantId || current.enterpriseId !== selection.enterpriseId) return prepaidDenied();
    if (current.state === "pending" || current.state === "unknown") reasons.push(`原预付款${current.id}尚未核实`);
    if (current.state === "confirmed") assertPrepaidBankEvidence(current);
    financialFacts.push(current); times.push(current.updatedAt);
  }
  const funds = await prepaidFundsIn(context, joined, selection.movementId);
  if (movement.state !== "confirmed") reasons.push("原预付款尚无确认收款，不能结转");
  for (const record of funds.records) await assertPrepaidRecord(context, runner, record);
  const refundIntent = await refundIntentIn(context, joined, selection, new Set(basis.chargeIds), trustedRefundSourceId);
  reasons.push(...refundIntent.reasons);
  const heldByAllocation = new Map<string, bigint>();
  for (const fact of refundIntent.facts) if ("allocations" in fact && activeRefund(fact)) {
    for (const line of fact.allocations)
      heldByAllocation.set(line.allocationId, (heldByAllocation.get(line.allocationId) ?? 0n) + moneyCents(line.amount));
  }
  const corrections: Correction[] = [];
  for (const charge of charges) {
    if (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== selection.enterpriseId || !samePrepaidBusiness(charge.business, selection.business)
      || charge.seller.enterpriseId !== selection.enterpriseId || charge.buyer.directoryPartyId !== selection.customerId) return prepaidDenied();
    if (charge.state === "draft") reasons.push(`原费用${charge.id}尚未确认`);
    const adjustments = ordered(await repository.adjustments(selection.enterpriseId, charge.id));
    const allocations = ordered(await repository.allocations(selection.enterpriseId, { chargeId: charge.id }));
    const statements = ordered(await repository.statementsForCharge(selection.enterpriseId, charge.id));
    const debts = ordered(await repository.paymentOrders.debtOrders(selection.enterpriseId, selection.business.id, charge.id));
    if (statements.some(statement => statement.tenantId !== context.access.tenantId || statement.enterpriseId !== selection.enterpriseId
      || statement.counterpartyId !== selection.customerId || statement.direction !== "receivable")) return prepaidDenied();
    if (statements.some(statement => statement.state === "pending" || statement.state === "disputed")) reasons.push(`原费用${charge.id}尚有未结对账或争议`);
    if (paymentDebtHeld(debts, selection.enterpriseId, selection.business.id, charge.id) > 0n) reasons.push(`原费用${charge.id}尚有待付交易占用`);
    for (const allocation of allocations) {
      const origin = await repository.movement(selection.enterpriseId, allocation.movementId);
      if (allocation.tenantId !== context.access.tenantId || allocation.enterpriseId !== selection.enterpriseId || allocation.chargeId !== charge.id
        || !origin || origin.tenantId !== context.access.tenantId || origin.enterpriseId !== selection.enterpriseId || origin.id !== allocation.movementId
        || origin.kind !== "receipt" || origin.counterpartyId !== selection.customerId) return prepaidDenied();
      if (origin.business) await assertPrepaidBusiness(context, runner, selection.customerId, origin.business);
    }
    const gross = moneyCents(chargeAmounts(charge, adjustments).gross), allocated = netAllocated(allocations);
    const originals = allocations.filter(value => value.kind === "allocate");
    // 同一费用可由多笔收款核销。在途退款先占整项费用的超付额，终态退款已由原反向流水扣减。
    const held = originals.reduce((sum, original) => {
      const amount = original.movementId === movement.id
        ? allocationRefundHeld(original.id, funds.effectiveRefunds) : heldByAllocation.get(original.id) ?? 0n;
      if (amount > allocationRemaining(original, allocations)) return prepaidConflict("原退款占用超过核销可冲余额");
      return sum + amount;
    }, 0n);
    finalGross += gross;
    if (allocated < gross) reasons.push(`原费用${charge.id}仍有未核销应收，不能将其资金转成通用余额`);
    else if (allocated - held < gross) reasons.push(`原费用${charge.id}扣除在途退款后不足以覆盖已确认应收，不能再处置余款`);
    let excess = allocated - gross - held;
    for (const original of originals.filter(value => value.movementId === movement.id)) {
      if (excess <= 0n) break;
      const available = allocationRemaining(original, allocations) - allocationRefundHeld(original.id, funds.effectiveRefunds);
      const amount = available < excess ? available : excess;
      if (amount > 0n) { corrections.push({ allocationId: original.id, chargeId: charge.id, amount: positiveMoney(amount) }); excess -= amount; }
    }
    financialFacts.push(charge, adjustments, allocations, statements, debts);
    times.push(charge.updatedAt, ...adjustments.map(value => value.updatedAt), ...allocations.map(value => value.updatedAt), ...statements.map(value => value.updatedAt), ...debts.map(value => value.updatedAt));
  }
  if (finalGross !== moneyCents(basis.finalGross!)) prepaidConflict("原最终结算额与已确认费用及追加调整不一致");
  let complete = refundIntent.complete;
  if (corrections.length > 100) { complete = false; reasons.push("本笔超付来源超过单次完整冲销行上限，请先在原核销流程处理"); }
  const free = moneyCents(funds.freeAmount), correctable = corrections.reduce((sum, line) => sum + moneyCents(line.amount), 0n);
  const maximum = free + correctable < moneyCents(funds.freeRefundable) ? free + correctable : moneyCents(funds.freeRefundable);
  if (maximum === 0n) reasons.push("该原预付款没有尚可处置的正向余款");
  const currentBasis = await options.finalBasisIn(context, selection, joined);
  if (requestFingerprint(currentBasis ?? null) !== requestFingerprint(rawBasis ?? null)) prepaidConflict("读取期间原最终结算来源已变化");
  await assertPrepaidActor(context, runner); await assertPrepaidBusiness(context, runner, selection.customerId, selection.business);
  times.push(movement.updatedAt, ...funds.records.map(value => value.updatedAt), ...funds.allocations.map(value => value.updatedAt),
    ...funds.refunds.map(value => value.updatedAt), ...refundIntent.facts.map(value => value.updatedAt));
  return PrepaidAssessment.parse({ ...selection, accountId: movement.accountId, status: !complete ? "incomplete" : reasons.length ? "blocked" : "ready",
    maximumAmount: complete ? positiveMoney(maximum) : null, unallocatedAmount: complete ? funds.freeAmount : null,
    corrections: complete ? corrections : [], finalBasis: basis, sourceUpdatedAt: times.sort().at(-1) ?? null,
    sourceFingerprint: requestFingerprint({ selection, basis, financialFacts, movement: funds.movement, bank: funds.bankBalance,
      funding: funds.funding, records: funds.records, balances: funds.balances, refundIntent }), reasons: [...new Set(reasons)].slice(0, 100) });
}
