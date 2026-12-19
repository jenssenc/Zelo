/** 一条客户只读GET沿既有benefits:self；金额和原范围只取原服务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CustomerBenefitReturnPage, CustomerBenefitReturnQuery, CustomerBenefitReturnScope } from "./contracts";
import type { CustomerBenefitReturnServices } from "./services";
export const CUSTOMER_BENEFIT_RETURN_HTTP = {
  selfBenefitReturns: { purpose: "business", startsNewBusiness: false, audience: "client", method: "GET",
    path: "enterprises/:enterpriseId/customers/:customerId/benefits/reservations/:reservationId/returns", permission: "benefits:self",
    summary: "读取当前获权合同的原优惠及取消返还明细", params: CustomerBenefitReturnScope,
    query: CustomerBenefitReturnQuery, response: CustomerBenefitReturnPage }
} as const;
export function createCustomerBenefitReturnHttpHandlers(services: CustomerBenefitReturnServices) {
  return { selfBenefitReturns(principal: CorePrincipal, params: unknown, input: unknown) {
    const query = input && typeof input === "object" && !Array.isArray(input) ? { ...input } as Record<string, unknown> : input;
    if (query && typeof query === "object") for (const key of ["offset", "limit"]) {
      const value = (query as Record<string, unknown>)[key];
      if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)) (query as Record<string, unknown>)[key] = Number(value);
    }
    return services.customerBenefitReturns.page(principal, CustomerBenefitReturnScope.parse(params), CustomerBenefitReturnQuery.parse(query));
  } };
}
