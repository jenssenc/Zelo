/** 普通客户只取得本人已审核销售方案与合同字段，不投影内部审核、计费配置证据或权益原券。 */
import { z } from "zod";
import { BillingMoney, BillingTotals, BillingUnit, PricingRuleFields, BillingMeasurements } from "../billing/contracts";
import { DemandPayload, DemandSchema, DemandShareSchema, OrderSchema, QuoteSchema, RecurringDemandSchema, ServiceDelivery, type Demand, type DemandShare, type Quote } from "./contracts";
import { MultimodalError } from "../contracts";
import { payloadForShare, quoteAcceptedTotals } from "./rules";

export const CustomerQuoteLine = z.object({ lineId: z.string(), title: z.string(), demandLineIds: z.array(z.string().uuid()), ruleId: z.string().uuid(), ruleVersion: z.number().int().min(1),
  unit: BillingUnit, quantity: z.string(), measurements: BillingMeasurements.omit({ evidence: true }),
  basis: PricingRuleFields.pick({ unit: true, quantityScale: true, quantityRounding: true, quantityIncrement: true, volumetricKgPerCubicMetre: true,
    storage: true, pricing: true, minimumAmount: true, priceBasis: true, amountRounding: true }),
  original: BillingTotals, discount: BillingMoney, payable: BillingTotals }).strict();
export const CustomerQuoteSchema = QuoteSchema.pick({ id: true, tenantId: true, enterpriseId: true, revision: true, version: true, demandId: true, shareId: true, customerId: true,
  state: true, validUntil: true, planSummary: true, promisedArrivalAt: true, terms: true, customer: true, releasedAt: true, acceptedAt: true, projectScope: true, addressSnapshots: true })
  .extend({ seller: QuoteSchema.shape.seller.pick({ id: true, legalName: true, creditCode: true }),
    collectionAccount: QuoteSchema.shape.collectionAccount.pick({ id: true, accountName: true, bankName: true, accountNumber: true, currency: true, channelStatus: true }),
    payload: DemandPayload, shareRevision: z.number().int().min(1), lines: z.array(CustomerQuoteLine), totals: BillingTotals }).strict();
export const CustomerOrderSchema = OrderSchema.omit({ acceptedQuote: true, benefitReservation: true, createdBy: true, updatedBy: true })
  .extend({ acceptedQuote: CustomerQuoteSchema.nullable() }).strict();
export const CustomerOrderDocument = z.discriminatedUnion("kind", [z.object({ kind: z.literal("demand"), value: DemandSchema }).strict(),
  z.object({ kind: z.literal("share"), value: DemandShareSchema }).strict(), z.object({ kind: z.literal("template"), value: RecurringDemandSchema }).strict(),
  z.object({ kind: z.literal("quote"), value: CustomerQuoteSchema }).strict(), z.object({ kind: z.literal("order"), value: CustomerOrderSchema }).strict(),
  z.object({ kind: z.literal("delivery"), value: ServiceDelivery }).strict()]);
export const CustomerOrdersPage = z.object({ rows: z.array(CustomerOrderDocument), total: z.number().int().min(0) }).strict();
export function customerQuote(quote: Quote, demand: Demand, share: DemandShare) {
  if (!quote.releasedAt || !["approved", "accepted", "expired", "superseded"].includes(quote.state)) throw new MultimodalError("state_conflict", "该报价尚未正式发给客户");
  const totals = quoteAcceptedTotals(quote);
  return CustomerQuoteSchema.parse({ ...CustomerQuoteSchema.omit({ seller: true, collectionAccount: true, payload: true, shareRevision: true, lines: true, totals: true }).strip().parse(quote),
    seller: CustomerQuoteSchema.shape.seller.strip().parse(quote.seller), collectionAccount: CustomerQuoteSchema.shape.collectionAccount.strip().parse(quote.collectionAccount),
    payload: payloadForShare(demand.payload, share.allocations), shareRevision: share.revision, totals,
    lines: quote.lines.map(line => {
      const calculated = quote.calculation!.lines.find(value => value.lineId === line.lineId);
      if (!calculated || calculated.status !== "ready") throw new MultimodalError("state_conflict", "已审核报价缺少原计费结果");
      const discount = quote.benefitReservation?.snapshot.lines.find(value => value.lineId === line.lineId);
      return { lineId: line.lineId, title: line.title, demandLineIds: line.demandLineIds, ruleId: calculated.ruleId, ruleVersion: calculated.snapshot.ruleVersion,
        unit: calculated.unit, quantity: calculated.quantity, measurements: CustomerQuoteLine.shape.measurements.strip().parse(calculated.measurements),
        basis: CustomerQuoteLine.shape.basis.strip().parse(calculated.snapshot.rule), original: calculated.amounts, discount: discount?.discountGross ?? "0.00", payable: discount?.discounted ?? calculated.amounts };
    }) });
}
