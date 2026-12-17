/** 原事务内冻结付款债务和逐商户结果；原收款/核销另行核实，外部发送由中心MM14提交后调度。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../../contracts";
import type { MoneyMovement } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementMoneyService } from "../money";
import { chargeAmounts, moneyCents, netAllocated, positiveMoney, requirePositiveAmount, settlementConflict } from "../ledger";
import { customerFinanceSource } from "../customer-source";
import { ConfirmPaymentOrder, LinkPaymentReceipt, ObservePaymentResult, PaymentChannel, PaymentContract, PaymentMerchant,
  PaymentOrderDecision, PaymentOrderDetail, PaymentOrderSchema, PaymentQuery, PreparePaymentOrder,
  SellerPaymentItemSchema, RecordManualPaymentOutcome,
  type AdjustedReceiptCapacity, type PaymentItem, type PaymentOrder } from "./contracts";
import { adjustedReceiptAmount, assertPaymentTotal, paymentConfirmationFingerprint, paymentDebtHeld, paymentFingerprint, paymentOrderState, receiptLimitedByDispute } from "./rules";
import type { PaymentOrderSources } from "./ports";
import { assertPaymentIntegrationBinding } from "./binding";
import { assertOperationsEnterprises } from "../../reporting/operations/access";
import { applyVerifiedPaymentObservationIn, recordPaymentResultIn, type VerifiedPaymentObservationContext } from "./observations";
import { readStatementDisputeCoverageIn } from "../statement-disputes/exposure";
import type { StatementDisputeRepository } from "../statement-disputes/ports";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { activeStatement, readReceiptStatementReplacementIn, readStatementPaymentBasisIn } from "../statement-amounts";
export type { VerifiedPaymentObservationContext } from "./observations";

export class SettlementPaymentOrderService {
  constructor(private readonly runner: SettlementContextRunner, private readonly sources: Partial<PaymentOrderSources>, private readonly money: SettlementMoneyService) {}
  private async authorizeOrder(context: SettlementContext, order: PaymentOrder) {
    if (order.tenantId !== context.access.tenantId || order.enterpriseId !== context.enterprise.id) throw new MultimodalError("not_found", "原付款总单不可见");
    if (context.access.operationsRead) { assertOperationsEnterprises(context.access, order.items.map(item => item.enterpriseId)); return; }
    if (context.access.supervisionRead) return;
    if (order.items.every(item => item.enterpriseId === context.enterprise.id)) return;
    if (!await this.sources.authorizeOrder?.(context.store, context.access, order)) throw new MultimodalError("denied", "缺少该跨企业客户总单的当前付款范围授权");
  }
  async find(context: SettlementContext, id: string) {
    const value = await context.store.settlements.paymentOrders.order(context.enterprise.id, Id.parse(id));
    if (!value) throw new MultimodalError("not_found", "付款总单不存在或不可见");
    await this.authorizeOrder(context, value); return value;
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PaymentQuery.parse(input);
    return this.runner.read(principal, enterpriseId, async context => {
      const page = await context.store.settlements.paymentOrders.orders(enterpriseId, query);
      // 不做读取后的过滤分页；完整总单无权则拒绝，逐卖方投影从本方原账读取。
      for (const order of page.rows) await this.authorizeOrder(context, order); return page;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const order = await this.find(context, id), knownItems = order.items.filter(item => ["succeeded", "failed", "closed"].includes(item.state)).length;
      return PaymentOrderDetail.parse({ order, observations: await context.store.settlements.paymentOrders.observations(enterpriseId, id), knownItems, unresolvedItems: order.items.length - knownItems });
    });
  }
  private sellerProjection(order: PaymentOrder, itemId: string, enterpriseId: string) {
    const item = order.items.find(value => value.id === itemId && value.enterpriseId === enterpriseId);
    if (!item) throw new MultimodalError("not_found", "原本方付款子单不可见");
    return SellerPaymentItemSchema.parse({ id: item.id, tenantId: order.tenantId, enterpriseId, revision: order.revision,
      createdAt: order.createdAt, createdBy: order.createdBy, updatedAt: order.updatedAt, updatedBy: order.updatedBy, orderId: order.id, ownerEnterpriseId: order.enterpriseId, item });
  }
  sellerPage(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PaymentQuery.parse(input);
    return this.runner.read(principal, enterpriseId, async context => {
      const page = await context.store.settlements.paymentOrders.sellerOrders(enterpriseId, query);
      return { rows: page.rows.map(({ order, itemId }) => this.sellerProjection(order, itemId, enterpriseId)), total: page.total };
    });
  }
  sellerItem(principal: CorePrincipal, enterpriseId: string, itemId: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const order = await context.store.settlements.paymentOrders.itemOrder(enterpriseId, Id.parse(itemId));
      if (!order) throw new MultimodalError("not_found", "原本方付款子单不可见");
      return this.sellerProjection(order, itemId, enterpriseId);
    });
  }
  private async contract(context: SettlementContext, selection: { enterpriseId: string; customerId: string; business: PaymentItem["contract"]["business"] }) {
    const raw = await this.sources.contract?.(context.store, context.access, selection);
    if (!raw) settlementConflict("当前项目/合同债务及付款授权尚未取得，不能建立付款子单");
    const value = PaymentContract.parse(raw);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== selection.enterpriseId || value.customerId !== selection.customerId
      || value.business.id !== selection.business.id || value.business.kind !== selection.business.kind) throw new MultimodalError("denied", "付款依据不属于所选合同客户");
    return value;
  }
  private async debtChargeIn(context: SettlementContext, item: Pick<PaymentItem, "enterpriseId" | "customerId" | "contract">, chargeId: string) {
    const charge = await context.store.settlements.charge(item.enterpriseId, chargeId);
    if (!charge || charge.id !== chargeId || charge.enterpriseId !== item.enterpriseId || charge.tenantId !== context.access.tenantId
      || charge.state !== "confirmed" || charge.direction !== "receivable" || charge.counterpartyId !== item.customerId
      || charge.business.id !== item.contract.business.id || charge.business.kind !== item.contract.business.kind || charge.seller.legalName !== item.contract.sellerName
      || charge.buyer.legalName !== item.contract.buyerName) return settlementConflict("付款费用须属于原合同已确认的销售债务");
    if (charge.project && (charge.project.projectId !== item.contract.projectId || charge.project.mode !== item.contract.transactionMode
      || charge.project.scopeId !== item.contract.serviceScopeId)) return settlementConflict("费用原项目及服务范围与付款合同不符");
    return charge;
  }
  private async chargeDebtBasisIn(context: SettlementContext, item: Pick<PaymentItem, "enterpriseId" | "customerId" | "contract">,
    line: PaymentItem["debts"][number], excludingId?: string, bankReceipt?: MoneyMovement, limit?: "reduction" | "uncontested") {
    const repo = context.store.settlements, chargeId = line.chargeId;
    if (!chargeId) return settlementConflict("确认费用须指定原债务");
    const charge = await this.debtChargeIn(context, item, chargeId);
    const [orders, adjustments, allocations] = await Promise.all([repo.paymentOrders.debtOrders(item.enterpriseId, item.contract.business.id, chargeId),
      repo.adjustments(item.enterpriseId, chargeId), repo.allocations(item.enterpriseId, { chargeId })]);
    const scoped = (row: { tenantId: string; enterpriseId: string; chargeId: string }) =>
      row.tenantId === charge.tenantId && row.enterpriseId === charge.enterpriseId && row.chargeId === charge.id;
    if (orders.some(order => order.tenantId !== charge.tenantId) || adjustments.some(row => !scoped(row)) || allocations.some(row => !scoped(row)))
      return settlementConflict("原付款占用、费用调整或核销记录与本笔债务不符");
    const allocated = netAllocated(allocations), held = paymentDebtHeld(orders, item.enterpriseId, item.contract.business.id, chargeId, excludingId);
    const used = allocated + held, gross = moneyCents(chargeAmounts(charge, adjustments).gross), available = gross - used, requested = moneyCents(line.amount);
    if (!limit && requested > available) return settlementConflict("费用可付金额已被核销或原待付子单占用");
    const capacity: AdjustedReceiptCapacity = { allocatedNet: positiveMoney(allocated), otherPaymentHeld: positiveMoney(held),
      statement: null, statementAvailable: null, uncontestedAvailable: null };
    const source = customerFinanceSource({ charge: [charge], adjustments, allocations });
    const fact = { charge, adjustments, gross, capacity, sourceVersion: source.fingerprint, sourceUpdatedAt: source.sourceUpdatedAt };
    let statement = line.statementId ? await repo.statement(item.enterpriseId, line.statementId) : undefined;
    if (line.statementId) {
      if (!statement || statement.id !== line.statementId || statement.tenantId !== context.access.tenantId || statement.enterpriseId !== item.enterpriseId
        || statement.counterpartyId !== item.customerId || statement.direction !== "receivable" || statement.currency !== "CNY" || statement.state === "draft"
        || !statement.lines.some(candidate => candidate.chargeId === chargeId && moneyCents(candidate.amount) >= requested))
        return settlementConflict("付款明细缺少准确的原账单费用行");
      // 已知本费用没有可核销余额时不写账单分配；原账单及其历史仍须属于冻结债务。
      if (limit && available <= 0n) return fact;
      if (statement.state === "superseded" && bankReceipt) {
        if (bankReceipt.state !== "confirmed" || bankReceipt.kind !== "receipt" || !bankReceipt.bankReference || !bankReceipt.verifiedAt
          || !bankReceipt.verifiedBy || !bankReceipt.verificationEvidence || bankReceipt.claim)
          return settlementConflict("沿替代账单核销须有可核实的原银行到账");
        statement = await readReceiptStatementReplacementIn(repo, charge, statement);
      }
      if (!activeStatement(statement) || !statement.lines.some(candidate => candidate.chargeId === chargeId
        && (limit || moneyCents(candidate.amount) >= requested)))
        return settlementConflict("账单有效状态或所选无争议金额不符");
    } else if (limit && available <= 0n) return fact;
    const bill = statement ? await readStatementPaymentBasisIn(repo, charge, statement, allocations, orders, 0n, excludingId) : null;
    if (statement && bill) {
      if (!limit && requested > bill.available)
        return settlementConflict(`本账单行可付金额仅余${positiveMoney(bill.available)}元，已扣原核销和待付占用`);
      capacity.statement = { id: statement.id, revision: statement.revision };
      capacity.statementAvailable = positiveMoney(bill.available);
    }
    const disputes = (context.store as typeof context.store & { statementDisputes?: StatementDisputeRepository }).statementDisputes;
    const enterprise = item.enterpriseId === context.enterprise.id ? context.enterprise : await context.store.find(item.enterpriseId);
    if (!enterprise || enterprise.id !== item.enterpriseId || enterprise.tenantId !== context.access.tenantId) return settlementConflict("缺少原收款企业");
    if (!disputes) {
      const statements = await repo.statementsForCharge(item.enterpriseId, chargeId);
      if (statement?.state === "disputed" || statements.some(value => ["disputed", "superseded"].includes(value.state)))
        return settlementConflict("尚未取得原逐行认可，无法核对该笔付款");
    } else {
      const coverage = await readStatementDisputeCoverageIn({ ...context, enterprise }, disputes, charge, statement?.id);
      if (line.statementId && coverage.statementAcceptedGross === null) return settlementConflict("原账单费用行尚未取得准确认可范围");
      if (coverage.exposure.resolutionPending) {
        const uncontested = moneyCents(coverage.exposure.uncontestedGross), feeLimit = uncontested - used;
        const billLimit = bill ? moneyCents(coverage.statementAcceptedGross ?? coverage.exposure.uncontestedGross) - bill.used : feeLimit;
        const acceptedLimit = feeLimit < billLimit ? feeLimit : billLimit;
        if (!limit && requested > acceptedLimit) return settlementConflict("本次付款超过尚未核销或占用的认可金额");
        capacity.uncontestedAvailable = positiveMoney(acceptedLimit < 0n ? 0n : acceptedLimit);
        if (limit === "uncontested") capacity.disputeFingerprint = coverage.exposure.sourceFingerprint;
        fact.sourceVersion = createHash("sha256").update(JSON.stringify([source.fingerprint, coverage.exposure.sourceFingerprint, line.statementId])).digest("hex");
        fact.sourceUpdatedAt = !source.sourceUpdatedAt || Date.parse(coverage.sourceUpdatedAt) > Date.parse(source.sourceUpdatedAt)
          ? coverage.sourceUpdatedAt : source.sourceUpdatedAt;
      }
    }
    return fact;
  }
  private async debts(context: SettlementContext, item: Pick<PaymentItem, "enterpriseId" | "customerId" | "contract" | "debts">, excludingId?: string,
    bankReceipt?: MoneyMovement) {
    const repo = context.store.settlements, output = [];
    for (const line of [...item.debts].sort((a, b) => (a.chargeId ?? "").localeCompare(b.chargeId ?? ""))) {
      requirePositiveAmount(line.amount);
      if (line.chargeId === null) {
        const orders = await repo.paymentOrders.debtOrders(item.enterpriseId, item.contract.business.id, null);
        const held = paymentDebtHeld(orders, item.enterpriseId, item.contract.business.id, null, excludingId);
        if (line.statementId || item.debts.length !== 1 || !item.contract.advanceTermsVersion || item.contract.maximumAdvanceAmount === null)
          settlementConflict("合同预收须有原预付条款及已扣真实收款的当前可付金额");
        if (moneyCents(line.amount) + held > moneyCents(item.contract.maximumAdvanceAmount!)) settlementConflict("合同预收超过当前可付金额和有效待付占用");
        output.push({ ...line, sourceVersion: item.contract.advanceTermsVersion!, sourceUpdatedAt: null }); continue;
      }
      const { sourceVersion, sourceUpdatedAt } = await this.chargeDebtBasisIn(context, item, line, excludingId, bankReceipt);
      output.push({ ...line, sourceVersion, sourceUpdatedAt });
    }
    return output;
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PreparePaymentOrder.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", "payment-order-prepare", parsed, context => this.prepareIn(context, parsed));
  }
  /** 已核身份的原事务入口；客户调用方仍须逐项核当前客户成员和原业务范围。 */
  async prepareIn(context: SettlementContext, input: unknown): Promise<{ kind: "payment_order"; value: PaymentOrder }> {
      const parsed = PreparePaymentOrder.parse(input);
      if (Date.parse(parsed.expiresAt) <= this.runner.clock().getTime()) settlementConflict("付款有效期须在当前时间之后");
      const items: PaymentItem[] = [];
      for (const selected of [...parsed.items].sort((a, b) => `${a.enterpriseId}:${a.business.id}`.localeCompare(`${b.enterpriseId}:${b.business.id}`))) {
        const contract = await this.contract(context, selected);
        const account = await context.store.directory.account(selected.enterpriseId, selected.accountId);
        if (!account || account.partyId !== null || account.state !== "verified" || account.currency !== "CNY") settlementConflict("须选择原销售企业已核实收款账户");
        const own = await context.store.find(selected.enterpriseId);
        if (!own || own.tenantId !== context.access.tenantId || own.legalName !== contract.sellerName) settlementConflict("实际销售企业与合同主体不符");
        let merchant = PaymentMerchant.parse({ enterpriseId: selected.enterpriseId, legalName: own!.legalName,
          account: { id: account!.id, revision: account!.revision, accountName: account!.accountName, bankName: account!.bankName, accountNumber: account!.accountNumber },
          merchantId: null, channelId: null, sourceVersion: `${account!.id}:${account!.revision}`, authorization: account!.verificationEvidence ?? account!.evidence });
        if (parsed.channelId) {
          const registered = await this.sources.merchant?.(context.store, context.access, selected.enterpriseId, selected.accountId, parsed.channelId);
          if (registered) {
            merchant = PaymentMerchant.parse(registered);
            if (merchant.enterpriseId !== selected.enterpriseId || merchant.legalName !== contract.sellerName || merchant.channelId !== parsed.channelId
              || merchant.account.id !== selected.accountId || merchant.account.revision !== account!.revision || merchant.account.accountNumber !== account!.accountNumber)
              settlementConflict("渠道商户须匹配原销售企业及已核实账户");
          }
        }
        const debts = await this.debts(context, { ...selected, contract, debts: selected.debts.map(line => ({ ...line, sourceVersion: "unresolved", sourceUpdatedAt: null })) });
        items.push({ id: randomUUID(), enterpriseId: selected.enterpriseId, customerId: selected.customerId, contract, merchant, debts,
          amount: positiveMoney(debts.reduce((sum, line) => sum + moneyCents(line.amount), 0n)), state: "prepared", externalReference: null,
          paymentConfirmedAt: null, receiptMovementId: null, settlementRecordedAt: null, debtApplied: false });
      }
      const channelFact = parsed.channelId && items.every(item => item.merchant.channelId === parsed.channelId && item.merchant.merchantId)
        ? await this.sources.channel?.(context.store, context.access, parsed.channelId, items.map(item => item.merchant)) : undefined;
      const channel = channelFact ? PaymentChannel.parse(channelFact) : null, amount = positiveMoney(items.reduce((sum, item) => sum + moneyCents(item.amount), 0n));
      if (channel && (channel.id !== parsed.channelId || items.length > channel.maximumItems || moneyCents(amount) > moneyCents(channel.maximumAmount)
        || items.length > 1 && !channel.combined || !channel.supportsRefund)) settlementConflict("原渠道未支持该商户组合、金额或退款闭环");
      const value = PaymentOrderSchema.parse({ ...this.runner.stamp(context), operationId: parsed.operationId, projectId: items[0].contract.projectId,
        transactionMode: items[0].contract.transactionMode, payerKey: items[0].contract.payerKey, actualPayer: parsed.actualPayer, currency: "CNY", amount, items,
        channel, channelStatus: parsed.channelId ? channel ? "ready" : "not_connected" : "manual",
        unavailableReason: parsed.channelId && !channel ? "尚未核实该渠道的逐企业商户与合并付款能力，可选择逐企业人工付款" : null,
        expiresAt: parsed.expiresAt, state: "prepared", confirmation: null, dispatchOperationId: null, evidence: parsed.evidence });
      assertPaymentTotal(value); await this.authorizeOrder(context, value);
      await context.store.settlements.paymentOrders.saveOrder(value, 0); return { kind: "payment_order", value };
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = ConfirmPaymentOrder.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `payment-order-confirm:${id}`, parsed, context => this.confirmIn(context, id, parsed));
  }
  /** customerConfirmation仅由原客户事务在全项复权后生成，不可绑定HTTP请求正文。 */
  async confirmIn(context: SettlementContext, id: string, input: unknown,
    customerConfirmation?: NonNullable<Awaited<ReturnType<PaymentOrderSources["confirmation"]>>>): Promise<{ kind: "payment_order"; value: PaymentOrder }> {
      const parsed = ConfirmPaymentOrder.parse(input);
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "prepared" || Date.parse(previous.expiresAt) <= this.runner.clock().getTime() || previous.channelStatus === "not_connected") settlementConflict("须在有效期内确认可用的原付款方案");
      for (const item of previous.items) {
        const contract = await this.contract(context, { ...item, business: item.contract.business });
        if (paymentFingerprint(contract) !== paymentFingerprint(item.contract)) settlementConflict("原合同付款依据已变化，请重新准备");
        const debts = await this.debts(context, item, previous.id);
        if (paymentFingerprint(debts) !== paymentFingerprint(item.debts)) settlementConflict("原费用或待付占用已变化，请重新准备");
        const account = await context.store.directory.account(item.enterpriseId, item.merchant.account.id);
        if (!account || account.state !== "verified" || account.partyId !== null || account.currency !== previous.currency || account.revision !== item.merchant.account.revision
          || account.accountName !== item.merchant.account.accountName || account.accountNumber !== item.merchant.account.accountNumber) settlementConflict("原收款账户已变化，请重新核实付款方案");
        if (previous.channel) {
          const current = await this.sources.merchant?.(context.store, context.access, item.enterpriseId, account!.id, previous.channel.id);
          if (!current || paymentFingerprint(PaymentMerchant.parse(current)) !== paymentFingerprint(item.merchant)) settlementConflict("原商户或授权已变化，请核实当前渠道");
        }
      }
      if (previous.channel) {
        const current = await this.sources.channel?.(context.store, context.access, previous.channel.id, previous.items.map(item => item.merchant));
        if (!current || paymentFingerprint(PaymentChannel.parse(current)) !== paymentFingerprint(previous.channel)) settlementConflict("原渠道能力或授权已变化");
      }
      const fingerprint = paymentConfirmationFingerprint(previous);
      let confirmation = customerConfirmation ?? await this.sources.confirmation?.(context.store, context.access, previous, parsed.confirmationReference, fingerprint);
      if (!confirmation && previous.channelStatus === "manual" && parsed.externalConfirmation) {
        if (parsed.externalConfirmation.payerName !== previous.actualPayer || Date.parse(parsed.externalConfirmation.at) < Date.parse(previous.createdAt)) settlementConflict("人工付款确认须由冻结方案的实际付款人作出");
        confirmation = { tenantId: context.access.tenantId, orderId: previous.id, payerKey: previous.payerKey, fingerprint,
          confirmedBy: context.access.userId, confirmedAt: parsed.externalConfirmation.at, reference: parsed.confirmationReference };
      }
      if (!confirmation || confirmation.tenantId !== context.access.tenantId || confirmation.orderId !== previous.id || confirmation.payerKey !== previous.payerKey
        || confirmation.fingerprint !== fingerprint || confirmation.reference !== parsed.confirmationReference || Date.parse(confirmation.confirmedAt) > this.runner.clock().getTime()) settlementConflict("缺少匹配本次冻结明细的原付款人确认依据");
      const value = PaymentOrderSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "pending", items: previous.items.map(item => ({ ...item, state: "pending" })),
        confirmation: { reference: confirmation!.reference, confirmedBy: confirmation!.confirmedBy, confirmedAt: confirmation!.confirmedAt, fingerprint },
        evidence: parsed.externalConfirmation ? `${parsed.evidence}\n付款人确认：${parsed.externalConfirmation.payerName}；${parsed.externalConfirmation.evidence}` : parsed.evidence });
      await context.store.settlements.paymentOrders.saveOrder(value, previous.revision); return { kind: "payment_order", value };
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = PaymentOrderDecision.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `payment-order-${parsed.decision}:${id}`, parsed, async context => {
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (parsed.decision === "cancel_prepared" && previous.state !== "prepared") settlementConflict("有效待付及已外发请求必须以原失败或关单结果释放");
      if (parsed.decision === "start" && (previous.state !== "pending" || previous.channelStatus !== "ready" || !previous.confirmation)) settlementConflict("须有原已确认且真实可用的渠道付款方案");
      if (parsed.decision === "unknown" && !["processing", "unknown"].includes(previous.state)) settlementConflict("未外发付款不能标记渠道结果未知");
      const state = parsed.decision === "start" ? "processing" : parsed.decision === "unknown" ? "unknown" : "closed";
      const bindings = new Map<string, PaymentItem["integrationBinding"]>();
      if (parsed.decision === "start") for (const item of previous.items) {
        if (item.debts.some(debt => debt.statementId !== null)) await this.debts(context, item, previous.id);
        const fact = await this.sources.integrationBinding?.(context.store, context.access, previous, item, parsed.operationId);
        if (!fact) settlementConflict("尚未核实底座支付的原企业商户及配置绑定，不能登记外发");
        bindings.set(item.id, assertPaymentIntegrationBinding(previous, item, parsed.operationId, fact));
      }
      const value = PaymentOrderSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state,
        items: previous.items.map(item => ["succeeded", "failed", "closed"].includes(item.state) ? item : { ...item, state, integrationBinding: bindings.get(item.id) ?? item.integrationBinding }),
        dispatchOperationId: parsed.decision === "start" ? parsed.operationId : previous.dispatchOperationId, evidence: parsed.evidence });
      await context.store.settlements.paymentOrders.saveOrder(value, previous.revision); return { kind: "payment_order", value };
    });
  }
  observe(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = ObservePaymentResult.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `payment-order-result:${id}`, parsed, context => this.observeIn(context, id, parsed));
  }
  /** 人工观察沿当前原Auth/财务成员；外层原事务负责以人工操作号写收据。 */
  async observeIn(context: SettlementContext, id: string, input: unknown): Promise<{ kind: "payment_order"; value: PaymentOrder }> {
    const parsed = ObservePaymentResult.parse(input), principal = context.access.principal;
    if (principal?.audience !== "operator" || principal.subjectId !== context.access.userId || principal.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "人工支付观察须使用原当前营运身份");
    await this.runner.authorize(context, "settlements:money", true);
    if (!["active", "suspended"].includes(context.enterprise.state)) settlementConflict("企业尚未开通，不能人工核实支付结果");
    const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
    const raw = await this.sources.result?.(context.store, context.access, previous, parsed.resultReference);
    if (!raw) settlementConflict("原渠道结果尚未取得，须沿原交易继续核对");
    return { kind: "payment_order", value: await recordPaymentResultIn(context.store, previous, raw, context.access, this.runner.clock()) };
  }
  /** MM14已验回调/原worker入口：同Native读取证据原号并写唯一operations，不调用execution或伪造operator。 */
  observeVerifiedIn(context: VerifiedPaymentObservationContext, evidenceId: string) {
    return applyVerifiedPaymentObservationIn(context, evidenceId, this.runner.clock);
  }
  linkReceipt(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = LinkPaymentReceipt.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `payment-order-receipt:${id}`, parsed, async context => {
      const previous = await this.find(context, id);
      return { kind: "payment_order", value: await this.linkReceiptIn(context, previous, parsed) };
    });
  }
  recordManualOutcome(principal: CorePrincipal, enterpriseId: string, itemId: string, input: unknown) {
    Id.parse(itemId); const parsed = RecordManualPaymentOutcome.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `payment-item-manual:${itemId}`, parsed, async context => {
      const repository = context.store.settlements.paymentOrders, previous = await repository.itemOrder(enterpriseId, itemId);
      if (!previous) throw new MultimodalError("not_found", "原本方付款子单不可见"); this.runner.expected(previous, parsed.expectedRevision);
      const item = previous.items.find(item => item.id === itemId && item.enterpriseId === enterpriseId)!;
      if (previous.channelStatus !== "manual" || !["pending", "unknown"].includes(item.state) || item.receiptMovementId || item.debtApplied)
        settlementConflict("只有尚未核实到账的本方人工待付单可记录人工核对结果");
      if (!previous.confirmation || Date.parse(parsed.occurredAt) < Date.parse(previous.confirmation.confirmedAt) || Date.parse(parsed.occurredAt) > this.runner.clock().getTime())
        settlementConflict("须记录本次待付方案确认后真实发生的核对时间");
      const updated = PaymentOrderSchema.parse({ ...previous, ...this.runner.stamp(context, previous), enterpriseId: previous.enterpriseId,
        items: previous.items.map(value => value.id === itemId ? { ...value, state: parsed.outcome,
          manualOutcome: { state: parsed.outcome, reference: parsed.reference, occurredAt: parsed.occurredAt, verifiedBy: context.access.userId, evidence: parsed.evidence } } : value) });
      const value = PaymentOrderSchema.parse({ ...updated, state: paymentOrderState(updated) });
      await repository.saveOrder(value, previous.revision); return { kind: "payment_item", value: this.sellerProjection(value, itemId, enterpriseId) };
    });
  }
  linkSellerReceipt(principal: CorePrincipal, enterpriseId: string, itemId: string, input: unknown) {
    const parsed = LinkPaymentReceipt.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:money", `payment-item-receipt:${itemId}`, parsed, async context => {
      if (parsed.itemId !== Id.parse(itemId)) settlementConflict("原付款子单定位不符");
      const order = await context.store.settlements.paymentOrders.itemOrder(enterpriseId, itemId);
      if (!order) throw new MultimodalError("not_found", "原本方付款子单不可见");
      const value = await this.linkReceiptIn(context, order, parsed); return { kind: "payment_item", value: this.sellerProjection(value, itemId, enterpriseId) };
    });
  }
  private async applyLimitedDebtsIn(context: SettlementContext, order: PaymentOrder, item: PaymentItem,
    parsed: import("zod").z.infer<typeof LinkPaymentReceipt>, limit: "reduction" | "uncontested"): Promise<NonNullable<PaymentItem["adjustedReceipt"]>> {
    const confirmation = order.confirmation;
    if (item.receiptMovementId || item.debtApplied || !confirmation || confirmation.fingerprint !== paymentConfirmationFingerprint(order))
      return settlementConflict("按当前额度核销只能办理尚未关联银行收款的原已确认付款方案");
    await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "payment_item", value: this.sellerProjection(order, item.id, item.enterpriseId) });
    assertPaymentTotal(order);
    const detail = await this.money.detailIn(context, parsed.movementId), movement = detail.movement;
    if (movement.id !== parsed.movementId || movement.tenantId !== order.tenantId || movement.enterpriseId !== item.enterpriseId || movement.currency !== order.currency
      || movement.claim || !movement.bankReference || !movement.verifiedAt || !movement.verifiedBy || !movement.verificationEvidence)
      return settlementConflict("按当前额度核销须有本合同准确已核实的原银行收款");
    const funding = await this.money.prepaidFundingIn(context, detail);
    if (detail.allocations.length || funding.availableUnallocatedAmount !== movement.amount || funding.availableForRefund !== movement.amount)
      return settlementConflict("原款项已有核销、退款或其他用途占用，请沿原款项核对");
    const lines: NonNullable<PaymentItem["adjustedReceipt"]>["lines"] = [], currentDebts: PaymentItem["debts"] = [];
    let applied = 0n, hasReduction = false, hasDisputeLimit = false;
    for (const debt of item.debts) {
      if (!debt.chargeId) return settlementConflict("合同原预收不走费用限额核销");
      const { charge, adjustments, gross, capacity } = await this.chargeDebtBasisIn(context, item, debt, order.id, movement, limit);
      if (charge.source.kind === "claim" || charge.claim) return settlementConflict("理赔资金仍沿原理赔费用办理");
      const frozen = moneyCents(debt.amount), amount = adjustedReceiptAmount(frozen, gross, capacity);
      const confirmedCredit = amount < frozen ? adjustments.filter(value => value.kind === "credit" && moneyCents(value.amounts.gross) > 0n
        && (gross < frozen || Date.parse(value.createdAt) >= Date.parse(confirmation.confirmedAt)
          && Date.parse(value.createdAt) > Date.parse(debt.sourceUpdatedAt ?? order.createdAt))).map(value => value.id).sort() : [];
      if (gross < frozen && !confirmedCredit.length) return settlementConflict("原费用金额低于付款明细，但缺少已确认调减记录");
      const appliedAmount = positiveMoney(amount);
      if (amount > 0n) currentDebts.push({ ...debt, amount: appliedAmount });
      lines.push({ chargeId: charge.id, chargeRevision: charge.revision, confirmedGross: positiveMoney(gross), appliedAmount,
        allocationId: null, creditAdjustmentIds: confirmedCredit, capacity });
      hasReduction ||= confirmedCredit.length > 0;
      hasDisputeLimit ||= receiptLimitedByDispute(frozen, gross, capacity);
      applied += amount;
    }
    if (limit === "uncontested" ? !hasDisputeLimit : !hasReduction)
      return settlementConflict(limit === "uncontested" ? "原争议未减少本次可核销额，请按原债务核对到账" : "未取得影响该付款明细的实际费用调减，请按原债务核对到账");
    if (applied >= moneyCents(movement.amount)) return settlementConflict("本次无未核销到账余款，请按原债务核对到账");
    if (currentDebts.length) {
      const result = await this.money.allocateIn(context, { operationId: parsed.operationId, movementId: movement.id,
        lines: currentDebts.map(debt => ({ chargeId: debt.chargeId!, amount: debt.amount })), evidence: parsed.evidence }, { paymentOrderId: order.id, paymentItemId: item.id });
      for (const line of lines) line.allocationId = result.values.find(value => value.chargeId === line.chargeId)?.id ?? null;
    }
    // 余款原样留在同一合同的原收款，只按原退款或双方确认结转办理。
    return { lines, allocatedAmount: positiveMoney(applied), unallocatedAtLink: positiveMoney(moneyCents(movement.amount) - applied), evidence: parsed.evidence,
      ...(limit === "uncontested" ? { basis: "uncontested" as const } : {}) };
  }
  private async linkReceiptIn(context: SettlementContext, previous: PaymentOrder, parsed: import("zod").z.infer<typeof LinkPaymentReceipt>) {
      if (parsed.applyAfterReduction && parsed.applyUncontested) return settlementConflict("请选择一种当前到账核销方式");
      const repo = context.store.settlements, enterpriseId = context.enterprise.id; this.runner.expected(previous, parsed.expectedRevision);
      const item = previous.items.find(item => item.id === parsed.itemId);
      if (!item || item.enterpriseId !== enterpriseId || item.receiptMovementId && item.receiptMovementId !== parsed.movementId) settlementConflict("只有收款企业财务可关联本方原款项");
      const movement = await repo.movement(item!.enterpriseId, parsed.movementId), occupied = await repo.paymentOrders.movementOrder(item!.enterpriseId, parsed.movementId);
      if (occupied && (occupied.id !== previous.id || occupied.items.some(candidate => candidate.id !== item!.id && candidate.receiptMovementId === parsed.movementId))) settlementConflict("该原收款已关联另一付款子交易");
      if (!movement || movement.state !== "confirmed" || movement.kind !== "receipt" || movement.amount !== item!.amount || movement.counterpartyId !== item!.customerId
        || movement.accountId !== item!.merchant.account.id || movement.accountSnapshot.accountNumber !== item!.merchant.account.accountNumber
        || movement.business?.id !== item!.contract.business.id || movement.business?.kind !== item!.contract.business.kind) settlementConflict("原确认收款与本方冻结子单的金额、账户或合同不符");
      if (previous.channelStatus !== "manual" && item!.state !== "succeeded") settlementConflict("渠道付款尚未核明成功，先核原子交易与到账差异");
      if (previous.channelStatus === "manual" && !["pending", "unknown", "succeeded"].includes(item!.state)) settlementConflict("人工款项须关联原已确认待付方案");
      let adjustedReceipt: PaymentItem["adjustedReceipt"];
      if (parsed.applyAfterReduction || parsed.applyUncontested) {
        await this.runner.authorize(context, "settlements:allocate", true);
        adjustedReceipt = await this.applyLimitedDebtsIn(context, previous, item!, parsed, parsed.applyUncontested ? "uncontested" : "reduction");
      } else if (item!.debts[0].chargeId !== null && !item!.debtApplied) {
        await this.runner.authorize(context, "settlements:allocate", true);
        const allocations = await repo.allocations(enterpriseId, { movementId: movement!.id });
        if (allocations.length) settlementConflict("原款项已有核销，须核原债务分配后办理，不能重复套用付款总单");
        // 付款准备时没选账单的费用，到账时也可能已有新的逐行异议。
        await this.debts(context, item!, previous.id, movement);
        await this.money.allocateIn(context, { operationId: parsed.operationId, movementId: movement!.id,
          lines: item!.debts.map(debt => ({ chargeId: debt.chargeId!, amount: debt.amount })), evidence: parsed.evidence },
        { paymentOrderId: previous.id, paymentItemId: item!.id });
      }
      const updated = PaymentOrderSchema.parse({ ...previous, ...this.runner.stamp(context, previous), enterpriseId: previous.enterpriseId, items: previous.items.map(candidate => candidate.id !== item!.id ? candidate : {
        ...candidate, state: "succeeded", paymentConfirmedAt: candidate.paymentConfirmedAt ?? movement!.verifiedAt,
        externalReference: candidate.externalReference ?? movement!.bankReference, receiptMovementId: movement!.id, settlementRecordedAt: movement!.verifiedAt, debtApplied: true,
        ...(adjustedReceipt ? { adjustedReceipt } : {}) }) });
      const value = PaymentOrderSchema.parse({ ...updated, state: paymentOrderState(updated) });
      if (adjustedReceipt) assertPaymentTotal(value);
      await repo.paymentOrders.saveOrder(value, previous.revision); return value;
  }
}
