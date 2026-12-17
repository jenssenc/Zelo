/** 延迟消费原订单、签收及交接实例；中心复用同一财务 runner，不新建执行器或账务实例。 */
import type { SettlementContextRunner } from "../context";
import type { RevenuePerformanceDependencies } from "./ports";
import { SettlementRevenuePerformanceService } from "./service";

export interface RevenuePerformanceContext extends RevenuePerformanceDependencies {
  readonly settlementRunner: SettlementContextRunner;
}
export interface RevenuePerformanceServices {
  readonly settlementRevenuePerformance: SettlementRevenuePerformanceService;
}
export function createRevenuePerformanceServices(context: RevenuePerformanceContext): RevenuePerformanceServices {
  return { settlementRevenuePerformance: new SettlementRevenuePerformanceService(context.settlementRunner, context) };
}
