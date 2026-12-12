/** 本人权益读取工厂复用原流水实例和客服同Native权威；不创建余额、奖励动作、权限或事务。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalCommunicationService } from "../../communications/service";
import type { CustomerBenefitsLedgerService } from "../customer-ledger";
import type { BenefitsExecution } from "../ports";
import type { MultimodalBenefitsService } from "../service";
import { CustomerSuggestionRewardService } from "../customer-rewards/service";
import { createCustomerSuggestionRewardAuthority } from "../customer-rewards/source";

export interface BenefitCustomerReadContext {
  readonly execution: BenefitsExecution;
  readonly benefits: Pick<MultimodalBenefitsService, "customerLedger">;
  readonly communications: Pick<MultimodalCommunicationService, "assertSupport">;
  readonly clock: () => Date;
}
export interface BenefitCustomerReadServices {
  readonly customerBenefitPointsLedger: CustomerBenefitsLedgerService;
  readonly customerSuggestionRewards: CustomerSuggestionRewardService;
}
export function createBenefitCustomerReadServices(context: BenefitCustomerReadContext): BenefitCustomerReadServices {
  const customerBenefitPointsLedger = context.benefits.customerLedger;
  if (!customerBenefitPointsLedger) throw new MultimodalError("state_conflict", "原本人积分流水服务尚未装配");
  return { customerBenefitPointsLedger,
    customerSuggestionRewards: new CustomerSuggestionRewardService(context.execution,
      createCustomerSuggestionRewardAuthority(context.communications), context.clock) };
}
