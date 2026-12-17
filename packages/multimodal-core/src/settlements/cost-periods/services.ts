/** 唯一成本期间服务实例；普通财务核准必须持有原执行器的写窗口。 */
import { MultimodalError } from "../../contracts";
import type { CostPeriodOptions } from "./ports";
import { CostPeriodService } from "./service";
export type CostPeriodModuleContext = Omit<CostPeriodOptions, "assertWriteIn">;
export interface CostPeriodModuleServices { costPeriods: CostPeriodService }
export function createCostPeriodServices(context: CostPeriodModuleContext): CostPeriodModuleServices {
  const windows = new WeakMap<object, { principal: Parameters<CostPeriodOptions["execution"]["run"]>[0]["principal"]; write: boolean; operationId?: string }>();
  const execution: CostPeriodOptions["execution"] = { run(request, work) { return context.execution.run(request, async (store, access) => {
    if (windows.has(store)) throw new MultimodalError("state_conflict", "成本期间写窗口不可重入");
    windows.set(store, { principal: request.principal, write: request.write === true && request.permission === "settlements:cost" });
    try { return await work(store, access); } finally { windows.delete(store); }
  }); } };
  return { costPeriods: new CostPeriodService({ ...context, execution, async assertWriteIn(current, native, operationId) {
    const origin = windows.get(current.store), principal = current.access.principal;
    if (!origin?.write || !principal || principal.audience !== "operator" || origin.principal.subjectId !== principal.subjectId
      || origin.principal.tenantId !== principal.tenantId || !Object.is(native, context.nativeIn(current)) || origin.operationId && origin.operationId !== operationId)
      throw new MultimodalError("denied", "成本期间核准缺原财务主体或同Native写锁");
    origin.operationId = operationId;
  } }) };
}
