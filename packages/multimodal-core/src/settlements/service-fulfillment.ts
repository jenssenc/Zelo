/** 同Native读取整份独立服务合同及客户验收；只给履约事实，不确认收入或推定财务、采购、单证齐备。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../contracts";
import { add, compare, decimal, exact, type Exact } from "../billing/decimal";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import { OrderSchema, QuoteSchema, ServiceDelivery, type Order } from "../orders/contracts";
import type { OrdersContext } from "../orders/ports";
import type { MultimodalOrdersService } from "../orders/service";
import type { MultimodalAccess } from "../service";
import { BusinessReference } from "./contracts";
import type { SettlementContextRunner } from "./context";
import type { SettlementAccess, SettlementStore } from "./ports";

export interface ServiceContractFulfillmentDependencies {
  runner: SettlementContextRunner;
  /** 返回原执行器上下文；store/access/principal须保持同一对象，不另开事务或借用原办理人。 */
  contextIn(store: SettlementStore, access: SettlementAccess): OrdersContext & { access: OrdersContext["access"] & Pick<MultimodalAccess, "revalidate"> };
  orders(): Pick<MultimodalOrdersService, "assertReadIn">;
}
export interface ServiceContractFulfillmentFact {
  tenantId: string; enterpriseId: string; business: BusinessReference;
  fulfillmentComplete: boolean | null; completedAt: string | null; sourceVersion: string; reasons: string[];
}
export type ServiceContractFulfillmentSource = (store: SettlementStore, access: SettlementAccess, enterpriseId: string,
  business: BusinessReference) => Promise<ServiceContractFulfillmentFact | undefined>;

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const denied = (): never => { throw new MultimodalError("denied", "当前身份不可读取本合同服务履约来源"); };

export function createServiceContractFulfillmentSource(dependencies: ServiceContractFulfillmentDependencies): ServiceContractFulfillmentSource {
  return async (store, access, enterpriseId, input) => {
    Id.parse(enterpriseId); const business = BusinessReference.parse(input);
    if (business.kind !== "service") return undefined;
    const principal = access.principal, context = dependencies.contextIn(store, access), orders = dependencies.orders();
    const assertContext = () => {
      const current = dependencies.contextIn(store, access);
      if (!principal || principal !== access.principal || principal.audience !== "operator"
        || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
        || !Object.is(context.store, store) || context.access !== access || context.principal !== principal
        || !Object.is(current.store, store) || current.access !== access || current.principal !== principal) return denied();
    };
    const authorize = async () => {
      assertContext();
      await dependencies.runner.authorize(await dependencies.runner.context(store, access, enterpriseId), "settlements:read");
    };
    const assertOrder = async (order: Order) => {
      if (order.id !== business.id || order.kind !== "service" || order.payload.kind !== "service"
        || order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId) return denied();
      await orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", enterpriseId);
      const source = await dependencies.runner.sources.business?.(store, access, enterpriseId, business);
      if (!source || source.tenantId !== access.tenantId || source.enterpriseId !== enterpriseId
        || source.business.kind !== business.kind || source.business.id !== business.id
        || source.direction !== "receivable" || source.counterpartyId !== order.customerId) return denied();
    };
    const snapshot = async () => {
      assertContext();
      const raw = await context.store.orders.get("order", business.id);
      if (!raw) return undefined;
      const order = OrderSchema.parse(raw);
      await assertOrder(order);
      const version = await context.store.orders.version("order", order.id, order.revision);
      if (!version || requestFingerprint(OrderSchema.parse(version)) !== requestFingerprint(order))
        return conflict("独立服务结单缺少准确原合同版本");
      const quote = order.acceptedQuote;
      if (quote) {
        if (quote.id !== order.quoteId || quote.version !== order.quoteVersion || quote.tenantId !== order.tenantId
          || quote.enterpriseId !== enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId
          || quote.demandId !== order.demandId || quote.shareId !== order.shareId || quote.state !== "accepted"
          || quote.seller.tenantId !== access.tenantId || quote.seller.id !== enterpriseId || quote.customer.tenantId !== access.tenantId
          || quote.customer.enterpriseId !== enterpriseId || quote.customer.id !== order.customerId || quote.customer.kind !== "customer"
          || quote.acceptedBy !== order.customerUserId || quote.acceptedAt !== order.acceptedAt
          || order.acceptedBy !== order.customerUserId || !order.acceptanceEvidence || !quote.acceptanceEvidence)
          return conflict("独立服务合同缺少一致的原成交及客户确认");
        const original = await context.store.orders.version("quote", quote.id, quote.revision);
        if (!original || requestFingerprint(QuoteSchema.parse(original)) !== requestFingerprint(quote))
          return conflict("独立服务合同缺少原成交报价的不可变版本");
        await orders.assertReadIn(context, { kind: "quote", value: quote }, "enterprise", enterpriseId);
      } else if (order.state === "customer_confirmed") return conflict("已确认服务合同缺少原成交报价");
      const deliveries = ServiceDelivery.array().parse(await context.store.orders.deliveries(order.id));
      const seen = new Set<string>();
      for (const value of deliveries) {
        if (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.orderId !== order.id
          || value.customerId !== order.customerId) return denied();
        if (seen.has(value.id)) return conflict("原服务回执重复，不能累计两次验收");
        seen.add(value.id);
        const original = await context.store.orders.version("delivery", value.id, value.revision);
        if (!original || requestFingerprint(ServiceDelivery.parse(original)) !== requestFingerprint(value))
          return conflict("独立服务回执缺少准确不可变版本");
        await orders.assertReadIn(context, { kind: "delivery", value }, "enterprise", enterpriseId);
      }
      return { order, deliveries: deliveries.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) };
    };

    await authorize();
    const observed = await snapshot();
    let fulfillmentComplete: boolean | null = false, completedAt: string | null = null;
    const reasons: string[] = [];
    if (observed) {
      const { order, deliveries } = observed;
      if (order.payload.kind !== "service") return denied();
      const allocations = effectiveOrderAllocations(order), required = new Map(allocations.map(line => [line.lineId, line]));
      const original = new Map(order.allocations.map(line => [line.lineId, line])), services = new Map(order.payload.services.map(line => [line.lineId, line]));
      if (required.size !== allocations.length || original.size !== order.allocations.length || services.size !== order.payload.services.length
        || services.size !== original.size || order.allocations.some(line => {
          const service = services.get(line.lineId);
          return !service || service.unit !== line.unit || compare(decimal(service.quantity), decimal(line.quantity)) !== 0 || compare(decimal(line.quantity), exact(0n)) <= 0;
        })) return conflict("独立服务合同的完整服务范围及数量不一致");
      const submitted = new Map<string, Exact>(), accepted = new Map<string, Exact>();
      let lastAcceptedAt: string | null = null;
      for (const value of deliveries) {
        if (!order.acceptedAt || Date.parse(value.performedAt) < Date.parse(order.acceptedAt)
          || Date.parse(value.performedAt) > Date.parse(value.createdAt) || Date.parse(value.updatedAt) < Date.parse(value.createdAt))
          return conflict("原服务履行时间与合同接受、回执登记不一致");
        if (value.state === "submitted") {
          if (value.confirmedBy !== null || value.confirmedAt !== null || value.customerEvidence !== null)
            return conflict("待确认服务回执不能附带客户已验收事实");
        } else if (value.confirmedBy !== order.customerUserId || !value.confirmedAt || !value.customerEvidence
          || Date.parse(value.confirmedAt) < Date.parse(value.createdAt) || Date.parse(value.confirmedAt) > Date.parse(value.updatedAt))
          return conflict("原服务回执缺少准确客户确认人、时间或依据");
        const ids = new Set<string>();
        for (const line of value.lines) {
          const obligation = required.get(line.lineId), quantity = decimal(line.quantity);
          if (!obligation || obligation.unit !== line.unit || ids.has(line.lineId) || compare(quantity, exact(0n)) <= 0)
            return conflict("原服务验收行重复或不属于合同服务及单位");
          ids.add(line.lineId);
          const total = add(submitted.get(line.lineId) ?? exact(0n), quantity);
          // submitted和disputed仍是原履行事实，不能丢弃后腾出数量或隐去未决回执。
          if (compare(total, decimal(original.get(line.lineId)!.quantity)) > 0) return conflict("原服务回执累计超过签约服务范围");
          submitted.set(line.lineId, total);
          if (value.state === "accepted") accepted.set(line.lineId, add(accepted.get(line.lineId) ?? exact(0n), quantity));
        }
        if (value.state === "accepted" && (!lastAcceptedAt || Date.parse(value.confirmedAt!) > Date.parse(lastAcceptedAt))) lastAcceptedAt = value.confirmedAt;
      }
      // 原合同调整办理目前只支持transport。服务变更不能借同形字段被本读参加者批准或当成零义务。
      if (order.contractAdjustments?.length || order.trunkFailureRelease || order.state === "cancelled") {
        fulfillmentComplete = null; reasons.push("独立服务范围变更或终止的原实施与验收处置依据待核");
      } else if (order.state !== "customer_confirmed" || !order.acceptedQuote) {
        reasons.push("独立服务合同尚未由客户确认");
      } else {
        fulfillmentComplete = allocations.every(line => compare(accepted.get(line.lineId) ?? exact(0n), decimal(line.quantity)) === 0)
          && deliveries.every(value => value.state === "accepted");
        completedAt = fulfillmentComplete ? lastAcceptedAt : null;
        if (deliveries.some(value => value.state === "submitted")) reasons.push("独立服务仍有待客户确认的完成回执");
        if (deliveries.some(value => value.state === "disputed")) reasons.push("独立服务仍有客户异议未处理");
        if (!fulfillmentComplete && !reasons.length) reasons.push("独立服务客户验收尚未覆盖全部合同服务");
      }
    }
    await context.access.revalidate?.(); await authorize();
    const current = await snapshot();
    if (requestFingerprint(current ?? null) !== requestFingerprint(observed ?? null))
      throw new MultimodalError("revision_conflict", "独立服务合同或客户验收范围已变化，请重新读取");
    await context.access.revalidate?.(); await authorize();
    if (!observed) return undefined;
    await assertOrder(observed.order);
    if (observed.order.acceptedQuote) await orders.assertReadIn(context, { kind: "quote", value: observed.order.acceptedQuote }, "enterprise", enterpriseId);
    for (const value of observed.deliveries) await orders.assertReadIn(context, { kind: "delivery", value }, "enterprise", enterpriseId);
    assertContext();
    return { tenantId: access.tenantId, enterpriseId, business, fulfillmentComplete, completedAt,
      sourceVersion: requestFingerprint({ kind: "service-contract-fulfillment-v1", ...observed }), reasons };
  };
}
