/** 只读原版本表的窄口；实例由中心随原SQL事务创建，不连接独立数据源。 */
import type { Order } from "../orders/contracts";
import type { Commission, TransportPlan } from "../transport-plans/contracts";
import type { ProjectPlan } from "../transport-plans/project-contracts";
import type { Waybill } from "../waybills/contracts";
export interface ForecastOriginalSnapshot {
  tenantId: string; enterpriseId: string; asOf: string; complete: boolean;
  orders: Order[]; plans: TransportPlan[]; projectPlans: ProjectPlan[]; commissions: Commission[]; waybills: Waybill[];
}
export interface ForecastOriginalRepository {
  /** 每类完整扫描或明确complete=false；按截止时点读取原版本，不拿当前计划倒填历史。 */
  snapshot(enterpriseId: string, asOf: Date): Promise<ForecastOriginalSnapshot>;
}
