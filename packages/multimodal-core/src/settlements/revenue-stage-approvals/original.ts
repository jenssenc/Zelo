/** 阶段节点从原合同、验收、签收及交接读取；只证明服务，不生成比例金额或供应商内部报价。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { add, compare, decimal, exact } from "../../billing/decimal";
import { OrderSchema, ServiceDelivery } from "../../orders/contracts";
import { effectiveOrderAllocations } from "../../orders/contract-obligations";
import type { SettlementContext } from "../context";
import { FinancialProjectSnapshot, type Charge } from "../contracts";
import { settlementConflict } from "../ledger";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { transportRevenueNodesIn } from "../revenue-performance/original";
import type { RevenuePerformanceContractReference, RevenuePerformanceReference } from "../revenue-performance/contracts";
import type { RevenueStageApprovalOptions } from "./ports";

export interface RevenueStageNode {
  source: RevenuePerformanceReference; contract: typeof RevenuePerformanceContractReference._type; evidence: string;
}
export async function assertRevenueStageChargeIn(context: SettlementContext, options: RevenueStageApprovalOptions, charge: Charge) {
  if (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id || charge.direction !== "receivable")
    throw new MultimodalError("denied", "阶段收入依据不属于本企业原应收费用");
  await assertSettlementReceiptAuthority(context, options.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
}

export async function revenueStageNodesIn(context: SettlementContext, options: RevenueStageApprovalOptions, charge: Charge): Promise<RevenueStageNode[]> {
  await assertRevenueStageChargeIn(context, options, charge);
  if (charge.state === "confirmed" && charge.source.kind === "commission") {
    const nodes = await options.supplierStageNodesIn?.(context, charge) ?? [];
    if (new Set(nodes.map(node => node.source.id)).size !== nodes.length || nodes.some(node => node.contract.kind !== "commission"
      || node.contract.id !== charge.source.id || node.source.kind === "service_delivery"))
      return settlementConflict("供应商阶段节点与本企业原委托费用不一致");
    await assertRevenueStageChargeIn(context, options, charge);
    return nodes;
  }
  if (charge.state !== "confirmed" || !["order", "service"].includes(charge.source.kind)) return [];
  const { dependencies } = options, original = dependencies.contextIn(context.store, context.access), principal = context.access.principal;
  if (!principal || principal.audience !== "operator" || principal.tenantId !== context.access.tenantId || principal.subjectId !== context.access.userId
    || !Object.is(original.store, context.store) || !Object.is(original.access, context.access) || original.principal !== principal)
    throw new MultimodalError("denied", "阶段收入读取须保留原主体和同一 Native");
  const raw = await original.store.orders.get("order", charge.business.id);
  if (!raw) return settlementConflict("原阶段收入费用缺少实际合同");
  const order = OrderSchema.parse(raw), quote = order.acceptedQuote;
  if (order.tenantId !== charge.tenantId || order.enterpriseId !== charge.enterpriseId || order.id !== charge.business.id
    || order.kind !== charge.business.kind || order.customerId !== charge.counterpartyId || charge.source.id !== order.id)
    throw new MultimodalError("denied", "阶段收入费用与原合同主体不一致");
  await dependencies.orders().assertReadIn(original, { kind: "order", value: order }, "enterprise", context.enterprise.id);
  if (order.state !== "customer_confirmed" || !quote || quote.state !== "accepted" || quote.id !== order.quoteId || quote.version !== order.quoteVersion
    || quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId
    || quote.customerUserId !== order.customerUserId)
    return settlementConflict("阶段收入须关联原已成交合同");
  const history = await original.store.orders.version("quote", quote.id, quote.revision);
  if (!history || requestFingerprint(history) !== requestFingerprint(quote)) return settlementConflict("原成交报价不可变版本缺失");
  const lines = quote.lines.filter(line => line.lineId === charge.source.lineId), line = lines[0];
  if (lines.length !== 1 || !line || line.lineId !== charge.billing.lineId || line.billingInput.ruleId !== charge.billing.ruleId)
    return settlementConflict("阶段收入缺少唯一原成交费用行");
  const allocations = effectiveOrderAllocations(order), ids = new Set(line.demandLineIds);
  if (ids.size !== line.demandLineIds.length || !ids.size || line.demandLineIds.some(id => !allocations.some(value => value.lineId === id)))
    return settlementConflict("原阶段费用货物范围缺失或重复");
  const project = order.projectScope && FinancialProjectSnapshot.parse({ projectId: order.projectScope.projectId, mode: order.projectScope.mode,
    configurationRevision: order.projectScope.configurationRevision, scopeId: order.projectScope.scopeId, scopeRevision: order.projectScope.scopeRevision,
    sourceShareId: order.projectScope.sourceShareId });
  if (requestFingerprint(charge.project ?? null) !== requestFingerprint(project ?? null))
    return settlementConflict("原阶段费用与合同项目范围快照不一致");
  const contract = { kind: "quote" as const, id: quote.id, version: quote.version, revision: quote.revision };
  let nodes: RevenueStageNode[];
  if (order.kind === "transport") {
    if (charge.source.kind !== "order" || charge.billing.snapshot?.charge.category !== "transport") return [];
    nodes = (await transportRevenueNodesIn(original, order, line.demandLineIds, dependencies)).map(node => ({ ...node, contract }));
  } else {
    if (charge.source.kind !== "service") return [];
    nodes = [];
    const deliveries = ServiceDelivery.array().parse(await original.store.orders.deliveries(order.id)), seen = new Set<string>(), totals = new Map<string, ReturnType<typeof decimal>>();
    for (const delivery of deliveries) {
      if (seen.has(delivery.id) || delivery.tenantId !== order.tenantId || delivery.enterpriseId !== order.enterpriseId
        || delivery.orderId !== order.id || delivery.customerId !== order.customerId)
        return settlementConflict("原阶段服务验收重复或越出合同范围");
      seen.add(delivery.id);
      await dependencies.orders().assertReadIn(original, { kind: "delivery", value: delivery }, "enterprise", order.enterpriseId);
      const prior = await original.store.orders.version("delivery", delivery.id, delivery.revision);
      if (!prior || requestFingerprint(ServiceDelivery.parse(prior)) !== requestFingerprint(delivery)) return settlementConflict("原阶段验收不可变版本缺失");
      if (delivery.state !== "accepted") continue;
      if (!delivery.confirmedAt || !delivery.customerEvidence || delivery.confirmedBy !== order.customerUserId
        || !order.acceptedAt || Date.parse(delivery.performedAt) < Date.parse(order.acceptedAt)
        || Date.parse(delivery.performedAt) > Date.parse(delivery.createdAt) || Date.parse(delivery.confirmedAt) < Date.parse(delivery.createdAt))
        return settlementConflict("阶段验收缺少原客户确认及时间依据");
      const current = new Set<string>();
      for (const row of delivery.lines) {
        const obligation = allocations.find(value => value.lineId === row.lineId), quantity = decimal(row.quantity);
        if (!obligation || obligation.unit !== row.unit || current.has(row.lineId) || compare(quantity, exact(0n)) <= 0)
          return settlementConflict("原阶段验收的服务行或计量范围不符");
        current.add(row.lineId);
        const total = add(totals.get(row.lineId) ?? exact(0n), quantity);
        if (compare(total, decimal(obligation.quantity)) > 0) return settlementConflict("原阶段累计验收超过合同义务");
        totals.set(row.lineId, total);
      }
      if (delivery.lines.some(row => ids.has(row.lineId))) nodes.push({ contract,
        source: { kind: "service_delivery", id: delivery.id, revision: delivery.revision, completedAt: delivery.confirmedAt }, evidence: delivery.customerEvidence });
    }
  }
  if (new Set(nodes.map(node => node.source.id)).size !== nodes.length) return settlementConflict("原阶段节点编号重复");
  await dependencies.orders().assertReadIn(original, { kind: "order", value: order }, "enterprise", context.enterprise.id);
  await assertRevenueStageChargeIn(context, options, charge);
  return nodes.filter(node => Date.parse(node.source.completedAt) <= options.runner.clock().getTime());
}
