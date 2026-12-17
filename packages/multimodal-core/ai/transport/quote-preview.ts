/** T08 复用原企业计价／权益预览；只读询价或报价来源，不生成报价、占券或金融结果。 */
import type { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { BillingCalculationSchema, type BillingCalculation, type CalculateBilling } from "../../src/billing/contracts";
import { BenefitPreviewSchema, type BenefitPreview } from "../../src/benefits/contracts";
import { InquiryView, OrderDocumentSchema } from "../../src/orders/contracts";
import type { QuotePreviewInput } from "./contracts";
import type { TransportToolCall } from "./ports";

const unavailable = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
const changed = (): never => { throw new MultimodalError("revision_conflict", "原询价、报价或计价来源已变化，请重新读取"); };
function assertCalculation(call: TransportToolCall, enterpriseId: string, calculation: BillingCalculation, request?: z.infer<typeof CalculateBilling>) {
  if (calculation.tenantId !== call.principal.tenantId || calculation.enterpriseId !== enterpriseId || calculation.direction !== "sales")
    return denied("试价结果不属于当前企业销售范围");
  if (new Set(calculation.lines.map(line => line.lineId)).size !== calculation.lines.length) return unavailable("原计价费用行重复");
  if (request && (request.lines.length !== calculation.lines.length || request.lines.some(line => {
    const original = calculation.lines.find(value => value.lineId === line.lineId);
    return !original || original.ruleId !== line.ruleId || requestFingerprint(original.measurements) !== requestFingerprint(line.measurements);
  }))) return unavailable("原计价结果与本次明确条件不符");
}
function calculationProjection(calculation: BillingCalculation, offset: number, limit: number) {
  const rows = calculation.lines.map(line => { const { evidence: _evidence, ...measurements } = line.measurements; return ({ lineId: line.lineId, ruleId: line.ruleId, status: line.status, measurements,
    amounts: line.amounts, reasons: line.status === "unavailable" ? line.reasons : [],
    ...(line.status === "ready" ? { unit: line.unit, quantity: line.quantity, pricing: {
      ruleVersion: line.snapshot.ruleVersion, chargeId: line.snapshot.charge.id, chargeRevision: line.snapshot.charge.revision,
      taxId: line.snapshot.tax.id, taxVersion: line.snapshot.tax.version, taxTreatment: line.snapshot.tax.treatment,
      taxRate: line.snapshot.tax.rate, validFrom: line.snapshot.rule.validFrom, validUntil: line.snapshot.rule.validUntil,
      validityBasis: "original_pricing_snapshot" } } : {}) }); });
  return { status: calculation.status, currency: calculation.currency, calculatedAt: calculation.calculatedAt,
    totals: calculation.totals, knownTotals: calculation.knownTotals,
    page: { rows: rows.slice(offset, offset + limit), total: rows.length, offset, limit, hasMore: offset + limit < rows.length } };
}
function benefitsProjection(value: BenefitPreview, offset: number, limit: number) {
  return { state: "original_quote_preview" as const, basisFingerprint: value.basisFingerprint,
    original: value.original, discountGross: value.discountGross, candidateTotals: value.discounted,
    couponReferences: value.couponSnapshots.map(coupon => ({ id: coupon.id, revision: coupon.revision })),
    page: { rows: value.lines.slice(offset, offset + limit), total: value.lines.length,
      offset, limit, hasMore: offset + limit < value.lines.length } };
}

export async function previewTransportQuote(value: z.infer<typeof QuotePreviewInput>, call: TransportToolCall, maxSourceRows: number) {
  if (call.principal.audience !== "operator") return denied("企业试价不能借客户身份读取内部销售规则");
  const { enterpriseId, offset } = value, limit = Math.min(value.limit, maxSourceRows), missing: string[] = [];
  let calculation: BillingCalculation, benefits: BenefitPreview | null = null;
  let basis: "current_rules_for_inquiry" | "current_rules_for_saved_draft" | "original_quote_calculation";
  if (value.kind === "inquiry") {
    if (!call.services.billing) return unavailable("当前 Task 未装配原企业计价服务");
    const read = async () => {
      const source = InquiryView.parse(await call.services.orders.inquiry(call.principal, enterpriseId, value.id));
      if (source.inquiry.id !== value.id || source.inquiry.enterpriseId !== enterpriseId || source.inquiry.tenantId !== call.principal.tenantId
        || source.share.tenantId !== call.principal.tenantId || source.share.id !== source.inquiry.shareId
        || source.share.demandId !== source.inquiry.demandId) return denied("原询价来源或企业范围不符");
      if (source.inquiry.revision !== value.expectedRevision) return changed();
      if (source.inquiry.state !== "invited" || source.share.state !== "open") return unavailable("原询价或需求份额已停止新报价");
      return source;
    };
    const source = await read();
    calculation = BillingCalculationSchema.parse(await call.services.billing.calculate(call.principal, enterpriseId, value.query));
    assertCalculation(call, enterpriseId, calculation, value.query);
    call.signal.throwIfAborted(); await call.revalidate();
    if (requestFingerprint(await read()) !== requestFingerprint(source)) return changed();
    basis = "current_rules_for_inquiry";
    if (value.couponIds.length) missing.push("未保存报价的候选优惠原参加者尚未接通，优惠及折后金额保持未知");
  } else {
    const read = async () => {
      const document = OrderDocumentSchema.parse(await call.services.orders.get(call.principal, "quote", value.id, "enterprise", enterpriseId));
      if (document.kind !== "quote" || document.value.id !== value.id || document.value.enterpriseId !== enterpriseId
        || document.value.tenantId !== call.principal.tenantId) return denied("原报价来源或企业范围不符");
      if (document.value.revision !== value.expectedRevision) return changed();
      if (!["draft", "under_review", "approved"].includes(document.value.state)) return unavailable("原报价不再接受新试价或候选优惠");
      return document.value;
    };
    const quote = await read();
    if (quote.calculation) {
      calculation = BillingCalculationSchema.parse(quote.calculation); basis = "original_quote_calculation";
      assertCalculation(call, enterpriseId, calculation);
      if (calculation.status === "ready") {
        if (!call.services.benefits) return unavailable("当前 Task 未装配原报价权益预览服务");
        benefits = BenefitPreviewSchema.parse(await call.services.benefits.preview(call.principal, enterpriseId, { quoteId: quote.id, couponIds: value.couponIds }));
        if (benefits.tenantId !== call.principal.tenantId || benefits.enterpriseId !== enterpriseId || benefits.quoteId !== quote.id
          || benefits.quoteRevision !== quote.revision || benefits.customerId !== quote.customerId
          || requestFingerprint(benefits.calculation) !== requestFingerprint(calculation)
          || requestFingerprint([...benefits.couponSnapshots.map(coupon => coupon.id)].sort()) !== requestFingerprint([...value.couponIds].sort()))
          return unavailable("原优惠预览与本次报价、版本或选券不符");
      }
    } else {
      if (quote.state !== "draft" || !call.services.billing) return unavailable("原报价缺少已核计价或当前 Task 未装配计价服务");
      const query = { direction: "sales" as const, lines: quote.lines.map(line => line.billingInput) };
      calculation = BillingCalculationSchema.parse(await call.services.billing.calculate(call.principal, enterpriseId, query));
      assertCalculation(call, enterpriseId, calculation, query); basis = "current_rules_for_saved_draft";
      if (Date.parse(quote.validUntil) <= Date.parse(calculation.calculatedAt)) missing.push("原草稿已到有效截止，不能作为可发送报价");
      if (value.couponIds.length) missing.push("原草稿尚无已保存计价，候选优惠原参加者未接此来源，折后金额保持未知");
    }
    call.signal.throwIfAborted(); await call.revalidate();
    if (requestFingerprint(await read()) !== requestFingerprint(quote)) return changed();
  }
  if (calculation.status !== "ready") missing.push("原计价依据未齐，完整金额及候选优惠不可确认");
  return { kind: value.kind, enterpriseId, source: { kind: value.kind, id: value.id, revision: value.expectedRevision },
    status: missing.length ? "incomplete" as const : "ready" as const, basis,
    calculation: calculationProjection(calculation, offset, limit),
    benefits: benefits ? benefitsProjection(benefits, offset, limit) : { state: value.couponIds.length ? "not_connected" as const : "not_requested" as const,
      discountGross: null, candidateTotals: null }, missing,
    businessEffect: "none" as const,
    measurementBasis: "declared_quote_conditions_not_physical_receipt" as const,
    limitation: "原计费或候选优惠观察不替换已发送报价及原优惠占用；正式发送和接受仍沿原业务动作。" };
}
