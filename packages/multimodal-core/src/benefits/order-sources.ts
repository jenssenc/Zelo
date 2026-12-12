/** 权益复用原订单同Native授权与原事实映射；不伪造principal、不代报价/接受动作、不建立另一个执行器。 */
import { MultimodalError } from "../contracts";
import type { OrdersAccess, OrdersContext, OrdersStore } from "../orders/ports";
import type { MultimodalOrdersService } from "../orders/service";
import { toBenefitQuoteFacts } from "../orders/rules";
import { orderBenefitSources } from "../orders/sources";
import type { BenefitsAccess, BenefitsSources, BenefitsStore } from "./ports";

function orderContext(store: BenefitsStore, access: BenefitsAccess): OrdersContext {
  const principal = access.principal, currentStore = store as OrdersStore, currentAccess = access as OrdersAccess;
  if (!principal || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
    || !["operator", "client"].includes(principal.audience)) throw new MultimodalError("denied", "权益原事务缺少一致的当前认证主体");
  if (!currentStore.orders || !Array.isArray(currentAccess.orderPermissions)) throw new MultimodalError("state_conflict", "原订单同事务读取接点尚未装配");
  return { principal, store: currentStore, access: currentAccess };
}

// 原订单服务消费权益参加者，按请求取得已装配服务，避免构造顺序导致另建执行器或提前捕获空实例。
export function createBenefitOrderSources(getOrders: () => Pick<MultimodalOrdersService, "assertReadIn">): Pick<BenefitsSources, "quote" | "acceptance" | "reservation"> {
  const mode = (context: OrdersContext) => context.principal.audience === "client" ? "customer" as const : "enterprise" as const;
  const assertRead = async (context: OrdersContext, document: Parameters<MultimodalOrdersService["assertReadIn"]>[1], enterpriseId: string) => {
    const orders = getOrders();
    if (!orders) throw new MultimodalError("state_conflict", "原订单读取授权尚未装配");
    await orders.assertReadIn(context, document, mode(context), enterpriseId);
  };
  const quoteIn = async (context: OrdersContext, enterpriseId: string, quoteId: string) => {
    const quote = await context.store.orders.get("quote", quoteId);
    if (!quote || quote.id !== quoteId || quote.tenantId !== context.access.tenantId || quote.enterpriseId !== enterpriseId) return undefined;
    await assertRead(context, { kind: "quote", value: quote }, enterpriseId);
    return quote;
  };
  return {
    async quote(store, access, enterpriseId, quoteId, purpose) {
      const context = orderContext(store, access);
      if (purpose !== "retirement" || context.principal.audience !== "client") {
        const quote = await quoteIn(context, enterpriseId, quoteId);
        return quote && toBenefitQuoteFacts(quote);
      }
      const quote = await context.store.orders.get("quote", quoteId);
      if (!quote || quote.id !== quoteId || quote.tenantId !== access.tenantId || quote.enterpriseId !== enterpriseId) return undefined;
      if (quote.releasedAt) await assertRead(context, { kind: "quote", value: quote }, enterpriseId);
      else {
        // 成交、拆分或撤回须释放同一份额的未发送竞价；它仍不得通过客户报价读取口返回。
        const share = await context.store.orders.get("share", quote.shareId), inquiry = await context.store.orders.get("inquiry", quote.inquiryId);
        const reservation = quote.benefitReservation;
        if (quote.customerUserId !== access.userId || !["superseded", "rejected", "expired"].includes(quote.state)
          || !reservation || reservation.tenantId !== access.tenantId || reservation.enterpriseId !== enterpriseId
          || reservation.quoteId !== quote.id || reservation.customerId !== quote.customerId
          || !share || share.id !== quote.shareId || share.tenantId !== access.tenantId || share.demandId !== quote.demandId
          || !["accepted", "split", "withdrawn"].includes(share.state)
          || !inquiry || inquiry.id !== quote.inquiryId || inquiry.tenantId !== access.tenantId || inquiry.enterpriseId !== enterpriseId
          || inquiry.shareId !== share.id || inquiry.demandId !== quote.demandId || inquiry.customerPartyId !== quote.customerId)
          throw new MultimodalError("denied", "未发布报价不属于当前货主已结束询价的原占用");
        await assertRead(context, { kind: "share", value: share }, enterpriseId);
      }
      return toBenefitQuoteFacts(quote);
    },
    async acceptance(store, access, enterpriseId, quoteId) {
      const context = orderContext(store, access), quote = await quoteIn(context, enterpriseId, quoteId);
      if (!quote) return undefined;
      const order = await context.store.orders.acceptedOrder(quote.shareId);
      if (!order) return undefined;
      await assertRead(context, { kind: "order", value: order }, enterpriseId);
      // 接受条件继续由原事实生产者核定；本适配只补当前身份，不复制成交状态或金额算法。
      return orderBenefitSources.acceptance(store, access, enterpriseId, quoteId);
    },
    async reservation(store, access, enterpriseId, reference) {
      const context = orderContext(store, access), quote = await quoteIn(context, enterpriseId, reference.quoteId);
      if (!quote || quote.customerId !== reference.customerId || (reference.orderId === null) !== (reference.orderKind === null)) return undefined;
      if (reference.orderId !== null) {
        const order = await context.store.orders.get("order", reference.orderId);
        if (!order || order.id !== reference.orderId || order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId
          || order.customerId !== reference.customerId || order.quoteId !== quote.id || order.kind !== reference.orderKind) return undefined;
        await assertRead(context, { kind: "order", value: order }, enterpriseId);
      }
      return { tenantId: access.tenantId, enterpriseId, ...reference };
    }
  };
}
