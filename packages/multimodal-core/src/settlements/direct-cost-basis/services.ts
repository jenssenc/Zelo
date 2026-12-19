/** 只组合原执行器、已注册仓储与Native；写帧仅本次调用存活，原成本消费者使用同事务只读来源。 */
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementSources } from "../ports";
import type { DirectCostBasisRepository } from "./ports";
import { DirectCostBasisService } from "./service";
export interface DirectCostBasisModuleContext { execution: MultimodalExecution; settlementRunner: SettlementContextRunner }
export interface DirectCostBasisModuleServices { directCostBasis: DirectCostBasisService; directCostSource: SettlementSources["directCost"] }
export function createDirectCostBasisServices(options: DirectCostBasisModuleContext): DirectCostBasisModuleServices {
  type Origin = { principal: ReturnType<typeof financeContext>["principal"]; permission: string; write: boolean; operationId?: string };
  const writes = new WeakMap<object, Origin>();
  const execution: SettlementExecution = { run(request, work) {
    return options.execution.run(request, async (store, access) => {
      if (writes.has(store)) throw new MultimodalError("state_conflict", "成本依据办理窗口不能重入");
      writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
      try { return await work(store, access); } finally { writes.delete(store); }
    });
  } };
  const directCostBasis = new DirectCostBasisService({ execution, runner: options.settlementRunner,
    nativeIn: context => multimodalNative(context.store as MultimodalRepository),
    repositoryIn(context, native) {
      const repository = (context.store as typeof context.store & { directCostBasis?: DirectCostBasisRepository }).directCostBasis;
      if (!repository || repository.native !== native || repository.tenantId !== context.access.tenantId)
        throw new MultimodalError("state_conflict", "原Native成本依据仓储尚未注册");
      return repository;
    },
    async assertWriteIn(context, native, operationId) {
      const origin = writes.get(context.store), current = financeContext(context.store, context.access).principal;
      if (!origin?.write || origin.permission !== "settlements:cost" || current.audience !== "operator"
        || origin.principal.subjectId !== current.subjectId || origin.principal.tenantId !== current.tenantId
        || origin.principal.audience !== current.audience || native !== multimodalNative(context.store as MultimodalRepository)
        || origin.operationId && origin.operationId !== operationId)
        throw new MultimodalError("denied", "成本依据确认缺少原主体、操作号及同Native写围栏");
      origin.operationId = operationId;
    } });
  return { directCostBasis, directCostSource: directCostBasis.directCostIn };
}
