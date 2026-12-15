/** 客服关闭只消费原业务和原财务当前事实；不向客服释放采购金额，也不生成退款或结算结果。 */
import { MultimodalError } from "./contracts";
import type { CommunicationSources } from "./communications/ports";
import type { MultimodalRepository } from "./service";

export function createSupportClosureSource(business: NonNullable<CommunicationSources["business"]>): NonNullable<CommunicationSources["closure"]> {
  return async (context, support) => {
    if (!support.source || !support.enterpriseId) return { complete: false, disputed: false, refundPending: false };
    try { await business(context, support.enterpriseId, support.customerId, support.source); }
    catch (error) {
      if (error instanceof MultimodalError && ["denied", "not_found", "state_conflict"].includes(error.code)) return { complete: false, disputed: false, refundPending: false };
      throw error;
    }
    const store = context.store as MultimodalRepository, repository = store.settlements;
    const order = await store.orders.get("order", support.source.id);
    if (!order || order.enterpriseId !== support.enterpriseId || order.tenantId !== context.access.tenantId) return { complete: false, disputed: false, refundPending: false };
    const reference = { kind: support.source.kind === "service" ? "service" as const : "transport" as const, id: support.source.id };
    const charges = (await repository.businessCharges(support.enterpriseId, reference))
      .filter(charge => charge.direction === "receivable" && charge.counterpartyId === order.customerId);
    let disputed = false, refundPending = false;
    const movementIds = new Set<string>(), allocationIds = new Set<string>();
    for (const charge of charges) {
      if (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== support.enterpriseId || charge.business.kind !== reference.kind || charge.business.id !== reference.id)
        throw new Error("客服关闭的原费用归属不符");
      if ((await repository.statementsForCharge(support.enterpriseId, charge.id)).some(statement => statement.state === "disputed")) disputed = true;
      for (const allocation of await repository.allocations(support.enterpriseId, { chargeId: charge.id })) {
        movementIds.add(allocation.movementId); allocationIds.add(allocation.id);
      }
    }
    for (const movement of await repository.businessMovements(support.enterpriseId, reference)) {
      if (movement.kind === "receipt" && movement.counterpartyId === order.customerId) movementIds.add(movement.id);
    }
    for (const movementId of movementIds) {
      const movement = await repository.movement(support.enterpriseId, movementId);
      if (!movement || movement.tenantId !== context.access.tenantId) throw new Error("客服关闭缺少原收付款记录");
      const directlyBound = movement.business?.kind === reference.kind && movement.business.id === reference.id;
      for (const refund of await repository.movementRefunds(support.enterpriseId, movementId)) {
        if (!refund.allocations.some(item => allocationIds.has(item.allocationId)) && !(directlyBound && refund.unallocatedAmount !== "0.00")) continue;
        if (!["succeeded", "cancelled"].includes(refund.state)) refundPending = true;
      }
    }
    return { complete: true, disputed, refundPending };
  };
}
