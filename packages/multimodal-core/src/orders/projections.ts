/** 普通客户只取得本人已审核销售方案与合同字段，不投影内部审核、计费配置证据或权益原券。 */
import { z } from "zod";
import { BillingMoney, BillingTotals, BillingUnit, PricingRuleFields, BillingMeasurements } from "../billing/contracts";
import { ContractTerms, DemandPayload, DemandSchema, DemandShareSchema, OrderSchema, PaymentMilestone, QuoteSchema, RecurringDemandSchema, ServiceDelivery, type Demand, type DemandShare, type Quote } from "./contracts";
import { MultimodalError } from "../contracts";
import { payloadForShare, quoteAcceptedTotals } from "./rules";
import { TrunkFailureRelease, TrunkPhysicalDisposition } from "./trunk-failure-contracts";

export const CustomerQuoteLine = z.object({ lineId: z.string(), title: z.string(), demandLineIds: z.array(z.string().uuid()), ruleId: z.string().uuid(), ruleVersion: z.number().int().min(1),
  unit: BillingUnit, quantity: z.string(), measurements: BillingMeasurements.omit({ evidence: true }),
  basis: PricingRuleFields.pick({ unit: true, quantityScale: true, quantityRounding: true, quantityIncrement: true, volumetricKgPerCubicMetre: true,
    storage: true, pricing: true, minimumAmount: true, priceBasis: true, amountRounding: true }),
  original: BillingTotals, discount: BillingMoney, payable: BillingTotals,
  contractPricing: QuoteSchema.shape.lines.element.shape.contractPricing }).strict();
const CustomerQuoteComparisonLine = CustomerQuoteLine.pick({ lineId: true, title: true, unit: true, quantity: true, original: true, discount: true, payable: true })
  .extend({ pricingKind: z.enum(["fixed_total", "measured", "reference_estimate"]).nullable(), dueAt: PaymentMilestone.shape.dueAt }).strict();
const PreviousPublishedQuote = QuoteSchema.pick({ id: true, version: true, validUntil: true, planSummary: true, promisedArrivalAt: true })
  .extend({ totals: BillingTotals, paymentMode: ContractTerms.shape.paymentMode, paymentMilestones: z.array(PaymentMilestone).min(1).max(20),
    lines: z.array(CustomerQuoteComparisonLine).max(100) }).strict();
export const CustomerQuoteSchema = QuoteSchema.pick({ id: true, tenantId: true, enterpriseId: true, revision: true, version: true, demandId: true, shareId: true, customerId: true,
  state: true, validUntil: true, planSummary: true, promisedArrivalAt: true, terms: true, customer: true, releasedAt: true, acceptedAt: true, projectScope: true, addressSnapshots: true })
  .extend({ seller: QuoteSchema.shape.seller.pick({ id: true, legalName: true, creditCode: true }),
    collectionAccount: QuoteSchema.shape.collectionAccount.pick({ id: true, accountName: true, bankName: true, accountNumber: true, currency: true, channelStatus: true }),
    payload: DemandPayload, shareRevision: z.number().int().min(1), lines: z.array(CustomerQuoteLine), totals: BillingTotals,
    previousPublished: PreviousPublishedQuote.optional() }).strict();
export const CustomerConditionalRelease = TrunkFailureRelease.pick({ operationId: true, appliedAt: true, evidence: true, liability: true,
  refundObligation: true, releasedShare: true }).extend({ releasedCargo: TrunkFailureRelease.shape.source.shape.cargo,
    physicalDisposition: TrunkPhysicalDisposition.optional() }).strict();
export function customerConditionalRelease(value: TrunkFailureRelease | undefined) {
  return value ? CustomerConditionalRelease.parse({ ...CustomerConditionalRelease.omit({ releasedCargo: true }).strip().parse(value), releasedCargo: value.source.cargo,
    physicalDisposition: value.transport.physicalDisposition }) : undefined;
}
export const CustomerOrderSchema = OrderSchema.omit({ acceptedQuote: true, benefitReservation: true, createdBy: true, updatedBy: true, trunkFailureRelease: true })
  .extend({ acceptedQuote: CustomerQuoteSchema.nullable(), benefitReservationId: z.string().uuid().nullable(), conditionalRelease: CustomerConditionalRelease.optional() }).strict();
type CustomerDocumentBranch<TKind extends string, TValue extends z.ZodTypeAny> =
  z.ZodObject<{ kind: z.ZodLiteral<TKind>; value: TValue }, "strict">;
function customerDocumentBranch<TKind extends string, TValue extends z.ZodTypeAny>(kind: TKind, value: TValue): CustomerDocumentBranch<TKind, TValue> {
  return z.object({ kind: z.literal(kind), value }).strict();
}
// 保留各分支的严格对象以及 OpenAPI 用到的 options，公开声明只引用原 schema。
export const CustomerOrderDocument: z.ZodDiscriminatedUnion<"kind", [
  CustomerDocumentBranch<"demand", typeof DemandSchema>, CustomerDocumentBranch<"share", typeof DemandShareSchema>,
  CustomerDocumentBranch<"template", typeof RecurringDemandSchema>, CustomerDocumentBranch<"quote", typeof CustomerQuoteSchema>,
  CustomerDocumentBranch<"order", typeof CustomerOrderSchema>, CustomerDocumentBranch<"delivery", typeof ServiceDelivery>,
]> = z.discriminatedUnion("kind", [customerDocumentBranch("demand", DemandSchema), customerDocumentBranch("share", DemandShareSchema),
  customerDocumentBranch("template", RecurringDemandSchema), customerDocumentBranch("quote", CustomerQuoteSchema),
  customerDocumentBranch("order", CustomerOrderSchema), customerDocumentBranch("delivery", ServiceDelivery)]);
// 声明引用原文档联合，避免把整套报价和订单字段再展开一遍。
export const CustomerOrdersPage: z.ZodObject<{ rows: z.ZodArray<typeof CustomerOrderDocument>; total: z.ZodNumber }, "strict"> =
  z.object({ rows: z.array(CustomerOrderDocument), total: z.number().int().min(0) }).strict();
export function customerQuote(quote: Quote, demand: Demand, share: DemandShare) {
  if (!quote.releasedAt || !["approved", "accepted", "expired", "superseded"].includes(quote.state)) throw new MultimodalError("state_conflict", "该报价尚未正式发给客户");
  const totals = quoteAcceptedTotals(quote);
  return CustomerQuoteSchema.parse({ ...CustomerQuoteSchema.omit({ seller: true, collectionAccount: true, payload: true, shareRevision: true, lines: true, totals: true }).strip().parse(quote),
    seller: CustomerQuoteSchema.shape.seller.strip().parse(quote.seller), collectionAccount: CustomerQuoteSchema.shape.collectionAccount.strip().parse(quote.collectionAccount),
    payload: payloadForShare(demand.payload, share.allocations), shareRevision: share.revision, totals, lines: customerQuoteLines(quote) });
}
function customerQuoteLines(quote: Quote) {
  return quote.lines.map(line => {
    const calculated = quote.calculation!.lines.find(value => value.lineId === line.lineId);
    if (!calculated || calculated.status !== "ready") throw new MultimodalError("state_conflict", "已审核报价缺少原计费结果");
    const discount = quote.benefitReservation?.snapshot.lines.find(value => value.lineId === line.lineId);
    return { lineId: line.lineId, title: line.title, demandLineIds: line.demandLineIds, ruleId: calculated.ruleId, ruleVersion: calculated.snapshot.ruleVersion,
      unit: calculated.unit, quantity: calculated.quantity, measurements: CustomerQuoteLine.shape.measurements.strip().parse(calculated.measurements),
      basis: CustomerQuoteLine.shape.basis.strip().parse(calculated.snapshot.rule), original: calculated.amounts, discount: discount?.discountGross ?? "0.00", payable: discount?.discounted ?? calculated.amounts,
      ...(line.contractPricing ? { contractPricing: line.contractPricing } : {}) };
  });
}
export function customerPreviousPublishedQuote(quote: Quote): z.infer<typeof PreviousPublishedQuote> {
  const { id, version, validUntil, planSummary, promisedArrivalAt, terms } = quote, totals = quoteAcceptedTotals(quote);
  return PreviousPublishedQuote.parse({ id, version, validUntil, planSummary, promisedArrivalAt, totals,
    paymentMode: terms.paymentMode, paymentMilestones: terms.paymentMilestones,
    lines: customerQuoteLines(quote).map(({ lineId, title, unit, quantity, original, discount, payable, contractPricing }) =>
      ({ lineId, title, unit, quantity, original, discount, payable, pricingKind: contractPricing?.kind ?? null,
        dueAt: contractPricing?.kind === "reference_estimate" ? contractPricing.formalQuoteDueAt : contractPricing?.dueAt ?? null })) });
}
