/** 失去原份额的报价沿原状态失效并释放原权益；不另开操作、不撤销已成交合同。 */
import { QuoteSchema } from "./contracts";
import type { OrdersWorkflow } from "./context";
import type { OrdersContext } from "./ports";
export async function retireShareQuotesIn(workflow: OrdersWorkflow, context: OrdersContext, shareId: string, evidence: string, exceptQuoteId?: string) {
  for (const inquiry of (await context.store.orders.inquiries(shareId)).sort((left, right) => left.id.localeCompare(right.id))) {
    const previous = await context.store.orders.latestQuote(inquiry.id);
    if (!previous || previous.id === exceptQuoteId || previous.state === "accepted") continue;
    if (!["expired", "rejected", "superseded"].includes(previous.state)) {
      const quote = QuoteSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: "superseded" });
      await context.store.orders.save({ kind: "quote", value: quote }, previous.revision);
    }
    if (previous.benefitReservation && previous.benefitReservation.state !== "released")
      await workflow.dependencies.benefits.releaseForQuote(context.store, context.access, previous.enterpriseId, previous.id, evidence);
  }
}
