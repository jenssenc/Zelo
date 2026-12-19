/** 失去原份额的报价沿原状态失效并释放原权益；不另开操作、不撤销已成交合同。 */
import { QuoteSchema, type Quote } from "./contracts";
import { orderConflict, type OrdersWorkflow } from "./context";
import type { OrdersContext } from "./ports";
export async function retireQuoteIn(workflow: OrdersWorkflow, context: OrdersContext, quote: Quote, evidence: string) {
  if (quote.state === "accepted") return;
  if (!["expired", "rejected", "superseded"].includes(quote.state)) {
    const retired = QuoteSchema.parse({ ...quote, ...workflow.stamp(context, quote), state: "superseded" });
    await context.store.orders.save({ kind: "quote", value: retired }, quote.revision);
  }
  if (quote.benefitReservation && quote.benefitReservation.state !== "released")
    await workflow.dependencies.benefits.releaseForQuote(context.store, context.access, quote.enterpriseId, quote.id, evidence);
}
export async function retireShareQuotesIn(workflow: OrdersWorkflow, context: OrdersContext, shareId: string, evidence: string, exceptQuoteId?: string) {
  for (const inquiry of (await context.store.orders.inquiries(shareId)).sort((left, right) => left.id.localeCompare(right.id))) {
    const latest = await context.store.orders.latestQuote(inquiry.id), published = await context.store.orders.publishedQuote(inquiry.id);
    for (const quote of [latest, published?.id === latest?.id ? undefined : published]) {
      if (!quote || quote.id === exceptQuoteId) continue;
      if (quote.tenantId !== context.access.tenantId || quote.inquiryId !== inquiry.id || quote.shareId !== shareId || quote.enterpriseId !== inquiry.enterpriseId)
        orderConflict("报价与原询价或需求份额不一致");
      await retireQuoteIn(workflow, context, quote, evidence);
    }
  }
}
