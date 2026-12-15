/** 人工核实收付及退款结果；仅保存真实银行依据和原核销正反流水，不调用支付、不把凭证当到账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { AllocateMoney, CancelRefundDraft, MoneyMovementSchema, MovementDetailSchema, RecordRefundResult, RefundSchema, ReverseAllocation,
  SaveMoneyMovement, SaveRefund, SettlementAllocationSchema, SettlementQuery, SubmitRefund, VerifyMoneyMovement,
  type MoneyMovement, type Refund, type SettlementAllocation, type SettlementResult } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { activeRefund, allocationRefundHeld, allocationRemaining, chargeAmounts, moneyCents, movementBalance, netAllocated, positiveMoney, requirePositiveAmount, settlementConflict } from "./ledger";
import { paymentFunding } from "./payment-orders/funding";
import { paymentDebtHeld } from "./payment-orders/rules";

export class SettlementMoneyService {
  constructor(private readonly runner: SettlementContextRunner) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, ({ store }) => store.settlements.movements(enterpriseId, query));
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
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.runner.read(principal, enterpriseId, context => this.detailIn(context, id)); }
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
      if (!party || party.state === "deleted" || party.kind !== (parsed.kind === "receipt" ? "customer" : "carrier")) settlementConflict("款项须关联原合同客户或供应商，实际代付人不改变交易对方");
      if (parsed.business) {
        if (!this.runner.sources.business) settlementConflict("尚未接入原订单或服务归属核对");
        const source = await this.runner.sources.business!(context.store, context.access, enterpriseId, parsed.business);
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
      if (!["pending", "unknown"].includes(previous.state)) settlementConflict("原收付款已确认或拒绝，不能再次登记结果");
      if (parsed.decision === "confirm") {
        if (!parsed.bankReference || Date.parse(previous.occurredAt) > this.runner.clock().getTime()) settlementConflict("确认到账须填写真实银行流水引用及已发生日期");
        const account = await this.account(context, previous.accountId);
        if (account.accountNumber !== previous.accountSnapshot.accountNumber || account.accountName !== previous.accountSnapshot.accountName) settlementConflict("账户身份已变化，请核实原银行记录");
        const duplicate = await context.store.settlements.movementByBankReference(enterpriseId, previous.accountId, previous.kind, parsed.bankReference!);
        if (duplicate && duplicate.id !== id) settlementConflict("该银行流水已经登记，不能重复确认为另一笔款项");
      }
      const value = MoneyMovementSchema.parse({ ...previous, ...this.runner.stamp(context, previous),
        state: parsed.decision === "confirm" ? "confirmed" : parsed.decision === "reject" ? "rejected" : "unknown", bankReference: parsed.bankReference,
        verificationEvidence: parsed.evidence, verifiedBy: context.access.userId, verifiedAt: this.runner.clock().toISOString() });
      await context.store.settlements.saveMovement(value, previous.revision); return { kind: "movement", value, evidence: parsed.evidence };
    });
  }
  private async chargeForAllocation(context: SettlementContext, movement: MoneyMovement, chargeId: string) {
    const charge = await context.store.settlements.charge(context.enterprise.id, chargeId);
    if (!charge || charge.state !== "confirmed" || charge.counterpartyId !== movement.counterpartyId || charge.currency !== movement.currency
      || charge.direction !== (movement.kind === "receipt" ? "receivable" : "payable")) settlementConflict("核销须属于同企业、客户、币种与收付方向");
    if (movement.business && (charge!.business.kind !== movement.business.kind || charge!.business.id !== movement.business.id)) settlementConflict("已指定订单的款项不能核销其他订单费用");
    return charge!;
  }
  allocate(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = AllocateMoney.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:allocate", "money-allocate", parsed, context => this.allocateIn(context, parsed));
  }
  async allocateIn(context: SettlementContext, input: unknown, linked: { paymentOrderId?: string; allocationPlanId?: string } = {}): Promise<Extract<SettlementResult, { kind: "allocation" }>> {
      const parsed = AllocateMoney.parse(input), enterpriseId = context.enterprise.id;
      const original = await this.detailIn(context, parsed.movementId);
      if (original.movement.state !== "confirmed") settlementConflict("凭证待核或unknown时不能核销款项");
      if (new Set(parsed.lines.map(value => value.chargeId)).size !== parsed.lines.length) settlementConflict("同次核销费用行不能重复");
      const total = parsed.lines.reduce((sum, line) => { requirePositiveAmount(line.amount); return sum + moneyCents(line.amount); }, 0n);
      if (total > moneyCents(original.balance.availableAmount)) settlementConflict("核销总额超过该款项当前可分配余额");
      const values: SettlementAllocation[] = [];
      for (const line of parsed.lines) {
        const charge = await this.chargeForAllocation(context, original.movement, line.chargeId), adjustments = await context.store.settlements.adjustments(enterpriseId, charge.id),
          allocations = await context.store.settlements.allocations(enterpriseId, { chargeId: charge.id });
        const outstanding = moneyCents(chargeAmounts(charge, adjustments).gross) - netAllocated(allocations);
        const reserved = charge.direction === "receivable" ? paymentDebtHeld(await context.store.settlements.paymentOrders.debtOrders(enterpriseId, charge.business.id, charge.id),
          enterpriseId, charge.business.id, charge.id, linked.paymentOrderId)
          : (await context.store.settlements.paymentOrders.debtPlans(enterpriseId, charge.id)).filter(plan => plan.id !== linked.allocationPlanId).flatMap(plan => plan.items)
            .filter(item => !["succeeded", "failed"].includes(item.state)).flatMap(item => item.debts).filter(debt => debt.chargeId === charge.id)
            .reduce((sum, debt) => sum + moneyCents(debt.amount), 0n);
        if (moneyCents(line.amount) > outstanding - reserved) settlementConflict("核销超过原费用未清余额或占用其他待付交易金额");
        const value = SettlementAllocationSchema.parse({ ...this.runner.stamp(context), movementId: original.movement.id, chargeId: charge.id,
          amount: line.amount, kind: "allocate", originalId: null, refundId: null, evidence: parsed.evidence });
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
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, ({ store }) => store.settlements.refunds(enterpriseId, query));
  }
  private async refund(context: SettlementContext, id: string) {
    Id.parse(id); const value = await context.store.settlements.refund(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "退款记录不存在或不可见"); return value;
  }
  getRefund(principal: CorePrincipal, enterpriseId: string, id: string) { return this.runner.read(principal, enterpriseId, context => this.refund(context, id)); }
  private async validateRefund(context: SettlementContext, refund: Pick<Refund, "id" | "movementId" | "allocations" | "unallocatedAmount" | "amount">) {
    const detail = await this.detailIn(context, refund.movementId), others = detail.refunds.filter(value => value.id !== refund.id), balance = movementBalance(detail.movement, detail.allocations, others);
    if (detail.movement.state !== "confirmed") settlementConflict("原款项尚未取得真实到账结果");
    if (new Set(refund.allocations.map(value => value.allocationId)).size !== refund.allocations.length) settlementConflict("退款不能重复选择同一核销");
    const total = refund.allocations.reduce((sum, line) => { requirePositiveAmount(line.amount); return sum + moneyCents(line.amount); }, moneyCents(refund.unallocatedAmount));
    const funding = await paymentFunding(context, detail.movement, detail.allocations, others);
    if (total > moneyCents(funding.availableForRefund)) settlementConflict("原款项正在分配或已分配，退款须先核实回退或补足责任企业出资");
    if (total === 0n || total !== moneyCents(refund.amount) || total > moneyCents(balance.refundableAmount)) settlementConflict("退款超过原款项可退余额或选行不平");
    if (moneyCents(refund.unallocatedAmount) > moneyCents(balance.availableAmount)) settlementConflict("未核销预收预付退款超过可分配余额");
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
      await this.validateRefund(context, previous); await this.account(context, previous.accountId);
      if (!this.runner.sources.refund) settlementConflict("尚未接入已确认退款变更依据，草稿不占正式额度");
      const fact = await this.runner.sources.refund!(context.store, context.access, enterpriseId, previous.movementId, previous.changeSourceId);
      if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.movementId !== previous.movementId || fact.sourceId !== previous.changeSourceId || fact.state !== "confirmed") settlementConflict("退款缺少原交易已确认的可退依据");
      const used = (await context.store.settlements.refundsBySource(enterpriseId, previous.changeSourceId)).filter(value => value.id !== id && value.movementId === previous.movementId && (activeRefund(value) || value.state === "succeeded"))
        .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
      if (used + moneyCents(previous.amount) > moneyCents(fact!.maximumRefundAmountForMovement)) settlementConflict("同一变更对该原款项的退款已占用或执行，不能重复申请");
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
      const detail = await this.validateRefund(context, previous), reversals: SettlementAllocation[] = [];
      if (parsed.result === "succeeded") {
        if (!parsed.resultReference || !parsed.resultAt || Date.parse(parsed.resultAt) > this.runner.clock().getTime()
          || Date.parse(parsed.resultAt) < Date.parse(detail.movement.occurredAt)) settlementConflict("成功退款须登记真实银行结果引用和发生时间");
        const duplicate = await context.store.settlements.refundByResult(enterpriseId, previous.accountId, parsed.resultReference!);
        if (duplicate && duplicate.id !== previous.id) settlementConflict("该实际退款结果已用于其他请求");
        for (const selection of previous.allocations) {
          const original = detail.allocations.find(value => value.id === selection.allocationId)!;
          const reverse = SettlementAllocationSchema.parse({ ...this.runner.stamp(context), movementId: previous.movementId, chargeId: original.chargeId,
            kind: "refund", amount: selection.amount, originalId: original.id, refundId: previous.id, evidence: parsed.evidence });
          await context.store.settlements.appendAllocation(reverse); reversals.push(reverse);
        }
      }
      if (parsed.result === "failed" && (!parsed.resultReference || !parsed.resultAt || Date.parse(parsed.resultAt) > this.runner.clock().getTime())) settlementConflict("释放占用须记录已核实的失败引用和时间，超时不能当作失败");
      const value = RefundSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: parsed.result, resultReference: parsed.resultReference,
        resultEvidence: parsed.evidence, resultAt: parsed.resultAt, resultBy: context.access.userId });
      await context.store.settlements.saveRefund(value, previous.revision);
      movementBalance(detail.movement, [...detail.allocations, ...reversals], [...detail.refunds.filter(refund => refund.id !== id), value]);
      return { kind: "refund", value, reversals };
    });
  }
}
