/** 客服关闭只消费原业务和原财务当前事实；不向客服释放采购金额，也不生成退款或结算结果。 */
import { MultimodalError } from "./contracts";
import type { CommunicationSources } from "./communications/ports";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import type { RefundApplicationClosureReader } from "./settlements/refund-applications/closure";
import { readStatementDisputeExposureIn } from "./settlements/statement-disputes/exposure";

export function createSupportClosureSource(business: NonNullable<CommunicationSources["business"]>, refunds: Pick<RefundApplicationClosureReader, "observeIn">): NonNullable<CommunicationSources["closure"]> {
  return async (context, support) => {
    if (!support.source || !support.enterpriseId) return { complete: false, disputed: false, refundPending: false };
    try { await business(context, support.enterpriseId, support.customerId, support.source); }
    catch (error) {
      if (error instanceof MultimodalError && ["denied", "not_found", "state_conflict"].includes(error.code)) return { complete: false, disputed: false, refundPending: false };
      throw error;
    }
    const store = context.store as MultimodalRepository, repository = store.settlements;
    const enterprise = await store.find(support.enterpriseId);
    if (!enterprise || enterprise.id !== support.enterpriseId || enterprise.tenantId !== context.access.tenantId)
      return { complete: false, disputed: false, refundPending: false };
    const access = context.access as MultimodalAccess, principal = access.principal;
    if (support.source.kind === "statement") {
      const statement = await repository.statement(support.enterpriseId, support.source.id);
      if (!statement || statement.id !== support.source.id || statement.tenantId !== context.access.tenantId
        || statement.enterpriseId !== support.enterpriseId || statement.direction !== "receivable" || !statement.lines.length
        || support.customerId !== null && statement.counterpartyId !== support.customerId)
        return { complete: false, disputed: false, refundPending: false };
      let disputed = statement.state === "disputed";
      const businesses = new Map<string, { kind: "transport" | "service"; id: string }>();
      for (const line of statement.lines) {
        const charge = await repository.charge(support.enterpriseId, line.chargeId);
        if (!charge || charge.id !== line.chargeId || charge.tenantId !== context.access.tenantId
          || charge.enterpriseId !== support.enterpriseId || charge.direction !== "receivable"
          || charge.counterpartyId !== statement.counterpartyId)
          return { complete: false, disputed: true, refundPending: false };
        if ((await repository.statementsForCharge(support.enterpriseId, charge.id)).some(item => item.state === "disputed")) disputed = true;
        const review = await readStatementDisputeExposureIn({ store, access: context.access, enterprise }, store.statementDisputes, charge);
        if (review.resolutionPending) disputed = true;
        businesses.set(`${charge.business.kind}:${charge.business.id}`, charge.business);
      }
      if (!principal || !businesses.size) return { complete: false, disputed, refundPending: true };
      let complete = true, refundPending = false;
      for (const businessRef of businesses.values()) {
        const facts = await refunds.observeIn({ store, access, principal },
          { enterpriseId: support.enterpriseId, customerId: statement.counterpartyId, business: businessRef });
        if (!facts.complete) complete = false;
        if (facts.refundPending !== false) refundPending = true;
      }
      return { complete, disputed, refundPending };
    }
    const order = await store.orders.get("order", support.source.id);
    if (!order || order.enterpriseId !== support.enterpriseId || order.tenantId !== context.access.tenantId) return { complete: false, disputed: false, refundPending: false };
    const reference = { kind: support.source.kind === "service" ? "service" as const : "transport" as const, id: support.source.id };
    const charges = (await repository.businessCharges(support.enterpriseId, reference))
      .filter(charge => charge.direction === "receivable" && charge.counterpartyId === order.customerId);
    let disputed = false;
    for (const charge of charges) {
      if (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== support.enterpriseId || charge.business.kind !== reference.kind || charge.business.id !== reference.id)
        throw new Error("客服关闭的原费用归属不符");
      if ((await repository.statementsForCharge(support.enterpriseId, charge.id)).some(statement => statement.state === "disputed")) disputed = true;
      const review = await readStatementDisputeExposureIn({ store, access: context.access, enterprise }, store.statementDisputes, charge);
      if (review.resolutionPending) disputed = true;
    }
    if (!principal) return { complete: false, disputed, refundPending: true };
    const facts = await refunds.observeIn({ store, access, principal }, { enterpriseId: support.enterpriseId, customerId: order.customerId, business: reference });
    // 原关闭合同只接收布尔值；来源不完整的null保持阻断，不解释成没有待退事项。
    return { complete: facts.complete, disputed, refundPending: facts.refundPending !== false };
  };
}
