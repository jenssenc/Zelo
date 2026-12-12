/** 同Native累计原独立服务客户验收，给原收入确认提供已完成范围及净额上限；不确认收入、改合同或按数量重算金额。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../contracts";
import { add, compare, decimal, exact, type Exact } from "../billing/decimal";
import { OrderSchema, ServiceDelivery } from "../orders/contracts";
import type { OrdersContext } from "../orders/ports";
import type { MultimodalOrdersService } from "../orders/service";
import { ChargeAdjustmentSchema, ChargeSchema } from "./contracts";
import { chargeAmounts, settlementConflict } from "./ledger";
import type { SettlementAccess, SettlementSources, SettlementStore } from "./ports";

export interface ServicePerformanceDependencies {
  /** 原执行器的当前上下文；必须保留传入store/access/principal，不另开事务或复制授权。 */
  contextIn(store: SettlementStore, access: SettlementAccess): OrdersContext;
  orders(): Pick<MultimodalOrdersService, "assertReadIn">;
}

const versionOf = <T extends { id: string }>(rows: T[]) => requestFingerprint([...rows].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export function createServiceDeliveryPerformanceSource(dependencies: ServicePerformanceDependencies): SettlementSources["performance"] {
  return async (store, access, enterpriseId, chargeId, performanceId) => {
    Id.parse(enterpriseId); Id.parse(chargeId); Id.parse(performanceId);
    const context = dependencies.contextIn(store, access), principal = access.principal, orders = dependencies.orders();
    const assertContext = (current: OrdersContext) => {
      if (!principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
        || !Object.is(current.store, store) || !Object.is(current.access, access) || current.principal !== principal)
        throw new MultimodalError("denied", "服务收入来源须使用原当前主体和同一Native");
    };
    assertContext(context);
    if (!context.store.orders || !Array.isArray(context.access.orderPermissions) || !orders || typeof orders.assertReadIn !== "function")
      settlementConflict("原同事务订单仓储和服务读取权威尚未装配");
    const rawCharge = await store.settlements.charge(enterpriseId, chargeId);
    if (!rawCharge) return undefined;
    const charge = ChargeSchema.parse(rawCharge);
    if (charge.id !== chargeId || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterpriseId)
      throw new MultimodalError("denied", "服务收入原费用不属于当前租户或企业");
    if (charge.state !== "confirmed" || charge.direction !== "receivable" || charge.business.kind !== "service" || charge.source.kind !== "service") return undefined;
    if (charge.source.id !== charge.business.id || charge.billing.lineId !== charge.source.lineId)
      settlementConflict("原服务费用的合同或计费行引用不一致");

    const rawOrder = await context.store.orders.get("order", charge.business.id);
    if (!rawOrder) settlementConflict("原已确认服务费用缺少合同");
    const order = OrderSchema.parse(rawOrder), quote = order.acceptedQuote;
    if (order.id !== charge.business.id || order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId || order.kind !== "service"
      || order.customerId !== charge.counterpartyId || !quote || quote.id !== order.quoteId || quote.version !== order.quoteVersion
      || quote.tenantId !== order.tenantId || quote.enterpriseId !== enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId
      || quote.seller.id !== enterpriseId || quote.seller.tenantId !== access.tenantId || quote.customer.id !== order.customerId
      || quote.customer.tenantId !== access.tenantId || quote.customer.enterpriseId !== enterpriseId)
      return settlementConflict("原服务合同、成交报价和费用主体不一致");
    await orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", enterpriseId);
    if (order.contractAdjustments?.length) settlementConflict("原服务范围已有数量调整，须沿原变更收据核定履约收入依据");
    const quoted = quote.lines.filter(line => line.lineId === charge.source.lineId), quotedLine = quoted[0];
    if (!quotedLine || quoted.length !== 1 || quotedLine.billingInput.ruleId !== charge.billing.ruleId
      || new Set(quotedLine.demandLineIds).size !== quotedLine.demandLineIds.length)
      settlementConflict("原费用未对应唯一成交服务范围及计费规则");

    const rawTarget = await context.store.orders.get("delivery", performanceId);
    if (!rawTarget) return undefined;
    const target = ServiceDelivery.parse(rawTarget);
    const belongs = (value: ServiceDelivery) => {
      if (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.orderId !== order.id || value.customerId !== order.customerId)
        throw new MultimodalError("denied", "服务验收回执不属于原合同及客户");
    };
    if (target.id !== performanceId) settlementConflict("原履约节点与服务回执编号不一致");
    belongs(target);
    await orders.assertReadIn(context, { kind: "delivery", value: target }, "enterprise", enterpriseId);
    if (target.state !== "accepted" || !target.lines.some(line => quotedLine.demandLineIds.includes(line.lineId))) return undefined;
    const confirmedAt = target.confirmedAt, evidence = target.customerEvidence;
    if (!confirmedAt || !evidence) return settlementConflict("原履约节点缺少客户验收时间或依据");

    const rawDeliveries = await context.store.orders.deliveries(order.id);
    if (!Array.isArray(rawDeliveries)) settlementConflict("原服务回执完整来源缺失");
    const deliveries = rawDeliveries.map(value => ServiceDelivery.parse(value)), seen = new Set<string>();
    if (deliveries.filter(value => value.id === target.id && requestFingerprint(value) === requestFingerprint(target)).length !== 1)
      settlementConflict("原履约节点未出现在本合同完整回执来源中");
    const required = new Map(order.allocations.map(line => [line.lineId, line]));
    if (required.size !== order.allocations.length || quotedLine.demandLineIds.some(id => !required.has(id))
      || order.allocations.some(line => compare(decimal(line.quantity), exact(0n)) <= 0))
      settlementConflict("原费用服务范围与合同义务不一致");
    const all = new Map<string, Exact>(), completed = new Map<string, Exact>();
    for (const value of deliveries) {
      belongs(value);
      if (seen.has(value.id)) settlementConflict("原服务回执重复，不能累计两次验收");
      seen.add(value.id);
      const original = await context.store.orders.version("delivery", value.id, value.revision);
      if (!original || requestFingerprint(ServiceDelivery.parse(original)) !== requestFingerprint(value))
        settlementConflict("原服务回执不可变版本缺失或已变化");
      await orders.assertReadIn(context, { kind: "delivery", value }, "enterprise", enterpriseId);
      if (value.state !== "accepted") continue;
      if (!value.confirmedAt || !value.customerEvidence || value.confirmedBy !== order.customerUserId
        || Date.parse(value.confirmedAt) < Date.parse(value.createdAt) || Date.parse(value.performedAt) > Date.parse(value.createdAt)
        || !order.acceptedAt || Date.parse(value.performedAt) < Date.parse(order.acceptedAt))
        return settlementConflict("原客户验收人、依据或时间不完整");
      const lineIds = new Set<string>();
      for (const line of value.lines) {
        const obligation = required.get(line.lineId), quantity = decimal(line.quantity);
        if (!obligation || obligation.unit !== line.unit || lineIds.has(line.lineId) || compare(quantity, exact(0n)) <= 0)
          return settlementConflict("原验收行重复或不属于合同服务及计量单位");
        lineIds.add(line.lineId);
        const total = add(all.get(line.lineId) ?? exact(0n), quantity);
        if (compare(total, decimal(obligation.quantity)) > 0) settlementConflict("原客户累计验收超过合同服务范围");
        all.set(line.lineId, total);
        if (Date.parse(value.confirmedAt) <= Date.parse(confirmedAt)) completed.set(line.lineId, add(completed.get(line.lineId) ?? exact(0n), quantity));
      }
    }
    const complete = quotedLine.demandLineIds.every(id => {
      const obligation = required.get(id);
      return obligation !== undefined && compare(completed.get(id) ?? exact(0n), decimal(obligation.quantity)) === 0;
    });
    const adjustments = ChargeAdjustmentSchema.array().parse(await store.settlements.adjustments(enterpriseId, chargeId));
    if (new Set(adjustments.map(value => value.id)).size !== adjustments.length) settlementConflict("原费用调整重复");
    const amounts = chargeAmounts(charge, adjustments);

    // 当前节点只用其确认时已经成立的验收；后来的回执不能把较早节点变成整行收入依据。
    const currentOrder = await context.store.orders.get("order", order.id), currentTarget = await context.store.orders.get("delivery", target.id),
      currentCharge = await store.settlements.charge(enterpriseId, chargeId), currentDeliveries = await context.store.orders.deliveries(order.id),
      currentAdjustments = await store.settlements.adjustments(enterpriseId, chargeId);
    if (!currentOrder || !currentTarget || !currentCharge || !Array.isArray(currentDeliveries) || !Array.isArray(currentAdjustments)
      || requestFingerprint(OrderSchema.parse(currentOrder)) !== requestFingerprint(order) || requestFingerprint(ServiceDelivery.parse(currentTarget)) !== requestFingerprint(target)
      || requestFingerprint(ChargeSchema.parse(currentCharge)) !== requestFingerprint(charge)
      || versionOf(currentDeliveries.map(value => ServiceDelivery.parse(value))) !== versionOf(deliveries)
      || versionOf(ChargeAdjustmentSchema.array().parse(currentAdjustments)) !== versionOf(adjustments))
      throw new MultimodalError("revision_conflict", "原服务范围、验收或费用已变化，请重新读取收入依据");
    assertContext(dependencies.contextIn(store, access));
    await orders.assertReadIn(context, { kind: "order", value: currentOrder }, "enterprise", enterpriseId);
    await orders.assertReadIn(context, { kind: "delivery", value: currentTarget }, "enterprise", enterpriseId);
    return complete ? { tenantId: access.tenantId, enterpriseId, chargeId, performanceId,
      maximumRecognizableNet: amounts.net, completedAt: confirmedAt, evidence } : undefined;
  };
}
