/** 唯一工厂复用原执行器、仓储和Native；acceptedIn由中心接原委托权威，供应商fee分支同事务消费。 */
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { BillingStore } from "../../billing/ports";
import type { MultimodalBillingService } from "../../billing/service";
import type { SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementSources } from "../ports";
import { ProcurementReceivableService } from "./service";
import type { ProcurementReceivableRepository, ProcurementAcceptanceReader } from "./ports";

export interface ProcurementReceivableModuleContext {
  execution: MultimodalExecution; settlementRunner: SettlementContextRunner;
  billing: Pick<MultimodalBillingService, "publishedSalesMappingIn">; procurementAcceptanceIn: ProcurementAcceptanceReader;
}
export interface ProcurementReceivableModuleServices {
  procurementReceivable: ProcurementReceivableService;
  procurementReceivableFeeIn: SettlementSources["fee"];
}
export function createProcurementReceivableServices(options: ProcurementReceivableModuleContext): ProcurementReceivableModuleServices {
  type Origin = { principal: ReturnType<typeof financeContext>["principal"]; permission: string; write: boolean; operationId?: string };
  const writes = new WeakMap<object, Origin>();
  const execution: SettlementExecution = { run(request, work) {
    return options.execution.run(request, async (store, access) => {
      if (writes.has(store)) throw new MultimodalError("state_conflict", "委托应收核准窗口不能重入");
      writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
      try { return await work(store, access); } finally { writes.delete(store); }
    });
  } };
  const service = new ProcurementReceivableService({ execution, runner: options.settlementRunner, billing: options.billing,
    acceptedIn: options.procurementAcceptanceIn,
    nativeIn: context => multimodalNative(context.store as MultimodalRepository),
    async repositoriesIn(context, native) {
      const current = multimodalNative(context.store as MultimodalRepository);
      const store = context.store as typeof context.store & BillingStore & { procurementReceivables?: ProcurementReceivableRepository };
      if (current !== native || !store.procurementReceivables || !store.billing)
        throw new MultimodalError("state_conflict", "原Native供应商应收核准仓储尚未注册");
      return { native, tenantId: context.access.tenantId, store, receivables: store.procurementReceivables };
    },
    async assertWriteIn(context, native, operationId) {
      const origin = writes.get(context.store), principal = financeContext(context.store, context.access).principal;
      if (!origin?.write || origin.permission !== "settlements:confirm" || principal.audience !== "operator"
        || origin.principal.subjectId !== principal.subjectId || origin.principal.tenantId !== principal.tenantId
        || origin.principal.audience !== principal.audience || native !== multimodalNative(context.store as MultimodalRepository)
        || origin.operationId && origin.operationId !== operationId)
        throw new MultimodalError("denied", "委托应收核准缺少原财务权、原操作及同Native写锁");
      origin.operationId = operationId;
    } });
  return { procurementReceivable: service, procurementReceivableFeeIn: (store, access, enterpriseId, source) =>
    service.feeIn(financeContext(store, access).principal, store, access, enterpriseId, source) };
}
