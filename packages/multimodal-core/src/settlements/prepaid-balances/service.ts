/** 双方确认后由当前财务在原Native执行用途结转及后续核销；不发支付、不改原银行收款。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { SettlementAllocationSchema, SettlementId, type SettlementPermission } from "../contracts";
import { allocationRefundHeld, allocationRemaining, chargeAmounts, moneyCents, netAllocated, positiveMoney, requirePositiveAmount } from "../ledger";
import { paymentDebtHeld } from "../payment-orders/rules";
import type { SettlementAccess, SettlementStore } from "../ports";
import { PreparePrepaidCarryover, PreparePrepaidRefund, PrepaidCarryover, PrepaidCommand, PrepaidEvent, PrepaidPlan, PrepaidQuery, PrepaidReceipt,
  PrepaidSelection, PrepaidView, UsePrepaidBalance, type PrepaidAction, type PrepaidAssessment } from "./contracts";
import type { PrepaidContext, PrepaidOptions, PrepaidRepositories, StoredPrepaidReceipt } from "./ports";
import { assertPrepaidActor, assertPrepaidBusiness, assertPrepaidRecord, prepaidDenied, samePrepaidBusiness } from "./authority";
import { assertPrepaidIntegrity, assertPrepaidTransition, prepaidConflict, prepaidProposalFingerprint } from "./integrity";
import { assessPrepaidIn } from "./assessment";
import { assertPrepaidBankEvidence, prepaidFundsIn, prepaidOriginalReceiptDeduction } from "./funds";
import { preparePrepaidRefundIn, prepaidRefundSourceIn } from "./refund";
import { CustomerPrepaidView, customerPrepaidAssessment, customerPrepaidReceipt, customerPrepaidRecord } from "./customer-contracts";
import { CustomerSettlementReceiptSchema } from "../customer-contracts";

class PrepaidBalanceService<Native extends object> {
  constructor(private readonly options: PrepaidOptions<Native>) {}
  private selection(value: PrepaidSelection) { return PrepaidSelection.parse({ enterpriseId: value.enterpriseId,
    customerId: value.customerId, business: value.business, movementId: value.movementId }); }
  private async context(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<PrepaidContext> {
    SettlementId.parse(enterpriseId);
    const base = principal.audience === "operator" ? await this.options.runner.context(store, access, enterpriseId)
      : { store, access, enterprise: await store.find(enterpriseId) };
    if (!base.enterprise) return prepaidDenied();
    const context = { ...base, enterprise: base.enterprise, principal };
    await assertPrepaidActor(context, this.options.runner); return context;
  }
  private async join(context: PrepaidContext) {
    const native = this.options.nativeIn(context);
    if (!native || typeof native !== "object" || "$transaction" in native) return prepaidDenied();
    const joined = await this.options.repositoriesIn(context, native);
    if (joined.native !== native || joined.store !== context.store || joined.tenantId !== context.access.tenantId
      || !joined.prepaid || !joined.refundApplications) return prepaidDenied();
    return joined;
  }
  private run<T>(principal: CorePrincipal, enterpriseId: string, write: boolean, permission: SettlementPermission,
    work: (context: PrepaidContext, joined: PrepaidRepositories<Native>) => Promise<T>, original = false) {
    return this.options.execution.run({ principal, permission: principal.audience === "client" ? "settlements:self" : permission,
      purpose: original ? "original_receipt" : "business", write, startsNewBusiness: false }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), joined = await this.join(context);
      const result = await work(context, joined); await assertPrepaidActor(context, this.options.runner); return result;
    });
  }
  private async record(context: PrepaidContext, joined: PrepaidRepositories<Native>, id: string) {
    const raw = await joined.prepaid.get(context.enterprise.id, SettlementId.parse(id));
    if (!raw || raw.id !== id) return prepaidDenied();
    const value = assertPrepaidIntegrity(raw); await assertPrepaidRecord(context, this.options.runner, value); return value;
  }
  private expected(value: PrepaidCarryover, command: PrepaidCommand) {
    if (value.revision !== command.expectedRevision) throw new MultimodalError("revision_conflict", "原结转方案或确认已变化，请重新读取");
    if (value.revision >= Number.MAX_SAFE_INTEGER - 1) prepaidConflict("原结转修订已达上限");
    if (value.proposalFingerprint !== command.proposalFingerprint) prepaidConflict("本次办理未引用双方确认的准确原方案");
  }
  private fingerprint(context: PrepaidContext, action: PrepaidAction, target: unknown, command: unknown) {
    return requestFingerprint({ actorId: context.access.userId, audience: context.principal.audience,
      enterpriseId: context.enterprise.id, action, target, command });
  }
  private async receipt(context: PrepaidContext, joined: PrepaidRepositories<Native>, stored: StoredPrepaidReceipt) {
    const receipt = PrepaidReceipt.parse({ operationId: stored.operationId, tenantId: stored.tenantId,
      enterpriseId: stored.enterpriseId, prepaid: stored.prepaid });
    if (stored.actorId !== context.access.userId || stored.audience !== context.principal.audience || receipt.tenantId !== context.access.tenantId
      || receipt.enterpriseId !== context.enterprise.id || stored.enterprise.tenantId !== receipt.tenantId
      || stored.enterprise.id !== receipt.enterpriseId) return prepaidDenied();
    const original = assertPrepaidIntegrity(receipt.prepaid.record), current = await this.record(context, joined, original.id);
    if (original.proposalFingerprint !== current.proposalFingerprint || original.revision > current.revision) prepaidConflict("原结转收据与不可变方案不符");
    await assertPrepaidRecord(context, this.options.runner, original);
    const balance = receipt.prepaid.balance;
    if ((original.state === "carried") !== (balance !== null) || balance && (balance.carryoverId !== original.id || balance.movementId !== original.plan.movementId
      || balance.amount !== original.plan.amount || moneyCents(balance.availableAmount) + moneyCents(balance.allocatedAmount) + moneyCents(balance.refundedAmount) !== moneyCents(balance.amount)))
      prepaidConflict("原结转收据的用途余额不平");
    return receipt;
  }
  private async replay(context: PrepaidContext, joined: PrepaidRepositories<Native>, operationId: string, fingerprint: string) {
    const existing = await joined.prepaid.operation(operationId);
    if (existing.status === "absent") return;
    if (existing.status !== "recorded" || existing.receipt.actorId !== context.access.userId || existing.receipt.audience !== context.principal.audience
      || existing.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理，请核原结果");
    return this.receipt(context, joined, existing.receipt);
  }
  private async save(context: PrepaidContext, joined: PrepaidRepositories<Native>, value: PrepaidCarryover,
    previous: PrepaidCarryover | undefined, action: PrepaidAction, fingerprint: string, evidence: string) {
    assertPrepaidTransition(previous, value, action);
    const event = PrepaidEvent.parse({ carryoverId: value.id, revision: value.revision, operationId: value.lastOperationId, action, evidence, record: value });
    await joined.prepaid.save(value, previous?.revision ?? 0, event);
    const balance = value.state === "carried" ? (await prepaidFundsIn(context, joined, value.plan.movementId)).balances.find(item => item.carryoverId === value.id) ?? null : null;
    if (value.state === "carried" && !balance) prepaidConflict("已执行结转缺少同事务用途余额");
    const stored: StoredPrepaidReceipt = { ...PrepaidReceipt.parse({ operationId: value.lastOperationId, tenantId: value.tenantId,
      enterpriseId: value.enterpriseId, prepaid: { kind: "prepaid_carryover", action, evidence, record: value, balance } }),
      enterprise: context.enterprise, actorId: context.access.userId, audience: context.principal.audience as "client" | "operator", fingerprint };
    await joined.prepaid.saveReceipt(stored); return this.receipt(context, joined, stored);
  }
  private changed(context: PrepaidContext, previous: PrepaidCarryover, operationId: string, fields: Partial<PrepaidCarryover>) {
    return PrepaidCarryover.parse({ ...previous, ...fields, revision: previous.revision + 1, lastOperationId: operationId,
      updatedBy: context.access.userId, updatedAt: this.options.runner.clock().toISOString() });
  }
  private plan(assessment: PrepaidAssessment, command: PreparePrepaidCarryover) {
    requirePositiveAmount(command.amount);
    if (assessment.status !== "ready" || assessment.maximumAmount === null || assessment.unallocatedAmount === null || !assessment.finalBasis || !assessment.sourceUpdatedAt)
      prepaidConflict(assessment.reasons.join("；") || "原余款尚不能准备结转");
    if (command.sourceFingerprint !== assessment.sourceFingerprint || moneyCents(command.amount) > moneyCents(assessment.maximumAmount!))
      prepaidConflict("原余款来源或可处置金额已变化，请重新确认");
    const unallocated = moneyCents(command.amount) < moneyCents(assessment.unallocatedAmount!) ? moneyCents(command.amount) : moneyCents(assessment.unallocatedAmount!);
    let remaining = moneyCents(command.amount) - unallocated; const corrections: PrepaidPlan["corrections"] = [];
    for (const line of assessment.corrections) {
      if (remaining === 0n) break;
      const amount = moneyCents(line.amount) < remaining ? moneyCents(line.amount) : remaining;
      corrections.push({ ...line, amount: positiveMoney(amount) }); remaining -= amount;
    }
    if (remaining !== 0n) prepaidConflict("原超付冲销行不能完整支持本次结转");
    return PrepaidPlan.parse({ enterpriseId: command.enterpriseId, customerId: command.customerId, business: command.business,
      movementId: command.movementId, amount: command.amount, unallocatedAmount: positiveMoney(unallocated), corrections,
      sourceFingerprint: assessment.sourceFingerprint, sourceUpdatedAt: assessment.sourceUpdatedAt,
      finalBasis: assessment.finalBasis, evidence: command.evidence });
  }
  assess(principal: CorePrincipal, input: unknown) {
    const selection = PrepaidSelection.parse(input);
    return this.run(principal, selection.enterpriseId, false, "settlements:read", (context, joined) => assessPrepaidIn(context, joined, this.options, selection));
  }
  async prepareIn(context: PrepaidContext, input: unknown) {
    const command = PreparePrepaidCarryover.parse(input), joined = await this.join(context);
    if (command.enterpriseId !== context.enterprise.id) return prepaidDenied();
    await assertPrepaidActor(context, this.options.runner);
    const fingerprint = this.fingerprint(context, "prepare", command.movementId, command), original = await this.replay(context, joined, command.operationId, fingerprint);
    if (original) return original;
    await assertPrepaidActor(context, this.options.runner, true); await assertPrepaidBusiness(context, this.options.runner, command.customerId, command.business, true);
    await this.options.assertWriteIn(context, joined.native, { operationId: command.operationId, action: "prepare" });
    const plan = this.plan(await assessPrepaidIn(context, joined, this.options, this.selection(command)), command), proposalFingerprint = prepaidProposalFingerprint(plan);
    if (await joined.prepaid.forProposal(context.enterprise.id, command.movementId, proposalFingerprint))
      throw new MultimodalError("operation_conflict", "该原余款已有同一方案，请查看原结转记录，不换号重复准备");
    const now = this.options.runner.clock().toISOString(), value = PrepaidCarryover.parse({ id: randomUUID(), tenantId: context.access.tenantId,
      enterpriseId: command.enterpriseId, customerId: command.customerId, revision: 1, state: "proposed", plan, proposalFingerprint,
      customerConfirmation: null, sellerConfirmation: null, correctionIds: [], uses: [], carriedAt: null, originOperationId: command.operationId,
      lastOperationId: command.operationId, createdBy: context.access.userId, createdAt: now, updatedBy: context.access.userId, updatedAt: now });
    return this.save(context, joined, value, undefined, "prepare", fingerprint, command.evidence);
  }
  prepare(principal: CorePrincipal, input: unknown) {
    const command = PreparePrepaidCarryover.parse(input);
    return this.run(principal, command.enterpriseId, true, "settlements:prepare", context => this.prepareIn(context, command));
  }
  async refundDraftIn(context: PrepaidContext, input: unknown) { return preparePrepaidRefundIn(context, await this.join(context), this.options, input); }
  refundDraft(principal: CorePrincipal, input: unknown) {
    const command = PreparePrepaidRefund.parse(input);
    return this.run(principal, command.enterpriseId, true, "settlements:prepare", context => this.refundDraftIn(context, command));
  }
  async refundSourceIn(context: PrepaidContext, movementId: string, sourceId: string) {
    return prepaidRefundSourceIn(context, await this.join(context), this.options, SettlementId.parse(movementId), SettlementId.parse(sourceId));
  }
  private async actIn(context: PrepaidContext, id: string, input: unknown, action: "confirm" | "cancel" | "carry" | "use") {
    const command = action === "use" ? UsePrepaidBalance.parse(input) : PrepaidCommand.parse(input), joined = await this.join(context);
    await assertPrepaidActor(context, this.options.runner);
    const fingerprint = this.fingerprint(context, action, id, command), original = await this.replay(context, joined, command.operationId, fingerprint);
    if (original) return original;
    if ((action === "carry" || action === "use") && context.principal.audience !== "operator") return prepaidDenied();
    await assertPrepaidActor(context, this.options.runner, true, action === "carry" || action === "use" ? "settlements:allocate" : "settlements:prepare");
    const previous = await this.record(context, joined, id); this.expected(previous, command);
    await assertPrepaidBusiness(context, this.options.runner, previous.customerId, previous.plan.business, true);
    await this.options.assertWriteIn(context, joined.native, { operationId: command.operationId, action });
    if (action === "cancel") {
      if (!["proposed", "ready"].includes(previous.state)) prepaidConflict("只有尚未执行的原结转方案可以撤回");
      return this.save(context, joined, this.changed(context, previous, command.operationId, { state: "cancelled" }), previous, action, fingerprint, command.evidence);
    }
    if (action === "confirm") {
      if (!["proposed", "ready"].includes(previous.state)) prepaidConflict("原结转方案已执行或撤回，不能补写确认");
      const side = context.principal.audience === "client" ? "customer" : "seller", key = side === "customer" ? "customerConfirmation" : "sellerConfirmation";
      if (previous[key]) prepaidConflict("本方已确认该原方案，不能覆盖原确认");
      const assessment = await assessPrepaidIn(context, joined, this.options, this.selection(previous.plan));
      if (assessment.status !== "ready" || assessment.sourceFingerprint !== previous.plan.sourceFingerprint) prepaidConflict("原余款依据已变化，须重新准备同一金额方案");
      const confirmation = { side, actorId: context.access.userId, operationId: command.operationId,
        proposalFingerprint: previous.proposalFingerprint, at: this.options.runner.clock().toISOString(), evidence: command.evidence };
      const fields: Partial<PrepaidCarryover> = { [key]: confirmation, state: (side === "customer" ? previous.sellerConfirmation : previous.customerConfirmation) ? "ready" : "proposed" };
      return this.save(context, joined, this.changed(context, previous, command.operationId, fields), previous, action, fingerprint, command.evidence);
    }
    if (action === "carry") {
      if (previous.state !== "ready") prepaidConflict("客户与销售财务须先确认同一原余款方案");
      const assessment = await assessPrepaidIn(context, joined, this.options, this.selection(previous.plan));
      if (assessment.status !== "ready" || assessment.sourceFingerprint !== previous.plan.sourceFingerprint
        || assessment.maximumAmount === null || moneyCents(previous.plan.amount) > moneyCents(assessment.maximumAmount))
        prepaidConflict("执行前原最终义务、退款或资金占用已变化，不能沿旧确认结转");
      const funds = await prepaidFundsIn(context, joined, previous.plan.movementId); assertPrepaidBankEvidence(funds.movement);
      const corrections = [];
      for (const line of previous.plan.corrections) {
        const allocation = funds.allocations.find(value => value.id === line.allocationId && value.kind === "allocate");
        if (!allocation || allocation.chargeId !== line.chargeId || moneyCents(line.amount) > allocationRemaining(allocation, funds.allocations) - allocationRefundHeld(allocation.id, funds.refunds))
          prepaidConflict("原超付核销已有冲销或退款占用");
        corrections.push(SettlementAllocationSchema.parse({ ...this.options.runner.stamp(context), movementId: previous.plan.movementId,
          chargeId: line.chargeId, amount: line.amount, kind: "correction", originalId: line.allocationId, refundId: null,
          evidence: `原预收结转${previous.id}，操作${command.operationId}` }));
      }
      for (const correction of corrections) await context.store.settlements.appendAllocation(correction);
      return this.save(context, joined, this.changed(context, previous, command.operationId, { state: "carried",
        correctionIds: corrections.map(value => value.id), carriedAt: this.options.runner.clock().toISOString() }), previous, action, fingerprint, command.evidence);
    }
    const use = UsePrepaidBalance.parse(command);
    if (previous.state !== "carried") prepaidConflict("双方确认尚未执行结转，不能作为后续订单可用资金");
    if (new Set(use.lines.map(line => line.chargeId)).size !== use.lines.length) prepaidConflict("同次预收核销不能重复选择费用");
    const funds = await prepaidFundsIn(context, joined, previous.plan.movementId); assertPrepaidBankEvidence(funds.movement);
    const balance = funds.balances.find(value => value.carryoverId === id)!;
    const total = use.lines.reduce((sum, line) => { requirePositiveAmount(line.amount); return sum + moneyCents(line.amount); }, 0n);
    if (total > moneyCents(balance.availableAmount) || previous.uses.length + use.lines.length > 2000) prepaidConflict("本次核销超过该客户通用预收余额或原用途明细上限");
    const allocations = [], additions: PrepaidCarryover["uses"] = [], repository = context.store.settlements;
    for (const line of use.lines) {
      if (samePrepaidBusiness(line.business, previous.plan.business)) prepaidConflict("本合同余款结转用于同主体后续订单，不重复核销原最终结算");
      await assertPrepaidBusiness(context, this.options.runner, previous.customerId, line.business, true);
      const charge = await repository.charge(context.enterprise.id, line.chargeId);
      if (!charge || charge.id !== line.chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
        || charge.state !== "confirmed" || charge.direction !== "receivable" || charge.counterpartyId !== previous.customerId
        || charge.currency !== funds.movement.currency || !samePrepaidBusiness(charge.business, line.business)
        || charge.seller.enterpriseId !== context.enterprise.id || charge.buyer.directoryPartyId !== previous.customerId) return prepaidDenied();
      const adjustments = await repository.adjustments(context.enterprise.id, charge.id), current = await repository.allocations(context.enterprise.id, { chargeId: charge.id });
      const outstanding = moneyCents(chargeAmounts(charge, adjustments).gross) - netAllocated(current);
      const reserved = paymentDebtHeld(await repository.paymentOrders.debtOrders(context.enterprise.id, charge.business.id, charge.id), context.enterprise.id, charge.business.id, charge.id);
      if (moneyCents(line.amount) > outstanding - reserved) prepaidConflict("后续订单核销超过原应收或其他待付交易占用");
      const allocation = SettlementAllocationSchema.parse({ ...this.options.runner.stamp(context), movementId: funds.movement.id, chargeId: charge.id,
        amount: line.amount, kind: "allocate", originalId: null, refundId: null, evidence: `原通用预收${previous.id}，操作${use.operationId}` });
      allocations.push(allocation); additions.push({ operationId: use.operationId, allocationId: allocation.id, chargeId: charge.id,
        business: charge.business, amount: line.amount, at: allocation.createdAt });
    }
    for (const allocation of allocations) await repository.appendAllocation(allocation);
    return this.save(context, joined, this.changed(context, previous, use.operationId, { uses: [...previous.uses, ...additions] }), previous, action, fingerprint, use.evidence);
  }
  confirmIn(context: PrepaidContext, id: string, input: unknown) { return this.actIn(context, id, input, "confirm"); }
  cancelIn(context: PrepaidContext, id: string, input: unknown) { return this.actIn(context, id, input, "cancel"); }
  carryIn(context: PrepaidContext, id: string, input: unknown) { return this.actIn(context, id, input, "carry"); }
  useIn(context: PrepaidContext, id: string, input: unknown) { return this.actIn(context, id, input, "use"); }
  private action(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, action: "confirm" | "cancel" | "carry" | "use") {
    SettlementId.parse(id); const command = action === "use" ? UsePrepaidBalance.parse(input) : PrepaidCommand.parse(input);
    return this.run(principal, enterpriseId, true, action === "carry" || action === "use" ? "settlements:allocate" : "settlements:prepare",
      context => this.actIn(context, id, command, action));
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.action(principal, enterpriseId, id, input, "confirm"); }
  cancel(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.action(principal, enterpriseId, id, input, "cancel"); }
  carry(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.action(principal, enterpriseId, id, input, "carry"); }
  use(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.action(principal, enterpriseId, id, input, "use"); }
  async getIn(context: PrepaidContext, id: string) {
    await assertPrepaidActor(context, this.options.runner); const joined = await this.join(context), record = await this.record(context, joined, id);
    const balance = record.state === "carried" ? (await prepaidFundsIn(context, joined, record.plan.movementId)).balances.find(value => value.carryoverId === id)! : null;
    const assessment = ["proposed", "ready"].includes(record.state) ? await assessPrepaidIn(context, joined, this.options, this.selection(record.plan)) : null;
    await assertPrepaidActor(context, this.options.runner); await assertPrepaidRecord(context, this.options.runner, record);
    return PrepaidView.parse({ record, balance, sourceChanged: assessment ? assessment.sourceFingerprint !== record.plan.sourceFingerprint : null });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.run(principal, enterpriseId, false, "settlements:read", context => this.getIn(context, id)); }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PrepaidQuery.parse(input);
    return this.run(principal, enterpriseId, false, "settlements:read", async (context, joined) => {
      await assertPrepaidBusiness(context, this.options.runner, query.customerId, query.business);
      const records = await joined.prepaid.businessRecords(enterpriseId, query.customerId, query.business), visible: PrepaidCarryover[] = [];
      const ids = new Set<string>();
      for (const raw of records) {
        if (ids.has(raw.id)) prepaidConflict("原结转列表出现重复记录"); ids.add(raw.id);
        const record = assertPrepaidIntegrity(raw);
        if (record.customerId !== query.customerId || !samePrepaidBusiness(record.plan.business, query.business)) return prepaidDenied();
        try { await assertPrepaidRecord(context, this.options.runner, record); } catch (error) {
          if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error;
        }
        if (!query.state || record.state === query.state) visible.push(record);
      }
      // 必须读完当前业务范围并逐关联复权，再计数分页；不能用先LIMIT的部分记录冒充总数。
      visible.sort((a, b) => a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : a.id > b.id ? -1 : a.id < b.id ? 1 : 0);
      await assertPrepaidBusiness(context, this.options.runner, query.customerId, query.business);
      return { rows: visible.slice(query.offset, query.offset + query.limit), total: visible.length };
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.run(principal, enterpriseId, false, "settlements:read", async (context, joined) => {
      const current = await this.record(context, joined, id), history = await joined.prepaid.history(enterpriseId, id);
      if (history.length !== current.revision) prepaidConflict("原结转历史不完整");
      let previous: PrepaidCarryover | undefined;
      for (const event of history) {
        if (event.carryoverId !== id || event.revision !== (previous?.revision ?? 0) + 1 || event.operationId !== event.record.lastOperationId)
          prepaidConflict("原结转历史修订不连续");
        assertPrepaidTransition(previous, event.record, event.action); await assertPrepaidRecord(context, this.options.runner, event.record); previous = event.record;
      }
      if (requestFingerprint(previous) !== requestFingerprint(current)) prepaidConflict("原结转最新历史与当前记录不一致"); return history;
    });
  }
  operation(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    SettlementId.parse(operationId);
    return this.run(principal, enterpriseId, false, "settlements:read", async (context, joined) => {
      const result = await joined.prepaid.operation(operationId);
      if (result.status === "absent") return { status: "unavailable" as const };
      if (result.status !== "recorded") throw new MultimodalError("operation_conflict", "该原操作属于其他业务");
      return { status: "recorded" as const, receipt: await this.receipt(context, joined, result.receipt) };
    }, true);
  }
  /** 中心统一原收据入口复用已获权同事务，不再开启读取事务或重算历史余额。 */
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, stored: StoredPrepaidReceipt) {
    const context = await this.context(principal, store, access, stored.enterpriseId), joined = await this.join(context);
    return this.receipt(context, joined, stored);
  }
  /** 原money核销/退款及受益分配在写入前消费；返回原银行余额之外的用途占用，不修改银行事实。 */
  async fundsIn(context: PrepaidContext, movementId: string) {
    await assertPrepaidActor(context, this.options.runner); const joined = await this.join(context), funds = await prepaidFundsIn(context, joined, movementId);
    if (!funds.movement.business) return prepaidDenied();
    await assertPrepaidBusiness(context, this.options.runner, funds.movement.counterpartyId, funds.movement.business);
    for (const record of funds.records) await assertPrepaidRecord(context, this.options.runner, record);
    await assertPrepaidActor(context, this.options.runner);
    return { movementId, purposeHeldAmount: positiveMoney(funds.held), availableUnallocatedAmount: funds.freeAmount,
      availableForRefund: funds.freeRefundable, originalReceiptDeduction: prepaidOriginalReceiptDeduction(funds.records, funds.balances),
      sourceFingerprint: requestFingerprint({ records: funds.records, balances: funds.balances, bank: funds.bankBalance, funding: funds.funding }) };
  }
  private async consumer(context: PrepaidContext, joined: PrepaidRepositories<Native>, purpose: "funding" | "payment" | "closeout",
    movementId: string, customerId: string, business: PrepaidSelection["business"] | null) {
    if (context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId
      || context.enterprise.tenantId !== context.access.tenantId) return prepaidDenied();
    await this.options.assertConsumerIn(context, joined.native, { purpose, enterpriseId: context.enterprise.id, customerId, business, movementId });
  }
  /** 原核销/退款/受益分配共用的额度上界；原退款核结果时仅排除该原在途退款自身的占用。 */
  async fundingIn(context: PrepaidContext, movementId: string, excludingRefundId?: string) {
    const joined = await this.join(context), movement = await context.store.settlements.movement(context.enterprise.id, SettlementId.parse(movementId));
    if (!movement || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id) return prepaidDenied();
    if (movement.kind !== "receipt") return null;
    await this.consumer(context, joined, "funding", movementId, movement.counterpartyId, movement.business);
    const funds = await prepaidFundsIn(context, joined, movementId, excludingRefundId);
    await this.consumer(context, joined, "funding", movementId, movement.counterpartyId, movement.business);
    return { movementId, purposeHeldAmount: positiveMoney(funds.held), availableUnallocatedAmount: funds.freeAmount,
      availableForRefund: funds.freeRefundable, sourceFingerprint: requestFingerprint({ records: funds.records,
        balances: funds.balances, bank: funds.bankBalance, funding: funds.funding }) };
  }
  /** 原订单支付门槛只取本合同用途；结转不是现金退款，后续订单的退款不能再次减少原合同实收。 */
  async paymentPurposeIn(context: PrepaidContext, movementId: string, business: PrepaidSelection["business"]) {
    const joined = await this.join(context), funds = await prepaidFundsIn(context, joined, SettlementId.parse(movementId));
    await this.consumer(context, joined, "payment", movementId, funds.movement.counterpartyId, business);
    const sourceBound = samePrepaidBusiness(funds.movement.business, business), useIds = new Set(funds.records.flatMap(record => record.uses).map(use => use.allocationId));
    const selectedIds = new Set(funds.records.flatMap(record => record.uses).filter(use => samePrepaidBusiness(use.business, business)).map(use => use.allocationId));
    for (const record of funds.records) for (const use of record.uses.filter(value => selectedIds.has(value.allocationId))) {
      const charge = await context.store.settlements.charge(context.enterprise.id, use.chargeId);
      if (!charge || charge.id !== use.chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
        || charge.counterpartyId !== funds.movement.counterpartyId || charge.direction !== "receivable" || !samePrepaidBusiness(charge.business, business)) return prepaidDenied();
    }
    const selected = funds.allocations.filter(value => selectedIds.has(value.id) || value.originalId !== null && selectedIds.has(value.originalId));
    const relevantRefunds = funds.refunds.filter(refund => sourceBound ? moneyCents(refund.unallocatedAmount) > 0n
      || refund.allocations.some(line => !useIds.has(line.allocationId)) : refund.allocations.some(line => selectedIds.has(line.allocationId)));
    const refundPending = relevantRefunds.some(value => value.state === "reserved" || value.state === "unknown");
    const mode = sourceBound ? "original_contract" : selectedIds.size ? "prepaid_use" : "none";
    const evidenceKnown = funds.movement.state === "confirmed" && Boolean(funds.movement.bankReference && funds.movement.verificationEvidence && funds.movement.verifiedAt && funds.movement.verifiedBy);
    const amount = mode === "original_contract" ? moneyCents(funds.bankBalance.confirmedAmount) - moneyCents(funds.bankBalance.refundedAmount)
      - moneyCents(prepaidOriginalReceiptDeduction(funds.records, funds.balances)) : netAllocated(selected);
    if (amount < 0n) prepaidConflict("原合同预收用途与实际退款归属不平");
    await this.consumer(context, joined, "payment", movementId, funds.movement.counterpartyId, business);
    return { movementId, business, mode, status: evidenceKnown && !refundPending && mode !== "none" ? "known" as const : "unknown" as const,
      confirmedNetReceived: evidenceKnown && !refundPending && mode !== "none" ? positiveMoney(amount) : null,
      refundPending, sourceFingerprint: requestFingerprint({ business, movement: funds.movement, records: funds.records,
        balances: funds.balances, selected, relevantRefunds }) };
  }
  /** 原结单保留真实银行余额展示，只把已明确归入通用预收的部分从本合同未处置余额门槛中扣除。 */
  async closeoutMovementIn(context: PrepaidContext, movementId: string, business: PrepaidSelection["business"]) {
    const joined = await this.join(context), movement = await context.store.settlements.movement(context.enterprise.id, SettlementId.parse(movementId));
    if (!movement || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id) return prepaidDenied();
    if (movement.kind !== "receipt") return null;
    await this.consumer(context, joined, "closeout", movementId, movement.counterpartyId, business);
    const funds = await prepaidFundsIn(context, joined, movementId), original = samePrepaidBusiness(movement.business, business);
    const dispositions = funds.records.flatMap(record => {
      const uses = record.uses.filter(use => samePrepaidBusiness(use.business, business));
      if (!original && !uses.length) return [];
      return [{ id: record.id, plan: record.plan, customerConfirmation: record.customerConfirmation,
        sellerConfirmation: record.sellerConfirmation, carriedAt: record.carriedAt, correctionIds: record.correctionIds, uses }];
    });
    if (!original && !dispositions.length) return null;
    await this.consumer(context, joined, "closeout", movementId, movement.counterpartyId, business);
    return { movementId, business, bankAvailableAmount: funds.bankBalance.availableAmount,
      undisposedAmount: original ? funds.freeAmount : "0.00", purposeHeldAmount: positiveMoney(funds.held),
      sourceFingerprint: requestFingerprint({ business, movement: funds.movement, records: funds.records, balances: funds.balances, bank: funds.bankBalance, funding: funds.funding }),
      ...(dispositions.length ? { contractDispositionFingerprint: requestFingerprint({ business, movementId, dispositions }),
        carryoverAllocationIds: (original ? funds.records : dispositions).flatMap(record => record.uses.map(use => use.allocationId)) } : {}) };
  }
  private client(principal: CorePrincipal, enterpriseId: string, customerId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(customerId); if (principal.audience !== "client") return prepaidDenied();
  }
  async customerAssess(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    this.client(principal, enterpriseId, customerId); const selection = PrepaidSelection.parse(input);
    if (selection.enterpriseId !== enterpriseId || selection.customerId !== customerId) return prepaidDenied();
    return customerPrepaidAssessment(await this.assess(principal, selection));
  }
  async customerGet(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) {
    this.client(principal, enterpriseId, customerId); const value = await this.get(principal, enterpriseId, id);
    if (value.record.customerId !== customerId) return prepaidDenied();
    return CustomerPrepaidView.parse({ ...value, record: customerPrepaidRecord(value.record) });
  }
  async customerPage(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    this.client(principal, enterpriseId, customerId); const query = PrepaidQuery.parse(input);
    if (query.customerId !== customerId) return prepaidDenied();
    const page = await this.page(principal, enterpriseId, query); return { ...page, rows: page.rows.map(customerPrepaidRecord) };
  }
  async customerPrepare(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    this.client(principal, enterpriseId, customerId); const command = PreparePrepaidCarryover.parse(input);
    if (command.enterpriseId !== enterpriseId || command.customerId !== customerId) return prepaidDenied();
    return customerPrepaidReceipt(await this.prepare(principal, command));
  }
  async customerConfirm(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    this.client(principal, enterpriseId, customerId);
    return this.run(principal, enterpriseId, true, "settlements:prepare", async (context, joined) => {
      if ((await this.record(context, joined, id)).customerId !== customerId) return prepaidDenied();
      return customerPrepaidReceipt(await this.confirmIn(context, id, input));
    });
  }
  async customerCancel(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    this.client(principal, enterpriseId, customerId);
    return this.run(principal, enterpriseId, true, "settlements:prepare", async (context, joined) => {
      if ((await this.record(context, joined, id)).customerId !== customerId) return prepaidDenied();
      return customerPrepaidReceipt(await this.cancelIn(context, id, input));
    });
  }
  async customerHistory(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) {
    this.client(principal, enterpriseId, customerId); const events = await this.history(principal, enterpriseId, id);
    if (events.some(event => event.record.customerId !== customerId)) return prepaidDenied();
    return events.map(event => ({ revision: event.revision, action: event.action, evidence: event.evidence,
      at: event.record.updatedAt, record: customerPrepaidRecord(event.record) }));
  }
  async customerOperation(principal: CorePrincipal, enterpriseId: string, customerId: string, operationId: string) {
    this.client(principal, enterpriseId, customerId); const result = await this.operation(principal, enterpriseId, operationId);
    if (result.status !== "recorded") return result;
    if (result.receipt.prepaid.record.customerId !== customerId) return prepaidDenied();
    return { status: "recorded" as const, receipt: customerPrepaidReceipt(result.receipt) };
  }
  async customerRefundDraft(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    this.client(principal, enterpriseId, customerId); const command = PreparePrepaidRefund.parse(input);
    if (command.enterpriseId !== enterpriseId || command.customerId !== customerId) return prepaidDenied();
    const receipt = await this.refundDraft(principal, command), result = receipt.settlement;
    if (result.kind !== "refund") return prepaidDenied();
    return CustomerSettlementReceiptSchema.parse({ enterpriseId, customerId, operationId: receipt.operationId, kind: "refund",
      recordId: result.value.id, business: command.business, movementId: result.value.movementId, revision: result.value.revision,
      sourceUpdatedAt: result.value.updatedAt, state: result.value.state, customerConfirmed: false });
  }
}

export function createPrepaidBalanceService<Native extends object>(options: PrepaidOptions<Native>) { return new PrepaidBalanceService(options); }
export type { PrepaidBalanceService };
export type PrepaidBalanceServicePort = ReturnType<typeof createPrepaidBalanceService>;
