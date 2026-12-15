/** 财务只读原订单及履约事实，参加调用方事务；不把客户关系、报价或收款当作开票和收入确认授权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { OrderSchema } from "./orders/contracts";
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import type { EnterpriseAccess, EnterpriseRepository, MultimodalAccess, MultimodalRepository, MultimodalService } from "./service";
import type { BusinessReference, FeeSourceReference } from "./settlements/contracts";
import type { SettlementSources } from "./settlements/ports";
import type { InvoiceSources } from "./invoices/ports";
import { chargeAmounts } from "./settlements/ledger";
import { compare, decimal } from "./billing/decimal";
import { readVerifiedInvoiceBasis } from "./invoices/basis";
import { createMultimodalPaymentSources, financialProjectSnapshot } from "./finance-payment-sources";
import { assertOperationsObject } from "./operations-sources";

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
export function createMultimodalFinanceSources(services: () => Pick<MultimodalService, "orders" | "transportPlans" | "waybills" | "settlements">) {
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
  const settlements: Partial<SettlementSources> = {
    customerBusiness,
    // 仅产出原账的阶段报告。合同成交不能证明已签收、单证齐备或全部采购及迟来费用入账。
    async closeout(store, access, enterpriseId, business) {
      const context = financeContext(store, access);
      if (context.principal.audience !== "operator" || access.supervisionRead && !access.operationsRead)
        throw new MultimodalError("denied", "监管统计不包含企业结单明细");
      const order = await readOrder(store, access, enterpriseId, business);
      if (!order || order.id !== business.id) return undefined;
      const version = await context.store.orders.version("order", order.id, order.revision);
      const sourceVersion = requestFingerprint(OrderSchema.parse(order));
      if (!version || requestFingerprint(OrderSchema.parse(version)) !== sourceVersion)
        throw new MultimodalError("revision_conflict", "原合同版本与结单依据不一致，请重新读取");
      return { tenantId: access.tenantId, enterpriseId, business, sourceVersion,
        fulfillmentComplete: null, documentsComplete: null, invoicesComplete: null,
        financialSourceComplete: false, reasons: ["采购义务、合同变更及迟来费用的完整来源待核"] };
    },
    paymentOrders: createMultimodalPaymentSources(readOrder, () => services().settlements.payments),
    async business(store, access, enterpriseId, business) {
      const order = await readOrder(store, access, enterpriseId, business);
      return order && { tenantId: access.tenantId, enterpriseId, business, counterpartyId: order.customerId, direction: "receivable" };
    },
    async fee(store, access, enterpriseId, source) {
      if (source.kind !== "order" && source.kind !== "service") return undefined;
      const business = { kind: source.kind === "order" ? "transport" : "service", id: source.id } as const;
      const order = await readOrder(store, access, enterpriseId, business), quote = order?.acceptedQuote;
      if (!order || !quote || order.state !== "customer_confirmed" || !order.acceptedAt || !order.acceptanceEvidence) return undefined;
      const context = financeContext(store, access), gate = await services().orders.fulfillment.gatesIn(context, order);
      const calculation = quote.calculation, line = calculation?.lines.find(value => value.lineId === source.lineId);
      if (calculation?.status !== "ready" || calculation.direction !== "sales" || calculation.tenantId !== access.tenantId
        || calculation.enterpriseId !== enterpriseId || line?.status !== "ready" || !quote.lines.some(value => value.lineId === source.lineId)) return undefined;
      const benefits = order.benefitReservation?.snapshot ?? null;
      const amounts = benefits ? benefits.lines.find(value => value.lineId === source.lineId)?.discounted : line.amounts;
      if (!amounts) return undefined;
      // 多到期日必须由原合同给出逐费用映射；不能在财务接线里擅选最早/最晚一天。
      const milestones = quote.terms.paymentMilestones.filter(value => compare(decimal(value.amount), decimal("0")) > 0);
      const dates = [...new Set(milestones.map(value => value.dueAt))];
      if (dates.length !== 1 || dates[0] === null)
        throw new MultimodalError("state_conflict", "原合同尚未提供唯一费用到期日，请在原合同核实结算期限及分期费用依据");
      const party = await store.directory.party(enterpriseId, order.customerId);
      if (!party || party.state === "deleted" || party.kind !== "customer") return undefined;
      return { tenantId: access.tenantId, enterpriseId, tradeId: tradeIdentity(access.tenantId, source), source, business, direction: "receivable", counterpartyId: order.customerId,
        seller: { kind: "organization", enterpriseId, directoryPartyId: null, legalName: quote.seller.legalName, registrationCode: quote.seller.creditCode, revision: quote.seller.revision },
        buyer: { kind: quote.customer.entityKind, enterpriseId: party.linkedEnterpriseId, directoryPartyId: quote.customer.id,
          legalName: quote.customer.legalName, registrationCode: quote.customer.registrationCode, revision: quote.customer.revision },
        segmentId: null, waybillId: null, jobId: null, billing: line, benefits, amounts, amountAuthority: "core_calculation",
        amountEvidence: order.acceptanceEvidence, occurredAt: order.acceptedAt, dueAt: dates[0], evidence: order.acceptanceEvidence,
        contractEffective: gate.contract === "effective", project: financialProjectSnapshot(order) };
    },
    async performance(store, access, enterpriseId, chargeId, performanceId) {
      const charge = await store.settlements.charge(enterpriseId, chargeId);
      if (!charge || charge.state !== "confirmed" || charge.direction !== "receivable" || charge.business.kind !== "service") return undefined;
      const order = await readOrder(store, access, enterpriseId, charge.business);
      if (!order || !order.acceptedQuote) return undefined;
      const context = financeContext(store, access), delivery = await context.store.orders.get("delivery", performanceId);
      if (!delivery || delivery.orderId !== order.id || delivery.tenantId !== access.tenantId || delivery.enterpriseId !== enterpriseId
        || delivery.customerId !== order.customerId || delivery.state !== "accepted" || !delivery.confirmedAt || !delivery.customerEvidence) return undefined;
      await services().orders.assertReadIn(context, { kind: "delivery", value: delivery }, "enterprise", enterpriseId);
      const quoted = order.acceptedQuote.lines.find(value => value.lineId === charge.source.lineId);
      // 只有本回执已完成全部对应服务份额时提供整行收入上限，部分履约不得凭比例猜收入。
      if (!quoted || !quoted.demandLineIds.every(id => {
        const contracted = order.allocations.find(value => value.lineId === id), completed = delivery.lines.find(value => value.lineId === id);
        return contracted && completed && compare(decimal(contracted.quantity), decimal(completed.quantity)) === 0;
      })) return undefined;
      const amounts = chargeAmounts(charge, await store.settlements.adjustments(enterpriseId, chargeId));
      return { tenantId: access.tenantId, enterpriseId, chargeId, performanceId, maximumRecognizableNet: amounts.net,
        completedAt: delivery.confirmedAt, evidence: delivery.customerEvidence };
    }
  };
  const invoices: Partial<InvoiceSources> = { customerBusiness, basis: readVerifiedInvoiceBasis };
  return { settlements, invoices, readOrder };
}
