/** 客户页面沿原ClientLifetime及有限GET读取；返还基数、当次恢复与实际退款分开显示。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import { customerPath, readFinance, sameFinanceScope, type FinanceClientRequest } from "../../settlements/client-shared";
import { CustomerBenefitReturnPage, CustomerBenefitReturnQuery, CustomerBenefitReturnScope } from "./contracts";
export const CUSTOMER_BENEFIT_RETURN_ROUTE = "finance-benefit-returns";
export function customerBenefitReturnDestination(input: CustomerBenefitReturnScope) {
  return { routeId: CUSTOMER_BENEFIT_RETURN_ROUTE, params: CustomerBenefitReturnScope.parse(input) };
}
export function createCustomerBenefitReturnClientPort(http: FinanceClientRequest) {
  const benefitReturns: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = CustomerBenefitReturnScope.parse({ enterpriseId: request.params.enterpriseId, customerId: request.params.customerId,
      reservationId: request.params.reservationId }), query = CustomerBenefitReturnQuery.parse({ offset: Number(request.params.offset ?? 0), limit: 20 });
    const page = CustomerBenefitReturnPage.parse(await readFinance(http,
      `${customerPath(target)}/benefits/reservations/${target.reservationId}/returns`, scope, lifetime, query));
    sameFinanceScope(page, target);
    if (page.reservationId !== target.reservationId || page.offset !== query.offset || page.limit !== query.limit
      || page.rows.length !== Math.min(query.limit, Math.max(0, page.total - query.offset))) throw new ClientError("unavailable");
    const value = page.reservation, items: ClientItem[] = [{ id: "original", title: "原合同优惠", detail:
      `原含税 ${value.original.gross} 元，优惠 ${value.discountGross} 元，折后 ${value.discounted.gross} 元（未税 ${value.discounted.net}，税额 ${value.discounted.tax}）；原权益版本 ${value.revision}。` }];
    for (const row of page.rows) {
      items.push({ id: row.id, title: "已记录取消权益返还", detail: `${row.occurredAt}；版本 ${row.revision}` });
      row.lines.forEach((line, index) => items.push({ id: `${row.id}:line:${index}`, title: line.name ?? "原收费名称未记录",
        detail: `取消原含税 ${line.cancelledGross} 元，撤销优惠 ${line.removedDiscountGross} 元，退费计算基数 ${line.refundBaseGross} 元。` }));
      row.coupons.forEach((coupon, index) => items.push({ id: `${row.id}:coupon:${index}`, title: `${coupon.name} v${coupon.ruleVersion}`,
        detail: `本次撤销优惠 ${coupon.removedDiscountGross} 元；${coupon.restoredAtCancellation ? "当次已按原规则恢复优惠券，当前有效性请查看我的优惠。" : "当次未恢复整券。"}` }));
    }
    if (!page.rows.length) items.push({ id: "no-record", title: "暂无本页返还记录", detail: "取消申请及实际退款请在原合同与财务记录中核对。" });
    if (query.offset) items.push({ id: "previous", title: "上一页返还记录", destination: { routeId: CUSTOMER_BENEFIT_RETURN_ROUTE,
      params: { ...target, offset: String(Math.max(0, query.offset - query.limit)) } } });
    if (query.offset + query.limit < page.total) items.push({ id: "next", title: "下一页返还记录", destination: { routeId: CUSTOMER_BENEFIT_RETURN_ROUTE,
      params: { ...target, offset: String(query.offset + query.limit) } } });
    items.push({ id: "benefits", title: "我的优惠与积分", destination: { routeId: "finance-benefits", params: { enterpriseId: target.enterpriseId, customerId: target.customerId } } });
    return { title: "原优惠与取消返还", description: `共 ${page.total} 条已记录返还。退费基数用于后续核算，实际退款以原退款记录为准。`, items,
      emptyText: "当前原权益不可读。" };
  };
  return { benefitReturns };
}
