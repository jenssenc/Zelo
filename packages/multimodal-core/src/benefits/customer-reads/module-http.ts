/** 本人权益读口沿原合同和当前主体；只转换分页数字，不发放、兑换或撤回权益。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MULTIMODAL_BENEFITS_LEDGER_CLIENT_HTTP } from "../customer-ledger-http";
import { MULTIMODAL_CUSTOMER_SUGGESTION_REWARD_HTTP } from "../customer-rewards/http";
import type { BenefitCustomerReadServices } from "./services";

export const MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP = {
  ...MULTIMODAL_BENEFITS_LEDGER_CLIENT_HTTP,
  ...MULTIMODAL_CUSTOMER_SUGGESTION_REWARD_HTTP
} as const;
const HTTP = MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP;
function numericQuery(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key])) query[key] = Number(query[key]);
  return query;
}
export function createBenefitCustomerReadHttpHandlers(services: BenefitCustomerReadServices) {
  return {
    selfBenefitPointsLedger(who: CorePrincipal, params: unknown, query: unknown) {
      const scope = HTTP.selfBenefitPointsLedger.params.parse(params);
      return services.customerBenefitPointsLedger.page(who, scope.enterpriseId, scope.customerId,
        HTTP.selfBenefitPointsLedger.query.parse(numericQuery(query)));
    },
    selfSuggestionRewards(who: CorePrincipal, params: unknown) {
      return services.customerSuggestionRewards.get(who, HTTP.selfSuggestionRewards.params.parse(params));
    }
  };
}
