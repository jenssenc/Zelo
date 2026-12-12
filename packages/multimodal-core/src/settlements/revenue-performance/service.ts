/** 原收入办理的只读履约参加者与普通选择入口；净额取原费用，收入仍由原财务服务确认。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../../contracts";
import { OrderSchema, ServiceDelivery } from "../../orders/contracts";
import { ChargeAdjustmentSchema, ChargeSchema, RevenueRecognitionSchema } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import { chargeAmounts, moneyCents, positiveMoney, revenueNet, settlementConflict } from "../ledger";
import type { SettlementSources } from "../ports";
import { createServiceDeliveryPerformanceSource } from "../service-performance";
import { RevenuePerformanceBasis, RevenuePerformancePreview, type RevenuePerformanceReference } from "./contracts";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { transportCompletionIn } from "./original";
import type { RevenuePerformanceDependencies } from "./ports";

export class SettlementRevenuePerformanceService {
  private readonly servicePerformance: SettlementSources["performance"];
  readonly performance: SettlementSources["performance"];
  constructor(private readonly runner: SettlementContextRunner, private readonly dependencies: RevenuePerformanceDependencies) {
    this.servicePerformance = createServiceDeliveryPerformanceSource(dependencies);
    this.performance = async (store, access, enterpriseId, chargeId, performanceId) => {
      Id.parse(performanceId);
      const preview = await this.getIn(await this.runner.context(store, access, enterpriseId), chargeId);
      const option = preview.options.find(value => value.basis.source.id === performanceId);
      return option ? { tenantId: access.tenantId, enterpriseId, chargeId, performanceId,
        maximumRecognizableNet: option.basis.maximumRecognizableNet, completedAt: option.basis.source.completedAt,
        evidence: option.evidence, basis: option.basis } : undefined;
    };
  }
  get(principal: CorePrincipal, enterpriseId: string, chargeId: string): Promise<RevenuePerformancePreview> {
    Id.parse(enterpriseId); Id.parse(chargeId);
    return this.runner.read(principal, enterpriseId, context => this.getIn(context, chargeId));
  }
  async getIn(context: SettlementContext, chargeId: string): Promise<RevenuePerformancePreview> {
    Id.parse(chargeId); await this.runner.authorize(context, "settlements:read");
    const { store, access, enterprise } = context, principal = access.principal;
    const original = this.dependencies.contextIn(store, access);
    if (!principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || !Object.is(original.store, store) || !Object.is(original.access, access) || original.principal !== principal)
      throw new MultimodalError("denied", "收入履约来源须保留原当前主体和同一 Native");
    const raw = await store.settlements.charge(enterprise.id, chargeId);
    if (!raw) throw new MultimodalError("not_found", "原收入费用不存在或不可见");
    const charge = ChargeSchema.parse(raw);
    if (charge.id !== chargeId || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id)
      throw new MultimodalError("denied", "收入履约来源不属于原费用企业");
    if (charge.source.kind === "commission") {
      await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
      const value = this.dependencies.supplierPerformance ? RevenuePerformancePreview.parse(await this.dependencies.supplierPerformance(context, charge))
        : RevenuePerformancePreview.parse({ enterpriseId: enterprise.id, chargeId, chargeRevision: charge.revision, status: "unavailable", options: [],
          availableNet: null, reasons: ["尚未接入本企业受托服务收入来源"], sourceFingerprint: requestFingerprint({ charge, unavailable: "supplier_performance" }) });
      if (value.enterpriseId !== enterprise.id || value.chargeId !== chargeId || value.chargeRevision !== charge.revision)
        throw new MultimodalError("denied", "供应商收入来源越出本企业原费用");
      await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
      await this.runner.authorize(context, "settlements:read"); return value;
    }
    const orderRaw = await original.store.orders.get("order", charge.business.id);
    if (!orderRaw) return settlementConflict("原收入费用缺少实际合同来源");
    const order = OrderSchema.parse(orderRaw), quote = order.acceptedQuote;
    if (order.id !== charge.business.id || order.kind !== charge.business.kind || order.tenantId !== access.tenantId
      || order.enterpriseId !== enterprise.id || order.customerId !== charge.counterpartyId)
      throw new MultimodalError("denied", "收入费用与原合同主体或业务范围不符");
    await this.dependencies.orders().assertReadIn(original, { kind: "order", value: order }, "enterprise", enterprise.id);
    const empty = async (status: "not_complete" | "unavailable", reason: string) => {
      await this.dependencies.orders().assertReadIn(original, { kind: "order", value: order }, "enterprise", enterprise.id);
      await this.runner.authorize(context, "settlements:read");
      return RevenuePerformancePreview.parse({ enterpriseId: enterprise.id, chargeId, chargeRevision: charge.revision, status,
        options: [], availableNet: null, reasons: [reason], sourceFingerprint: requestFingerprint({ charge, order, status, reason }) });
    };
    if (charge.direction !== "receivable" || charge.state !== "confirmed" || charge.source.kind !== (order.kind === "transport" ? "order" : "service"))
      return empty("unavailable", "本入口只读取原销售合同的已确认运输或独立服务费用，其他债务须其独立履约依据");
    if (Boolean(charge.project) !== Boolean(order.projectScope) || charge.project && (charge.project.projectId !== order.projectScope?.projectId
      || charge.project.mode !== order.projectScope?.mode || charge.project.configurationRevision !== order.projectScope?.configurationRevision
      || charge.project.scopeId !== order.projectScope?.scopeId || charge.project.scopeRevision !== order.projectScope?.scopeRevision
      || charge.project.sourceShareId !== order.projectScope?.sourceShareId))
      return empty("unavailable", "原费用缺少同一合同项目范围快照，请先核原费用及服务边界");
    if (!quote || order.state !== "customer_confirmed" || quote.id !== order.quoteId || quote.version !== order.quoteVersion
      || quote.state !== "accepted" || quote.tenantId !== access.tenantId || quote.enterpriseId !== enterprise.id
      || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId || charge.source.id !== order.id)
      return settlementConflict("原费用未关联准确成交合同及报价版本");
    const quoteVersion = await original.store.orders.version("quote", quote.id, quote.revision);
    if (!quoteVersion || requestFingerprint(quoteVersion) !== requestFingerprint(quote))
      return settlementConflict("原收入费用关联的成交报价历史缺失或已变化");
    const quoted = quote.lines.filter(value => value.lineId === charge.source.lineId), line = quoted[0];
    if (quoted.length !== 1 || !line || line.billingInput.ruleId !== charge.billing.ruleId || charge.billing.lineId !== line.lineId
      || new Set(line.demandLineIds).size !== line.demandLineIds.length || line.demandLineIds.some(id => !order.allocations.some(value => value.lineId === id)))
      return settlementConflict("原收入费用缺少唯一成交服务及货物范围");
    const adjustments = ChargeAdjustmentSchema.array().parse(await store.settlements.adjustments(enterprise.id, chargeId));
    if (new Set(adjustments.map(value => value.id)).size !== adjustments.length || adjustments.some(value => value.tenantId !== access.tenantId
      || value.enterpriseId !== enterprise.id || value.chargeId !== chargeId)) return settlementConflict("原收入费用调整来源重复或越界");
    const amounts = chargeAmounts(charge, adjustments);
    if (moneyCents(amounts.net) <= 0n) return empty("unavailable", "原费用当前没有可新增确认的服务净额");
    let source: RevenuePerformanceReference | null = null, evidence: string;
    let scope: unknown;
    if (order.kind === "service") {
      const deliveries = (await original.store.orders.deliveries(order.id)).map(value => ServiceDelivery.parse(value));
      const candidates = deliveries.filter(value => value.state === "accepted" && value.confirmedAt
        && value.lines.some(row => line.demandLineIds.includes(row.lineId)));
      candidates.sort((a, b) => Date.parse(b.confirmedAt!) - Date.parse(a.confirmedAt!) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const selected = candidates[0];
      if (!selected) return empty("not_complete", "尚未取得该费用范围的原客户验收节点");
      const fact = await this.servicePerformance?.(store, access, enterprise.id, chargeId, selected.id);
      if (!fact) return empty("not_complete", "该原费用的客户验收范围未齐，部分阶段净额须独立核准");
      source = { kind: "service_delivery", id: selected.id, revision: selected.revision, completedAt: fact.completedAt };
      evidence = fact.evidence; scope = { deliveries: [...deliveries].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), source };
      if (fact.maximumRecognizableNet !== amounts.net) return settlementConflict("原服务履约净额与当前实际费用不一致");
    } else {
      if (charge.billing.snapshot?.charge.category !== "transport")
        return empty("unavailable", "非运输收费项须其实际作业、用箱或其他服务依据，不能借签收确认全额收入");
      const result = await transportCompletionIn(original, order, line.demandLineIds, this.dependencies);
      source = result.source; evidence = result.evidence; scope = result.fulfillment;
      if (!source) return empty("not_complete", evidence);
    }
    const revenues = RevenueRecognitionSchema.array().parse(await store.settlements.revenues(enterprise.id, chargeId));
    if (new Set(revenues.map(value => value.id)).size !== revenues.length || revenues.some(value => value.tenantId !== access.tenantId
      || value.enterpriseId !== enterprise.id || value.chargeId !== chargeId)) return settlementConflict("原收入及冲减来源重复或越界");
    const available = moneyCents(amounts.net) - revenueNet(revenues);
    const availableForSource = moneyCents(amounts.net) - revenueNet(revenues.filter(value => value.performanceId === source.id));
    if (available < 0n || availableForSource < 0n) return settlementConflict("原已确认收入超过当前费用或履约节点净额，请先核原收入冲减");
    const fingerprint = requestFingerprint({ charge, order, quote, source, scope, evidence,
      revenues: [...revenues].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      adjustments: [...adjustments].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) });
    const basis = RevenuePerformanceBasis.parse({ format: "multimodal-revenue-performance-v1", chargeId, chargeRevision: charge.revision,
      orderId: order.id, orderRevision: order.revision, contract: { kind: "quote", id: quote.id, version: quote.version, revision: quote.revision },
      source, maximumRecognizableNet: amounts.net, sourceFingerprint: fingerprint });
    await this.dependencies.orders().assertReadIn(original, { kind: "order", value: order }, "enterprise", enterprise.id);
    await this.runner.authorize(context, "settlements:read");
    return RevenuePerformancePreview.parse({ enterpriseId: enterprise.id, chargeId, chargeRevision: charge.revision,
      status: "ready", options: [{ basis, evidence }], availableNet: positiveMoney(available < availableForSource ? available : availableForSource),
      reasons: [], sourceFingerprint: fingerprint });
  }
}
