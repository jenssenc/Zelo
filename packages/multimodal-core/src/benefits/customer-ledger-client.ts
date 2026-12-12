/** 客户积分流水只读适配；沿原HTTP和ClientLifetime，历史发生额与当前可用/待追回分列。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import { customerPath, financeScope, readFinance, sameFinanceScope, type FinanceClientRequest } from "../settlements/client-shared";
import { CustomerPointsLedgerPage, CustomerPointsLedgerQuery } from "./customer-ledger-contracts";
export const BENEFITS_POINTS_LEDGER_ROUTE = "finance-points-ledger";
const labels = { earn: "获得积分", exchange: "兑换优惠券", expire: "积分到期", revoke: "撤回奖励" };
const sources = { suggestion: "原建议", coupon: "兑换券", grant: "积分批次", reward: "原奖励" };
export function createBenefitsLedgerClientPort(http: FinanceClientRequest) {
  const pointsLedger: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), query = CustomerPointsLedgerQuery.parse({ offset: Number(request.params.offset ?? 0), limit: 20 });
    const page = CustomerPointsLedgerPage.parse(await readFinance(http, `${customerPath(target)}/benefits/points-ledger`, scope, lifetime, query));
    sameFinanceScope(page, target); if (page.userId !== scope.principal.subjectId) throw new ClientError("unavailable");
    const items: ClientItem[] = page.rows.map(row => ({ id: row.id, title: `${labels[row.kind]} · ${row.kind === "earn" ? "+" : "−"}${row.points} 分`,
      detail: `${row.rule.name} v${row.rule.version}；${row.occurredAt}；当时本批次余 ${row.grantAvailableAfter} 分。当前可用 ${row.currentGrant.usablePoints} 分，已消费待追回 ${row.currentGrant.recoverable} 分；批次版本 ${row.currentGrant.revision}，来源更新 ${row.currentGrant.sourceUpdatedAt}。${sources[row.source.kind]} ${row.source.id}`,
      ...(row.currentGrant.expiryAwaitingRecord ? { status: "已到期，原到期流水待登记" } : {}) }));
    const params = { ...target };
    if (query.offset) items.push({ id: "previous", title: "上一页积分流水", destination: { routeId: BENEFITS_POINTS_LEDGER_ROUTE, params: { ...params, offset: String(Math.max(0, query.offset - 20)) } } });
    if (query.offset + query.limit < page.total) items.push({ id: "next", title: "下一页积分流水", destination: { routeId: BENEFITS_POINTS_LEDGER_ROUTE, params: { ...params, offset: String(query.offset + query.limit) } } });
    items.push({ id: "benefits", title: "返回我的优惠与积分", destination: { routeId: "finance-benefits", params } });
    return { title: "我的积分流水", description: `共 ${page.total} 条原流水；发生额与批次余额均为积分，不是现金。`, items, emptyText: "暂无积分流水。" };
  };
  /** 中心给原benefits load包一层入口，保留其领取/兑换actionBasis与原页面数据。 */
  const withLedgerEntry = (load: ClientRoute["load"]): ClientRoute["load"] => async (request, scope, lifetime) => {
    lifetime.assertCurrent(); const result = await load(request, scope, lifetime); lifetime.assertCurrent();
    return { ...result, items: [...result.items, { id: "points-ledger", title: "查看积分获得、兑换、到期和撤回流水",
      destination: { routeId: BENEFITS_POINTS_LEDGER_ROUTE, params: financeScope(request) } }] };
  };
  return { pointsLedger, withLedgerEntry };
}
