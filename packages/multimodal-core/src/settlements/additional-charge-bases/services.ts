/** 唯一子域实例复用原执行器、Native仓储及原收费源参加者；不登记中心存储或建立另一套业务身份。 */
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementSources, SettlementCloseoutFact } from "../ports";
import type { BusinessReference } from "../contracts";
import type { BillingStore } from "../../billing/ports";
import { AdditionalChargeBasisService } from "./service";
import type { AdditionalChargeDependencies, AdditionalChargeOptions, AdditionalChargeRepository } from "./ports";

export interface AdditionalChargeModuleContext {
  execution: MultimodalExecution; settlementRunner: SettlementContextRunner; billing: AdditionalChargeOptions["billing"];
  orders: AdditionalChargeDependencies["orders"]; plans: AdditionalChargeDependencies["plans"];
}
export interface AdditionalChargeModuleServices {
  additionalChargeBases: AdditionalChargeBasisService;
  additionalChargeParticipants: { feeIn: SettlementSources["fee"];
    closeoutReadIn: NonNullable<SettlementSources["closeoutAdditionalFeesRead"]>;
    closeoutIn(store: import("../ports").SettlementStore, access: import("../ports").SettlementAccess, enterpriseId: string,
      business: BusinessReference, original: SettlementCloseoutFact): Promise<SettlementCloseoutFact> };
}
export function createAdditionalChargeServices(options: AdditionalChargeModuleContext): AdditionalChargeModuleServices {
  type Origin = { principal: ReturnType<typeof financeContext>["principal"]; permission: string; write: boolean; operationId?: string };
  const writes = new WeakMap<object, Origin>();
  const execution: SettlementExecution = { run(request, work) {
    return options.execution.run(request, async (store, access) => {
      if (writes.has(store)) throw new MultimodalError("state_conflict", "附加费确认窗口不能重入");
      writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
      try { return await work(store, access); } finally { writes.delete(store); }
    });
  } };
  const service = new AdditionalChargeBasisService({ execution, runner: options.settlementRunner, billing: options.billing,
    dependencies: { contextIn: financeContext, orders: options.orders, plans: options.plans },
    nativeIn: context => multimodalNative(context.store as MultimodalRepository),
    async repositoriesIn(context, native) {
      const store = context.store as typeof context.store & BillingStore & { additionalChargeBases?: AdditionalChargeRepository };
      if (multimodalNative(store as MultimodalRepository) !== native || !store.billing || !store.additionalChargeBases)
        throw new MultimodalError("state_conflict", "原Native附加费依据仓储尚未注册");
      return { native, tenantId: context.access.tenantId, store, bases: store.additionalChargeBases };
    }, async assertWriteIn(context, native, operationId) {
      const origin = writes.get(context.store), principal = financeContext(context.store, context.access).principal;
      if (!origin?.write || origin.permission !== "settlements:confirm" || principal.audience !== "operator"
        || origin.principal.subjectId !== principal.subjectId || origin.principal.tenantId !== principal.tenantId
        || origin.principal.audience !== principal.audience || native !== multimodalNative(context.store as MultimodalRepository)
        || origin.operationId && origin.operationId !== operationId)
        throw new MultimodalError("denied", "附加费核准缺少原操作、当前财务权及同Native写锁");
      origin.operationId = operationId;
    } });
  return { additionalChargeBases: service, additionalChargeParticipants: {
    feeIn: (store, access, enterpriseId, source) => service.feeIn(financeContext(store, access).principal, store, access, enterpriseId, source),
    closeoutReadIn: ({ store, access, enterprise }, business, rows) => service.assertCloseoutFeesReadIn(financeContext(store, access).principal, store, access, enterprise.id, business, rows),
    closeoutIn: (store, access, enterpriseId, business, original) => service.closeoutIn(financeContext(store, access).principal, store, access, enterpriseId, business, original)
  } };
}
