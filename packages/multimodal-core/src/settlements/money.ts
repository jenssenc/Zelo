/** 人工核实收付及退款结果；仅保存真实银行依据和原核销正反流水，不调用支付、不把凭证当到账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { AllocateMoney, CancelRefundDraft, MoneyMovementSchema, MovementDetailSchema, RecordRefundResult, RefundSchema, ReverseAllocation,
  SaveMoneyMovement, SaveRefund, SettlementAllocationSchema, SettlementQuery, SubmitRefund, VerifyMoneyMovement,
  type MoneyMovement, type Refund, type SettlementAllocation, type SettlementResult } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { activeRefund, allocationRefundHeld, allocationRemaining, chargeAmounts, moneyCents, movementBalance, netAllocated, positiveMoney, requirePositiveAmount, settlementConflict } from "./ledger";
import { paymentFunding } from "./payment-orders/funding";
import { allocationDebtHeld, paymentDebtHeld } from "./payment-orders/rules";
import type { PaymentItem } from "./payment-orders/contracts";
import { assertMovementDetailRead } from "./read-authority";
import { readSettlementScopeIn } from "./list-scope/service";
import { assertSettlementReceiptAuthority } from "./receipt-authority";
import { assertClaimChargeAuthority, assertClaimMovementAuthority } from "./claim-finance/authority";
import { matchChangeRefundSelection, readChangeRefundBasesIn } from "./refund-applications/change-basis";
import { readSupplierRefundBasesIn } from "./refund-change-approvals/supplier-basis";
import type { SettlementReconciliationService } from "./reconciliation";
import { readStatementDisputeCoverageIn } from "./statement-disputes/exposure";
import type { StatementDisputeRepository } from "./statement-disputes/ports";

export class SettlementMoneyService {
  constructor(private readonly runner: SettlementContextRunner,
    private readonly assertReconciliationAllocation?: SettlementReconciliationService["assertAllocationIn"]) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, async context =>
      context.store.settlements.movements(enterpriseId, query, await readSettlementScopeIn(context, this.runner.sources)));
  }
  async find(context: SettlementContext, id: string) {
    Id.parse(id); const value = await context.store.settlements.movement(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "收付款记录不存在或不可见"); return value;
  }
  async detailIn(context: SettlementContext, id: string) {
    const movement = await this.find(context, id), allocations = await context.store.settlements.allocations(context.enterprise.id, { movementId: id }),
      refunds = await context.store.settlements.movementRefunds(context.enterprise.id, id);
    return MovementDetailSchema.parse({ movement, allocations, refunds, balance: movementBalance(movement, allocations, refunds),
      funding: await paymentFunding(context, movement, allocations, refunds) });
  }
  /** 原资金计算后限制已结转用途；不改银行余额，原在途退款只排除自身，基础资金函数不反向调用本接点。 */
  async prepaidFundingIn(context: SettlementContext, detail: Awaited<ReturnType<SettlementMoneyService["detailIn"]>>, excludingRefundId?: string) {
    const refunds = detail.refunds.filter(value => value.id !== excludingRefundId);
    const balance = excludingRefundId ? movementBalance(detail.movement, detail.allocations, refunds) : detail.balance;
    const funding = excludingRefundId ? await paymentFunding(context, detail.movement, detail.allocations, refunds) : detail.funding;
    const original = { balance, funding, purposeHeldAmount: "0.00", availableUnallocatedAmount: balance.availableAmount,
      availableForRefund: funding.availableForRefund };
    if (detail.movement.kind !== "receipt") return original;
    // 已核原追偿收款属于该债务，不是客户通用预收；仍保留原退款及分配共同占额。
    if (detail.movement.claim) { await assertClaimMovementAuthority(context, this.runner.sources, detail.movement); return original; }
    const prepaid = this.runner.sources.prepaid;
    if (!prepaid) settlementConflict("尚未接入原预收用途，不能确认该收款仍可核销、退款或分配");
    const current = await prepaid!.funding(context, detail.movement.id, excludingRefundId);
    if (!current || current.movementId !== detail.movement.id || !/^[a-f0-9]{64}$/.test(current.sourceFingerprint))
      settlementConflict("未取得该原收款的准确预收用途依据");
    const held = moneyCents(current!.purposeHeldAmount), unallocated = moneyCents(current!.availableUnallocatedAmount), refundable = moneyCents(current!.availableForRefund);
    if (unallocated + held !== moneyCents(balance.availableAmount) || refundable + held !== moneyCents(funding.availableForRefund))
      settlementConflict("预收用途与原核销、退款及分配共同余额不一致，须核原账");
    return { ...original, purposeHeldAmount: current!.purposeHeldAmount, availableUnallocatedAmount: current!.availableUnallocatedAmount,
      availableForRefund: current!.availableForRefund };
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const detail = await this.detailIn(context, id); await assertMovementDetailRead(context, this.runner.sources, detail); return detail;
    });
  }
  private async account(context: SettlementContext, id: string) {
    const account = await context.store.directory.account(context.enterprise.id, id);
    if (!account || account.partyId !== null || account.state !== "verified" || account.currency !== "CNY") settlementConflict("须使用本企业已核实的人民币银行账户");
    return account!;
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveMoneyMovement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", "money-save", parsed, context => this.saveIn(context, parsed));
  }
  async saveIn(context: SettlementContext, input: unknown): Promise<Extract<SettlementResult, { kind: "movement" }>> {
      const parsed = SaveMoneyMovement.parse(input), enterpriseId = context.enterprise.id;
      const previous = parsed.id ? await this.find(context, parsed.id) : undefined; this.runner.expected(previous, parsed.expectedRevision);
      if (previous && previous.state !== "pending") settlementConflict("unknown或已核实款项不能覆盖，须核原交易后办理");
      requirePositiveAmount(parsed.amount);
      const account = await this.account(context, parsed.accountId), party = await context.store.directory.party(enterpriseId, parsed.counterpartyId);
      if (previous?.claim) {
        await assertClaimMovementAuthority(context, this.runner.sources, previous);
        if (JSON.stringify(previous.claim) !== JSON.stringify(parsed.claim)) settlementConflict("原理赔款项不能改绑其他债务或改为运输收付");
      }
      if (!party || party.tenantId !== context.access.tenantId || party.enterpriseId !== enterpriseId || party.state === "deleted") settlementConflict("款项须关联原往来主体");
      if (parsed.claim) await assertClaimMovementAuthority(context, this.runner.sources, parsed, true);
      else if (party!.kind !== (parsed.kind === "receipt" ? "customer" : "carrier")) settlementConflict("款项须关联原合同客户或供应商，实际代付人不改变交易对方");
      if (parsed.business && !parsed.claim) {
        if (!this.runner.sources.business) settlementConflict("尚未接入原订单或服务归属核对");
        const source = await this.runner.sources.business!(context.store, context.access, enterpriseId, parsed.business,
          { counterpartyId: parsed.counterpartyId, direction: parsed.kind === "receipt" ? "receivable" : "payable" });
        if (!source || source.tenantId !== context.access.tenantId || source.enterpriseId !== enterpriseId || source.business.kind !== parsed.business.kind
          || source.business.id !== parsed.business.id || source.counterpartyId !== parsed.counterpartyId || source.direction !== (parsed.kind === "receipt" ? "receivable" : "payable")) settlementConflict("款项与原合同主体或方向不符");
      }
      const { operationId: _operationId, id: _id, expectedRevision: _expectedRevision, ...fields } = parsed;
      const value = MoneyMovementSchema.parse({ ...fields, ...this.runner.stamp(context, previous), state: "pending", accountSnapshot: {
        id: account.id, revision: account.revision, accountName: account.accountName, bankName: account.bankName, accountNumber: account.accountNumber },
        bankReference: null, verificationEvidence: null, verifiedBy: null, verifiedAt: null });
      await context.store.settlements.saveMovement(value, parsed.expectedRevision); return { kind: "movement", value, evidence: parsed.voucherEvidence };
  }
  verify(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = VerifyMoneyMovement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `money-${parsed.decision}:${id}`, parsed, async context => {
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.claim) await assertClaimMovementAuthority(context, this.runner.sources, previous);
      if (!["pending", "unknown"].includes(previous.state)) settlementConflict("原收付款已确认或拒绝，不能再次登记结果");
      if (parsed.decision === "confirm") {
        if (!parsed.bankReference || Date.parse(previous.occurredAt) > this.runner.clock().getTime()) settlementConflict("确认到账须填写真实银行流水引用及已发生日期");
        const account = await this.account(context, previous.accountId);
        if (account.accountNumber !== previous.accountSnapshot.accountNumber || account.accountName !== previous.accountSnapshot.accountName) settlementConflict("账户身份已变化，请核实原银行记录");
        const duplicate = await context.store.settlements.movementByBankReference(enterpriseId, previous.accountId, previous.kind, parsed.bankReference!);
        if (duplicate && duplicate.id !== id) settlementConflict("该银行流水已经登记，不能重复确认为另一笔款项");
      }
      const value = MoneyMovementSchema.parse({ ...previous, ...this.runner.stamp(context, previous),
        state: parsed.decision === "confirm" ? "confirmed" : parsed.decision === "reject" ? "rejected" : "unknown",
        bankReference: parsed.decision === "unknown" ? parsed.bankReference ?? previous.bankReference : parsed.bankReference,
        verificationEvidence: parsed.evidence, verifiedBy: context.access.userId, verifiedAt: this.runner.clock().toISOString() });
      await context.store.settlements.saveMovement(value, previous.revision); return { kind: "movement", value, evidence: parsed.evidence };
    });
  }
  private async chargeForAllocation(context: SettlementContext, movement: MoneyMovement, chargeId: string) {
    const charge = await context.store.settlements.charge(context.enterprise.id, chargeId);
    if (!charge || charge.id !== chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || charge.state !== "confirmed" || charge.counterpartyId !== movement.counterpartyId || charge.currency !== movement.currency
      || charge.direction !== (movement.kind === "receipt" ? "receivable" : "payable")) settlementConflict("核销须属于同企业、客户、币种与收付方向");
    if (movement.business && (charge!.business.kind !== movement.business.kind || charge!.business.id !== movement.business.id)) settlementConflict("已指定订单的款项不能核销其他订单费用");
    if (charge!.source.kind === "claim" || movement.claim) {
      if (!movement.claim || charge!.source.kind !== "claim" || charge!.source.id !== movement.claim.id)
        settlementConflict("理赔款项只能核销同一原赔付或追偿费用，不能冲抵运输价款");
      await assertClaimChargeAuthority(context, this.runner.sources, charge!);
      await assertClaimMovementAuthority(context, this.runner.sources, movement);
    }
    return charge!;
  }
  allocate(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = AllocateMoney.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:allocate", "money-allocate", parsed, context => this.allocateIn(context, parsed));
  }
  async allocateIn(context: SettlementContext, input: unknown, linked: { paymentOrderId?: string; paymentItemId?: string; allocationPlanId?: string } = {}): Promise<Extract<SettlementResult, { kind: "allocation" }>> {
      const parsed = AllocateMoney.parse(input), enterpriseId = context.enterprise.id;
      const original = await this.detailIn(context, parsed.movementId);
      if (original.movement.state !== "confirmed") settlementConflict("凭证待核或unknown时不能核销款项");
      if (new Set(parsed.lines.map(value => value.chargeId)).size !== parsed.lines.length) settlementConflict("同次核销费用行不能重复");
      const total = parsed.lines.reduce((sum, line) => { requirePositiveAmount(line.amount); return sum + moneyCents(line.amount); }, 0n);
      let statementId: string | null = null, paymentDebts: PaymentItem["debts"] | undefined;
      if (parsed.reconciliation) {
        const assertOriginal = this.assertReconciliationAllocation;
        if (!assertOriginal || linked.paymentOrderId || linked.paymentItemId || linked.allocationPlanId) return settlementConflict("本次办理不能消费原对账建议");
        statementId = await assertOriginal(context, parsed);
      }
      if (linked.paymentOrderId || linked.paymentItemId) {
        if (!linked.paymentOrderId || !linked.paymentItemId || linked.allocationPlanId) return settlementConflict("原付款核销须绑定准确子单");
        const order = await context.store.settlements.paymentOrders.itemOrder(enterpriseId, linked.paymentItemId);
        const item = order?.items.find(value => value.id === linked.paymentItemId && value.enterpriseId === enterpriseId), movement = original.movement;
        if (!order || order.id !== linked.paymentOrderId || order.tenantId !== context.access.tenantId || !item || item.debtApplied
          || item.receiptMovementId && item.receiptMovementId !== movement.id || movement.kind !== "receipt" || order.currency !== movement.currency
          || item.customerId !== movement.counterpartyId || item.amount !== movement.amount || item.merchant.account.id !== movement.accountId
          || item.contract.business.id !== movement.business?.id || item.contract.business.kind !== movement.business?.kind
          || parsed.lines.some(line => !item.debts.some(debt => debt.chargeId === line.chargeId && moneyCents(debt.amount) >= moneyCents(line.amount))))
          return settlementConflict("资金核销与原付款子单及冻结债务不一致");
        paymentDebts = item.debts;
      }
      if (total > moneyCents(original.balance.availableAmount)) settlementConflict("核销总额超过该款项当前可分配余额");
      const funding = await this.prepaidFundingIn(context, original);
      if (total > moneyCents(funding.availableUnallocatedAmount)) settlementConflict("核销不能占用已结转的通用预收余额，须从原预收用途办理");
      const direct = !parsed.reconciliation && !linked.paymentOrderId && !linked.allocationPlanId;
      const disputes = (context.store as typeof context.store & { statementDisputes?: StatementDisputeRepository }).statementDisputes;
      const values: SettlementAllocation[] = [];
      for (const line of parsed.lines) {
        const charge = await this.chargeForAllocation(context, original.movement, line.chargeId), adjustments = await context.store.settlements.adjustments(enterpriseId, charge.id),
          allocations = await context.store.settlements.allocations(enterpriseId, { chargeId: charge.id });
        const allocated = netAllocated(allocations), outstanding = moneyCents(chargeAmounts(charge, adjustments).gross) - allocated;
        const reserved = charge.direction === "receivable" ? paymentDebtHeld(await context.store.settlements.paymentOrders.debtOrders(enterpriseId, charge.business.id, charge.id),
          enterpriseId, charge.business.id, charge.id, linked.paymentOrderId)
          : allocationDebtHeld(await context.store.settlements.paymentOrders.debtPlans(enterpriseId, charge.id), charge.id, linked.allocationPlanId);
        if (moneyCents(line.amount) > outstanding - reserved) settlementConflict("核销超过原费用未清余额或占用其他待付交易金额");
        if (direct) {
          await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
          if (disputes) {
            const { exposure } = await readStatementDisputeCoverageIn(context, disputes, charge);
            if (exposure.resolutionPending && moneyCents(line.amount) > moneyCents(exposure.uncontestedGross) - allocated - reserved)
              settlementConflict("原账单争议尚未处理，本次核销超过该费用剩余的无争议金额");
          } else if ((await context.store.settlements.statementsForCharge(enterpriseId, charge.id)).some(row => ["disputed", "superseded"].includes(row.state))) {
            settlementConflict("尚未取得原逐行认可，请先核对争议或替代账单");
          }
        }
        const billId = statementId ?? paymentDebts?.find(debt => debt.chargeId === charge.id)?.statementId;
        const value = SettlementAllocationSchema.parse({ ...this.runner.stamp(context), movementId: original.movement.id, chargeId: charge.id,
          amount: line.amount, kind: "allocate", originalId: null, refundId: null, evidence: parsed.evidence,
          ...(parsed.reconciliation ? { reconciliationId: parsed.reconciliation.id } : {}), ...(billId ? { statementId: billId } : {}) });
        await context.store.settlements.appendAllocation(value); values.push(value);
      }
      return { kind: "allocation", values };
  }
  reverseAllocation(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ReverseAllocation.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:allocate", "allocation-correct", parsed, async context => {
      requirePositiveAmount(parsed.amount);
      const original = await context.store.settlements.allocation(enterpriseId, parsed.originalId);
      if (!original || original.kind !== "allocate") settlementConflict("错配冲销须关联原正向分配");
      const detail = await this.detailIn(context, original!.movementId), available = allocationRemaining(original!, detail.allocations) - allocationRefundHeld(original!.id, detail.refunds);
      if (moneyCents(parsed.amount) > available) settlementConflict("冲销超过原核销余额或涉及正在退款的占用");
      const value = SettlementAllocationSchema.parse({ ...this.runner.stamp(context), movementId: original!.movementId, chargeId: original!.chargeId,
        amount: parsed.amount, kind: "correction", originalId: original!.id, refundId: null, evidence: parsed.evidence });
      await context.store.settlements.appendAllocation(value); return { kind: "allocation", values: [value] };
    });
  }
  refundPage(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, async context =>
      context.store.settlements.refunds(enterpriseId, query, await readSettlementScopeIn(context, this.runner.sources)));
  }
  private async refund(context: SettlementContext, id: string) {
    Id.parse(id); const value = await context.store.settlements.refund(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "退款记录不存在或不可见"); return value;
  }
  getRefund(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const value = await this.refund(context, id);
      if (value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "退款记录越出当前企业范围");
      await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "refund", value, reversals: [] }); return value;
    });
  }
  private async validateRefund(context: SettlementContext, refund: Pick<Refund, "id" | "movementId" | "allocations" | "unallocatedAmount" | "amount">) {
    const detail = await this.detailIn(context, refund.movementId), others = detail.refunds.filter(value => value.id !== refund.id);
    if (detail.movement.state !== "confirmed") settlementConflict("原款项尚未取得真实到账结果");
    if (new Set(refund.allocations.map(value => value.allocationId)).size !== refund.allocations.length) settlementConflict("退款不能重复选择同一核销");
    const total = refund.allocations.reduce((sum, line) => { requirePositiveAmount(line.amount); return sum + moneyCents(line.amount); }, moneyCents(refund.unallocatedAmount));
    const funding = await this.prepaidFundingIn(context, detail, refund.id);
    if (total > moneyCents(funding.availableForRefund)) settlementConflict("原款项已被分配、退款或通用预收用途占用，须核原回退及责任企业出资");
    if (total === 0n || total !== moneyCents(refund.amount) || total > moneyCents(funding.balance.refundableAmount)) settlementConflict("退款超过原款项可退余额或选行不平");
    if (moneyCents(refund.unallocatedAmount) > moneyCents(funding.availableUnallocatedAmount)) settlementConflict("未核销预收预付退款超过可用余额或侵占已结转用途");
    for (const line of refund.allocations) {
      const allocation = detail.allocations.find(value => value.id === line.allocationId && value.kind === "allocate");
      if (!allocation || moneyCents(line.amount) > allocationRemaining(allocation, detail.allocations) - allocationRefundHeld(allocation.id, others)) settlementConflict("退款选择超出原正向核销的可退范围");
    }
    return detail;
  }
  saveRefund(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveRefund.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", "refund-draft", parsed, context => this.saveRefundIn(context, parsed));
  }
  async saveRefundIn(context: SettlementContext, input: unknown): Promise<Extract<SettlementResult, { kind: "refund" }>> {
      const parsed = SaveRefund.parse(input);
      const previous = parsed.id ? await this.refund(context, parsed.id) : undefined; this.runner.expected(previous, parsed.expectedRevision);
      if (previous && previous.state !== "draft") settlementConflict("已正式占用或产生结果的退款不能覆盖为草稿");
      await this.account(context, parsed.accountId);
      const { operationId: _operationId, id: _id, expectedRevision: _expectedRevision, ...fields } = parsed;
      const amount = positiveMoney(fields.allocations.reduce((sum, line) => sum + moneyCents(line.amount), moneyCents(fields.unallocatedAmount)));
      const value = RefundSchema.parse({ ...fields, ...this.runner.stamp(context, previous), amount, state: "draft", resultReference: null,
        resultEvidence: null, resultAt: null, reservedAt: null, resultBy: null });
      await this.validateRefund(context, value); await context.store.settlements.saveRefund(value, parsed.expectedRevision);
      return { kind: "refund", value, reversals: [] };
  }
  submitRefund(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = SubmitRefund.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:refund", `refund-submit:${id}`, parsed, async context => {
      const previous = await this.refund(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "draft") settlementConflict("只有原草稿可正式占用退款金额");
      const detail = await this.validateRefund(context, previous); await this.account(context, previous.accountId);
      const [ordinaryBasis] = await readChangeRefundBasesIn(context, this.runner.sources, detail.movement, detail.allocations, previous.changeSourceId);
      const [supplierBasis] = await readSupplierRefundBasesIn(context, this.runner.sources, detail.movement, detail.allocations, previous.changeSourceId);
      const approval = ordinaryBasis ?? supplierBasis;
      if (approval && !matchChangeRefundSelection(approval, previous)) settlementConflict("退款草稿的账户或原核销范围偏离原财务核准");
      if (approval?.feeCreditAvailableAmount !== undefined && moneyCents(previous.amount) > moneyCents(approval.feeCreditAvailableAmount))
        settlementConflict("原费用的可退多收款已变化，请核对当前净核销以及其他款项的在途退款");
      const fact = approval ?? await this.runner.sources.refund?.(context.store, context.access, enterpriseId, previous.movementId, previous.changeSourceId);
      if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.movementId !== previous.movementId || fact.sourceId !== previous.changeSourceId || fact.state !== "confirmed") return settlementConflict("退款缺少原交易已确认的可退依据");
      const surplus = fact.surplusScope;
      if (surplus && (surplus.accountId !== previous.accountId || moneyCents(previous.unallocatedAmount) > moneyCents(surplus.unallocatedAmount)
        || previous.allocations.some(line => !surplus.corrections.some(original => original.allocationId === line.allocationId
          && moneyCents(line.amount) <= moneyCents(original.amount)))))
        return settlementConflict("退款须使用本合同当前未核销余款或对应超付核销；请重新核对原草稿明细");
      const used = (await context.store.settlements.refundsBySource(enterpriseId, previous.changeSourceId)).filter(value => value.id !== id && value.movementId === previous.movementId && (activeRefund(value) || value.state === "succeeded"))
        .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
      if (used + moneyCents(previous.amount) > moneyCents(fact.maximumRefundAmountForMovement)) settlementConflict("同一变更对该原款项的退款已占用或执行，不能重复申请");
      const value = RefundSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "reserved", reservedAt: this.runner.clock().toISOString(), evidence: parsed.evidence });
      await context.store.settlements.saveRefund(value, previous.revision); return { kind: "refund", value, reversals: [] };
    });
  }
  cancelDraft(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = CancelRefundDraft.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", `refund-cancel-draft:${id}`, parsed, async context => {
      const previous = await this.refund(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "draft") settlementConflict("已提交或unknown退款必须核实原结果，不能按取消请求释放");
      const value = RefundSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "cancelled", evidence: parsed.evidence });
      await context.store.settlements.saveRefund(value, previous.revision); return { kind: "refund", value, reversals: [] };
    });
  }
  recordRefundResult(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = RecordRefundResult.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:refund", `refund-result:${id}`, parsed, async context => {
      const previous = await this.refund(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (!["reserved", "unknown"].includes(previous.state)) settlementConflict("原退款已取得终态或尚未正式占用");
      if (previous.resultReference && parsed.resultReference && previous.resultReference !== parsed.resultReference)
        settlementConflict("待核退款须核同一原结果号，不能换号登记为另一笔结果");
      const detail = await this.validateRefund(context, previous), reversals: SettlementAllocation[] = [];
      if (parsed.result !== "unknown") {
        if (!parsed.resultReference || !parsed.resultAt || !previous.reservedAt || Date.parse(parsed.resultAt) > this.runner.clock().getTime()
          || Date.parse(parsed.resultAt) < Date.parse(detail.movement.occurredAt) || Date.parse(parsed.resultAt) < Date.parse(previous.reservedAt))
          settlementConflict("退款终态须有真实结果号和时间，且不早于原款项及本次正式占用；旧结果或超时不能释放占用");
        const duplicate = await context.store.settlements.refundByResult(enterpriseId, previous.accountId, parsed.resultReference!);
        if (duplicate && duplicate.id !== previous.id) settlementConflict("该实际退款结果已用于其他请求");
      }
      if (parsed.result === "succeeded") {
        for (const selection of previous.allocations) {
          const original = detail.allocations.find(value => value.id === selection.allocationId)!;
          const reverse = SettlementAllocationSchema.parse({ ...this.runner.stamp(context), movementId: previous.movementId, chargeId: original.chargeId,
            kind: "refund", amount: selection.amount, originalId: original.id, refundId: previous.id, evidence: parsed.evidence });
          await context.store.settlements.appendAllocation(reverse); reversals.push(reverse);
        }
      }
      const value = RefundSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: parsed.result, resultReference: parsed.resultReference ?? previous.resultReference,
        resultEvidence: parsed.evidence, resultAt: parsed.resultAt ?? previous.resultAt, resultBy: context.access.userId });
      await context.store.settlements.saveRefund(value, previous.revision);
      movementBalance(detail.movement, [...detail.allocations, ...reversals], [...detail.refunds.filter(refund => refund.id !== id), value]);
      return { kind: "refund", value, reversals };
    });
  }
}
