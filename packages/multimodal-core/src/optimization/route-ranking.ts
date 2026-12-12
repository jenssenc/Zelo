/** 原金额只用于精确比较；权重分数使用同候选集的并列名次，不重算任何费用。 */
import { compare, fromMoney } from "../billing/decimal";
import type { PreviewRouteSearch, RouteCandidate } from "./route-contracts";
export function rankRouteCandidates(candidates: RouteCandidate[], request: PreviewRouteSearch) {
  for (const value of candidates) { value.rank = null; value.score = null; }
  const eligible = candidates.filter(value => value.state === "eligible" && value.arrivalAt && value.cost.status === "known" && value.cost.amount !== null);
  const arrival = (a: RouteCandidate, b: RouteCandidate) => Date.parse(a.arrivalAt!) - Date.parse(b.arrivalAt!),
    cost = (a: RouteCandidate, b: RouteCandidate) => compare(fromMoney(a.cost.amount!), fromMoney(b.cost.amount!)),
    transfers = (a: RouteCandidate, b: RouteCandidate) => a.transfers - b.transfers;
  if (request.sort === "weighted" && request.weights) {
    const weights = request.weights;
    for (const value of eligible) {
      const better = (compare: (a: RouteCandidate, b: RouteCandidate) => number) => eligible.filter(other => compare(other, value) < 0).length;
      value.score = (weights.arrival * better(arrival) + weights.cost * better(cost) + weights.transfers * better(transfers)) / Math.max(1, eligible.length - 1);
    }
  }
  eligible.sort((a, b) => (request.sort === "weighted" ? a.score! - b.score! : request.sort === "lowest_known_cost" ? cost(a, b) : request.sort === "fewest_transfers" ? transfers(a, b) : arrival(a, b))
    || arrival(a, b) || cost(a, b) || transfers(a, b) || a.key.localeCompare(b.key));
  eligible.forEach((value, index) => { value.rank = index + 1; });
}
