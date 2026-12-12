/** 工厂只包装原结算runner与money实例；延迟取实例，保留中心子域先于原结算服务构造的顺序。 */
import type { SettlementContextRunner } from "../context";
import { SettlementMovementFundingService, type SettlementMovementFundingMoney } from "./service";

export interface SettlementMovementFundingContext {
  readonly settlementRunner: SettlementContextRunner;
  settlementMoney(): SettlementMovementFundingMoney;
}
export interface SettlementMovementFundingServices {
  readonly settlementMovementFunding: SettlementMovementFundingService;
}
export function createSettlementMovementFundingServices(context: SettlementMovementFundingContext): SettlementMovementFundingServices {
  return { settlementMovementFunding: new SettlementMovementFundingService(context.settlementRunner, () => context.settlementMoney()) };
}
