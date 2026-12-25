/** 线路观察只汇总本合同已接受的采购快照。逐段核实原承诺和实际承运方，不生成委托、预留或应付。 */
import { BillingMoney, type BillingTotals } from "../billing/contracts";
import { compare, decimal, totalAmounts } from "../billing/decimal";
import { MultimodalError } from "../contracts";
import { acceptedProcurementLineIn, originalProcurementAcceptanceIn } from "../finance-procurement-sources";
import type { Commission } from "../transport-plans/contracts";
import type { OptimizationReference } from "./contracts";
import { optimizationHash } from "./observe";
import type { OptimizationContext } from "./ports";
import type { RouteCandidate, RouteLegObservation } from "./route-contracts";
import type { RouteSearchServices } from "./route-ports";
import { routeNodeKey, routeRef, type RouteSources } from "./route-sources";

type Plans = NonNullable<RouteSearchServices["plans"]>;
type Cost = RouteCandidate["cost"];
type Purchase = { current: Commission; accepted: Commission; amounts: BillingTotals };
const unavailable: Cost = { status: "unavailable", currency: "CNY", amount: null, evidence: null, sourceRevision: null };

// 一次观察的所有候选共用本次原账读取。拆量、待取消或货物范围不一致时不能把部分价当整段价。
async function purchasesIn(context: OptimizationContext, plans: Plans, source: RouteSources) {
  const { order, cargo } = source;
  const purchases: Purchase[] = [];
  if (!context.access.planPermissions?.includes("plans:read") || !cargo.length) return purchases;
  const commissions = await context.store.transportPlans.records(order.id, "commission");
  for (const current of commissions) {
    if (current.reverseExecution || current.state !== "accepted" || current.arrangement !== "delegated"
      || current.supplierEnterpriseId !== null || !current.supplier || !current.issuedAt) continue;
    if (current.tenantId !== context.access.tenantId || current.enterpriseId !== order.enterpriseId || current.orderId !== order.id
      || current.projectScope?.projectId !== order.projectScope?.projectId || current.projectScope?.scopeId !== order.projectScope?.scopeId)
      throw new MultimodalError("denied", "采购委托与原合同的企业或项目范围不符");
    await plans.assertReadIn(context, { kind: "commission", value: current }, order.enterpriseId, "owner");
    if (current.cargo.length !== cargo.length || !cargo.every(line => current.cargo.some(item => item.lineId === line.lineId
      && item.unit === line.unit && compare(decimal(item.quantity), decimal(line.quantity)) === 0))) continue;
    const accepted = await originalProcurementAcceptanceIn(context, current);
    const calculation = accepted.calculation;
    if (!accepted.procurementParties || !accepted.settlementTerms || !calculation?.totals || !accepted.pricingLines.length
      || calculation.lines.length !== accepted.pricingLines.length) continue;
    const lines: BillingTotals[] = [];
    for (const line of accepted.pricingLines) {
      const fee = await acceptedProcurementLineIn(context, order.enterpriseId, accepted,
        { kind: "commission", id: accepted.id, lineId: line.lineId });
      if (!fee || fee.business.id !== order.id || fee.segmentId !== current.segmentId) break;
      lines.push(fee.amounts);
    }
    const amounts = totalAmounts(lines);
    if (lines.length !== accepted.pricingLines.length || !amounts || amounts.gross !== calculation.totals.gross
      || amounts.tax !== calculation.totals.tax || amounts.net !== calculation.totals.net) continue;
    purchases.push({ current, accepted, amounts });
  }
  return purchases;
}

export function routeProcurementReader(context: OptimizationContext, plans: Plans, source: RouteSources) {
  let purchases: Promise<Purchase[]> | undefined;
  const trips = new Map(source.trips.map(trip => [trip.id, trip]));
  return async (legs: readonly RouteLegObservation[], references: OptimizationReference[]): Promise<Cost> => {
    if (!legs.length || legs.some(leg => !leg.trip || !leg.departureAt || !leg.arrivalAt)) return unavailable;
    const records = await (purchases ??= purchasesIn(context, plans, source));
    const selected: Purchase[] = [];
    for (const leg of legs) {
      const trip = trips.get(leg.trip!.id);
      if (!trip?.actualCarrierPartyId || trip.revision !== leg.trip!.revision || trip.enterpriseId !== source.order.enterpriseId
        || trip.tenantId !== context.access.tenantId || trip.state !== "scheduled") return unavailable;
      const matches = records.filter(({ current }) => {
        const segment = current.segment;
        return current.supplier?.id === trip.actualCarrierPartyId && segment.mode === leg.mode
          && routeNodeKey(segment.from) === routeNodeKey(leg.from) && routeNodeKey(segment.to) === routeNodeKey(leg.to)
          && Date.parse(segment.departureFrom) <= Date.parse(trip.departureAt) && Date.parse(trip.departureAt) <= Date.parse(segment.departureUntil)
          && Date.parse(trip.arrivalAt) <= Date.parse(segment.arrivalUntil);
      });
      if (matches.length !== 1 || selected.includes(matches[0])) return unavailable;
      selected.push(matches[0]);
    }
    const total = totalAmounts(selected.map(value => value.amounts));
    if (!total || !BillingMoney.safeParse(total.gross).success) return unavailable;
    const revisions = selected.map(({ current, accepted }) => [current.id, current.revision, accepted.revision, accepted.version]);
    references.push(...selected.map(({ accepted }) => routeRef("commission", accepted)));
    return { status: "known", currency: "CNY", amount: total.gross,
      evidence: "本合同逐段已接受的含税采购委托 " + selected.map(({ accepted }) => accepted.id + " v" + accepted.revision).join("、"),
      sourceRevision: "procurement:" + optimizationHash(revisions) };
  };
}
