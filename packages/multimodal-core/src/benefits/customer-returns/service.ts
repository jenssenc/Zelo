/** 原客户同Native读取已保存权益返还；只做范围与历史守恒核对，不发券、不退款、不产生取消事实。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { authorizeBenefitCustomer } from "../context";
import type { BenefitsAccess, BenefitsExecution, BenefitsSources, BenefitsStore } from "../ports";
import { readBenefitReservationIn } from "../read-authority";
import { CustomerBenefitReturnPage, CustomerBenefitReturnQuery, CustomerBenefitReturnScope } from "./contracts";
import { assertCustomerBenefitReturnHistory } from "./integrity";

export class CustomerBenefitReturnService {
  constructor(private readonly execution: BenefitsExecution, private readonly sources: Pick<BenefitsSources, "reservation">) {}
  async pageIn(principal: CorePrincipal, store: BenefitsStore, access: BenefitsAccess, input: unknown, filter: unknown) {
    const scope = CustomerBenefitReturnScope.parse(input), query = CustomerBenefitReturnQuery.parse(filter);
    const authorize = async () => {
      if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId)
        throw new MultimodalError("denied", "须沿当前客户身份读取原权益返还");
      const enterprise = await store.find(scope.enterpriseId);
      if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "原权益企业不可见");
      const context = { store, access, enterprise }; await authorizeBenefitCustomer(context, scope.customerId, false); return context;
    };
    const read = async () => {
      const context = await authorize(), value = await readBenefitReservationIn(context, this.sources, scope.reservationId);
      if (value.reservation.customerId !== scope.customerId) throw new MultimodalError("denied", "原成交权益不属于当前客户");
      assertCustomerBenefitReturnHistory(value.reservation, value.returns); return value;
    };
    const value = await read(), { reservation, returns } = value, sourceFingerprint = requestFingerprint(value);
    const ordered = [...returns].sort((left, right) => left.createdAt === right.createdAt
      ? (left.id < right.id ? -1 : left.id > right.id ? 1 : 0) : left.createdAt < right.createdAt ? -1 : 1);
    const result = CustomerBenefitReturnPage.parse({ ...scope, sourceFingerprint, ...query, total: ordered.length,
      reservation: { quoteId: reservation.quoteId, orderId: reservation.orderId, orderKind: reservation.orderKind,
        revision: reservation.revision, sourceUpdatedAt: reservation.updatedAt, state: reservation.state,
        original: reservation.snapshot.original, discountGross: reservation.snapshot.discountGross, discounted: reservation.snapshot.discounted },
      rows: ordered.slice(query.offset, query.offset + query.limit).map(record => ({ id: record.id, revision: record.revision,
        sourceUpdatedAt: record.updatedAt, occurredAt: record.createdAt,
        lines: record.lines.map(line => ({ ...line,
          name: reservation.snapshot.calculation.lines.find(value => value.lineId === line.lineId)?.snapshot?.charge.name ?? null })),
        coupons: record.couponAmounts.map(part => {
          const original = reservation.snapshot.couponSnapshots.find(coupon => coupon.id === part.couponId)!;
          return { name: original.rule.name, ruleVersion: original.rule.version, removedDiscountGross: part.removedDiscountGross,
            restoredAtCancellation: record.restoredCouponIds.includes(part.couponId) };
        }) })) });
    if (requestFingerprint(await read()) !== sourceFingerprint) throw new MultimodalError("revision_conflict", "原权益或返还记录已变化，请重新读取");
    await authorize(); return result;
  }
  page(principal: CorePrincipal, scope: unknown, query: unknown) {
    return this.execution.run({ principal, permission: "benefits:self", purpose: "business", targetAudience: "client" },
      (store, access) => this.pageIn(principal, store, access, scope, query));
  }
}
