/** ETA与普通合同、计划和运单共享服务、执行器及Native；不组装尚无正式来源的其他优化功能。 */
import { authorizeOptimizationIn } from "./authority";
import type { EtaExecution, EtaServices } from "./eta-ports";
import { MultimodalPlanEtaService } from "./eta-service";
export interface PlanEtaModuleContext extends EtaServices { execution: EtaExecution; clock?: () => Date }
export interface PlanEtaModuleServices { planEtas: MultimodalPlanEtaService }
export function createPlanEtaServices(context: PlanEtaModuleContext): PlanEtaModuleServices {
  return { planEtas: new MultimodalPlanEtaService(context.execution, {
    authorizeIn: (scope, enterpriseId, permission, write, newBusiness) =>
      authorizeOptimizationIn(scope, enterpriseId, permission, context.waybills, write, newBusiness)
  }, context, context.clock) };
}
