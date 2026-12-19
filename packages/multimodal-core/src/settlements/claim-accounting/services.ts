/** 子域工厂沿原执行器、已登记仓储及Native提供办理和accountingIn；不代中心注册存储或新增授权。 */
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { BillingStore } from "../../billing/ports";
import type { MultimodalBillingService } from "../../billing/service";
import type { ClaimFinanceOptions } from "../claim-finance";
import type { SettlementContextRunner } from "../context";
import type { SettlementExecution } from "../ports";
import { ClaimAccountingService } from "./service";
import type { ClaimAccountingRepository } from "./ports";

export interface ClaimAccountingModuleContext { execution: MultimodalExecution; settlementRunner: SettlementContextRunner;
  billing: Pick<MultimodalBillingService, "calculateIn"> }
export interface ClaimAccountingModuleServices { claimAccounting: ClaimAccountingService;
  claimAccountingIn: NonNullable<ClaimFinanceOptions<MultimodalSqlTransaction>["accountingIn"]> }
export function createClaimAccountingServices(options: ClaimAccountingModuleContext): ClaimAccountingModuleServices {
  type Origin = { principal: ReturnType<typeof financeContext>["principal"]; permission: string; write: boolean; operationId?: string };
  const writes = new WeakMap<object, Origin>();
  const execution: SettlementExecution = { run(request, work) {
    return options.execution.run(request, async (store, access) => {
      if (writes.has(store)) throw new MultimodalError("state_conflict", "理赔财务办理窗口不能重入");
      writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
      try { return await work(store, access); } finally { writes.delete(store); }
    });
  } };
  const service = new ClaimAccountingService({ execution, runner: options.settlementRunner, billing: options.billing,
    nativeIn: context => multimodalNative(context.store as MultimodalRepository),
    async repositoriesIn(context, native) {
      const current = multimodalNative(context.store as MultimodalRepository);
      const store = context.store as typeof context.store & BillingStore & { claimAccounting?: ClaimAccountingRepository };
      if (current !== native || !store.claimAccounting || !store.billing)
        throw new MultimodalError("state_conflict", "原Native理赔价税仓储尚未注册");
      return { native, tenantId: context.access.tenantId, store, accounting: store.claimAccounting };
    }, async assertWriteIn(context, native, operationId) {
      const origin = writes.get(context.store), principal = financeContext(context.store, context.access).principal;
      if (!origin?.write || origin.permission !== "settlements:confirm" || principal.audience !== "operator"
        || origin.principal.subjectId !== principal.subjectId || origin.principal.tenantId !== principal.tenantId
        || origin.principal.audience !== principal.audience || native !== multimodalNative(context.store as MultimodalRepository)
        || origin.operationId && origin.operationId !== operationId)
        throw new MultimodalError("denied", "理赔价税确认缺少原操作、当前财务权及同Native写锁");
      origin.operationId = operationId;
    } });
  return { claimAccounting: service, claimAccountingIn: (context, basis) => service.accountingIn(context, basis) };
}
