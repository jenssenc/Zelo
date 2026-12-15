/** 货主财务沿原client身份事务及MM02当前成员，逐业务复权；仅提交凭证、退款草稿和本方对账确认。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import type { CustomerMember, Party } from "../directory-contracts";
import { BusinessReference, SettlementExportSchema, type SettlementResult, type Statement } from "./contracts";
import { CreateCustomerRefundDraft, CustomerBankAccountSchema, CustomerBusinessFinanceSchema, CustomerChargeSchema, CustomerMovementSchema,
  CustomerRefundSchema, CustomerSettlementReceiptSchema, CustomerStatementDecision, CustomerStatementSchema, SubmitCustomerTransfer,
  type CustomerMovement, type CustomerStatement } from "./customer-contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import type { SettlementAccess, SettlementExecution, SettlementStore, SettlementStoredReceipt } from "./ports";
import { allocationRefundHeld, allocationRemaining, chargeBalance, moneyCents, positiveMoney, settlementConflict } from "./ledger";
import { decodeSettlementResult, SettlementReceiptSchema } from "./receipts";
import type { SettlementMoneyService } from "./money";
import type { SettlementStatementService } from "./statements";
import { customerFinanceSource } from "./customer-source";
import { ConfirmCustomerPayment, CustomerPaymentItemSchema, CustomerPaymentOrderSchema, PrepareCustomerPayment } from "./customer-contracts";
import type { PaymentOrder } from "./payment-orders/contracts";
import type { SettlementPaymentOrderService } from "./payment-orders/service";
import { paymentConfirmationFingerprint } from "./payment-orders/rules";
type CustomerContext = SettlementContext & { customer: Party; member: CustomerMember };
const inaccessible = (): never => { throw new MultimodalError("not_found", "当前客户财务记录不存在或不可见"); };
export class SettlementCustomerService {
  constructor(private readonly execution: SettlementExecution, private readonly runner: SettlementContextRunner,
    private readonly money: SettlementMoneyService, private readonly statements: SettlementStatementService, private readonly payments: SettlementPaymentOrderService) {}
  private async context(store: SettlementStore, access: SettlementAccess, enterpriseId: string, customerId: string, write = false): Promise<CustomerContext> {
    Id.parse(enterpriseId); Id.parse(customerId);
    if (!access.settlementPermissions?.includes("settlements:self")) throw new MultimodalError("denied", "缺少当前客户财务权限");
    const enterprise = await store.find(enterpriseId), customer = await store.directory.party(enterpriseId, customerId);
    if (!enterprise || enterprise.tenantId !== access.tenantId || !customer || customer.kind !== "customer" || customer.state === "deleted") inaccessible();
    const member = (await store.directory.customerMembers(enterpriseId, customerId)).find(value => value.userId === access.userId && value.active);
    if (!member || write && !["administrator", "finance"].includes(member.role)) throw new MultimodalError("denied", "当前客户成员或财务办理岗位未授权");
    if (write && !["active", "suspended"].includes(enterprise!.state)) settlementConflict("企业尚未开通账务办理");
    return { store, access, enterprise: enterprise!, customer: customer!, member };
  }
  private async business(context: CustomerContext, business: BusinessReference, optional = false) {
    BusinessReference.parse(business);
    if (!this.runner.sources.customerBusiness) settlementConflict("原客户订单与服务数据范围尚未接入");
    const fact = await this.runner.sources.customerBusiness!(context.store, context.access, context.enterprise.id, context.customer.id, business);
    const visible = Boolean(fact && fact.tenantId === context.access.tenantId && fact.enterpriseId === context.enterprise.id && fact.customerId === context.customer.id
      && fact.userId === context.access.userId && fact.business.kind === business.kind && fact.business.id === business.id);
    if (!visible && !optional) inaccessible(); return visible;
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, customerId: string, work: (context: CustomerContext) => Promise<Result>) {
    if (principal.audience !== "client") throw new MultimodalError("denied", "须由原货主客户身份访问");
    return this.execution.run({ principal, permission: "settlements:self", purpose: "business" }, async (store, access) =>
      work(await this.context(store, access, enterpriseId, customerId)));
  }
  private async movement(context: CustomerContext, id: string, optional = false): Promise<CustomerMovement | undefined> {
    const value = await context.store.settlements.movement(context.enterprise.id, id);
    if (!value || value.counterpartyId !== context.customer.id || value.kind !== "receipt") { if (optional) return; inaccessible(); }
    if (value!.business && !await this.business(context, value!.business, optional)) return;
    const detail = await this.money.detailIn(context, id);
    if (!value!.business && !detail.allocations.length) { if (optional) return; inaccessible(); }
    for (const allocation of detail.allocations) {
      const charge = await context.store.settlements.charge(context.enterprise.id, allocation.chargeId);
      if (!charge || charge.counterpartyId !== context.customer.id || charge.direction !== "receivable" || !await this.business(context, charge.business, optional)) {
        if (optional) return; inaccessible();
      }
    }
    const refundable = (amount: bigint) => positiveMoney(amount < moneyCents(detail.funding.availableForRefund) ? amount : moneyCents(detail.funding.availableForRefund));
    return CustomerMovementSchema.parse({ id: value!.id, revision: value!.revision, business: value!.business, amount: value!.amount, state: value!.state,
      sourceUpdatedAt: value!.updatedAt, balanceSource: customerFinanceSource({ movement: [value!], allocations: detail.allocations, refunds: detail.refunds }),
      funding: { movementId: value!.id, availableForRefund: detail.funding.availableForRefund, fingerprint: detail.funding.fingerprint, sourceUpdatedAt: detail.funding.sourceUpdatedAt },
      refundableUnallocatedAmount: value!.state === "confirmed" ? refundable(moneyCents(detail.balance.availableAmount)) : null,
      account: { ...value!.accountSnapshot, sourceUpdatedAt: null, currency: value!.currency }, actualPayer: value!.actualPayer, actualPayee: value!.actualPayee, occurredAt: value!.occurredAt,
      availableAmount: value!.state === "confirmed" ? detail.balance.availableAmount : null, refundedAmount: detail.balance.refundedAmount, reservedRefundAmount: detail.balance.reservedRefundAmount,
      allocations: detail.allocations.map(line => ({ id: line.id, revision: line.revision, sourceUpdatedAt: line.updatedAt, chargeId: line.chargeId, originalId: line.originalId, kind: line.kind, amount: line.amount,
        availableRefundAmount: line.kind === "allocate" && value!.state === "confirmed"
          ? refundable(allocationRemaining(line, detail.allocations) - allocationRefundHeld(line.id, detail.refunds)) : null })) });
  }
  private async statement(context: CustomerContext, id: string, optional = false): Promise<CustomerStatement | undefined> {
    const value = await context.store.settlements.statement(context.enterprise.id, id);
    if (!value || value.counterpartyId !== context.customer.id || value.direction !== "receivable" || value.state === "draft") { if (optional) return; inaccessible(); }
    const lines: CustomerStatement["lines"] = [];
    for (const line of value!.lines) {
      const charge = await context.store.settlements.charge(context.enterprise.id, line.chargeId);
      if (!charge || charge.counterpartyId !== context.customer.id || charge.direction !== "receivable" || charge.state !== "confirmed" || !await this.business(context, charge.business, optional)) {
        if (optional) return; inaccessible();
      }
      // 旧账单行只保存费用ID及归集金额，不能拿费用当前版本填成当时的依据。
      lines.push({ chargeId: charge!.id, chargeRevision: null, chargeSourceUpdatedAt: null, chargeName: charge!.chargeName, business: charge!.business, amount: line.amount });
    }
    const confirmation = (value: Statement["ownerConfirmation"]) => value ? { name: value.name, at: value.at } : null;
    return CustomerStatementSchema.parse({ id: value!.id, revision: value!.revision, enterpriseId: context.enterprise.id, customerId: context.customer.id,
      sourceUpdatedAt: value!.updatedAt,
      sellerName: value!.seller.legalName, buyerName: value!.buyer.legalName, currency: value!.currency, amount: value!.amount, state: value!.state,
      replacesId: value!.replacesId, ownerConfirmation: confirmation(value!.ownerConfirmation), customerConfirmation: confirmation(value!.counterpartyConfirmation), lines });
  }
  businessFinance(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const business = BusinessReference.parse(input);
    return this.read(principal, enterpriseId, customerId, async context => {
      await this.business(context, business);
      const repository = context.store.settlements, charges = [], statements = new Map<string, CustomerStatement>();
      for (const charge of await repository.businessCharges(enterpriseId, business)) {
        if (charge.counterpartyId !== customerId || charge.direction !== "receivable" || charge.state !== "confirmed") continue;
        const allocations = await repository.allocations(enterpriseId, { chargeId: charge.id });
        const adjustments = await repository.adjustments(enterpriseId, charge.id);
        const balance = chargeBalance(charge, adjustments, await repository.revenues(enterpriseId, charge.id), allocations);
        charges.push(CustomerChargeSchema.parse({ id: charge.id, revision: charge.revision, sourceUpdatedAt: charge.updatedAt, business, project: charge.project ?? null, name: charge.chargeName, unit: charge.billing.status === "ready" ? charge.billing.unit : null,
          quantity: charge.billing.status === "ready" ? charge.billing.quantity : null, amounts: balance.amounts, settledGross: balance.settledGross,
          outstandingGross: balance.outstandingGross, balanceSource: customerFinanceSource({ charge: [charge], adjustments, allocations }), dueAt: charge.dueAt }));
        for (const candidate of await repository.statementsForCharge(enterpriseId, charge.id)) if (!statements.has(candidate.id)) {
          const view = await this.statement(context, candidate.id, true); if (view) statements.set(candidate.id, view);
        }
      }
      const movements = [], refunds = [];
      for (const candidate of await repository.businessMovements(enterpriseId, business)) {
        const view = await this.movement(context, candidate.id, true); if (!view) continue;
        movements.push(view);
        for (const refund of await repository.movementRefunds(enterpriseId, view.id)) refunds.push(CustomerRefundSchema.strip().parse({ ...refund, sourceUpdatedAt: refund.updatedAt }));
      }
      const accounts = (await context.store.directory.accounts(enterpriseId, null)).filter(value => value.state === "verified" && value.currency === "CNY")
        .map(value => CustomerBankAccountSchema.strip().parse({ ...value, sourceUpdatedAt: value.updatedAt }));
      const paymentItems = (await repository.paymentOrders.customerItems(enterpriseId, customerId, business))
        .map(({ order, itemId }) => this.paymentItem(context, order, itemId));
      return CustomerBusinessFinanceSchema.parse({ enterpriseId, customerId, business, charges, accounts, movements, refunds, statements: [...statements.values()], paymentItems });
    });
  }
  getStatement(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) {
    Id.parse(id); return this.read(principal, enterpriseId, customerId, async context => (await this.statement(context, id))!);
  }
  exportStatement(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) {
    Id.parse(id); return this.read(principal, enterpriseId, customerId, async context => {
      const statement = (await this.statement(context, id))!, lines = [];
      for (const line of statement.lines) {
        const charge = (await context.store.settlements.charge(enterpriseId, line.chargeId))!, repository = context.store.settlements;
        const adjustments = await repository.adjustments(enterpriseId, charge.id), allocations = await repository.allocations(enterpriseId, { chargeId: charge.id });
        const balance = chargeBalance(charge, adjustments, await repository.revenues(enterpriseId, charge.id), allocations);
        lines.push({ ...line, chargeSettledGross: balance.settledGross, chargeOutstandingGross: balance.outstandingGross,
          balanceSource: customerFinanceSource({ charge: [charge], adjustments, allocations }), amountsScope: "原费用完整余额；账单行归集金额另列" });
      }
      return SettlementExportSchema.parse({ fileName: `customer-statement-${id}.json`, mediaType: "application/json",
        content: JSON.stringify({ documentType: "客户费用对账单", generatedAt: this.runner.clock().toISOString(), generatedBy: context.enterprise.legalName,
          statement: { ...statement, lines }, disputeAction: "原客户账单异议入口" }, null, 2) });
    });
  }
  getMovement(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) {
    Id.parse(id); return this.read(principal, enterpriseId, customerId, async context => (await this.movement(context, id))!);
  }
  private paymentItem(context: CustomerContext, order: PaymentOrder, id: string) {
    const item = order.items.find(item => item.id === id && item.enterpriseId === context.enterprise.id && item.customerId === context.customer.id);
    if (!item || order.tenantId !== context.access.tenantId) inaccessible();
    return CustomerPaymentItemSchema.parse({ id, orderId: order.id, ownerEnterpriseId: order.enterpriseId,
      ownerCustomerId: order.enterpriseId === context.enterprise.id ? context.customer.id : null,
      enterpriseId: item!.enterpriseId, customerId: item!.customerId, revision: order.revision, sourceUpdatedAt: order.updatedAt,
      business: item!.contract.business, sellerName: item!.contract.sellerName, buyerName: item!.contract.buyerName, amount: item!.amount, currency: order.currency,
      state: item!.state, paymentConfirmedAt: item!.paymentConfirmedAt, settlementRecordedAt: item!.settlementRecordedAt,
      receiptMovementId: item!.receiptMovementId, debtApplied: item!.debtApplied, debts: item!.debts,
      account: { ...item!.merchant.account, currency: order.currency, sourceUpdatedAt: null } });
  }
  private async authorizePayment(context: CustomerContext, order: PaymentOrder, write = false) {
    if (order.enterpriseId !== context.enterprise.id || order.tenantId !== context.access.tenantId
      || !order.items.some(item => item.enterpriseId === context.enterprise.id && item.customerId === context.customer.id)) inaccessible();
    for (const item of order.items) {
      const itemContext = await this.context(context.store, context.access, item.enterpriseId, item.customerId, write);
      await this.business(itemContext, item.contract.business);
    }
  }
  private async payment(context: CustomerContext, id: string) {
    const order = await this.payments.find(context, id); await this.authorizePayment(context, order);
    const items = [];
    for (const item of order.items) items.push(this.paymentItem(await this.context(context.store, context.access, item.enterpriseId, item.customerId), order, item.id));
    return CustomerPaymentOrderSchema.parse({ enterpriseId: context.enterprise.id, customerId: context.customer.id, id: order.id,
      revision: order.revision, sourceUpdatedAt: order.updatedAt, projectId: order.projectId, transactionMode: order.transactionMode,
      actualPayer: order.actualPayer, amount: order.amount, currency: order.currency, state: order.state, expiresAt: order.expiresAt,
      channelStatus: order.channelStatus, unavailableReason: order.unavailableReason, confirmationFingerprint: paymentConfirmationFingerprint(order), items });
  }
  getPayment(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) {
    Id.parse(id); return this.read(principal, enterpriseId, customerId, context => this.payment(context, id));
  }
  preparePayment(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const parsed = PrepareCustomerPayment.parse(input);
    return this.change(principal, enterpriseId, customerId, "customer-payment-prepare", parsed, async context => {
      if (!parsed.items.some(item => item.enterpriseId === enterpriseId && item.customerId === customerId)) inaccessible();
      for (const item of parsed.items) {
        const itemContext = await this.context(context.store, context.access, item.enterpriseId, item.customerId, true);
        await this.business(itemContext, item.business);
      }
      return this.payments.prepareIn(context, parsed);
    });
  }
  confirmPayment(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ConfirmCustomerPayment.parse(input);
    return this.change(principal, enterpriseId, customerId, `customer-payment-confirm:${id}`, parsed, async context => {
      const order = await this.payments.find(context, id); await this.authorizePayment(context, order, true);
      const fingerprint = paymentConfirmationFingerprint(order);
      if (parsed.confirmationFingerprint !== fingerprint) settlementConflict("付款明细与已查看版本不符，请重新核对逐合同收款人及金额");
      const reference = `customer:${parsed.operationId}`;
      return this.payments.confirmIn(context, id, { operationId: parsed.operationId, expectedRevision: parsed.expectedRevision,
        confirmationReference: reference, externalConfirmation: null, evidence: parsed.evidence }, { tenantId: context.access.tenantId,
        orderId: id, payerKey: order.payerKey, fingerprint, confirmedBy: context.access.userId, confirmedAt: this.runner.clock().toISOString(), reference });
    });
  }
  private async projectReceipt(context: CustomerContext, receipt: SettlementStoredReceipt) {
    if (receipt.actorId !== context.access.userId) inaccessible();
    const result = decodeSettlementResult(receipt.settlement, context.access.tenantId, context.enterprise.id);
    if (!result || !["statement", "movement", "refund", "payment_order"].includes(result.kind)) inaccessible();
    if (result!.kind === "statement") await this.statement(context, result!.value.id);
    else if (result!.kind === "movement") await this.movement(context, result!.value.id);
    else if (result!.kind === "refund") await this.movement(context, result!.value.movementId);
    else if (result!.kind === "payment_order") { await this.payment(context, result!.value.id); await this.authorizePayment(context, result!.value); }
    else inaccessible();
    const record = (result as Extract<SettlementResult, { kind: "statement" | "movement" | "refund" | "payment_order" }>).value;
    return CustomerSettlementReceiptSchema.parse({ operationId: receipt.operationId, enterpriseId: context.enterprise.id, customerId: context.customer.id,
      kind: result!.kind, recordId: record.id, business: result!.kind === "movement" ? result!.value.business
        : result!.kind === "payment_order" ? result!.value.items.find(item => item.enterpriseId === context.enterprise.id && item.customerId === context.customer.id)!.contract.business : null,
      movementId: result!.kind === "refund" ? result!.value.movementId : result!.kind === "movement" ? result!.value.id : null,
      revision: record.revision, sourceUpdatedAt: record.updatedAt, state: record.state });
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, customerId: string, action: string, input: Input,
    work: (context: CustomerContext) => Promise<SettlementResult>) {
    if (principal.audience !== "client") throw new MultimodalError("denied", "须由原货主客户身份办理");
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, customerId, "settlements:self", action, input])).digest("hex");
    return this.execution.run({ principal, permission: "settlements:self", purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, customerId, true), previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || !previous.settlement) throw new MultimodalError("operation_conflict", "操作号已用于其他请求");
        return this.projectReceipt(context, previous);
      }
      const receipt = { ...SettlementReceiptSchema.parse({ operationId: input.operationId, enterprise: context.enterprise, settlement: await work(context) }), actorId: access.userId, fingerprint };
      await store.saveReceipt(receipt); return this.projectReceipt(context, receipt);
    });
  }
  submitTransfer(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const parsed = SubmitCustomerTransfer.parse(input);
    return this.change(principal, enterpriseId, customerId, "customer-transfer", parsed, async context => {
      await this.business(context, parsed.business);
      const account = await context.store.directory.account(enterpriseId, parsed.accountId);
      if (!account || account.partyId !== null || account.state !== "verified" || account.currency !== "CNY") settlementConflict("当前收款账户尚未核实");
      return this.money.saveIn(context, { ...parsed, expectedRevision: 0, counterpartyId: customerId, kind: "receipt", currency: "CNY", actualPayee: account!.accountName });
    });
  }
  createRefundDraft(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const parsed = CreateCustomerRefundDraft.parse(input);
    return this.change(principal, enterpriseId, customerId, "customer-refund-draft", parsed, async context => {
      const movement = (await this.movement(context, parsed.movementId))!;
      return this.money.saveRefundIn(context, { ...parsed, expectedRevision: 0, accountId: movement.account.id });
    });
  }
  confirmStatement(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = CustomerStatementDecision.parse(input);
    return this.change(principal, enterpriseId, customerId, `customer-statement-confirm:${id}`, parsed, async context => {
      await this.statement(context, id);
      return this.statements.confirmIn(context, id, { ...parsed, side: "counterparty_evidence", confirmedName: context.customer.legalName,
        confirmedAt: this.runner.clock().toISOString() }, true);
    });
  }
  disputeStatement(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = CustomerStatementDecision.parse(input);
    return this.change(principal, enterpriseId, customerId, `customer-statement-dispute:${id}`, parsed, async context => {
      await this.statement(context, id); return this.statements.disputeIn(context, id, parsed);
    });
  }
  receipt(principal: CorePrincipal, enterpriseId: string, customerId: string, operationId: string) {
    Id.parse(operationId);
    if (principal.audience !== "client") throw new MultimodalError("denied", "须由原货主客户身份读取原结果");
    return this.execution.run({ principal, permission: "settlements:self", purpose: "original_receipt" }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, customerId), previous = await store.receipt(operationId);
      if (!previous || previous.actorId !== access.userId) return { status: "unavailable" } as const;
      if (!previous.settlement) throw new MultimodalError("operation_conflict", "该操作号属于其他原办理结果");
      return { status: "recorded", receipt: await this.projectReceipt(context, previous) } as const;
    });
  }
}
