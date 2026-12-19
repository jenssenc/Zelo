/** 核准只参加原财务事务；保存窗口绑定当前人工主体与唯一操作号，不产生资金结果。 */
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { SettlementContextRunner } from "../context";
import type { SettlementMoneyService } from "../money";
import type { SettlementExecution } from "../ports";
import { RefundChangeApprovalService } from "./service";

export interface RefundChangeApprovalModuleContext {
  execution: MultimodalExecution; settlementRunner: SettlementContextRunner; settlementMoney(): SettlementMoneyService;
}
export interface RefundChangeApprovalModuleServices {
  refundChangeApprovals: RefundChangeApprovalService;
}
export function createRefundChangeApprovalServices(options: RefundChangeApprovalModuleContext): RefundChangeApprovalModuleServices {
  type Origin = { principal: ReturnType<typeof financeContext>["principal"]; permission: string; write: boolean; operationId?: string };
  const writes = new WeakMap<object, Origin>();
  const execution: SettlementExecution = { run(request, work) { return options.execution.run(request, async (store, access) => {
    if (writes.has(store)) throw new MultimodalError("state_conflict", "原退款核准窗口不能重入");
    writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
    try { return await work(store, access); } finally { writes.delete(store); }
  }); } };
  const service = new RefundChangeApprovalService({ execution, runner: options.settlementRunner,
    // 原款项服务在子域之后构造；第一次办理时才取得同一个实例，不另建资金服务。
    get money() { return options.settlementMoney(); },
    nativeIn: context => multimodalNative(context.store as MultimodalRepository),
    async repositoriesIn(context, native) {
      const store = context.store as MultimodalRepository, repositories = store.refundChangeApprovals;
      financeContext(store, context.access);
      if (native !== multimodalNative(store) || !repositories)
        throw new MultimodalError("state_conflict", "原Native退款核准仓储尚未注册");
      return { native, tenantId: context.access.tenantId, store, ...repositories };
    }, async assertWriteIn(context, native, operationId) {
      const origin = writes.get(context.store), principal = financeContext(context.store, context.access).principal;
      if (!origin?.write || origin.permission !== "settlements:refund" || principal.audience !== "operator"
        || origin.principal.audience !== principal.audience || origin.principal.subjectId !== principal.subjectId
        || origin.principal.tenantId !== principal.tenantId || native !== multimodalNative(context.store as MultimodalRepository)
        || origin.operationId && origin.operationId !== operationId)
        throw new MultimodalError("denied", "退款核准缺原财务身份、操作号或同Native写锁");
      origin.operationId = operationId;
    }
  });
  return { refundChangeApprovals: service };
}
