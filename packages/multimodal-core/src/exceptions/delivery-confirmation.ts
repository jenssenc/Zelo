/** 已核签收共用原数量提交点；调用者先完成本人签署或纸签异体核验，本方法不提供独立授权/事务入口。 */
import type { z } from "zod";
import type { Order } from "../orders/contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { planConflict } from "../transport-plans/rules";
import { WaybillSchema } from "../waybills/contracts";
import { DeliverySchema, type Delivery, type DeliveryProxy, type DeliverySignature, type ExceptionRecord } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext } from "./ports";

export async function commitDeliveryConfirmationIn(workflow: ExceptionsWorkflow, cargo: ExceptionCargoTransactions, context: ExceptionsContext,
  order: Order, previous: Delivery, actorEnterpriseId: string | null, operationId: string, signature: z.infer<typeof DeliverySignature>,
  actual: Delivery["actual"], evidence: string, action: "confirm_delivery" | "verify_delivery_proxy", proxy?: DeliveryProxy) {
  const { waybill } = await workflow.finalWaybill(context, previous.waybillId);
  if (waybill.orderId !== order.id || waybill.operatorEnterpriseId !== previous.operatorEnterpriseId)
    planConflict("原签收与实际运单的合同或保管企业不符");
  await workflow.requireDeliveryReleaseIn(context, order, previous, signature);
  await workflow.requireDeliveryPickupIn(context, order, previous, signature.signedAt);
  // 签收核本次提交时的原收款事实；已发生纸签仍能留待核原件，不在代录时结转货物。
  await workflow.requireDeliveryPaymentIn(context, order);
  const result = await cargo.confirmIn(context, order, previous, actual, operationId, signature.signedAt, evidence);
  const facts = await cargo.facts(context, order), stamp = workflow.stamp(context, order, previous.operatorEnterpriseId, previous);
  // 逐批签收后只按原运单剩余实物结束运输；拒收、短少及其他待签批次仍保留原保管责任。
  const remaining = facts.allPositions.some(position => position.location.kind === "waybill" && position.location.waybillId === waybill.id
    && compare(decimal(position.quantity), exact(0n)) > 0);
  const bill = WaybillSchema.parse({ ...waybill, revision: waybill.revision + 1, state: remaining ? "arrived" : "completed",
    updatedBy: context.access.userId, updatedAt: stamp.updatedAt });
  await context.store.waybills.save({ kind: "waybill", value: bill }, waybill.revision);
  const value = DeliverySchema.parse({ ...previous, ...stamp, state: "confirmed", resultWaybillRevision: bill.revision,
    actual, signature, ...(proxy ? { proxy } : {}), movementId: result.movementId,
    deliveredPositionIds: result.deliveredPositionIds, incidentIds: result.incidents.map(incident => incident.id) });
  const records: ExceptionRecord[] = [{ kind: "delivery", value }, ...result.incidents.map(incident => ({ kind: "incident" as const, value: incident }))];
  for (const record of records) await context.store.exceptions.save(record, record.value.revision - 1);
  const receipt = workflow.result(context, order, actorEnterpriseId, operationId, action, records);
  await workflow.event(context, receipt, "delivery_confirmed", evidence); return receipt;
}
