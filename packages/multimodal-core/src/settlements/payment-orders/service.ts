/** 原事务内冻结付款债务和逐商户结果；原收款/核销另行核实，外部发送由中心MM14提交后调度。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementMoneyService } from "../money";
import { chargeAmounts, moneyCents, netAllocated, positiveMoney, requirePositiveAmount, settlementConflict } from "../ledger";
import { customerFinanceSource } from "../customer-source";
import { ConfirmPaymentOrder, LinkPaymentReceipt, ObservePaymentResult, PaymentChannel, PaymentContract, PaymentMerchant,
  PaymentOrderDecision, PaymentOrderDetail, PaymentOrderSchema, PaymentQuery, PreparePaymentOrder,
  SellerPaymentItemSchema, RecordManualPaymentOutcome,
  type PaymentItem, type PaymentOrder } from "./contracts";
import { assertPaymentTotal, paymentConfirmationFingerprint, paymentDebtHeld, paymentFingerprint, paymentOrderState } from "./rules";
import type { PaymentOrderSources } from "./ports";
import { assertPaymentIntegrationBinding } from "./binding";
import { assertOperationsEnterprises } from "../../reporting/operations/access";
import { applyVerifiedPaymentObservationIn, recordPaymentResultIn, type VerifiedPaymentObservationContext } from "./observations";
import { readStatementDisputeCoverageIn } from "../statement-disputes/exposure";
import type { StatementDisputeRepository } from "../statement-disputes/ports";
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
  private async debts(context: SettlementContext, item: Pick<PaymentItem, "enterpriseId" | "customerId" | "contract" | "debts">, excludingId?: string) {
    const repo = context.store.settlements, output = [];
    for (const line of [...item.debts].sort((a, b) => (a.chargeId ?? "").localeCompare(b.chargeId ?? ""))) {
      requirePositiveAmount(line.amount);
      const held = paymentDebtHeld(await repo.paymentOrders.debtOrders(item.enterpriseId, item.contract.business.id, line.chargeId), item.enterpriseId, item.contract.business.id, line.chargeId, excludingId);
      if (line.chargeId === null) {
        if (line.statementId || item.debts.length !== 1 || !item.contract.advanceTermsVersion || item.contract.maximumAdvanceAmount === null)
          settlementConflict("合同预收须有原预付条款及已扣真实收款的当前可付金额");
        if (moneyCents(line.amount) + held > moneyCents(item.contract.maximumAdvanceAmount!)) settlementConflict("合同预收超过当前可付金额和有效待付占用");
        output.push({ ...line, sourceVersion: item.contract.advanceTermsVersion!, sourceUpdatedAt: null }); continue;
      }
      const charge = await repo.charge(item.enterpriseId, line.chargeId);
      if (!charge || charge.id !== line.chargeId || charge.enterpriseId !== item.enterpriseId || charge.tenantId !== context.access.tenantId || charge.state !== "confirmed" || charge.direction !== "receivable" || charge.counterpartyId !== item.customerId
        || charge.business.id !== item.contract.business.id || charge.business.kind !== item.contract.business.kind || charge.seller.legalName !== item.contract.sellerName
        || charge.buyer.legalName !== item.contract.buyerName) settlementConflict("付款费用须属于原合同已确认的销售债务");
      const adjustments = await repo.adjustments(item.enterpriseId, line.chargeId), allocations = await repo.allocations(item.enterpriseId, { chargeId: line.chargeId });
      if (charge!.project && (charge!.project.projectId !== item.contract.projectId || charge!.project.mode !== item.contract.transactionMode
        || charge!.project.scopeId !== item.contract.serviceScopeId)) settlementConflict("费用原项目及服务范围与付款合同不符");
      const used = netAllocated(allocations) + held, available = moneyCents(chargeAmounts(charge!, adjustments).gross) - used;
      if (moneyCents(line.amount) > available) settlementConflict("费用可付金额已被核销或原待付子单占用");
      const statement = line.statementId ? await repo.statement(item.enterpriseId, line.statementId) : undefined;
      if (line.statementId) {
        if (!statement || statement.id !== line.statementId || statement.tenantId !== context.access.tenantId || statement.enterpriseId !== item.enterpriseId
          || statement.counterpartyId !== item.customerId || statement.direction !== "receivable" || statement.currency !== "CNY" || !["pending", "confirmed", "disputed"].includes(statement.state)
          || !statement.lines.some(candidate => candidate.chargeId === line.chargeId && moneyCents(candidate.amount) >= moneyCents(line.amount))) settlementConflict("账单归属、有效状态或所选无争议金额不符");
      }
      const source = customerFinanceSource({ charge: [charge!], adjustments, allocations });
      const disputes = (context.store as typeof context.store & { statementDisputes?: StatementDisputeRepository }).statementDisputes;
      const enterprise = item.enterpriseId === context.enterprise.id ? context.enterprise : await context.store.find(item.enterpriseId);
      if (!enterprise || enterprise.id !== item.enterpriseId || enterprise.tenantId !== context.access.tenantId) return settlementConflict("缺少原收款企业");
      if (!disputes) {
        const statements = await repo.statementsForCharge(item.enterpriseId, line.chargeId);
        if (statement?.state === "disputed" || statements.some(value => ["disputed", "superseded"].includes(value.state)))
          settlementConflict("尚未取得原逐行认可，无法准备该笔付款");
      } else {
        const coverage = await readStatementDisputeCoverageIn({ ...context, enterprise }, disputes, charge!, line.statementId ?? undefined);
        if (line.statementId && coverage.statementAcceptedGross === null) settlementConflict("原账单费用行尚未取得准确认可范围");
        if (coverage.exposure.resolutionPending) {
          const gross = moneyCents(coverage.exposure.uncontestedGross);
          const accepted = coverage.statementAcceptedGross === null ? gross : moneyCents(coverage.statementAcceptedGross);
          // 原银行核销只关联费用。争议未办结时按已用额先扣认可范围，不能假定旧收款全付给其他账单。
          if (moneyCents(line.amount) + used > (accepted < gross ? accepted : gross)) settlementConflict("本次付款超过尚未核销或占用的认可金额");
          output.push({ ...line, sourceVersion: createHash("sha256").update(JSON.stringify([source.fingerprint, coverage.exposure.sourceFingerprint, line.statementId])).digest("hex"),
            sourceUpdatedAt: !source.sourceUpdatedAt || Date.parse(coverage.sourceUpdatedAt) > Date.parse(source.sourceUpdatedAt) ? coverage.sourceUpdatedAt : source.sourceUpdatedAt });
          continue;
        }
      }
      output.push({ ...line, sourceVersion: source.fingerprint, sourceUpdatedAt: source.sourceUpdatedAt });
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
  private async linkReceiptIn(context: SettlementContext, previous: PaymentOrder, parsed: import("zod").z.infer<typeof LinkPaymentReceipt>) {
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
      const allocations = await repo.allocations(enterpriseId, { movementId: movement!.id });
      if (item!.debts[0].chargeId !== null && !item!.debtApplied) {
        await this.runner.authorize(context, "settlements:allocate", true);
        if (allocations.length) settlementConflict("原款项已有核销，须核原债务分配后办理，不能重复套用付款总单");
        await this.money.allocateIn(context, { operationId: parsed.operationId, movementId: movement!.id,
          lines: item!.debts.map(debt => ({ chargeId: debt.chargeId!, amount: debt.amount })), evidence: parsed.evidence }, { paymentOrderId: previous.id });
      }
      const updated = PaymentOrderSchema.parse({ ...previous, ...this.runner.stamp(context, previous), enterpriseId: previous.enterpriseId, items: previous.items.map(candidate => candidate.id !== item!.id ? candidate : {
        ...candidate, state: "succeeded", paymentConfirmedAt: candidate.paymentConfirmedAt ?? movement!.verifiedAt,
        externalReference: candidate.externalReference ?? movement!.bankReference, receiptMovementId: movement!.id, settlementRecordedAt: movement!.verifiedAt, debtApplied: true }) });
      const value = PaymentOrderSchema.parse({ ...updated, state: paymentOrderState(updated) });
      await repo.paymentOrders.saveOrder(value, previous.revision); return value;
  }
}
