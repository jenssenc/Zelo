/** 评价前置只读来源：核原本人合同和已交付批次；不保存评分、生成收据或改变交付/资金状态。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { OrderSchema, ServiceDelivery } from "../../orders/contracts";
import type { OrdersContext } from "../../orders/ports";
import type { MultimodalOrdersService } from "../../orders/service";
import { DeliverySchema } from "../../exceptions/contracts";
import type { ExceptionsContext } from "../../exceptions/ports";
import type { MultimodalExceptionsService } from "../../exceptions/service";

import { CustomerEvaluationDeliveryInput, CustomerEvaluationSourceInput } from "./evaluation-contracts";
export { CustomerEvaluationSourceInput } from "./evaluation-contracts";
export type CustomerEvaluationSourceContext = OrdersContext & ExceptionsContext;

/** 调用方须传原执行器的同一个 store/access；此工厂不捕获仓储、不另进 execution.run。 */
export function createCustomerEvaluationSource(orders: Pick<MultimodalOrdersService, "assertReadIn">,
  exceptions: Pick<MultimodalExceptionsService, "workflow">) {
  const readCurrent = async (context: CustomerEvaluationSourceContext, input: CustomerEvaluationDeliveryInput) => {
    const selected = CustomerEvaluationDeliveryInput.parse({ kind: input.kind, orderId: input.orderId, deliveryId: input.deliveryId }), { principal, store, access } = context;
    const deny = (): never => { throw new MultimodalError("denied", "原评价的本人合同或交付来源当前不可读"); };
    if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || !access.orderPermissions.includes("orders:self")) deny();
    const raw = await store.orders.get("order", selected.orderId);
    if (!raw) return deny();
    const order = OrderSchema.parse(raw);
    if (order.id !== selected.orderId || order.tenantId !== principal.tenantId || order.customerUserId !== principal.subjectId
      || order.kind !== selected.kind) deny();
    await orders.assertReadIn(context, { kind: "order", value: order }, "customer");
    if (selected.kind === "service") {
      const rawDelivery = await store.orders.get("delivery", selected.deliveryId);
      if (!rawDelivery) return deny();
      const delivery = ServiceDelivery.parse(rawDelivery);
      await orders.assertReadIn(context, { kind: "delivery", value: delivery }, "customer");
      if (delivery.orderId !== order.id || delivery.enterpriseId !== order.enterpriseId || delivery.customerId !== order.customerId
        || delivery.tenantId !== order.tenantId || delivery.id !== selected.deliveryId) deny();
      return { order, delivery };
    }
    await exceptions.workflow.customer(context, order);
    const rawDelivery = await store.exceptions.get("delivery", selected.deliveryId);
    if (!rawDelivery) return deny();
    const delivery = DeliverySchema.parse(rawDelivery);
    if (delivery.orderId !== order.id || delivery.enterpriseId !== order.enterpriseId || delivery.tenantId !== order.tenantId
      || delivery.customerUserId !== principal.subjectId || delivery.id !== selected.deliveryId) deny();
    return { order, delivery };
  };
  return { async currentIn(context: CustomerEvaluationSourceContext, input: CustomerEvaluationDeliveryInput) {
    const selected = CustomerEvaluationDeliveryInput.parse({ kind: input.kind, orderId: input.orderId, deliveryId: input.deliveryId }), before = await readCurrent(context, selected), after = await readCurrent(context, selected);
    if (requestFingerprint(before) !== requestFingerprint(after)) throw new MultimodalError("revision_conflict", "原交付在读取期间已变化");
    return { ...selected, orderRevision: after.order.revision, deliveryRevision: after.delivery.revision };
  }, async readIn(context: CustomerEvaluationSourceContext, input: CustomerEvaluationSourceInput) {
    const selected = CustomerEvaluationSourceInput.parse(input), { principal, store, access } = context;
    const deny = (): never => { throw new MultimodalError("denied", "只能评价本人已交付的原服务"); };
    const stale = (): never => { throw new MultimodalError("revision_conflict", "原合同或交付记录已变化，请重新核对"); };
    if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId) deny();
    const read = async () => {
      const raw = await store.orders.get("order", selected.orderId);
      if (!raw) throw new MultimodalError("not_found", "原合同不存在或不可读");
      const order = OrderSchema.parse(raw);
      if (order.id !== selected.orderId || order.tenantId !== principal.tenantId || order.customerUserId !== principal.subjectId
        || order.kind !== selected.kind) deny();
      await orders.assertReadIn(context, { kind: "order", value: order }, "customer");
      if (order.revision !== selected.orderRevision) stale();
      if (selected.kind === "service") {
        const rawDelivery = await store.orders.get("delivery", selected.deliveryId);
        if (!rawDelivery) throw new MultimodalError("not_found", "原服务回执不存在");
        const delivery = ServiceDelivery.parse(rawDelivery);
        await orders.assertReadIn(context, { kind: "delivery", value: delivery }, "customer");
        if (delivery.id !== selected.deliveryId || delivery.tenantId !== order.tenantId || delivery.orderId !== order.id
          || delivery.enterpriseId !== order.enterpriseId || delivery.customerId !== order.customerId) deny();
        if (delivery.revision !== selected.deliveryRevision) stale();
        if (delivery.state !== "accepted" || !delivery.confirmedAt) deny();
        return { order, delivery, deliveredAt: delivery.confirmedAt };
      }
      await exceptions.workflow.customer(context, order);
      const rawDelivery = await store.exceptions.get("delivery", selected.deliveryId);
      if (!rawDelivery) throw new MultimodalError("not_found", "原交付批次不存在");
      const delivery = DeliverySchema.parse(rawDelivery);
      if (delivery.id !== selected.deliveryId || delivery.tenantId !== order.tenantId || delivery.orderId !== order.id
        || delivery.enterpriseId !== order.enterpriseId || delivery.customerUserId !== principal.subjectId) deny();
      if (delivery.revision !== selected.deliveryRevision) stale();
      // 到达、待核纸签及全拒收都不构成已交付的评价来源；破损实收仍是原交付事实。
      if (delivery.state !== "confirmed" || !delivery.signature || !delivery.movementId
        || !delivery.actual.some(line => /[1-9]/.test(line.delivered))) deny();
      return { order, delivery, deliveredAt: delivery.signature!.signedAt };
    };
    const before = await read(), after = await read();
    if (requestFingerprint(before) !== requestFingerprint(after)) stale();
    return { ...selected, tenantId: principal.tenantId, userId: principal.subjectId,
      enterpriseId: after.order.enterpriseId, customerId: after.order.customerId, deliveredAt: after.deliveredAt };
  }, async assertRecordedIn(context: CustomerEvaluationSourceContext, principal: CorePrincipal, input: CustomerEvaluationSourceInput) {
    const source = CustomerEvaluationSourceInput.parse(input), { store, access } = context;
    const deny = (): never => { throw new MultimodalError("denied", "原评价的交付来源当前不可读"); };
    if (principal.audience !== "client" || context.principal.audience !== "client" || principal.tenantId !== context.principal.tenantId
      || principal.subjectId !== context.principal.subjectId || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) deny();
    const current = () => readCurrent(context, source);
    const before = await current(), rawOrder = await store.orders.version("order", source.orderId, source.orderRevision);
    if (before.order.revision < source.orderRevision || before.delivery.revision < source.deliveryRevision) deny();
    if (!rawOrder) return deny();
    const historicalOrder = OrderSchema.parse(rawOrder);
    if (historicalOrder.id !== source.orderId || historicalOrder.revision !== source.orderRevision || historicalOrder.kind !== source.kind
      || historicalOrder.tenantId !== principal.tenantId || historicalOrder.customerUserId !== principal.subjectId
      || historicalOrder.enterpriseId !== before.order.enterpriseId || historicalOrder.customerId !== before.order.customerId) deny();
    let deliveredAt: string;
    if (source.kind === "service") {
      const historical = await store.orders.version("delivery", source.deliveryId, source.deliveryRevision);
      if (!historical) return deny();
      const delivery = ServiceDelivery.parse(historical);
      if (delivery.id !== source.deliveryId || delivery.revision !== source.deliveryRevision || delivery.tenantId !== historicalOrder.tenantId
        || delivery.orderId !== source.orderId || delivery.enterpriseId !== historicalOrder.enterpriseId || delivery.customerId !== historicalOrder.customerId
        || delivery.state !== "accepted" || !delivery.confirmedAt) deny();
      deliveredAt = delivery.confirmedAt!;
    } else {
      const historical = await store.exceptions.version("delivery", source.deliveryId, source.deliveryRevision);
      if (!historical) return deny();
      const delivery = DeliverySchema.parse(historical);
      if (delivery.id !== source.deliveryId || delivery.revision !== source.deliveryRevision || delivery.tenantId !== historicalOrder.tenantId
        || delivery.orderId !== source.orderId || delivery.enterpriseId !== historicalOrder.enterpriseId || delivery.customerUserId !== principal.subjectId
        || delivery.state !== "confirmed" || !delivery.signature || !delivery.movementId || !delivery.actual.some(line => /[1-9]/.test(line.delivered))) deny();
      deliveredAt = delivery.signature!.signedAt;
    }
    const after = await current();
    if (requestFingerprint(before) !== requestFingerprint(after)) throw new MultimodalError("revision_conflict", "原评价来源在读取期间已变化");
    return { ...source, tenantId: principal.tenantId, userId: principal.subjectId,
      enterpriseId: historicalOrder.enterpriseId, customerId: historicalOrder.customerId, deliveredAt };
  } };
}
