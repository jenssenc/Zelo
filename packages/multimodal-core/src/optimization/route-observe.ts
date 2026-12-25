/** 有界遍历原发布线路图，每个节点/时刻选择单独保留；不把截断搜索说成全局最优。 */
import { planConflict } from "../transport-plans/rules";
import { DispatchCandidate } from "./contracts";
import { RouteSearchPreview, type RouteCandidate, type RouteLegObservation, type PreviewRouteSearch } from "./route-contracts";
import type { OptimizationContext } from "./ports";
import type { RouteSearchServices } from "./route-ports";
import { readRouteSources, routeNodeKey, type RouteEdge } from "./route-sources";
import { createRouteLegReader } from "./route-leg";
import { rankRouteCandidates } from "./route-ranking";
import { routeProcurementReader } from "./route-procurement";
import { optimizationHash } from "./observe";
export async function observeRoutesIn(context: OptimizationContext, enterpriseId: string, request: PreviewRouteSearch, original: RouteSearchServices, now: Date) {
  if (request.sort === "weighted" && (!request.weights || Object.values(request.weights).reduce((sum, value) => sum + value, 0) !== 100)) planConflict("权重排序须明确到达、成本和中转权重且合计100");
  const source = await readRouteSources(context, enterpriseId, request, original), graph = new Map<string, RouteEdge[]>(), issues: string[] = [];
  for (const edge of source.edges) {
    const key = routeNodeKey(edge.leg.from), values = graph.get(key) ?? []; values.push(edge); graph.set(key, values);
  }
  // 先排除不可能连到原终点的分支；可达仍须逐节点版本、货物、真实时刻与原权威检查。
  const reachable = new Set([routeNodeKey(source.to)]), reverse = new Map<string, string[]>(), queue = [routeNodeKey(source.to)];
  for (const edge of source.edges) { const key = routeNodeKey(edge.leg.to), prior = reverse.get(key) ?? []; prior.push(routeNodeKey(edge.leg.from)); reverse.set(key, prior); }
  for (let index = 0; index < queue.length; index++) for (const prior of reverse.get(queue[index]) ?? []) if (!reachable.has(prior)) { reachable.add(prior); queue.push(prior); }
  const reader = createRouteLegReader(context, source, request, original, now), candidates: RouteCandidate[] = [], rejectedLegs: RouteLegObservation[] = [];
  const procurement = original.plans && !original.costs ? routeProcurementReader(context, original.plans, source) : undefined;
  let expanded = 0, limited = !source.complete;
  const start = new Date(Math.max(now.getTime(), Date.parse(source.readyFrom))).toISOString(), destination = routeNodeKey(source.to);
  async function visit(node: string, cursor: string | null, legs: RouteLegObservation[], seen: Set<string>): Promise<void> {
    if (node === destination) {
      if (candidates.length >= 100) { limited = true; return; }
      const cost = original.costs ? DispatchCandidate.shape.cost.parse(await original.costs.readIn(context, source.order, legs))
        : procurement ? await procurement(legs, source.references)
        : { status: "not_connected" as const, currency: "CNY" as const, amount: null, evidence: null, sourceRevision: null };
      if (cost.status === "known" ? cost.amount === null || !cost.evidence || !cost.sourceRevision : cost.amount !== null) throw new Error("线路成本来源状态、金额和原版本不符");
      const notes: string[] = []; if (cost.status !== "known") notes.push("原完整采购成本尚未核定，不参加合法候选排名");
      const total = (field: "handlingMinutes" | "waitingMinutes" | "travelMinutes") => legs.some(leg => leg[field] === null) ? null : legs.reduce((sum, leg) => sum + leg[field]!, 0);
      const candidate: RouteCandidate = { key: optimizationHash(legs.map(leg => [leg.route, leg.legIndex, leg.trip, leg.schedule])), legs,
        state: cost.status === "known" && legs.every(leg => leg.state === "eligible") ? "eligible" : "needs_review", arrivalAt: cursor, transfers: legs.length - 1,
        cost, rank: null, score: null, handlingMinutes: total("handlingMinutes"), waitingMinutes: total("waitingMinutes"), travelMinutes: total("travelMinutes"), issues: notes };
      candidates.push(candidate); source.sources.push(cost); return;
    }
    if (legs.length >= request.maxLegs) return;
    for (const edge of graph.get(node) ?? []) {
      if (seen.has(edge.leg.to.id) || !reachable.has(routeNodeKey(edge.leg.to))) continue;
      if (expanded >= 5000 || candidates.length >= 100) { limited = true; return; } expanded++;
      for (const leg of await reader.read(edge, cursor)) {
        if (leg.state === "rejected") { if (rejectedLegs.length < 200) rejectedLegs.push(leg); else limited = true; continue; }
        await visit(routeNodeKey(leg.to), leg.arrivalAt, [...legs, leg], new Set([...seen, leg.to.id]));
      }
    }
  }
  await visit(routeNodeKey(source.from), start, [], new Set([source.from.id])); limited ||= reader.limited();
  rankRouteCandidates(candidates, request);
  candidates.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity)
    || (a.arrivalAt ? Date.parse(a.arrivalAt) : Infinity) - (b.arrivalAt ? Date.parse(b.arrivalAt) : Infinity) || a.key.localeCompare(b.key));
  if (limited) issues.push("已到来源或搜索边界，只比较已读取候选，不代表全局最优");
  if (!candidates.length) issues.push("当前读取范围和最大运输段数内没有可衔接的完整路径，不能当作外部市场无运力");
  issues.push("观察不占用运力，不改变原合同；采用须沿原计划变更、接受与派单重新核定");
  const references = [...new Map([...source.references, ...candidates.flatMap(row => row.legs.flatMap(leg => leg.references)), ...rejectedLegs.flatMap(leg => leg.references)]
    .map(ref => [`${ref.kind}:${ref.id}:${ref.revision}`, ref])).values()].sort((a, b) => `${a.kind}:${a.id}:${a.revision}`.localeCompare(`${b.kind}:${b.id}:${b.revision}`));
  const value = { tenantId: context.access.tenantId, enterpriseId, orderId: source.order.id, orderNumber: source.order.internalNumber, orderRevision: source.order.revision,
    projectId: source.order.projectScope?.projectId ?? null, request, evaluatedAt: now.toISOString(), method: "original-route-search-v1" as const,
    from: source.from, to: source.to, readyFrom: source.readyFrom, requestedArrivalAt: source.until, promisedArrivalAt: source.order.acceptedQuote?.promisedArrivalAt ?? null,
    originalServiceRoute: source.order.payload.kind === "transport" ? source.order.payload.serviceRoute : null,
    originalSalesAmount: source.order.acceptedQuote?.calculation?.totals?.gross ?? null,
    candidates, rejectedLegs, coverage: limited ? "limited" as const : "complete_within_limits" as const, expanded,
    limits: { maxLegs: request.maxLegs, candidates: 100 as const, expansions: 5000 as const, departuresPerLeg: 10 as const }, issues, references };
  return RouteSearchPreview.parse({ ...value, basisHash: optimizationHash([request, source.sources, references, candidates.map(row => [row.key, row.state, row.cost, row.issues, row.legs.map(leg => [leg.state, leg.issues])]),
    rejectedLegs.map(row => [row.route, row.legIndex, row.trip, row.schedule, row.issues]), limited]) });
}
