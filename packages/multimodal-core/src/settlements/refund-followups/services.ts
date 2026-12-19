/** 唯一原退款后继服务及只读结单参加者；写围栏沿原执行器，不建立第二个事务。 */
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { SettlementContextRunner } from "../context";
import type { SettlementExecution } from "../ports";
import type { RefundFollowupRepository } from "./ports";
import { RefundFollowupService } from "./service";
export interface RefundFollowupModuleContext { execution: MultimodalExecution; settlementRunner: SettlementContextRunner }
export interface RefundFollowupModuleServices { refundFollowups: RefundFollowupService;
  refundFollowupResolutionIn: RefundFollowupService["resolutionIn"] }
export function createRefundFollowupServices(options: RefundFollowupModuleContext): RefundFollowupModuleServices {
  type Origin = { principal: ReturnType<typeof financeContext>["principal"]; permission: string; write: boolean; operationId?: string };
  const writes = new WeakMap<object, Origin>();
  const execution: SettlementExecution = { run(request, work) { return options.execution.run(request, async (store, access) => {
    if (writes.has(store)) throw new MultimodalError("state_conflict", "退款后继办理窗口不能重入");
    writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
    try { return await work(store, access); } finally { writes.delete(store); }
  }); } };
  const service = new RefundFollowupService({ execution, runner: options.settlementRunner,
    nativeIn: context => multimodalNative(context.store as MultimodalRepository),
    async repositoriesIn(context, native) {
      const store = context.store as typeof context.store & { refundFollowups?: RefundFollowupRepository };
      if (native !== multimodalNative(context.store as MultimodalRepository) || !store.refundFollowups)
        throw new MultimodalError("state_conflict", "原Native退款后继仓储尚未注册");
      return { native, tenantId: context.access.tenantId, store, followups: store.refundFollowups };
    }, async assertWriteIn(context, native, operationId) {
      const origin = writes.get(context.store), principal = financeContext(context.store, context.access).principal;
      if (!origin?.write || origin.permission !== "settlements:refund" || principal.audience !== "operator"
        || origin.principal.audience !== principal.audience || origin.principal.subjectId !== principal.subjectId
        || origin.principal.tenantId !== principal.tenantId || native !== multimodalNative(context.store as MultimodalRepository)
        || origin.operationId && origin.operationId !== operationId) throw new MultimodalError("denied", "退款后继确认缺原财务身份、操作号或同Native写锁");
      origin.operationId = operationId;
    } });
  return { refundFollowups: service, refundFollowupResolutionIn: (context, refund) => service.resolutionIn(context, refund) };
}
