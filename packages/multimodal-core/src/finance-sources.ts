/** 财务只读原订单及履约事实，参加调用方事务；不把客户关系、报价或收款当作开票和收入确认授权。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import type { EnterpriseAccess, EnterpriseRepository, MultimodalAccess, MultimodalRepository, MultimodalService } from "./service";
import type { BusinessReference, FeeSourceReference } from "./settlements/contracts";
import type { SettlementAccess, SettlementBusinessRelation, SettlementFeeFact, SettlementSources, SettlementStore } from "./settlements/ports";
import type { InvoiceSources } from "./invoices/ports";
import { createServiceDeliveryPerformanceSource } from "./settlements/service-performance";
import { compare, decimal } from "./billing/decimal";
import { readVerifiedInvoiceBasis } from "./invoices/basis";
import { createMultimodalPaymentSources, financialProjectSnapshot } from "./finance-payment-sources";
import { assertOperationsObject } from "./operations-sources";
import { readFinanceBusinessScope } from "./finance-read-scope";
import { procurementBusinessIn, procurementFeeIn, procurementReadScopeIn } from "./finance-procurement-sources";
import { applyAcceptedOrderChargePricingIn } from "./settlements/order-charge-pricing";

/** 只能从原执行器取得当前主体；领域端口没有主体时不伪造 operator 或客户权限。 */
export function financeContext(store: EnterpriseRepository, access: EnterpriseAccess) {
  const principal = access.principal;
  if (!principal || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId)
    throw new MultimodalError("denied", "财务原事务缺少当前认证主体");
  return { store: store as MultimodalRepository, access: access as MultimodalAccess, principal };
}
function tradeIdentity(tenantId: string, source: FeeSourceReference) {
  const hex = createHash("sha256").update(JSON.stringify(["multimodal-trade-v1", tenantId, source])).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export function createMultimodalFinanceSources(services: () => Pick<MultimodalService, "orders" | "transportPlans" | "waybills" | "settlements">,
  readUnboundMoney: (store: SettlementStore, access: SettlementAccess, enterpriseId: string) => Promise<boolean>) {
  const readOrder = async (store: EnterpriseRepository, access: EnterpriseAccess, enterpriseId: string, business: BusinessReference, customer = false) => {
    const context = financeContext(store, access), order = await context.store.orders.get("order", business.id);
    if (!order || order.kind !== business.kind || order.enterpriseId !== enterpriseId || order.tenantId !== access.tenantId) return undefined;
    if (!customer && context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, order);
    else await services().orders.assertReadIn(context, { kind: "order", value: order }, customer ? "customer" : "enterprise", enterpriseId);
    return order;
  };
  const customerBusiness: SettlementSources["customerBusiness"] = async (store, access, enterpriseId, customerId, business) => {
    const context = financeContext(store, access);
    if (context.principal.audience !== "client") return undefined;
    const order = await readOrder(store, access, enterpriseId, business, true);
    if (!order || order.customerId !== customerId || order.customerUserId !== access.userId) return undefined;
    return { tenantId: access.tenantId, enterpriseId, customerId, userId: access.userId, business };
  };
  const business: SettlementSources["business"] = async (store, access, enterpriseId, business, relationship?: SettlementBusinessRelation) => {
      if (relationship?.direction === "payable") return procurementBusinessIn(financeContext(store, access), services().transportPlans, enterpriseId, business, relationship);
      const order = await readOrder(store, access, enterpriseId, business);
      if (order && (!relationship || relationship.counterpartyId === order.customerId))
        return { tenantId: access.tenantId, enterpriseId, business, counterpartyId: order.customerId, direction: "receivable" };
      return relationship ? procurementBusinessIn(financeContext(store, access), services().transportPlans, enterpriseId, business, relationship) : undefined;
  };
  const readScope: SettlementSources["readScope"] = async (store, access, enterpriseId) => {
    const context = financeContext(store, access), procurement = await procurementReadScopeIn(context, services().transportPlans, enterpriseId);
    return readFinanceBusinessScope(context, services().orders, enterpriseId, await readUnboundMoney(store, access, enterpriseId), procurement);
  };
  const settlements: Partial<SettlementSources> & Pick<SettlementSources, "business" | "customerBusiness"> = {
    customerBusiness, business, readScope,
    paymentOrders: createMultimodalPaymentSources(readOrder, () => services().settlements.payments),
    async fee(store, access, enterpriseId, source, revisedFixedTotal) {
      if (source.kind === "commission") return procurementFeeIn(financeContext(store, access), services().transportPlans, enterpriseId, source);
      if (source.kind !== "order" && source.kind !== "service") return undefined;
      const business = { kind: source.kind === "order" ? "transport" : "service", id: source.id } as const;
      const order = await readOrder(store, access, enterpriseId, business), quote = order?.acceptedQuote;
      if (!order || !quote || order.state !== "customer_confirmed" || !order.acceptedAt || !order.acceptanceEvidence) return undefined;
      const context = financeContext(store, access), gate = await services().orders.fulfillment.gatesIn(context, order);
      const calculation = quote.calculation, line = calculation?.lines.find(value => value.lineId === source.lineId);
      const quotedLine = quote.lines.find(value => value.lineId === source.lineId);
      if (calculation?.status !== "ready" || calculation.direction !== "sales" || calculation.tenantId !== access.tenantId
        || calculation.enterpriseId !== enterpriseId || line?.status !== "ready" || !quotedLine) return undefined;
      const benefits = order.benefitReservation?.snapshot ?? null;
      const amounts = benefits ? benefits.lines.find(value => value.lineId === source.lineId)?.discounted : line.amounts;
      if (!amounts) return undefined;
      const party = await store.directory.party(enterpriseId, order.customerId);
      if (!party || party.state === "deleted" || party.kind !== "customer") return undefined;
      const fact: Omit<SettlementFeeFact, "dueAt"> = { tenantId: access.tenantId, enterpriseId, tradeId: tradeIdentity(access.tenantId, source), source, business, direction: "receivable", counterpartyId: order.customerId,
        seller: { kind: "organization", enterpriseId, directoryPartyId: null, legalName: quote.seller.legalName, registrationCode: quote.seller.creditCode, revision: quote.seller.revision },
        buyer: { kind: quote.customer.entityKind, enterpriseId: party.linkedEnterpriseId, directoryPartyId: quote.customer.id,
          legalName: quote.customer.legalName, registrationCode: quote.customer.registrationCode, revision: quote.customer.revision },
        segmentId: null, waybillId: null, jobId: null, billing: line, benefits, amounts, amountAuthority: "core_calculation",
        amountEvidence: order.acceptanceEvidence, occurredAt: order.acceptedAt, evidence: order.acceptanceEvidence,
        contractEffective: gate.contract === "effective", project: financialProjectSnapshot(order) };
      if (quotedLine.contractPricing) return applyAcceptedOrderChargePricingIn(context, order, fact, revisedFixedTotal);
      if (revisedFixedTotal) throw new MultimodalError("state_conflict", "原成交行未约定减量重新核价");
      // 旧成交仍沿原唯一付款期限，不能补写未约定的价格性质或猜测分期归属。
      const milestones = quote.terms.paymentMilestones.filter(value => compare(decimal(value.amount), decimal("0")) > 0);
      const dates = [...new Set(milestones.map(value => value.dueAt))];
      if (dates.length !== 1 || dates[0] === null)
        throw new MultimodalError("state_conflict", "原合同尚未提供唯一费用到期日，请在原合同核实结算期限及分期费用依据");
      return { ...fact, dueAt: dates[0] };
    },
    performance: createServiceDeliveryPerformanceSource({ contextIn: financeContext, orders: () => services().orders })
  };
  const invoices: Partial<InvoiceSources> = { customerBusiness, business, readScope, basis: readVerifiedInvoiceBasis };
  return { settlements, invoices, readOrder };
}
