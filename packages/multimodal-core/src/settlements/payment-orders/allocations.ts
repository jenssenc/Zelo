/** 企业授权的受益计划及原分配回退。只凭真实原付款/退款核实成功，不执行外部资金，不代客户退款。 */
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
import { allocationReversible } from "./rules";
import { paymentFunding } from "./funding";

export class SettlementPaymentAllocationService {
  constructor(private readonly runner: SettlementContextRunner, private readonly money: SettlementMoneyService, private readonly sources: Partial<PaymentOrderSources>) {}
  async find(context: SettlementContext, id: string) {
    const value = await context.store.settlements.paymentOrders.plan(context.enterprise.id, Id.parse(id));
    if (!value) throw new MultimodalError("not_found", "受益分配计划不可见"); return value;
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PaymentQuery.parse(input); return this.runner.read(principal, enterpriseId, context => context.store.settlements.paymentOrders.plans(enterpriseId, query));
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const plan = await this.find(context, id), detail = await this.money.detailIn(context, plan.sourceMovementId);
      return PaymentAllocationDetail.parse({ plan, reversals: await context.store.settlements.paymentOrders.planReversals(enterpriseId, id),
        funding: await paymentFunding(context, detail.movement, detail.allocations, detail.refunds) });
    });
  }
  private async debt(context: SettlementContext, counterpartyId: string, line: { chargeId: string; amount: string }, excludingPlan?: string) {
    const repo = context.store.settlements, charge = await repo.charge(context.enterprise.id, line.chargeId);
    requirePositiveAmount(line.amount);
    if (!charge || charge.state !== "confirmed" || charge.direction !== "payable" || charge.counterpartyId !== counterpartyId) settlementConflict("受益分配须关联本企业已确认的真实供应商应付");
    const adjustments = await repo.adjustments(context.enterprise.id, line.chargeId), allocations = await repo.allocations(context.enterprise.id, { chargeId: line.chargeId });
    const held = (await repo.paymentOrders.debtPlans(context.enterprise.id, line.chargeId)).filter(plan => plan.id !== excludingPlan).flatMap(plan => plan.items)
      .filter(item => !["succeeded", "failed"].includes(item.state)).flatMap(item => item.debts).filter(debt => debt.chargeId === line.chargeId)
      .reduce((sum, debt) => sum + moneyCents(debt.amount), 0n);
    if (moneyCents(line.amount) + held > moneyCents(chargeAmounts(charge!, adjustments).gross) - netAllocated(allocations)) settlementConflict("受益分配超过原供应商未清应付或已有分配占用");
    return { ...line, sourceVersion: customerFinanceSource({ charge: [charge!], adjustments, allocations }).fingerprint };
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PreparePaymentAllocation.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", "payment-allocation-prepare", parsed, async context => {
      const repo = context.store.settlements, source = await this.money.detailIn(context, parsed.sourceMovementId);
      if (source.movement.state !== "confirmed" || source.movement.kind !== "receipt") settlementConflict("分配须有本企业真实已确认的原收款");
      if (!source.movement.business) settlementConflict("受益分配须先明确原客户收款的合同归属");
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
      const amount = positiveMoney(items.reduce((sum, item) => sum + moneyCents(item.amount), 0n)), funding = await paymentFunding(context, source.movement, source.allocations, source.refunds);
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
      if (["succeeded", "failed"].includes(item!.state)) settlementConflict("原分配已核终态，成功须走原分配回退");
      if (parsed.decision === "ready") {
        if (item!.state !== "waiting_conditions" || item!.notBefore && Date.parse(item!.notBefore) > this.runner.clock().getTime()) settlementConflict("原分配条件或约定时间尚未满足");
        for (const line of item!.debts) { const current = await this.debt(context, item!.counterpartyId, line, id); if (current.sourceVersion !== line.sourceVersion) settlementConflict("原供应商债务已变化，须核原计划与当前应付"); }
      } else if (parsed.decision === "start" && item!.state !== "ready") settlementConflict("须先核实原分配条件再登记外发");
      else if (["unknown", "succeeded"].includes(parsed.decision) && !["processing", "unknown"].includes(item!.state)) settlementConflict("只有原已开始分配才能核实在途结果");
      const isResult = ["succeeded", "failed"].includes(parsed.decision);
      if (isResult && (!parsed.externalReference || !parsed.occurredAt || Date.parse(parsed.occurredAt) > this.runner.clock().getTime())) settlementConflict("分配终态须有真实原结果引用及发生时间");
      if (previous.channelId && isResult) {
        const fact = await this.sources.allocationResult?.(context.store, context.access, previous, item!, parsed.externalReference!);
        if (!fact || fact.operationId !== item!.operationId || fact.amount !== item!.amount || fact.state !== parsed.decision || fact.paymentMovementId !== parsed.paymentMovementId || fact.occurredAt !== parsed.occurredAt)
          settlementConflict("原渠道分配结果尚未核实，不能释放占额或认定成功");
      }
      if (parsed.decision === "succeeded") {
        await this.runner.authorize(context, "settlements:allocate", true);
        if (!parsed.paymentMovementId) settlementConflict("分配成功须关联原真实付款及其债务分配");
        const payout = await this.money.detailIn(context, parsed.paymentMovementId!), occupied = await repo.paymentOrders.payoutPlan(enterpriseId, payout.movement.id);
        if (occupied) settlementConflict("该原付款已经关联受益分配，不能重复出资");
        if (payout.movement.state !== "confirmed" || payout.movement.kind !== "payment" || payout.movement.counterpartyId !== item!.counterpartyId
          || payout.movement.amount !== item!.amount || payout.movement.actualPayee !== item!.beneficiary.accountName || payout.movement.bankReference !== parsed.externalReference
          || parsed.beneficiaryAccountNumber !== item!.beneficiary.accountNumber)
          settlementConflict("原真实付款须匹配受益主体、金额及结果引用");
        if (payout.allocations.length) settlementConflict("原付款已有核销，请核其原关系，不能重复套用分配");
        await this.money.allocateIn(context, { operationId: parsed.operationId, movementId: payout.movement.id,
          lines: item!.debts.map(({ chargeId, amount }) => ({ chargeId, amount })), evidence: parsed.evidence }, { allocationPlanId: id });
      } else if (parsed.paymentMovementId) settlementConflict("未成功分配不能关联成功付款");
      const state = parsed.decision === "start" ? "processing" : parsed.decision;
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
      if (moneyCents(parsed.amount) > moneyCents(allocationReversible(item!, reversals))) settlementConflict("分配回退超过原可退额或在途占用");
      const value = AllocationReversalSchema.parse({ ...this.runner.stamp(context), planId: plan.id, allocationItemId: item!.id, sourceMovementId: plan.sourceMovementId,
        originalPaymentMovementId: item!.paymentMovementId, amount: parsed.amount, operationId: parsed.operationId, state: "reserved", refundId: null,
        externalReference: null, resultAt: null, evidence: parsed.evidence });
      await context.store.settlements.paymentOrders.saveReversal(value, 0); return { kind: "allocation_reversal", value };
    });
  }
  getReversal(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const value = await context.store.settlements.paymentOrders.reversal(enterpriseId, Id.parse(id));
      if (!value) throw new MultimodalError("not_found", "原分配回退不可见"); return value;
    });
  }
  decideReversal(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = DecideAllocationReversal.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:refund", `allocation-reversal-${parsed.decision}:${id}`, parsed, async context => {
      const repo = context.store.settlements, previous = await repo.paymentOrders.reversal(enterpriseId, Id.parse(id));
      if (!previous) throw new MultimodalError("not_found", "原分配回退不存在"); this.runner.expected(previous, parsed.expectedRevision);
      if (["succeeded", "failed"].includes(previous.state) || parsed.decision === "start" && previous.state !== "reserved") settlementConflict("原分配回退不能重复执行或覆盖终态");
      if (["unknown", "succeeded"].includes(parsed.decision) && !["processing", "unknown"].includes(previous.state)) settlementConflict("须按原回退外发操作核结果");
      const terminal = ["succeeded", "failed"].includes(parsed.decision);
      if (terminal && (!parsed.externalReference || !parsed.occurredAt || Date.parse(parsed.occurredAt) > this.runner.clock().getTime())) settlementConflict("回退终态须有真实原号及发生时间");
      const plan = await this.find(context, previous.planId);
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
      const value = AllocationReversalSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: parsed.decision === "start" ? "processing" : parsed.decision,
        refundId: parsed.refundId, externalReference: parsed.externalReference, resultAt: terminal ? parsed.occurredAt : null, evidence: parsed.evidence });
      await repo.paymentOrders.saveReversal(value, previous.revision); return { kind: "allocation_reversal", value };
    });
  }
}
