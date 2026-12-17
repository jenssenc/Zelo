/** 普通分配入口的当前业务复权；历史金额、账户快照及在途占用仍由原账决定，不重验新发起资格。 */
import type { z } from "zod";
import { MultimodalError } from "../../contracts";
import type { MovementDetailSchema } from "../contracts";
import type { SettlementContext } from "../context";
import type { SettlementSources } from "../ports";
import { readSettlementScopeIn } from "../list-scope/service";
import { assertMovementDetailRead } from "../read-authority";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import type { AllocationReversal, PaymentAllocationPlan } from "./contracts";

const deny = (): never => { throw new MultimodalError("denied", "当前身份不可读取分配或回退关联的全部原业务"); };
function owner(context: SettlementContext, value: { tenantId: string; enterpriseId: string }) {
  const { access, enterprise } = context, principal = access.principal;
  if (!principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
    || enterprise.tenantId !== access.tenantId || value.tenantId !== access.tenantId || value.enterpriseId !== enterprise.id) deny();
}

export async function assertAllocationMovementRead(context: SettlementContext, sources: Partial<SettlementSources>,
  detail: z.infer<typeof MovementDetailSchema>, id: string) {
  owner(context, detail.movement);
  if (detail.movement.id !== id) deny();
  if (!detail.movement.business && !(await readSettlementScopeIn(context, sources)).allowUnboundMoney) deny();
  await assertMovementDetailRead(context, sources, detail);
}

export async function assertAllocationPlanRead(context: SettlementContext, sources: Partial<SettlementSources>, value: PaymentAllocationPlan) {
  owner(context, value);
  await assertSettlementReceiptAuthority(context, sources, { kind: "payment_allocation", value });
  const source = await context.store.settlements.movement(context.enterprise.id, value.sourceMovementId);
  // 原收款必须有合同归属；历史读取不要求它仍满足新分配的状态或版本。
  if (!source || source.kind !== "receipt" || !source.business) deny();
  let unboundAllowed: boolean | undefined;
  for (const item of value.items) if (item.paymentMovementId) {
    const paid = await context.store.settlements.movement(context.enterprise.id, item.paymentMovementId);
    if (!paid) deny();
    if (!paid!.business) {
      unboundAllowed ??= (await readSettlementScopeIn(context, sources)).allowUnboundMoney;
      if (!unboundAllowed) deny();
    }
  }
}

/** plan 必须已在本事务经过 assertAllocationPlanRead；回退逐条核原关联和退款所包含的全部核销。 */
export async function assertAllocationReversalRead(context: SettlementContext, sources: Partial<SettlementSources>,
  value: AllocationReversal, plan: PaymentAllocationPlan) {
  owner(context, value); owner(context, plan);
  const item = plan.items.find(item => item.id === value.allocationItemId);
  if (value.planId !== plan.id || value.sourceMovementId !== plan.sourceMovementId || !item
    || item.paymentMovementId !== value.originalPaymentMovementId) deny();
  if (value.refundId) {
    const refund = await context.store.settlements.refund(context.enterprise.id, value.refundId);
    if (!refund || refund.id !== value.refundId || refund.movementId !== value.originalPaymentMovementId) deny();
    owner(context, refund!);
    await assertSettlementReceiptAuthority(context, sources, { kind: "refund", value: refund!, reversals: [] });
  }
}
