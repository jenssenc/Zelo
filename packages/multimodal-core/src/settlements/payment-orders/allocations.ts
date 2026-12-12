/** 企业授权的受益计划及原分配回退。外发前重核原债务/商户和资金，未外发才可撤销；unknown按原号核实，不能释放后重做。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementMoneyService } from "../money";
import { chargeAmounts, moneyCents, netAllocated, positiveMoney, requirePositiveAmount, settlementConflict } from "../ledger";
import { customerFinanceSource } from "../customer-source";
import { AllocationReversalSchema, DecideAllocationReversal, DecidePaymentAllocation, PaymentAllocationDetail, PaymentAllocationPlanSchema,
  PaymentChannel, PaymentQuery, PrepareAllocationReversal, PreparePaymentAllocation, type PaymentAllocationItem, type PaymentAllocationPlan } from "./contracts";
import type { PaymentOrderSources } from "./ports";
import { allocationDebtHeld, allocationReversible } from "./rules";
import { readSettlementScopeIn } from "../list-scope/service";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { assertAllocationMovementRead, assertAllocationPlanRead, assertAllocationReversalRead } from "./read-authority";

export class SettlementPaymentAllocationService {
  constructor(private readonly runner: SettlementContextRunner, private readonly money: SettlementMoneyService, private readonly sources: Partial<PaymentOrderSources>) {}
  async find(context: SettlementContext, id: string) {
    const value = await context.store.settlements.paymentOrders.plan(context.enterprise.id, Id.parse(id));
    if (!value || value.id !== id) throw new MultimodalError("not_found", "受益分配计划不可见");
    await assertAllocationPlanRead(context, this.runner.sources, value); return value;
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PaymentQuery.parse(input); return this.runner.read(principal, enterpriseId, async context =>
      context.store.settlements.paymentOrders.plans(enterpriseId, query, await readSettlementScopeIn(context, this.runner.sources)));
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const plan = await this.find(context, id), detail = await this.money.detailIn(context, plan.sourceMovementId);
      await assertAllocationMovementRead(context, this.runner.sources, detail, plan.sourceMovementId);
      const reversals = await context.store.settlements.paymentOrders.planReversals(enterpriseId, id);
      for (const reversal of reversals) await assertAllocationReversalRead(context, this.runner.sources, reversal, plan);
      return PaymentAllocationDetail.parse({ plan, reversals, funding: detail.funding });
    });
  }
  private async debt(context: SettlementContext, counterpartyId: string, line: { chargeId: string; amount: string }, excludingPlan?: string) {
    const repo = context.store.settlements, charge = await repo.charge(context.enterprise.id, line.chargeId);
    requirePositiveAmount(line.amount);
    if (!charge || charge.id !== line.chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || charge.state !== "confirmed" || charge.direction !== "payable" || charge.counterpartyId !== counterpartyId) settlementConflict("受益分配须关联本企业已确认的真实供应商应付");
    await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "charge", value: charge!, adjustment: null, evidence: charge!.evidence });
    const adjustments = await repo.adjustments(context.enterprise.id, line.chargeId), allocations = await repo.allocations(context.enterprise.id, { chargeId: line.chargeId });
    const held = allocationDebtHeld(await repo.paymentOrders.debtPlans(context.enterprise.id, line.chargeId), line.chargeId, excludingPlan);
    if (moneyCents(line.amount) + held > moneyCents(chargeAmounts(charge!, adjustments).gross) - netAllocated(allocations)) settlementConflict("受益分配超过原供应商未清应付或已有分配占用");
    return { ...line, sourceVersion: customerFinanceSource({ charge: [charge!], adjustments, allocations }).fingerprint };
  }
  private async beforeStart(context: SettlementContext, plan: PaymentAllocationPlan, item: PaymentAllocationItem) {
    const { store, access, enterprise } = context, source = await this.money.detailIn(context, plan.sourceMovementId);
    await assertAllocationMovementRead(context, this.runner.sources, source, plan.sourceMovementId);
    if (source.movement.state !== "confirmed" || source.movement.kind !== "receipt" || source.movement.revision !== plan.sourceRevision
      || !source.movement.business || source.movement.currency !== plan.currency) settlementConflict("原分配收款依据已变化，须核原计划");
    const business = source.movement.business!, authority = await this.runner.sources.business?.(store, access, enterprise.id, business,
      { counterpartyId: source.movement.counterpartyId, direction: "receivable" });
    if (!authority || authority.tenantId !== access.tenantId || authority.enterpriseId !== enterprise.id || authority.business.kind !== business.kind
      || authority.business.id !== business.id || authority.direction !== "receivable" || authority.counterpartyId !== source.movement.counterpartyId)
      settlementConflict("尚未取得当前原合同收款及受益分配范围");
    const party = await store.directory.party(enterprise.id, item.counterpartyId), account = await store.directory.account(enterprise.id, item.beneficiary.id);
    if (!party || party.id !== item.counterpartyId || party.kind !== "carrier" || party.state !== "active" || party.linkedEnterpriseId !== item.beneficiaryEnterpriseId
      || !account || account.id !== item.beneficiary.id || account.partyId !== party.id || account.state !== "verified" || account.currency !== plan.currency
      || account.revision !== item.beneficiary.revision || account.accountName !== item.beneficiary.accountName || account.accountNumber !== item.beneficiary.accountNumber
      || account.bankName !== item.beneficiary.bankName) settlementConflict("受益供应商或原收款账户已变化，请撤销未外发项后重新核实");
    for (const line of item.debts) {
      const current = await this.debt(context, item.counterpartyId, line, plan.id), charge = await store.settlements.charge(enterprise.id, line.chargeId);
      if (current.sourceVersion !== line.sourceVersion || charge!.business.kind !== business.kind || charge!.business.id !== business.id)
        settlementConflict("原供应商债务已变化，请核原计划与当前应付");
    }
    // 在原写锁内把其他分配、退款的占用一起重算；准备时的余额不能授权本次外发。
    await this.money.prepaidFundingIn(context, source);
    if (plan.channelId) {
      const current = await this.sources.allocationChannel?.(store, access, enterprise.id, plan.channelId), channel = current ? PaymentChannel.parse(current) : null;
      if (!channel || channel.id !== plan.channelId || channel.version !== plan.channelVersion || !channel.supportsAllocation || !channel.supportsRefund || !channel.supportsReversal
        || plan.items.length > channel.maximumItems || moneyCents(plan.amount) > moneyCents(channel.maximumAmount))
        settlementConflict("原分配渠道能力或授权已变化，不能沿旧确认外发");
    }
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PreparePaymentAllocation.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", "payment-allocation-prepare", parsed, async context => {
      const repo = context.store.settlements, source = await this.money.detailIn(context, parsed.sourceMovementId);
      await assertAllocationMovementRead(context, this.runner.sources, source, parsed.sourceMovementId);
      if (source.movement.state !== "confirmed" || source.movement.kind !== "receipt") settlementConflict("分配须有本企业真实已确认的原收款");
      if (!source.movement.business) settlementConflict("受益分配须先明确原客户收款的合同归属");
      const funding = await this.money.prepaidFundingIn(context, source);
      const requested = parsed.items.reduce((sum, item) => sum + item.debts.reduce((subtotal, line) => subtotal + moneyCents(line.amount), 0n), 0n);
      if (requested > moneyCents(funding.availableForRefund)) settlementConflict("受益计划不能侵占已结转预收用途或原退款、分配共同占额");
      if ((parsed.paymentOrderId === null) !== (parsed.paymentItemId === null)) settlementConflict("付款总单与子交易须成对关联");
      if (parsed.paymentOrderId) {
        const linked = await repo.paymentOrders.movementOrder(enterpriseId, source.movement.id);
        if (!linked || linked.id !== parsed.paymentOrderId || !linked.items.some(item => item.id === parsed.paymentItemId && item.enterpriseId === enterpriseId && item.receiptMovementId === source.movement.id && item.state === "succeeded"))
          settlementConflict("分配原款项未属于该本方已成功子交易");
      }
      let channel = null;
      if (parsed.channelId) {
        const fact = await this.sources.allocationChannel?.(context.store, context.access, enterpriseId, parsed.channelId);
        if (!fact) settlementConflict("原商户分配能力未核定，可使用真实人工付款路径");
        channel = PaymentChannel.parse(fact);
        if (channel.id !== parsed.channelId || !channel.supportsAllocation || !channel.supportsRefund || !channel.supportsReversal) settlementConflict("原渠道未具备受益分配及退款回退闭环");
      }
      const items: PaymentAllocationItem[] = [], selected = new Set<string>();
      for (const inputItem of parsed.items) {
        const party = await context.store.directory.party(enterpriseId, inputItem.counterpartyId), account = await context.store.directory.account(enterpriseId, inputItem.accountId);
        if (!party || party.kind !== "carrier" || party.state !== "active" || !account || account.partyId !== party.id || account.state !== "verified" || account.currency !== "CNY")
          settlementConflict("受益主体及人民币收款账户须属于原已核实供应商");
        const debts = [];
        for (const line of [...inputItem.debts].sort((a, b) => a.chargeId.localeCompare(b.chargeId))) {
          if (selected.has(line.chargeId)) settlementConflict("同一受益计划不能重复选择供应商债务"); selected.add(line.chargeId);
          debts.push(await this.debt(context, inputItem.counterpartyId, line));
          const charge = await repo.charge(enterpriseId, line.chargeId);
          if (charge!.business.id !== source.movement.business!.id || charge!.business.kind !== source.movement.business!.kind) settlementConflict("供应商债务须属于该原客户收款的同一合同链");
        }
        items.push({ id: randomUUID(), counterpartyId: inputItem.counterpartyId, beneficiary: { id: account!.id, revision: account!.revision,
          accountName: account!.accountName, bankName: account!.bankName, accountNumber: account!.accountNumber }, beneficiaryEnterpriseId: party!.linkedEnterpriseId,
          debts, amount: positiveMoney(debts.reduce((sum, line) => sum + moneyCents(line.amount), 0n)), condition: inputItem.condition, notBefore: inputItem.notBefore,
          state: "waiting_conditions", operationId: randomUUID(), paymentMovementId: null, externalReference: null, resultAt: null, resultEvidence: null });
      }
      const amount = positiveMoney(items.reduce((sum, item) => sum + moneyCents(item.amount), 0n));
      if (moneyCents(amount) > moneyCents(funding.availableForRefund)) settlementConflict("受益计划与原退款共同占用超过真实原款项资金");
      if (channel && (items.length > channel.maximumItems || moneyCents(amount) > moneyCents(channel.maximumAmount))) settlementConflict("受益计划超过原渠道已核限制");
      const value = PaymentAllocationPlanSchema.parse({ ...this.runner.stamp(context), sourceMovementId: parsed.sourceMovementId, paymentOrderId: parsed.paymentOrderId,
        paymentItemId: parsed.paymentItemId, sourceRevision: source.movement.revision, currency: "CNY", amount, authorization: parsed.authorization,
        refundFunding: parsed.refundFunding, channelId: channel?.id ?? null, channelVersion: channel?.version ?? null, items, evidence: parsed.evidence });
      await repo.paymentOrders.savePlan(value, 0); return { kind: "payment_allocation", value };
    });
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = DecidePaymentAllocation.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `payment-allocation-${parsed.decision}:${id}`, parsed, async context => {
      const repo = context.store.settlements, previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      const item = previous.items.find(item => item.id === parsed.itemId);
      if (!item) settlementConflict("原受益分配项不存在");
      if (["succeeded", "failed", "cancelled"].includes(item!.state)) settlementConflict("原分配已核终态，成功须走原分配回退");
      if (parsed.decision === "cancel_before_start") {
        if (!["waiting_conditions", "ready"].includes(item!.state) || item!.externalReference || item!.paymentMovementId || item!.resultAt)
          settlementConflict("只有确定尚未外发的原分配项可以撤销，已外发或unknown须核原结果");
        if (parsed.paymentMovementId || parsed.externalReference || parsed.occurredAt || parsed.beneficiaryAccountNumber)
          settlementConflict("撤销未外发方案不能附带资金成功或失败结果");
      }
      if (parsed.decision === "ready") {
        if (item!.state !== "waiting_conditions" || item!.notBefore && Date.parse(item!.notBefore) > this.runner.clock().getTime()) settlementConflict("原分配条件或约定时间尚未满足");
      } else if (parsed.decision === "start" && item!.state !== "ready") settlementConflict("须先核实原分配条件再登记外发");
      else if (["unknown", "succeeded", "failed"].includes(parsed.decision) && !["processing", "unknown"].includes(item!.state)) settlementConflict("只有原已开始分配才能核实在途结果");
      if (["ready", "start"].includes(parsed.decision)) await this.beforeStart(context, previous, item!);
      if (["unknown", "succeeded", "failed"].includes(parsed.decision)) {
        // 本计划已在基础分配占额内；核共同余额即可，不能将其金额再次从剩余额度扣除。
        await this.money.prepaidFundingIn(context, await this.money.detailIn(context, previous.sourceMovementId));
      }
      const isResult = ["succeeded", "failed"].includes(parsed.decision);
      if (isResult && (!parsed.externalReference || !parsed.occurredAt || Date.parse(parsed.occurredAt) > this.runner.clock().getTime()
        || Date.parse(parsed.occurredAt) < Date.parse(previous.createdAt))) settlementConflict("分配终态须有真实原结果引用及发生时间");
      if (previous.channelId && isResult) {
        const fact = await this.sources.allocationResult?.(context.store, context.access, previous, item!, parsed.externalReference!);
        if (!fact || fact.operationId !== item!.operationId || fact.amount !== item!.amount || fact.state !== parsed.decision || fact.paymentMovementId !== parsed.paymentMovementId || fact.occurredAt !== parsed.occurredAt)
          settlementConflict("原渠道分配结果尚未核实，不能释放占额或认定成功");
      }
      if (parsed.decision === "succeeded") {
        await this.runner.authorize(context, "settlements:allocate", true);
        if (!parsed.paymentMovementId) settlementConflict("分配成功须关联原真实付款及其债务分配");
        const payout = await this.money.detailIn(context, parsed.paymentMovementId!), occupied = await repo.paymentOrders.payoutPlan(enterpriseId, payout.movement.id);
        await assertAllocationMovementRead(context, this.runner.sources, payout, parsed.paymentMovementId!);
        if (occupied) settlementConflict("该原付款已经关联受益分配，不能重复出资");
        if (payout.movement.state !== "confirmed" || payout.movement.kind !== "payment" || payout.movement.counterpartyId !== item!.counterpartyId
          || payout.movement.amount !== item!.amount || payout.movement.actualPayee !== item!.beneficiary.accountName || payout.movement.bankReference !== parsed.externalReference
          || payout.movement.occurredAt !== parsed.occurredAt
          || parsed.beneficiaryAccountNumber !== item!.beneficiary.accountNumber)
          settlementConflict("原真实付款须匹配受益主体、金额及结果引用");
        if (payout.allocations.length) settlementConflict("原付款已有核销，请核其原关系，不能重复套用分配");
        await this.money.allocateIn(context, { operationId: parsed.operationId, movementId: payout.movement.id,
          lines: item!.debts.map(({ chargeId, amount }) => ({ chargeId, amount })), evidence: parsed.evidence }, { allocationPlanId: id });
      } else if (parsed.paymentMovementId) settlementConflict("未成功分配不能关联成功付款");
      const state = parsed.decision === "start" ? "processing" : parsed.decision === "cancel_before_start" ? "cancelled" : parsed.decision;
      const value = PaymentAllocationPlanSchema.parse({ ...previous, ...this.runner.stamp(context, previous), items: previous.items.map(candidate => candidate.id !== item!.id ? candidate : {
        ...candidate, state, paymentMovementId: parsed.decision === "succeeded" ? parsed.paymentMovementId : null,
        externalReference: parsed.externalReference ?? candidate.externalReference, resultAt: isResult ? parsed.occurredAt : candidate.resultAt, resultEvidence: parsed.evidence }) });
      await repo.paymentOrders.savePlan(value, previous.revision); return { kind: "payment_allocation", value };
    });
  }
  prepareReversal(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PrepareAllocationReversal.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:refund", "allocation-reversal-prepare", parsed, async context => {
      requirePositiveAmount(parsed.amount); const plan = await this.find(context, parsed.planId); this.runner.expected(plan, parsed.expectedPlanRevision);
      const item = plan.items.find(item => item.id === parsed.allocationItemId);
      if (!item || item.state !== "succeeded" || !item.paymentMovementId) settlementConflict("只能按原成功分配办理回退");
      const reversals = await context.store.settlements.paymentOrders.planReversals(enterpriseId, plan.id);
      for (const reversal of reversals) await assertAllocationReversalRead(context, this.runner.sources, reversal, plan);
      if (moneyCents(parsed.amount) > moneyCents(allocationReversible(item!, reversals))) settlementConflict("分配回退超过原可退额或在途占用");
      const value = AllocationReversalSchema.parse({ ...this.runner.stamp(context), planId: plan.id, allocationItemId: item!.id, sourceMovementId: plan.sourceMovementId,
        originalPaymentMovementId: item!.paymentMovementId, amount: parsed.amount, operationId: parsed.operationId, state: "reserved", refundId: null,
        externalReference: null, resultAt: null, evidence: parsed.evidence });
      await context.store.settlements.paymentOrders.saveReversal(value, 0); return { kind: "allocation_reversal", value };
    });
  }
  getReversal(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => (await this.findReversal(context, id)).value);
  }
  private async findReversal(context: SettlementContext, id: string) {
    const value = await context.store.settlements.paymentOrders.reversal(context.enterprise.id, Id.parse(id));
    if (!value || value.id !== id) throw new MultimodalError("not_found", "原分配回退不可见");
    const plan = await this.find(context, value.planId);
    await assertAllocationReversalRead(context, this.runner.sources, value, plan); return { value, plan };
  }
  decideReversal(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = DecideAllocationReversal.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:refund", `allocation-reversal-${parsed.decision}:${id}`, parsed, async context => {
      const repo = context.store.settlements, { value: previous, plan } = await this.findReversal(context, id);
      this.runner.expected(previous, parsed.expectedRevision);
      if (["succeeded", "failed", "cancelled"].includes(previous.state) || parsed.decision === "start" && previous.state !== "reserved") settlementConflict("原分配回退不能重复执行或覆盖终态");
      if (parsed.decision === "cancel_before_start") {
        if (previous.state !== "reserved" || previous.externalReference || previous.refundId || previous.resultAt)
          settlementConflict("只有确定尚未外发的原回退可以撤销，已外发或unknown须核原结果");
        if (parsed.refundId || parsed.externalReference || parsed.occurredAt) settlementConflict("撤销未外发回退不能附带资金结果");
      }
      if (["unknown", "succeeded", "failed"].includes(parsed.decision) && !["processing", "unknown"].includes(previous.state)) settlementConflict("须按原回退外发操作核结果");
      const terminal = ["succeeded", "failed"].includes(parsed.decision);
      if (terminal && (!parsed.externalReference || !parsed.occurredAt || Date.parse(parsed.occurredAt) > this.runner.clock().getTime()
        || Date.parse(parsed.occurredAt) < Date.parse(previous.createdAt))) settlementConflict("回退终态须有真实原号及发生时间");
      if (plan.channelId && terminal) {
        const fact = await this.sources.reversalResult?.(context.store, context.access, plan, previous, parsed.externalReference!);
        if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.planId !== plan.id
          || fact.allocationItemId !== previous.allocationItemId || fact.reversalId !== previous.id || fact.operationId !== previous.operationId
          || fact.state !== parsed.decision || fact.amount !== previous.amount || fact.refundId !== parsed.refundId || fact.occurredAt !== parsed.occurredAt)
          settlementConflict("原渠道回退结果尚未核实，须保留原操作及占额");
      }
      if (parsed.decision === "succeeded") {
        const refund = parsed.refundId ? await repo.refund(enterpriseId, parsed.refundId) : undefined;
        if (!refund || refund.state !== "succeeded" || refund.movementId !== previous.originalPaymentMovementId || refund.amount !== previous.amount
          || refund.resultReference !== parsed.externalReference || refund.resultAt !== parsed.occurredAt) settlementConflict("回退须关联原供应商付款的真实成功退款，不能当客户已退款");
        const all = await repo.paymentOrders.planReversals(enterpriseId, previous.planId);
        if (all.some(value => value.id !== previous.id && value.refundId === refund!.id)) settlementConflict("该真实回退结果已登记");
      } else if (parsed.refundId) settlementConflict("回退未成功不能关联成功退款");
      const value = AllocationReversalSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: parsed.decision === "start" ? "processing" : parsed.decision === "cancel_before_start" ? "cancelled" : parsed.decision,
        // 无新核实依据的unknown不清除原查单引用；终态仍须上面逐项核其实际结果。
        refundId: parsed.refundId, externalReference: parsed.externalReference ?? previous.externalReference, resultAt: terminal ? parsed.occurredAt : null, evidence: parsed.evidence });
      await assertAllocationReversalRead(context, this.runner.sources, value, plan);
      await repo.paymentOrders.saveReversal(value, previous.revision); return { kind: "allocation_reversal", value };
    });
  }
}
