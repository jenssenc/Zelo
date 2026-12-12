/** 向原权益模块提供同事务的报价和成交事实；不授权限、不补造取消或奖励事实。 */
import { MultimodalError } from "../contracts";
import type { BenefitsSources, BenefitsStore } from "../benefits/ports";
import type { OrdersRepository } from "./ports";
import { toBenefitQuoteFacts } from "./rules";
function ordersIn(store: BenefitsStore) {
  const orders = (store as BenefitsStore & { orders?: OrdersRepository }).orders;
  if (!orders) throw new MultimodalError("state_conflict", "原报价仓储尚未装配到本次权益事务"); return orders;
}
export const orderBenefitSources: Pick<BenefitsSources, "quote" | "acceptance"> = {
  async quote(store, access, enterpriseId, quoteId) {
    const value = await ordersIn(store).get("quote", quoteId);
    if (!value || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId) return undefined;
    return toBenefitQuoteFacts(value);
  },
  async acceptance(store, access, enterpriseId, quoteId) {
    const orders = ordersIn(store), quote = await orders.get("quote", quoteId);
    if (!quote || quote.tenantId !== access.tenantId || quote.enterpriseId !== enterpriseId || quote.state !== "accepted") return undefined;
    const order = await orders.acceptedOrder(quote.shareId), share = await orders.get("share", quote.shareId);
    if (!order || !share || share.state !== "accepted" || share.acceptedQuoteId !== quoteId || share.orderId !== order.id || order.state !== "customer_confirmed"
      || order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId || order.quoteId !== quoteId || order.quoteVersion !== quote.version
      || order.customerId !== quote.customerId || order.acceptedBy !== quote.customerUserId || !order.acceptanceEvidence) return undefined;
    return { tenantId: access.tenantId, enterpriseId, quoteId, quoteRevision: quote.revision, customerId: quote.customerId, orderId: order.id, orderKind: order.kind, evidence: order.acceptanceEvidence };
  }
};
