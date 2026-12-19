/** 结单沿原订单与同事务履约事实读取；组合退款、成本、理赔及争议检查，不推定完整采购或迟来费用齐备。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import { financeContext, type createMultimodalFinanceSources } from "./finance-sources";
import { multimodalNative } from "./postgres";
import type { MultimodalRepository } from "./service";
import { OrderSchema } from "./orders/contracts";
import type { MultimodalOrdersService } from "./orders/service";
import { FulfillmentStatusSchema } from "./exceptions/contracts";
import type { MultimodalExceptionsService } from "./exceptions/service";
import { BusinessReference } from "./settlements/contracts";
import type { SettlementContext, SettlementContextRunner } from "./settlements/context";
import type { SettlementSources } from "./settlements/ports";
import type { DirectCostBasisService } from "./settlements/direct-cost-basis/service";
import { createCloseoutRefundParticipant } from "./settlements/closeout-refunds/service";
import type { CloseoutRefundOptions } from "./settlements/closeout-refunds/ports";
import { PostgresCloseoutRefundCandidates } from "./settlements/closeout-refunds/postgres";
import { createCloseoutCostBasisParticipant } from "./settlements/closeout-cost-bases/service";
import { PostgresCloseoutCostBasisCandidates } from "./settlements/closeout-cost-bases/postgres";
import { createCloseoutClaimParticipant } from "./settlements/closeout-claims/service";
import type { CloseoutClaimOptions } from "./settlements/closeout-claims/ports";
import type { ClaimFinanceInput } from "./settlements/claim-finance";
import type { MultimodalSqlTransaction } from "./postgres";
import { createServiceContractFulfillmentSource } from "./settlements/service-fulfillment";

interface CloseoutSourceOptions {
  runner: SettlementContextRunner;
  readOrder: ReturnType<typeof createMultimodalFinanceSources>["readOrder"];
  orders(): Pick<MultimodalOrdersService, "assertReadIn">;
  exceptions(): Pick<MultimodalExceptionsService, "fulfillmentIn" | "claims" | "assertReadIn">;
  claimFinance: CloseoutClaimOptions<MultimodalSqlTransaction>["claimFinance"];
  failedRefundIn: NonNullable<CloseoutRefundOptions<MultimodalSqlTransaction>["failedRefundIn"]>;
  costBasis: Pick<DirectCostBasisService, "directCostIn">;
}

export function createMultimodalCloseoutSource(options: CloseoutSourceOptions): SettlementSources["closeout"] {
  const serviceFulfillmentIn = createServiceContractFulfillmentSource({ runner: options.runner, contextIn: financeContext, orders: options.orders });
  const principalIn = (context: SettlementContext) => financeContext(context.store, context.access).principal;
  const nativeIn = (context: ClaimFinanceInput) => multimodalNative(context.store as MultimodalRepository);
  const refunds = createCloseoutRefundParticipant({ runner: options.runner, principalIn, nativeIn, failedRefundIn: options.failedRefundIn,
    async repositoriesIn(input, native) {
      const context = financeContext(input.store, input.access);
      if (multimodalNative(context.store) !== native) throw new MultimodalError("denied", "结单退款须使用原Native");
      return { native, tenantId: input.access.tenantId, store: input.store,
        candidates: new PostgresCloseoutRefundCandidates(native, input.access.tenantId), applications: context.store.refundApplications };
    } });
  const costs = createCloseoutCostBasisParticipant({ runner: options.runner, costBasis: options.costBasis, principalIn, nativeIn,
    async repositoriesIn(input, native) {
      const context = financeContext(input.store, input.access);
      if (multimodalNative(context.store) !== native) throw new MultimodalError("denied", "结单成本须使用原Native");
      return { native, tenantId: input.access.tenantId, store: input.store,
        candidates: new PostgresCloseoutCostBasisCandidates(native, input.access.tenantId), bases: context.store.directCostBasis };
    } });
  const claims = createCloseoutClaimParticipant({ runner: options.runner, nativeIn,
    exceptions: options.exceptions, claimFinance: options.claimFinance,
    async joinIn(input, native) {
      const context = financeContext(input.store, input.access);
      if (multimodalNative(context.store) !== native) throw new MultimodalError("denied", "结单理赔须使用原Native");
      return { native, context };
    } });
  const original: SettlementSources["closeout"] = async (store, access, enterpriseId, input) => {
    const business = BusinessReference.parse(input), context = financeContext(store, access), native = multimodalNative(context.store);
    const read = async () => {
      const raw = await options.readOrder(store, access, enterpriseId, business);
      if (!raw) return undefined;
      const order = OrderSchema.parse(raw);
      if (order.id !== business.id || order.kind !== business.kind || order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId)
        throw new MultimodalError("denied", "结单须保持原合同与企业范围");
      const version = await context.store.orders.version("order", order.id, order.revision);
      if (!version || requestFingerprint(OrderSchema.parse(version)) !== requestFingerprint(order))
        throw new MultimodalError("state_conflict", "结单缺少准确原合同版本");
      const fulfillment = business.kind === "transport"
        ? FulfillmentStatusSchema.parse(await options.exceptions().fulfillmentIn(context, order.id)) : null;
      if (fulfillment && (fulfillment.orderId !== order.id || (fulfillment.projectId ?? null) !== (order.projectScope?.projectId ?? null)))
        throw new MultimodalError("state_conflict", "结单履约与原合同项目不一致");
      const serviceFulfillment = business.kind === "service" ? await serviceFulfillmentIn(store, access, enterpriseId, business) : undefined;
      if (serviceFulfillment && (serviceFulfillment.tenantId !== access.tenantId || serviceFulfillment.enterpriseId !== enterpriseId
        || serviceFulfillment.business.kind !== business.kind || serviceFulfillment.business.id !== order.id))
        throw new MultimodalError("state_conflict", "独立服务验收与原合同范围不一致");
      // 完成时间和完整回执版本同入报告指纹；运输来源继续保留原事实形状。
      return { order, fulfillment, ...(business.kind === "service" ? { serviceFulfillment: serviceFulfillment ?? null } : {}) };
    };
    const facts = await read(); if (!facts) return undefined;
    await context.access.revalidate?.();
    const current = await read();
    if (!current || requestFingerprint(current) !== requestFingerprint(facts))
      throw new MultimodalError("revision_conflict", "结单原合同或履约范围已变化，请重新读取");
    if (financeContext(store, access).principal !== context.principal || multimodalNative(context.store) !== native)
      throw new MultimodalError("denied", "结单读取须保留原当前主体及Native");
    await options.runner.authorize(await options.runner.context(store, access, enterpriseId), "settlements:read");
    // 履约完成与财务义务完整是不同事实。现有合同没有全部采购、变更和迟来费用的封口依据。
    return { tenantId: access.tenantId, enterpriseId, business,
      fulfillmentComplete: facts.serviceFulfillment?.fulfillmentComplete ?? facts.fulfillment?.fulfillmentComplete ?? null,
      documentsComplete: null, invoicesComplete: null, financialSourceComplete: false,
      sourceVersion: requestFingerprint({ kind: "original-order-closeout-v1", ...facts }),
      reasons: ["采购义务、合同变更及迟来费用的完整来源待核", "履约必需单证及全部票据义务的完整来源待核",
        ...(business.kind === "service" ? facts.serviceFulfillment?.reasons ?? ["独立服务逐项验收完成依据待核"] : [])] };
  };
  return claims.wrapCloseoutSource(costs.wrapCloseoutSource(refunds.wrapCloseoutSource(original)));
}
