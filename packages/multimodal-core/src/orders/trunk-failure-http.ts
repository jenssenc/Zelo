/** 条件解除的独立HTTP声明供原Guard装配；提交与原号回查分开，回查不执行新动作。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { OrdersReceiptLookup, OrdersReceiptSchema } from "./contracts";
import { ReleaseTrunkFailure, TrunkFailureChoices } from "./trunk-failure-contracts";
import type { MultimodalOrdersService } from "./service";

const owned = z.object({ enterpriseId: z.string().uuid(), id: z.string().uuid() }).strict(), operation = owned.extend({ operationId: z.string().uuid() }).strict();
export const MULTIMODAL_TRUNK_FAILURE_HTTP = {
  ordersTrunkFailureChoices: { method: "GET", path: "enterprises/:enterpriseId/orders/:id/planning/trunk-failure-choices", params: owned,
    permission: "orders:read", audience: "operator", purpose: "business", startsNewBusiness: false,
    summary: "只读选择原合同关联干线已记录的失败依据，提交时重核解除条件", response: TrunkFailureChoices },
  ordersTrunkFailureRelease: { method: "POST", path: "enterprises/:enterpriseId/orders/:id/trunk-failure-release", params: owned,
    permission: "orders:manage", audience: "operator", purpose: "business", startsNewBusiness: false,
    summary: "沿原成团失败条件解除本企业已核未开始合同，释放原预留并登记退款待核义务", body: ReleaseTrunkFailure, response: OrdersReceiptSchema },
  ordersTrunkFailureReceipt: { method: "GET", path: "enterprises/:enterpriseId/orders/:id/trunk-failure-release/operations/:operationId", params: operation,
    permission: "orders:read", audience: "operator", purpose: "original_receipt", startsNewBusiness: false,
    summary: "只读核对本合同原解除收据；没有结果不推定未执行或换号重发", response: OrdersReceiptLookup },
} as const;
export function createTrunkFailureHttpHandlers(service: MultimodalOrdersService) {
  return {
    ordersTrunkFailureChoices(principal: CorePrincipal, params: unknown) {
      const value = owned.parse(params); return service.trunkFailureRelease.choices(principal, value.enterpriseId, value.id);
    },
    ordersTrunkFailureRelease(principal: CorePrincipal, params: unknown, input: unknown) {
      const value = owned.parse(params); return service.trunkFailureRelease.release(principal, value.enterpriseId, value.id, input);
    },
    ordersTrunkFailureReceipt(principal: CorePrincipal, params: unknown) {
      const value = operation.parse(params), workflow = service.workflow;
      return workflow.execution.run({ principal, permission: "orders:read", purpose: "original_receipt" }, async (store, access) => {
        const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, value.enterpriseId, "orders:read");
        const result = await store.orders.operation(value.operationId);
        if (result.status !== "recorded" || result.receipt.action !== "release_trunk_failure" || result.receipt.enterpriseId !== value.enterpriseId
          || result.receipt.actorId !== access.userId || result.receipt.records[0]?.kind !== "order" || result.receipt.records[0]?.id !== value.id)
          return OrdersReceiptLookup.parse({ status: "unavailable" });
        await workflow.assertReceipt(context, result.receipt);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = result.receipt;
        return OrdersReceiptLookup.parse({ status: "recorded", receipt });
      });
    },
  };
}
