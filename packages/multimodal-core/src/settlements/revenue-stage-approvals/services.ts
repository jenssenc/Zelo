/** 唯一阶段核准实例及原人工写入围栏；中心只供给原 Native 和仓储，不新建账务执行器。 */
import { MultimodalError } from "../../contracts";
import type { SettlementExecution } from "../ports";
import type { RevenueStageApprovalOptions } from "./ports";
import { RevenueStageApprovalService } from "./service";

export interface RevenueStageApprovalModuleContext extends Omit<RevenueStageApprovalOptions, "assertWriteIn"> {}
export interface RevenueStageApprovalModuleServices { revenueStageApprovals: RevenueStageApprovalService }
export function createRevenueStageApprovalServices(context: RevenueStageApprovalModuleContext): RevenueStageApprovalModuleServices {
  type Origin = { principal: Parameters<SettlementExecution["run"]>[0]["principal"]; write: boolean; permission: string; operationId?: string };
  const windows = new WeakMap<object, Origin>();
  const execution: SettlementExecution = { run(request, work) { return context.execution.run(request, async (store, access) => {
    if (windows.has(store)) throw new MultimodalError("state_conflict", "阶段核准原写入窗口不能重入");
    windows.set(store, { principal: request.principal, write: request.write === true, permission: request.permission });
    try { return await work(store, access); } finally { windows.delete(store); }
  }); } };
  const service = new RevenueStageApprovalService({ execution, runner: context.runner, dependencies: context.dependencies,
    nativeIn: current => context.nativeIn(current), repositoriesIn: (current, native) => context.repositoriesIn(current, native),
    supplierStageNodesIn: context.supplierStageNodesIn,
    get basePerformance() { return context.basePerformance; },
    async assertWriteIn(current, native, operationId) {
      const origin = windows.get(current.store), principal = current.access.principal;
      if (!origin?.write || origin.permission !== "settlements:revenue" || !principal || principal.audience !== "operator"
        || origin.principal.audience !== principal.audience || origin.principal.subjectId !== principal.subjectId
        || origin.principal.tenantId !== principal.tenantId || !Object.is(native, context.nativeIn(current))
        || origin.operationId && origin.operationId !== operationId)
        throw new MultimodalError("denied", "阶段核准缺原财务主体、操作号或同 Native 写锁");
      origin.operationId = operationId;
    }
  });
  return { revenueStageApprovals: service };
}
