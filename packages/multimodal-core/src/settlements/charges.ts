/** 实际费用和收入确认；报价只作为原依据，确认费用、阶段履约和收入冲减分别留账。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { BillingCalculatedLine, BillingTotals } from "../billing/contracts";
import { ContractChargePricing, isNewFixedTotalApproval, isZeroFixedTotal, type RevisedFixedTotal } from "../billing/contract-line-pricing";
import { RevenuePerformanceBasis } from "./revenue-performance/contracts";
import { compare, decimal } from "../billing/decimal";
import { BenefitPreviewSchema } from "../benefits/contracts";
import { assertMeasuredBenefitAllocation } from "../benefits/measured-allocation";
import { FinancialProjectSnapshot } from "./contracts";
import { BusinessReference, ChargeAdjustmentCommand, ChargeAdjustmentSchema, ChargeDetailSchema, ChargeSchema, DecideCharge, FeeSourceReference, LegalPartySnapshot, PrepareCharge, RecognizeRevenue, RefreshCharge, ReverseRevenue,
  ChargeDueSchema, RevenueRecognitionSchema, SetDeductibleTax, SettlementQuery, TradeLinkSchema, type Charge } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { assertRevenueRegions, chargeAmounts, chargeBalance, isNoReceivableCharge, moneyCents, requireBalancedAmounts, requirePositiveAmount, revenueNet, reversalRegions, settlementConflict } from "./ledger";
import type { SettlementAdjustmentFact, SettlementFeeFact } from "./ports";
import { ChargePreparation } from "./charge-import/contracts";
import { assertChargeDetailRead } from "./read-authority";
import { assertSettlementReceiptAuthority } from "./receipt-authority";
import { readSettlementScopeIn } from "./list-scope/service";
import { assertClaimChargeAuthority, assertClaimChargeIdentity, claimParties } from "./claim-finance/authority";
import { statementChargeCapacity } from "./statement-amounts";
import { assertChargeQuantityChangeIn, assertLatestFixedTotalRetentionIn, readChargeQuantityChangesIn, validRetainedFixedTotals } from "./charge-quantity-changes";
import { assertChargeDue, chargeDueInstant, createChargeCollectionReaderIn, readChargeDue } from "./charge-due";

function verifiedAdjustmentSourceId(tenantId: string, enterpriseId: string, chargeId: string, reference: string) {
  const digest = createHash("sha256").update(JSON.stringify(["settlement-charge-adjustment-v1", tenantId, enterpriseId, chargeId, reference])).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}
const recordedFixedTotal = (charge: Charge) => charge.contractPricing?.kind === "fixed_total" ? charge.contractPricing.revisedTotal : undefined;

/** 同一交易的两方可以使用各自的目录编号，法律主体、原收费行和成交价税必须相同。 */
export function tradeFingerprint(source: Pick<SettlementFeeFact, "tradeId" | "seller" | "buyer" | "source" | "amounts">) {
  const identity = (value: LegalPartySnapshot) => ({ kind: value.kind, legalName: value.legalName, registrationCode: value.registrationCode, enterpriseId: value.enterpriseId });
  return createHash("sha256").update(JSON.stringify({ id: source.tradeId, seller: identity(source.seller), buyer: identity(source.buyer),
    source: source.source, amounts: source.amounts, currency: "CNY" })).digest("hex");
}

export class SettlementChargeService {
  constructor(private readonly runner: SettlementContextRunner) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, async context =>
      context.store.settlements.charges(enterpriseId, query, await readSettlementScopeIn(context, this.runner.sources)));
  }
  async find(context: SettlementContext, id: string) {
    Id.parse(id); const value = await context.store.settlements.charge(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "费用不存在或不可见"); return value;
  }
  private async findForChange(context: SettlementContext, id: string) {
    const value = await this.find(context, id);
    // 企业财务岗位不代表全部原业务可写；追加动作沿当前原业务复权，历史金额仍取原账。
    await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "charge", value, adjustment: null, evidence: value.evidence });
    return value;
  }
  async detailIn(context: SettlementContext, id: string) {
    const charge = await this.find(context, id), repository = context.store.settlements;
    const adjustments = await repository.adjustments(context.enterprise.id, id), revenues = await repository.revenues(context.enterprise.id, id),
      allocations = await repository.allocations(context.enterprise.id, { chargeId: id });
    const refunds = (await Promise.all([...new Set(allocations.map(value => value.movementId))].map(movementId => repository.movementRefunds(context.enterprise.id, movementId)))).flat();
    const statementCapacity = statementChargeCapacity(charge, adjustments, await repository.statementsForCharge(context.enterprise.id, id));
    return ChargeDetailSchema.parse({ charge, due: await readChargeDue(repository, charge), adjustments, revenues, allocations,
      balance: chargeBalance(charge, adjustments, revenues, allocations, refunds), statementCapacity });
  }
  private async observedDetailIn(context: SettlementContext, id: string) {
    const detail = await this.detailIn(context, id);
    await assertChargeDetailRead(context, this.runner.sources, detail);
    const reader = createChargeCollectionReaderIn(context, this.runner.sources, this.runner.clock().toISOString());
    const collection = await reader.review(detail.charge, detail.balance, detail.due?.dueAt ?? detail.charge.dueAt);
    return ChargeDetailSchema.parse({ ...detail, collection });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const detail = await this.observedDetailIn(context, id);
      const quantityChanges = await readChargeQuantityChangesIn(context, detail.charge, detail.adjustments);
      return quantityChanges ? ChargeDetailSchema.parse({ ...detail, quantityChanges }) : detail;
    });
  }
  /** 原通知参加者只消费经当前原费用复权且依旧到期可收的事实。 */
  async collectionIn(context: SettlementContext, id: string) {
    await this.runner.authorize(context, "settlements:read");
    return (await this.observedDetailIn(context, id)).collection ?? null;
  }
  private async source(context: SettlementContext, source: FeeSourceReference, revisedFixedTotal?: RevisedFixedTotal) {
    if (!this.runner.sources.fee) settlementConflict("尚未接入原订单、服务或索赔的实际费用依据");
    const fact = await this.runner.sources.fee!(context.store, context.access, context.enterprise.id, source, revisedFixedTotal);
    const cancelled = fact?.cancelledCommissionFee;
    const continuingLiability = fact && cancelled && source.kind === "commission" && source.lineId === `additional-${cancelled.basisId}`
      && Id.safeParse(cancelled.basisId).success && Id.safeParse(cancelled.approvalId).success && fact.amountAuthority === "verified_external" && fact.business.kind === "transport"
      && !fact.contractEffective && !fact.contractPricing && !fact.claim && fact.benefits === null
      && Date.parse(fact.occurredAt) <= Date.parse(cancelled.cancellation.effectiveAt);
    if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.source.kind !== source.kind || fact.source.id !== source.id || fact.source.lineId !== source.lineId
      || (cancelled ? !continuingLiability : !fact.contractEffective)) settlementConflict("未取得当前企业真实生效交易及实际计费依据");
    const parsed = fact!; requireBalancedAmounts(parsed.amounts);
    const billing = BillingCalculatedLine.parse(parsed.billing);
    const benefits = parsed.benefits === null ? null : BenefitPreviewSchema.parse(parsed.benefits);
    const contractPricing = parsed.contractPricing ? ContractChargePricing.parse(parsed.contractPricing) : undefined;
    const approved = contractPricing?.kind === "fixed_total" ? contractPricing.revisedTotal : undefined;
    if (JSON.stringify(approved ?? null) !== JSON.stringify(revisedFixedTotal ?? null)) settlementConflict("未取得本次新总价的准确原合同依据");
    if (approved && (source.kind !== "order" || parsed.business.kind !== "transport" || parsed.business.id !== source.id || approved.quantityChange.orderId !== source.id
      || JSON.stringify(approved.amounts) !== JSON.stringify(BillingTotals.parse(parsed.amounts)) || parsed.amountEvidence !== approved.evidence
      || Date.parse(approved.confirmedAt) > Date.parse(parsed.occurredAt) || Date.parse(parsed.occurredAt) > this.runner.clock().getTime()))
      settlementConflict("新包干总价、票税依据或生效时间不符合原费用");
    if (!isZeroFixedTotal(approved)) requirePositiveAmount(parsed.amounts.gross);
    const measuredBenefits = contractPricing?.kind === "measured" ? contractPricing.benefits : undefined;
    if (contractPricing && (parsed.direction !== "receivable" || parsed.amountAuthority !== (approved ? "verified_external" : "core_calculation")
      || contractPricing.lineId !== source.lineId || billing.lineId !== source.lineId || billing.status !== "ready"
      || (contractPricing.kind === "fixed_total" ? !["order", "service"].includes(source.kind)
        || !approved && JSON.stringify(contractPricing.originalAmounts) !== JSON.stringify(BillingTotals.parse(parsed.amounts))
        : source.kind !== "order" || Boolean(benefits) !== Boolean(measuredBenefits) || billing.unit !== "tonne" || billing.measurements.weightTonnes !== contractPricing.actualTonnes
        || contractPricing.projectId !== (parsed.project?.projectId ?? null)
        || compare(decimal(contractPricing.actualTonnes), decimal(contractPricing.effectiveTonnes)) !== 0)))
      settlementConflict("原合同价格性质、实测范围与本笔费用金额依据不一致");
    if (parsed.amountAuthority === "core_calculation" && billing.status !== "ready") settlementConflict("实际计费数量或税务金额尚未核明");
    if (!parsed.amountEvidence.trim()) settlementConflict("实际金额缺少原计算或合法外部核实依据");
    if (benefits && (benefits.tenantId !== context.access.tenantId || benefits.enterpriseId !== context.enterprise.id || parsed.direction !== "receivable"
      || benefits.customerId !== parsed.counterpartyId || !measuredBenefits
      && JSON.stringify(benefits.calculation.lines.find(line => line.lineId === billing.lineId)) !== JSON.stringify(billing))) settlementConflict("原优惠快照不属于该客户、企业或原费用行");
    if (parsed.amountAuthority === "core_calculation") {
      const expected = measuredBenefits && benefits && billing.status === "ready" ? assertMeasuredBenefitAllocation(benefits, billing, measuredBenefits)
        : benefits ? benefits.lines.find(line => line.lineId === billing.lineId)?.discounted : billing.amounts;
      if (!expected || JSON.stringify(BillingTotals.parse(expected)) !== JSON.stringify(BillingTotals.parse(parsed.amounts))) settlementConflict("实际费用金额须采用原计算及原行优惠分摊快照");
    }
    if (!billing.snapshot || billing.snapshot.tenantId !== context.access.tenantId || billing.snapshot.enterpriseId !== context.enterprise.id
      || source.kind !== "claim" && billing.snapshot.rule.direction !== (parsed.direction === "receivable" ? "sales" : "purchase")) settlementConflict("实际费用的计费版本或方向不属于当前企业");
    const counterparty = await context.store.directory.party(context.enterprise.id, parsed.counterpartyId);
    if (source.kind === "claim") {
      const basis = assertClaimChargeIdentity(parsed)!;
      await assertClaimChargeAuthority(context, this.runner.sources, parsed);
      const current = await this.runner.sources.claimBasis!(context.store, context.access, context.enterprise.id, source.id);
      if (JSON.stringify(current) !== JSON.stringify(basis)) settlementConflict("理赔原确认版本已变化，须重新读取费用依据");
      if (!counterparty || counterparty.kind !== claimParties(basis).partyKind || billing.snapshot!.charge.category !== "compensation"
        || parsed.amountAuthority !== "verified_external" || parsed.benefits !== null || billing.status !== "ready"
        || JSON.stringify(billing.amounts) !== JSON.stringify(parsed.amounts)
        || billing.snapshot!.rule.direction !== (basis.direction === "customer_compensation" ? "sales" : "purchase")
        || billing.snapshot!.seller.registrationCode !== parsed.seller.registrationCode)
        settlementConflict("理赔费用须使用独立核定的赔付科目和实际价税依据，不能套运输优惠或方向推定主体");
    } else {
      if (parsed.claim || !counterparty || counterparty.state === "deleted" || counterparty.kind !== (parsed.direction === "receivable" ? "customer" : "carrier")) settlementConflict("交易对方未关联本企业原客户或供应商");
      const own = parsed.direction === "receivable" ? parsed.seller : parsed.buyer, other = parsed.direction === "receivable" ? parsed.buyer : parsed.seller;
      if (own.enterpriseId !== context.enterprise.id || own.registrationCode !== context.enterprise.creditCode || own.directoryPartyId !== null
        || other.directoryPartyId !== parsed.counterpartyId || other.registrationCode !== counterparty!.registrationCode || other.kind !== counterparty!.entityKind
        || other.enterpriseId !== counterparty!.linkedEnterpriseId || other.enterpriseId === context.enterprise.id) settlementConflict("买卖双方与原法律主体关系不符，自营成本须单独分摊");
    }
    return { ...parsed, ...(contractPricing ? { contractPricing } : {}), ...(parsed.project ? { project: FinancialProjectSnapshot.parse(parsed.project) } : {}), source: FeeSourceReference.parse(parsed.source), business: BusinessReference.parse(parsed.business),
      seller: LegalPartySnapshot.parse(parsed.seller), buyer: LegalPartySnapshot.parse(parsed.buyer), billing, benefits, amounts: BillingTotals.parse(parsed.amounts) };
  }
  private fingerprint(value: SettlementFeeFact) {
    return createHash("sha256").update(JSON.stringify({ source: value.source, tradeId: value.tradeId, business: value.business, direction: value.direction,
      counterpartyId: value.counterpartyId, seller: value.seller, buyer: value.buyer, billing: value.billing, benefits: value.benefits, amounts: value.amounts,
      amountAuthority: value.amountAuthority, amountEvidence: value.amountEvidence, occurredAt: value.occurredAt, dueAt: value.dueAt,
      ...(value.cancelledCommissionFee ? { cancelledCommissionFee: value.cancelledCommissionFee } : {}),
      ...(value.contractPricing ? { contractPricing: value.contractPricing } : {}),
      ...(value.claim ? { claim: value.claim } : {}),
      segmentId: value.segmentId, waybillId: value.waybillId, jobId: value.jobId, ...(value.project ? { project: value.project } : {}) })).digest("hex");
  }
  private fields(source: SettlementFeeFact) {
    const snapshot = source.billing.snapshot!;
    return { tradeId: source.tradeId, business: source.business, project: source.project ?? null, source: source.source, segmentId: source.segmentId, waybillId: source.waybillId,
      jobId: source.jobId, counterpartyId: source.counterpartyId, direction: source.direction, seller: source.seller, buyer: source.buyer, currency: "CNY",
      chargeDefinitionId: snapshot.charge.id, chargeName: snapshot.charge.name, accountCode: source.direction === "receivable" ? snapshot.charge.revenueAccount : snapshot.charge.expenseAccount,
      billing: source.billing, benefits: source.benefits, amounts: source.amounts, amountAuthority: source.amountAuthority, amountEvidence: source.amountEvidence,
      ...(source.contractPricing ? { contractPricing: source.contractPricing } : {}),
      ...(source.claim ? { claim: source.claim } : {}),
      sourceFingerprint: this.fingerprint(source), occurredAt: source.occurredAt, dueAt: source.dueAt };
  }
  private async confirmTrade(context: SettlementContext, source: SettlementFeeFact) {
    const fingerprint = tradeFingerprint(source);
    const previous = await context.store.settlements.trade(source.tradeId);
    if (previous && previous.fingerprint !== fingerprint) settlementConflict("同一交易双方事实或价税不一致，请核原委托确认");
    if (!previous) await context.store.settlements.saveTrade(TradeLinkSchema.parse({ id: source.tradeId, tenantId: context.access.tenantId,
      seller: source.seller, buyer: source.buyer, source: source.source, currency: "CNY", amounts: source.amounts, fingerprint,
      evidence: source.evidence, createdAt: this.runner.clock().toISOString() }));
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = PrepareCharge.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", "charge-prepare", parsed, context => this.prepareIn(context, parsed));
  }
  private async preparationIn(context: SettlementContext, reference: FeeSourceReference, revisedFixedTotal?: RevisedFixedTotal) {
    const principal = context.access.principal;
    if (principal?.audience !== "operator" || principal.subjectId !== context.access.userId || principal.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "费用准备须沿原当前营运身份办理");
    await this.runner.authorize(context, "settlements:prepare", true);
    if (!["active", "suspended"].includes(context.enterprise.state)) settlementConflict("企业尚未开通，不能准备实际费用");
    const source = await this.source(context, FeeSourceReference.parse(reference), revisedFixedTotal), previous = await context.store.settlements.chargeBySource(context.enterprise.id, reference);
    const fingerprint = this.fingerprint(source);
    if (previous && (previous.sourceFingerprint !== fingerprint || previous.state === "void")) settlementConflict(previous.state === "confirmed"
      ? "原来源已有已确认费用，变更须追加调整" : "原来源已有待确认记录，请读取原修订后刷新草稿依据");
    return { source, previous, fingerprint };
  }
  /** 同原Native只读预检，复用完整来源/计价/主体校验，不通过保存再回滚模拟预览。 */
  async previewIn(context: SettlementContext, reference: FeeSourceReference) {
    const { source, previous, fingerprint } = await this.preparationIn(context, reference);
    return ChargePreparation.parse({ source: source.source, sourceFingerprint: fingerprint, business: source.business, direction: source.direction,
      counterpartyId: source.counterpartyId, chargeName: source.billing.snapshot!.charge.name, currency: "CNY", amounts: source.amounts,
      existing: previous ? { id: previous.id, revision: previous.revision, state: previous.state } : null });
  }
  /** 原已核身份写事务参加者；调用者负责在同一事务提交原操作收据。 */
  async prepareIn(context: SettlementContext, input: unknown, expectedSourceFingerprint?: string) {
    const parsed = PrepareCharge.parse(input), { source, previous, fingerprint } = await this.preparationIn(context, parsed.source, parsed.revisedFixedTotal);
    if (expectedSourceFingerprint !== undefined && expectedSourceFingerprint !== fingerprint)
      throw new MultimodalError("revision_conflict", "实际费用依据已变化，请重新预检后准备");
    const value = previous ?? ChargeSchema.parse({ ...this.runner.stamp(context), ...this.fields(source), state: "draft", confirmedAt: null,
      confirmedBy: null, evidence: parsed.evidence, deductibleTax: null, taxEvidence: null });
    if (!previous) await context.store.settlements.saveCharge(value, 0);
    const result = { kind: "charge" as const, value, adjustment: null, evidence: parsed.evidence };
    // 普通准备和导入共用此提交边界；已有来源也不能延续中途撤销的业务权限。
    await assertSettlementReceiptAuthority(context, this.runner.sources, result);
    const current = await this.runner.context(context.store, context.access, context.enterprise.id);
    await this.runner.authorize(current, "settlements:prepare", true);
    if (!["active", "suspended"].includes(current.enterprise.state)) settlementConflict("企业尚未开通，不能准备实际费用");
    return result;
  }
  refresh(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = RefreshCharge.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", `charge-refresh:${id}`, parsed, async context => {
      const previous = await this.findForChange(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state === "confirmed") settlementConflict("已确认费用不能刷新原依据，须追加调整");
      const originalApproval = recordedFixedTotal(previous);
      if (previous.noReceivable && (!isNoReceivableCharge(previous) || !originalApproval || !parsed.revisedFixedTotal
        || !isNewFixedTotalApproval(originalApproval, parsed.revisedFixedTotal)))
        return settlementConflict("已核定无应收的原费用须有新一次双方确认凭据方可刷新，原核定收据保留");
      const source = await this.source(context, previous.source, parsed.revisedFixedTotal ?? originalApproval);
      const { noReceivable: _precedingDecision, ...original } = previous;
      const value = ChargeSchema.parse({ ...original, ...this.runner.stamp(context, previous), ...this.fields(source), state: "draft",
        confirmedAt: null, confirmedBy: null, evidence: parsed.evidence, deductibleTax: null, taxEvidence: null });
      await context.store.settlements.saveCharge(value, previous.revision); return { kind: "charge", value, adjustment: null, evidence: parsed.evidence };
    });
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = DecideCharge.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:confirm", `charge-${parsed.decision}:${id}`, parsed, async context => {
      const previous = await this.findForChange(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (parsed.decision === "retain_fixed_total") {
        const repository = context.store.settlements, adjustments = await repository.adjustments(enterpriseId, id);
        await assertLatestFixedTotalRetentionIn(context, previous, adjustments, parsed.revisedFixedTotal);
        const stamp = this.runner.stamp(context, previous);
        const value = ChargeSchema.parse({ ...previous, ...stamp, retainedFixedTotals: [...previous.retainedFixedTotals ?? [], {
          operationId: parsed.operationId, chargeRevision: stamp.revision, actorId: stamp.updatedBy, recordedAt: stamp.updatedAt,
          revisedFixedTotal: parsed.revisedFixedTotal, evidence: parsed.evidence }] });
        if (!validRetainedFixedTotals(value)) return settlementConflict("本次双方核价时间或原财务版本不符");
        await repository.saveCharge(value, previous.revision);
        const result = { kind: "charge" as const, value, adjustment: null, evidence: parsed.evidence };
        await assertSettlementReceiptAuthority(context, this.runner.sources, result);
        await this.runner.authorize(await this.runner.context(context.store, context.access, enterpriseId), "settlements:confirm", true);
        return result;
      }
      if (parsed.decision === "confirm_due") {
        if (previous.state !== "confirmed" || previous.dueAt !== null || previous.source.kind === "claim")
          return settlementConflict("只可补充原到期待核的已确认普通费用；已约定期限和理赔继续沿原合同或理赔办理");
        const repository = context.store.settlements, preceding = (await readChargeDue(repository, previous)) ?? undefined;
        this.runner.expected(preceding, parsed.expectedDueRevision);
        if (preceding && parsed.basis.kind !== "bilateral_confirmation") return settlementConflict("更正已核期限须有新的双方确认依据");
        const value = ChargeDueSchema.parse({ ...this.runner.stamp(context), revision: (preceding?.revision ?? 0) + 1, chargeId: previous.id, chargeRevision: previous.revision,
          tradeId: previous.tradeId, previousId: preceding?.id ?? null, dueAt: chargeDueInstant(parsed.basis), basis: parsed.basis, evidence: parsed.evidence });
        assertChargeDue(previous, value);
        await repository.appendChargeDue(value);
        const result = { kind: "charge_due" as const, value };
        await assertSettlementReceiptAuthority(context, this.runner.sources, result);
        await this.runner.authorize(await this.runner.context(context.store, context.access, enterpriseId), "settlements:confirm", true);
        return result;
      }
      if (previous.state !== "draft") settlementConflict("已确认费用只能追加调整，不能覆盖或作废原值");
      if (parsed.decision !== "void") {
        const source = await this.source(context, previous.source, recordedFixedTotal(previous));
        if (previous.sourceFingerprint !== this.fingerprint(source)) settlementConflict("实际费用来源已经变化，请先刷新并核对草稿依据");
        if (parsed.decision === "confirm") {
          if (source.amounts.gross === "0.00") return settlementConflict("双方已核准包干零元，请使用核定无应收；不能确认零元债权");
          await this.confirmTrade(context, source);
        } else {
          if (!isZeroFixedTotal(recordedFixedTotal(previous))) return settlementConflict("只有经双方核准的原包干零额可核定为无应收");
          const repository = context.store.settlements;
          if (await repository.trade(previous.tradeId) || (await repository.adjustments(enterpriseId, id)).length
            || (await repository.revenues(enterpriseId, id)).length || (await repository.allocations(enterpriseId, { chargeId: id })).length
            || (await repository.statementsForCharge(enterpriseId, id)).length)
            return settlementConflict("原费用已有入账、收入、核销或账单，须沿原反向处理，不能核定为未成立债权");
        }
      }
      const value = ChargeSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: parsed.decision === "confirm" ? "confirmed" : "void",
        confirmedAt: parsed.decision === "confirm" ? this.runner.clock().toISOString() : null, confirmedBy: parsed.decision === "confirm" ? context.access.userId : null,
        ...(parsed.decision === "confirm_no_receivable" ? { noReceivable: { operationId: parsed.operationId, evidence: parsed.evidence } } : {}) });
      if (value.noReceivable && !isNoReceivableCharge(value)) return settlementConflict("无应收核定与本笔原费用、价税或财务办理时间不一致");
      await context.store.settlements.saveCharge(value, previous.revision);
      const result = { kind: "charge" as const, value, adjustment: null, evidence: parsed.evidence };
      await assertSettlementReceiptAuthority(context, this.runner.sources, result);
      const current = await this.runner.context(context.store, context.access, enterpriseId);
      await this.runner.authorize(current, "settlements:confirm", true);
      if (!["active", "suspended"].includes(current.enterprise.state)) settlementConflict("企业尚未开通，不能确认实际账务");
      return result;
    });
  }
  adjust(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ChargeAdjustmentCommand.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:confirm", `charge-adjust:${id}`, parsed, async context => {
      const previous = await this.findForChange(context, id), recorded = "basis" in parsed ? parsed : undefined;
      const sourceId = "sourceId" in parsed ? parsed.sourceId : verifiedAdjustmentSourceId(context.access.tenantId, enterpriseId, id, parsed.basis.reference);
      const existing = await context.store.settlements.adjustmentBySource(enterpriseId, id, sourceId);
      if (existing) {
        if (recorded || existing.recordedBasis) settlementConflict("该确认凭据已在原费用入账，请核对原调整和操作号");
        return { kind: "charge", value: previous, adjustment: existing, evidence: parsed.evidence };
      }
      this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "confirmed") settlementConflict("仅已确认实际费用可以调整");
      let fact: Pick<SettlementAdjustmentFact, "kind" | "amounts" | "reason" | "occurredAt">;
      if (recorded) {
        if (previous.source.kind === "claim") settlementConflict("理赔金额须沿原理赔确认事实调整");
        const now = this.runner.clock().getTime(), original = Date.parse(previous.occurredAt), effective = Date.parse(recorded.occurredAt);
        const confirmed = recorded.basis.kind === "counterparty_confirmation" ? Date.parse(recorded.basis.confirmedAt) : null;
        if (effective < original || effective > now || confirmed !== null && confirmed > now)
          settlementConflict("调整发生时间须在原费用发生后且不晚于当前，对方确认须已经发生");
        fact = recorded;
      } else {
        const read = this.runner.sources.adjustment;
        if (!read) return settlementConflict("尚未接入已确认费用变更依据");
        const observed = await read(context.store, context.access, enterpriseId, id, sourceId);
        if (!observed || observed.tenantId !== context.access.tenantId || observed.enterpriseId !== enterpriseId || observed.chargeId !== id
          || observed.sourceId !== sourceId || observed.state !== "confirmed") return settlementConflict("费用调整缺少原确认事实");
        fact = observed;
      }
      requireBalancedAmounts(fact.amounts); requirePositiveAmount(fact.amounts.gross);
      const adjustments = await context.store.settlements.adjustments(enterpriseId, id);
      if (recorded?.quantityChange && (recorded.kind !== "credit" || recorded.basis.kind !== "counterparty_confirmation"))
        settlementConflict("关联原合同减量须填写双方确认的实际价税冲减及确认凭据");
      const quantityChange = recorded?.quantityChange
        ? await assertChargeQuantityChangeIn(context, previous, adjustments, recorded.quantityChange, recorded.occurredAt) : undefined;
      const adjustment = ChargeAdjustmentSchema.parse({ ...this.runner.stamp(context), chargeId: id, kind: fact.kind, amounts: fact.amounts,
        reason: fact.reason, occurredAt: fact.occurredAt, sourceId, evidence: parsed.evidence, ...(recorded ? { recordedBasis: {
          chargeRevision: previous.revision, tradeId: previous.tradeId, business: previous.business, direction: previous.direction,
          counterpartyId: previous.counterpartyId, basis: recorded.basis, ...(quantityChange ? { quantityChange } : {})
        } } : {}) });
      const amounts = chargeAmounts(previous, [...adjustments, adjustment]);
      if (revenueNet(await context.store.settlements.revenues(enterpriseId, id)) > moneyCents(amounts.net)) settlementConflict("请先冲减关联收入确认，再降低服务净额");
      const taxBasisChanged = previous.direction === "payable" && moneyCents(adjustment.amounts.tax) > 0n;
      if (!taxBasisChanged && previous.deductibleTax !== null && moneyCents(previous.deductibleTax) > moneyCents(amounts.tax)) settlementConflict("请先核实原成本抵扣税额，再办理该税额冲减");
      await context.store.settlements.appendAdjustment(adjustment);
      // 新税额须由原抵扣确认动作重新核定；原收据仍保留调整前的税务依据。
      const value = ChargeSchema.parse({ ...previous, ...this.runner.stamp(context, previous),
        ...(taxBasisChanged ? { deductibleTax: null, taxEvidence: null } : {}) }); await context.store.settlements.saveCharge(value, previous.revision);
      if (value.direction === "receivable" && adjustment.kind === "credit") context.postedChargeCreditId = adjustment.id;
      return { kind: "charge", value, adjustment, evidence: parsed.evidence };
    });
  }
  setDeductibleTax(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = SetDeductibleTax.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:confirm", `cost-tax:${id}`, parsed, async context => {
      const previous = await this.findForChange(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "confirmed" || previous.direction !== "payable") settlementConflict("仅采购实际费用需要确认成本抵扣税额");
      const amounts = chargeAmounts(previous, await context.store.settlements.adjustments(enterpriseId, id));
      if (moneyCents(parsed.deductibleTax) > moneyCents(amounts.tax)) settlementConflict("可抵扣税额不能超过原业务税额");
      let deductionBasis;
      if (parsed.invoiceEvidence) {
        const read = this.runner.sources.deductibleInvoice;
        if (!read) return settlementConflict("原来票抵扣核对尚未接入");
        const original = await read(context, previous, parsed.invoiceEvidence);
        if (original.tenantId !== previous.tenantId || original.enterpriseId !== enterpriseId || original.chargeId !== id
          || original.chargeRevision !== previous.revision) return settlementConflict("所选票据依据与当前原应付费用不一致");
        const matchedTaxLimit = SetDeductibleTax.shape.deductibleTax.parse(original.matchedTaxLimit);
        if (moneyCents(parsed.deductibleTax) > moneyCents(matchedTaxLimit)) return settlementConflict("核准抵扣额超过所选来票在本费用的有效匹配税额");
        deductionBasis = { references: parsed.invoiceEvidence, matchedTaxLimit };
      }
      const value = ChargeSchema.parse({ ...previous, ...this.runner.stamp(context, previous), deductibleTax: parsed.deductibleTax, taxEvidence: parsed.evidence });
      await context.store.settlements.saveCharge(value, previous.revision);
      return { kind: "charge", value, adjustment: null, evidence: parsed.evidence, ...(deductionBasis ? { deductionBasis } : {}) };
    });
  }
  recognize(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = RecognizeRevenue.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:revenue", "revenue-recognize", parsed, async context => {
      const charge = await this.findForChange(context, parsed.chargeId); requirePositiveAmount(parsed.amountNet);
      assertRevenueRegions(parsed);
      if (Date.parse(parsed.recognizedAt) > this.runner.clock().getTime()) settlementConflict("不能提前确认未来收入");
      if (charge.state !== "confirmed" || charge.direction !== "receivable") settlementConflict("收入确认须关联已确认对客服务费用");
      if (!this.runner.sources.performance) settlementConflict("尚未接入实际履约节点，不能凭收款或发票确认收入");
      const fact = await this.runner.sources.performance!(context.store, context.access, enterpriseId, charge.id, parsed.performanceId);
      if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.chargeId !== charge.id || fact.performanceId !== parsed.performanceId
        || !RevenueRecognitionSchema.shape.recognizedAt.safeParse(fact.completedAt).success || !fact.evidence.trim()
        || Date.parse(fact.completedAt) > Date.parse(parsed.recognizedAt)) settlementConflict("收入确认日期或原服务履约节点不符");
      const performanceBasis = fact!.basis ? RevenuePerformanceBasis.parse(fact!.basis) : undefined;
      if (performanceBasis && (performanceBasis.chargeId !== charge.id || performanceBasis.chargeRevision !== charge.revision
        || performanceBasis.orderId !== charge.business.id || performanceBasis.source.id !== parsed.performanceId
        || performanceBasis.source.completedAt !== fact!.completedAt || performanceBasis.maximumRecognizableNet !== fact!.maximumRecognizableNet
        || !["order", "service", "commission"].includes(charge.source.kind)
        || performanceBasis.contract.kind !== (charge.source.kind === "commission" ? "commission" : "quote")
        || performanceBasis.contract.kind === "commission" && performanceBasis.contract.id !== charge.source.id
        || (performanceBasis.source.kind === "service_delivery") !== (charge.business.kind === "service")))
        settlementConflict("原收入履约快照与费用、确认修订或净额上限不符");
      const revenues = await context.store.settlements.revenues(enterpriseId, charge.id), amounts = chargeAmounts(charge, await context.store.settlements.adjustments(enterpriseId, charge.id));
      const total = revenueNet(revenues) + moneyCents(parsed.amountNet), stage = revenueNet(revenues.filter(value => value.performanceId === parsed.performanceId)) + moneyCents(parsed.amountNet);
      if (total > moneyCents(amounts.net) || stage > moneyCents(fact!.maximumRecognizableNet)) settlementConflict("累计收入超过实际服务净额或本履约节点可确认净额");
      const value = RevenueRecognitionSchema.parse({ ...this.runner.stamp(context), chargeId: charge.id, kind: "recognize", originalId: null,
        performanceId: parsed.performanceId, amountNet: parsed.amountNet, recognizedAt: parsed.recognizedAt, evidence: parsed.evidence,
        ...(parsed.regions ? { regions: parsed.regions } : {}),
        ...(performanceBasis ? { performanceBasis } : {}) });
      await context.store.settlements.appendRevenue(value); return { kind: "revenue", value };
    });
  }
  reverseRevenue(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ReverseRevenue.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:revenue", "revenue-reverse", parsed, async context => {
      const original = await context.store.settlements.revenue(enterpriseId, parsed.originalId); requirePositiveAmount(parsed.amountNet);
      if (!original || original.kind !== "recognize") settlementConflict("收入冲减须关联原正向确认");
      await this.findForChange(context, original!.chargeId);
      if (Date.parse(parsed.recognizedAt) > this.runner.clock().getTime() || Date.parse(parsed.recognizedAt) < Date.parse(original!.recognizedAt)) settlementConflict("收入冲减日期须在原确认之后且不晚于当前时间");
      const reversals = (await context.store.settlements.revenues(enterpriseId, original!.chargeId)).filter(value => value.originalId === parsed.originalId);
      if (reversals.reduce((sum, value) => sum + moneyCents(value.amountNet), 0n) + moneyCents(parsed.amountNet) > moneyCents(original!.amountNet)) settlementConflict("冲减超过原收入剩余确认净额");
      const regions = reversalRegions(original!, reversals, parsed);
      const value = RevenueRecognitionSchema.parse({ ...this.runner.stamp(context), chargeId: original!.chargeId, kind: "reverse", originalId: original!.id,
        performanceId: original!.performanceId, amountNet: parsed.amountNet, recognizedAt: parsed.recognizedAt, evidence: parsed.evidence,
        ...(regions ? { regions } : {}),
        ...(original!.performanceBasis ? { performanceBasis: original!.performanceBasis } : {}) });
      await context.store.settlements.appendRevenue(value); return { kind: "revenue", value };
    });
  }
}
