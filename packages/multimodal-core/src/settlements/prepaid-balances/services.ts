/** 预收中心只绑定原Native和准确办理窗口；最终义务由原责任来源提供，缺源不推定完整。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementSources, SettlementPrepaidSources } from "../ports";
import type { SettlementMoneyService } from "../money";
import { FinalPrepaidBasis, PrepaidSelection, type PrepaidAction } from "./contracts";
import type { PrepaidContext, PrepaidRepositories } from "./ports";
import { prepaidMember } from "./authority";
import { createPrepaidBalanceService, type PrepaidBalanceService } from "./service";

export interface PrepaidFinalBasisHost {
  /** 原计量、全部义务、变更和迟来费用的不可变确认版本；不以账行或当前结单状态替代。 */
  finalBasisIn(context: PrepaidContext, selection: PrepaidSelection,
    repositories: PrepaidRepositories<MultimodalSqlTransaction>): Promise<FinalPrepaidBasis | undefined>;
}
export interface PrepaidBalanceModuleContext {
  execution: MultimodalExecution;
  settlementRunner: SettlementContextRunner;
  settlementSources: Pick<SettlementSources, "business" | "customerBusiness"> & Partial<SettlementSources>;
  settlementMoney(): Pick<SettlementMoneyService, "saveRefundIn">;
  prepaidHost?: PrepaidFinalBasisHost;
}
type WriteOrigin = { principal: CorePrincipal; permission: string; write: boolean;
  operation?: { operationId: string; action: PrepaidAction | "refund-draft" } };
type Consumer = { native: MultimodalSqlTransaction; purpose: "funding" | "payment" | "closeout";
  enterpriseId: string; customerId: string; movementId: string; business: PrepaidSelection["business"] | null };
export interface PrepaidBalanceModuleServices {
  prepaidBalances: PrepaidBalanceService<MultimodalSqlTransaction>;
  prepaidBalanceParticipants: { sources: SettlementPrepaidSources; refund: SettlementSources["refund"] };
}

export function createPrepaidBalanceServices(options: PrepaidBalanceModuleContext): PrepaidBalanceModuleServices {
  const writes = new WeakMap<object, WriteOrigin>(), consumers = new WeakMap<PrepaidContext, Consumer>();
  const nativeIn = (context: PrepaidContext) => multimodalNative(context.store as MultimodalRepository);
  const execution: SettlementExecution = {
    run(request, work) {
      return options.execution.run(request, async (store, access) => {
        if (writes.has(store)) throw new MultimodalError("state_conflict", "原预收办理窗口不能重入");
        writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
        try { return await work(store, access); }
        finally { writes.delete(store); }
      });
    }
  };
  async function assertConsumer(context: PrepaidContext, native: MultimodalSqlTransaction, request: Omit<Consumer, "native">) {
    const current = consumers.get(context), principal = financeContext(context.store, context.access).principal;
    if (!current || current.native !== native || native !== nativeIn(context) || current.purpose !== request.purpose
      || current.enterpriseId !== request.enterpriseId || current.customerId !== request.customerId || current.movementId !== request.movementId
      || current.business?.kind !== request.business?.kind || current.business?.id !== request.business?.id
      || principal.subjectId !== context.principal.subjectId || principal.audience !== context.principal.audience
      || context.enterprise.id !== request.enterpriseId || context.enterprise.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "预收用途读取缺少准确原消费者和当前事务");
    const movement = await context.store.settlements.movement(context.enterprise.id, request.movementId);
    if (!movement || movement.claim || movement.kind !== "receipt" || movement.id !== request.movementId || movement.tenantId !== context.access.tenantId
      || movement.enterpriseId !== context.enterprise.id || movement.counterpartyId !== request.customerId)
      throw new MultimodalError("denied", "原用途款项与当前业务主体不符");
    if (request.purpose !== "payment" && principal.audience === "operator")
      await options.settlementRunner.authorize(context, "settlements:read");
    if (principal.audience === "client") {
      await prepaidMember(context, request.customerId);
      if (request.purpose !== "payment" && !context.access.settlementPermissions?.includes("settlements:self"))
        throw new MultimodalError("denied", "客户没有当前本方款项读取关系");
    }
    if (request.business) {
      const fact = principal.audience === "client"
        ? await options.settlementSources.customerBusiness(context.store, context.access, context.enterprise.id, request.customerId, request.business)
        : await options.settlementSources.business(context.store, context.access, context.enterprise.id, request.business,
          { counterpartyId: movement.counterpartyId, direction: "receivable" });
      if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id
        || fact.business.kind !== request.business.kind || fact.business.id !== request.business.id
        || (principal.audience === "client"
          ? !("customerId" in fact) || fact.userId !== principal.subjectId || fact.customerId !== request.customerId
          : !("counterpartyId" in fact) || fact.direction !== "receivable" || fact.counterpartyId !== request.customerId))
        throw new MultimodalError("denied", "当前身份不可读取该原合同的资金用途");
    }
  }
  const prepaidBalances = createPrepaidBalanceService({ execution, runner: options.settlementRunner,
    money: { saveRefundIn: (context, input) => options.settlementMoney().saveRefundIn(context, input) }, nativeIn,
    async repositoriesIn(context, native) {
      const store = context.store as MultimodalRepository;
      if (native !== nativeIn(context) || !store.prepaidBalances || !store.refundApplications)
        throw new MultimodalError("denied", "原预收仓储尚未绑定当前Native");
      return { native, tenantId: context.access.tenantId, store, prepaid: store.prepaidBalances, refundApplications: store.refundApplications };
    },
    async finalBasisIn(context, selection, repositories) {
      const raw = await options.prepaidHost?.finalBasisIn(context, selection, repositories);
      if (!raw) return undefined;
      const value = FinalPrepaidBasis.parse(raw);
      if (value.tenantId !== context.access.tenantId || value.enterpriseId !== selection.enterpriseId || value.customerId !== selection.customerId
        || value.business.kind !== selection.business.kind || value.business.id !== selection.business.id)
        throw new MultimodalError("denied", "原最终义务来源越出本合同及当前主体");
      return value;
    },
    async assertWriteIn(context, native, operation) {
      const origin = writes.get(context.store), principal = financeContext(context.store, context.access).principal;
      const required = operation.action === "carry" || operation.action === "use" ? "settlements:allocate" : "settlements:prepare";
      if (!origin?.write || native !== nativeIn(context) || origin.principal.subjectId !== principal.subjectId
        || origin.principal.tenantId !== principal.tenantId || origin.principal.audience !== principal.audience
        || origin.permission !== (principal.audience === "client" ? "settlements:self" : required)
        || principal.audience === "client" && ["carry", "use"].includes(operation.action)
        || origin.operation && (origin.operation.operationId !== operation.operationId || origin.operation.action !== operation.action))
        throw new MultimodalError("denied", "预收写入缺少当前原操作、权限及同Native写锁");
      origin.operation = operation;
    },
    assertConsumerIn: assertConsumer
  });
  async function consume<Result>(context: SettlementContext, purpose: Consumer["purpose"], movementId: string,
    business: Consumer["business"], work: (current: PrepaidContext) => Promise<Result>) {
    const principal = financeContext(context.store, context.access).principal, native = multimodalNative(context.store as MultimodalRepository);
    const movement = await context.store.settlements.movement(context.enterprise.id, movementId);
    if (!movement || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id || movement.id !== movementId)
      throw new MultimodalError("denied", "原资金消费者的款项范围不符");
    const current: PrepaidContext = { ...context, principal }, request: Consumer = { native, purpose, enterpriseId: context.enterprise.id,
      customerId: movement.counterpartyId, movementId, business: purpose === "funding" ? movement.business : business };
    if (movement.kind !== "receipt" && purpose !== "payment") return work(current);
    consumers.set(current, request);
    try { await assertConsumer(current, native, request); return await work(current); }
    finally { consumers.delete(current); }
  }
  const sources: SettlementPrepaidSources = {
    funding: (context, movementId, excludingRefundId) => consume(context, "funding", movementId, null,
      current => prepaidBalances.fundingIn(current, movementId, excludingRefundId)),
    paymentPurpose: (context, movementId, business) => consume(context, "payment", movementId, business, async current => {
      const value = await prepaidBalances.paymentPurposeIn(current, movementId, business);
      return { ...value, mode: z.enum(["original_contract", "prepaid_use", "none"]).parse(value.mode) };
    }),
    closeoutMovement: (context, movementId, business) => consume(context, "closeout", movementId, business,
      current => prepaidBalances.closeoutMovementIn(current, movementId, business))
  };
  const originalRefund = options.settlementSources.refund;
  const refund: SettlementSources["refund"] = async (store, access, enterpriseId, movementId, sourceId) => {
    const original = await originalRefund?.(store, access, enterpriseId, movementId, sourceId);
    if (original) return original;
    const principal = financeContext(store, access).principal, enterprise = await store.find(enterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("denied", "原退款企业不可读");
    return prepaidBalances.refundSourceIn({ store, access, enterprise, principal }, movementId, sourceId);
  };
  return { prepaidBalances, prepaidBalanceParticipants: { sources, refund } };
}
