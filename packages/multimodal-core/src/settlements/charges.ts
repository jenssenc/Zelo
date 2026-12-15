/** 实际费用和收入确认；报价只作为原依据，确认费用、阶段履约和收入冲减分别留账。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { BillingCalculatedLine, BillingTotals } from "../billing/contracts";
import { BenefitPreviewSchema } from "../benefits/contracts";
import { FinancialProjectSnapshot } from "./contracts";
import { AdjustCharge, BusinessReference, ChargeAdjustmentSchema, ChargeDetailSchema, ChargeSchema, DecideCharge, FeeSourceReference, LegalPartySnapshot, PrepareCharge, RecognizeRevenue, RefreshCharge, ReverseRevenue,
  RevenueRecognitionSchema, SetDeductibleTax, SettlementQuery, TradeLinkSchema } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { chargeAmounts, chargeBalance, moneyCents, requireBalancedAmounts, requirePositiveAmount, revenueNet, settlementConflict } from "./ledger";
import type { SettlementFeeFact } from "./ports";

export class SettlementChargeService {
  constructor(private readonly runner: SettlementContextRunner) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, ({ store }) => store.settlements.charges(enterpriseId, query));
  }
  async find(context: SettlementContext, id: string) {
    Id.parse(id); const value = await context.store.settlements.charge(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "费用不存在或不可见"); return value;
  }
  async detailIn(context: SettlementContext, id: string) {
    const charge = await this.find(context, id), repository = context.store.settlements;
    const adjustments = await repository.adjustments(context.enterprise.id, id), revenues = await repository.revenues(context.enterprise.id, id),
      allocations = await repository.allocations(context.enterprise.id, { chargeId: id });
    const refunds = (await Promise.all([...new Set(allocations.map(value => value.movementId))].map(movementId => repository.movementRefunds(context.enterprise.id, movementId)))).flat();
    return ChargeDetailSchema.parse({ charge, adjustments, revenues, allocations, balance: chargeBalance(charge, adjustments, revenues, allocations, refunds) });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.runner.read(principal, enterpriseId, context => this.detailIn(context, id)); }
  private async source(context: SettlementContext, source: FeeSourceReference) {
    if (!this.runner.sources.fee) settlementConflict("尚未接入原订单、服务或索赔的实际费用依据");
    const fact = await this.runner.sources.fee!(context.store, context.access, context.enterprise.id, source);
    if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.source.kind !== source.kind || fact.source.id !== source.id || fact.source.lineId !== source.lineId
      || !fact.contractEffective) settlementConflict("未取得当前企业真实生效交易及实际计费依据");
    const parsed = fact!; BillingTotals.parse(parsed.amounts); requireBalancedAmounts(parsed.amounts); requirePositiveAmount(parsed.amounts.gross);
    const billing = BillingCalculatedLine.parse(parsed.billing);
    const benefits = parsed.benefits === null ? null : BenefitPreviewSchema.parse(parsed.benefits);
    if (parsed.amountAuthority === "core_calculation" && billing.status !== "ready") settlementConflict("实际计费数量或税务金额尚未核明");
    if (!parsed.amountEvidence.trim()) settlementConflict("实际金额缺少原计算或合法外部核实依据");
    if (benefits && (benefits.tenantId !== context.access.tenantId || benefits.enterpriseId !== context.enterprise.id || parsed.direction !== "receivable"
      || benefits.customerId !== parsed.counterpartyId || JSON.stringify(benefits.calculation.lines.find(line => line.lineId === billing.lineId)) !== JSON.stringify(billing))) settlementConflict("原优惠快照不属于该客户、企业或原费用行");
    if (parsed.amountAuthority === "core_calculation") {
      const expected = benefits ? benefits.lines.find(line => line.lineId === billing.lineId)?.discounted : billing.amounts;
      if (!expected || JSON.stringify(BillingTotals.parse(expected)) !== JSON.stringify(BillingTotals.parse(parsed.amounts))) settlementConflict("实际费用金额须采用原计算及原行优惠分摊快照");
    }
    if (!billing.snapshot || billing.snapshot.tenantId !== context.access.tenantId || billing.snapshot.enterpriseId !== context.enterprise.id
      || billing.snapshot.rule.direction !== (parsed.direction === "receivable" ? "sales" : "purchase")) settlementConflict("实际费用的计费版本或方向不属于当前企业");
    const counterparty = await context.store.directory.party(context.enterprise.id, parsed.counterpartyId);
    if (!counterparty || counterparty.state === "deleted" || counterparty.kind !== (parsed.direction === "receivable" ? "customer" : "carrier")) settlementConflict("交易对方未关联本企业原客户或供应商");
    const own = parsed.direction === "receivable" ? parsed.seller : parsed.buyer, other = parsed.direction === "receivable" ? parsed.buyer : parsed.seller;
    if (own.enterpriseId !== context.enterprise.id || own.registrationCode !== context.enterprise.creditCode || own.directoryPartyId !== null
      || other.directoryPartyId !== parsed.counterpartyId || other.registrationCode !== counterparty!.registrationCode || other.kind !== counterparty!.entityKind
      || other.enterpriseId !== counterparty!.linkedEnterpriseId || other.enterpriseId === context.enterprise.id) settlementConflict("买卖双方与原法律主体关系不符，自营成本须单独分摊");
    return { ...parsed, ...(parsed.project ? { project: FinancialProjectSnapshot.parse(parsed.project) } : {}), source: FeeSourceReference.parse(parsed.source), business: BusinessReference.parse(parsed.business),
      seller: LegalPartySnapshot.parse(parsed.seller), buyer: LegalPartySnapshot.parse(parsed.buyer), billing, benefits, amounts: BillingTotals.parse(parsed.amounts) };
  }
  private fingerprint(value: SettlementFeeFact) {
    return createHash("sha256").update(JSON.stringify({ source: value.source, tradeId: value.tradeId, business: value.business, direction: value.direction,
      counterpartyId: value.counterpartyId, seller: value.seller, buyer: value.buyer, billing: value.billing, benefits: value.benefits, amounts: value.amounts,
      amountAuthority: value.amountAuthority, amountEvidence: value.amountEvidence, occurredAt: value.occurredAt, dueAt: value.dueAt,
      segmentId: value.segmentId, waybillId: value.waybillId, jobId: value.jobId, ...(value.project ? { project: value.project } : {}) })).digest("hex");
  }
  private fields(source: SettlementFeeFact) {
    const snapshot = source.billing.snapshot!;
    return { tradeId: source.tradeId, business: source.business, project: source.project ?? null, source: source.source, segmentId: source.segmentId, waybillId: source.waybillId,
      jobId: source.jobId, counterpartyId: source.counterpartyId, direction: source.direction, seller: source.seller, buyer: source.buyer, currency: "CNY",
      chargeDefinitionId: snapshot.charge.id, chargeName: snapshot.charge.name, accountCode: source.direction === "receivable" ? snapshot.charge.revenueAccount : snapshot.charge.expenseAccount,
      billing: source.billing, benefits: source.benefits, amounts: source.amounts, amountAuthority: source.amountAuthority, amountEvidence: source.amountEvidence,
      sourceFingerprint: this.fingerprint(source), occurredAt: source.occurredAt, dueAt: source.dueAt };
  }
  private async confirmTrade(context: SettlementContext, source: SettlementFeeFact) {
    const identity = (value: LegalPartySnapshot) => ({ kind: value.kind, legalName: value.legalName, registrationCode: value.registrationCode, enterpriseId: value.enterpriseId });
    const fingerprint = createHash("sha256").update(JSON.stringify({ id: source.tradeId, seller: identity(source.seller), buyer: identity(source.buyer),
      source: source.source, amounts: source.amounts, currency: "CNY" })).digest("hex");
    const previous = await context.store.settlements.trade(source.tradeId);
    if (previous && previous.fingerprint !== fingerprint) settlementConflict("同一交易双方事实或价税不一致，请核原委托确认");
    if (!previous) await context.store.settlements.saveTrade(TradeLinkSchema.parse({ id: source.tradeId, tenantId: context.access.tenantId,
      seller: source.seller, buyer: source.buyer, source: source.source, currency: "CNY", amounts: source.amounts, fingerprint,
      evidence: source.evidence, createdAt: this.runner.clock().toISOString() }));
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PrepareCharge.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", "charge-prepare", parsed, async context => {
      const source = await this.source(context, parsed.source), previous = await context.store.settlements.chargeBySource(enterpriseId, parsed.source);
      const fingerprint = this.fingerprint(source);
      if (previous) {
        if (previous.sourceFingerprint !== fingerprint || previous.state === "void") settlementConflict(previous.state === "confirmed"
          ? "原来源已有已确认费用，变更须追加调整" : "原来源已有待确认记录，请读取原修订后刷新草稿依据");
        return { kind: "charge", value: previous, adjustment: null, evidence: parsed.evidence };
      }
      const value = ChargeSchema.parse({ ...this.runner.stamp(context), ...this.fields(source), state: "draft", confirmedAt: null,
        confirmedBy: null, evidence: parsed.evidence, deductibleTax: null, taxEvidence: null });
      await context.store.settlements.saveCharge(value, 0); return { kind: "charge", value, adjustment: null, evidence: parsed.evidence };
    });
  }
  refresh(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = RefreshCharge.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", `charge-refresh:${id}`, parsed, async context => {
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state === "confirmed") settlementConflict("已确认费用不能刷新原依据，须追加调整");
      const source = await this.source(context, previous.source);
      const value = ChargeSchema.parse({ ...previous, ...this.runner.stamp(context, previous), ...this.fields(source), state: "draft",
        confirmedAt: null, confirmedBy: null, evidence: parsed.evidence, deductibleTax: null, taxEvidence: null });
      await context.store.settlements.saveCharge(value, previous.revision); return { kind: "charge", value, adjustment: null, evidence: parsed.evidence };
    });
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = DecideCharge.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:confirm", `charge-${parsed.decision}:${id}`, parsed, async context => {
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "draft") settlementConflict("已确认费用只能追加调整，不能覆盖或作废原值");
      if (parsed.decision === "confirm") {
        const source = await this.source(context, previous.source);
        if (previous.sourceFingerprint !== this.fingerprint(source)) settlementConflict("实际费用来源已经变化，请先刷新并核对草稿依据");
        await this.confirmTrade(context, source);
      }
      const value = ChargeSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: parsed.decision === "confirm" ? "confirmed" : "void",
        confirmedAt: parsed.decision === "confirm" ? this.runner.clock().toISOString() : null, confirmedBy: parsed.decision === "confirm" ? context.access.userId : null });
      await context.store.settlements.saveCharge(value, previous.revision); return { kind: "charge", value, adjustment: null, evidence: parsed.evidence };
    });
  }
  adjust(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = AdjustCharge.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:confirm", `charge-adjust:${id}`, parsed, async context => {
      const previous = await this.find(context, id), existing = await context.store.settlements.adjustmentBySource(enterpriseId, id, parsed.sourceId);
      if (existing) return { kind: "charge", value: previous, adjustment: existing, evidence: parsed.evidence };
      this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "confirmed") settlementConflict("仅已确认实际费用可以调整");
      if (!this.runner.sources.adjustment) settlementConflict("尚未接入已确认费用变更依据");
      const fact = await this.runner.sources.adjustment!(context.store, context.access, enterpriseId, id, parsed.sourceId);
      if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.chargeId !== id || fact.sourceId !== parsed.sourceId || fact.state !== "confirmed") settlementConflict("费用调整缺少原确认事实");
      requireBalancedAmounts(fact!.amounts); requirePositiveAmount(fact!.amounts.gross);
      const adjustment = ChargeAdjustmentSchema.parse({ ...this.runner.stamp(context), chargeId: id, kind: fact!.kind, amounts: fact!.amounts,
        reason: fact!.reason, occurredAt: fact!.occurredAt, sourceId: parsed.sourceId, evidence: parsed.evidence });
      const amounts = chargeAmounts(previous, [...await context.store.settlements.adjustments(enterpriseId, id), adjustment]);
      if (revenueNet(await context.store.settlements.revenues(enterpriseId, id)) > moneyCents(amounts.net)) settlementConflict("请先冲减关联收入确认，再降低服务净额");
      if (previous.deductibleTax !== null && moneyCents(previous.deductibleTax) > moneyCents(amounts.tax)) settlementConflict("请先核实原成本抵扣税额，再办理该税额冲减");
      await context.store.settlements.appendAdjustment(adjustment);
      const value = ChargeSchema.parse({ ...previous, ...this.runner.stamp(context, previous) }); await context.store.settlements.saveCharge(value, previous.revision);
      return { kind: "charge", value, adjustment, evidence: parsed.evidence };
    });
  }
  setDeductibleTax(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = SetDeductibleTax.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:confirm", `cost-tax:${id}`, parsed, async context => {
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "confirmed" || previous.direction !== "payable") settlementConflict("仅采购实际费用需要确认成本抵扣税额");
      const amounts = chargeAmounts(previous, await context.store.settlements.adjustments(enterpriseId, id));
      if (moneyCents(parsed.deductibleTax) > moneyCents(amounts.tax)) settlementConflict("可抵扣税额不能超过原业务税额");
      const value = ChargeSchema.parse({ ...previous, ...this.runner.stamp(context, previous), deductibleTax: parsed.deductibleTax, taxEvidence: parsed.evidence });
      await context.store.settlements.saveCharge(value, previous.revision); return { kind: "charge", value, adjustment: null, evidence: parsed.evidence };
    });
  }
  recognize(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = RecognizeRevenue.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:revenue", "revenue-recognize", parsed, async context => {
      const charge = await this.find(context, parsed.chargeId); requirePositiveAmount(parsed.amountNet);
      if (Date.parse(parsed.recognizedAt) > this.runner.clock().getTime()) settlementConflict("不能提前确认未来收入");
      if (charge.state !== "confirmed" || charge.direction !== "receivable") settlementConflict("收入确认须关联已确认对客服务费用");
      if (!this.runner.sources.performance) settlementConflict("尚未接入实际履约节点，不能凭收款或发票确认收入");
      const fact = await this.runner.sources.performance!(context.store, context.access, enterpriseId, charge.id, parsed.performanceId);
      if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.chargeId !== charge.id || fact.performanceId !== parsed.performanceId
        || Date.parse(fact.completedAt) > Date.parse(parsed.recognizedAt)) settlementConflict("收入确认日期或原服务履约节点不符");
      const revenues = await context.store.settlements.revenues(enterpriseId, charge.id), amounts = chargeAmounts(charge, await context.store.settlements.adjustments(enterpriseId, charge.id));
      const total = revenueNet(revenues) + moneyCents(parsed.amountNet), stage = revenueNet(revenues.filter(value => value.performanceId === parsed.performanceId)) + moneyCents(parsed.amountNet);
      if (total > moneyCents(amounts.net) || stage > moneyCents(fact!.maximumRecognizableNet)) settlementConflict("累计收入超过实际服务净额或本履约节点可确认净额");
      const value = RevenueRecognitionSchema.parse({ ...this.runner.stamp(context), chargeId: charge.id, kind: "recognize", originalId: null,
        performanceId: parsed.performanceId, amountNet: parsed.amountNet, recognizedAt: parsed.recognizedAt, evidence: parsed.evidence });
      await context.store.settlements.appendRevenue(value); return { kind: "revenue", value };
    });
  }
  reverseRevenue(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ReverseRevenue.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:revenue", "revenue-reverse", parsed, async context => {
      const original = await context.store.settlements.revenue(enterpriseId, parsed.originalId); requirePositiveAmount(parsed.amountNet);
      if (!original || original.kind !== "recognize") settlementConflict("收入冲减须关联原正向确认");
      if (Date.parse(parsed.recognizedAt) > this.runner.clock().getTime() || Date.parse(parsed.recognizedAt) < Date.parse(original!.recognizedAt)) settlementConflict("收入冲减日期须在原确认之后且不晚于当前时间");
      const reversals = (await context.store.settlements.revenues(enterpriseId, original!.chargeId)).filter(value => value.originalId === parsed.originalId);
      if (reversals.reduce((sum, value) => sum + moneyCents(value.amountNet), 0n) + moneyCents(parsed.amountNet) > moneyCents(original!.amountNet)) settlementConflict("冲减超过原收入剩余确认净额");
      const value = RevenueRecognitionSchema.parse({ ...this.runner.stamp(context), chargeId: original!.chargeId, kind: "reverse", originalId: original!.id,
        performanceId: original!.performanceId, amountNet: parsed.amountNet, recognizedAt: parsed.recognizedAt, evidence: parsed.evidence });
      await context.store.settlements.appendRevenue(value); return { kind: "revenue", value };
    });
  }
}
