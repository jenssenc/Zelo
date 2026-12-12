/** 原支付观察参加者。只落已验入站事实，不创建身份、外发资格、到账款项或另一操作账。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../../contracts";
import { PaymentEvidence } from "../../integrations/payments/contracts";
import type { PaymentIntegrationRepository } from "../../integrations/payments/ports";
import { eventOperationId } from "../../integrations/payments/rules";
import type { SettlementStore } from "../ports";
import { SettlementReceiptSchema } from "../receipt-contracts";
import { assertPaymentIntegrationBinding } from "./binding";
import { PaymentObservationSchema, PaymentOrderSchema, PaymentResultFact, type PaymentOrder } from "./contracts";
import { assertPaymentTotal, paymentConfirmationFingerprint, paymentFingerprint, paymentOrderState } from "./rules";

type ObservationStore = Pick<SettlementStore, "receipt" | "settlements">;
export interface VerifiedPaymentObservationContext {
  tenantId: string;
  /** 必须是原MM14 Native绑定的仓储；中心核Native相等，不能另构造只读或旁路事务。 */
  store: ObservationStore & Pick<SettlementStore, "saveReceipt"> & {
    paymentIntegrations: Pick<PaymentIntegrationRepository, "evidence">;
  };
}
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const sourceKey = (fact: PaymentResultFact) => paymentFingerprint([fact.channelId, fact.eventId, fact.itemId]);

/** 已派发资格只能来自原操作快照；当前配置或新构造的财务身份均不能替代。 */
async function originalDispatchIn(store: ObservationStore, tenantId: string, order: PaymentOrder) {
  if (order.tenantId !== tenantId || !order.dispatchOperationId || !order.confirmation || order.channelStatus !== "ready" || !order.channel)
    return denied("原付款尚无已确认的渠道派发资格");
  assertPaymentTotal(order);
  const receipt = await store.receipt(order.dispatchOperationId);
  if (!receipt || receipt.operationId !== order.dispatchOperationId || receipt.enterprise.tenantId !== tenantId || receipt.enterprise.id !== order.enterpriseId
    || !receipt.actorId || !/^[a-f0-9]{64}$/.test(receipt.fingerprint) || receipt.settlement?.kind !== "payment_order")
    return denied("已验结果缺少本企业原付款派发收据");
  const dispatched = PaymentOrderSchema.parse(receipt.settlement.value);
  assertPaymentTotal(dispatched);
  if (dispatched.tenantId !== tenantId || dispatched.enterpriseId !== order.enterpriseId || dispatched.id !== order.id || dispatched.state !== "processing"
    || dispatched.dispatchOperationId !== receipt.operationId || !dispatched.confirmation || dispatched.channelStatus !== "ready"
    || paymentConfirmationFingerprint(dispatched) !== paymentConfirmationFingerprint(order)
    || dispatched.confirmation.fingerprint !== paymentConfirmationFingerprint(dispatched)
    || requestFingerprint(dispatched.confirmation) !== requestFingerprint(order.confirmation)) return denied("付款已冻结内容与原派发授权快照不符");
  for (const item of order.items) {
    const sent = dispatched.items.find(value => value.id === item.id);
    if (!sent || sent.state !== "processing" || !sent.integrationBinding || !item.integrationBinding
      || requestFingerprint(sent.integrationBinding) !== requestFingerprint(item.integrationBinding)) return denied("原商户子单未取得本次派发资格或绑定已变更");
    assertPaymentIntegrationBinding(order, item, receipt.operationId, item.integrationBinding);
  }
  return { receipt, dispatched };
}

/** 普通财务观察和已验回调共用的金额、商户、原绑定、时间与事件去重算法。调用方负责原操作收据提交。 */
export async function recordPaymentResultIn(store: ObservationStore, previous: PaymentOrder, raw: unknown,
  actor: { tenantId: string; userId: string }, now: Date, receivedAt?: string): Promise<PaymentOrder> {
  const { dispatched } = await originalDispatchIn(store, actor.tenantId, previous);
  const fact = PaymentResultFact.parse(raw), item = previous.items.find(value => value.id === fact.itemId);
  if (fact.tenantId !== actor.tenantId || fact.orderId !== previous.id || !item || fact.dispatchOperationId !== previous.dispatchOperationId || fact.channelId !== previous.channel?.id)
    return denied("结果不属于原已外发付款及商户范围");
  const repository = store.settlements.paymentOrders, key = sourceKey(fact), existing = await repository.observationBySource(key);
  if (existing) {
    if (existing.tenantId !== previous.tenantId || existing.enterpriseId !== previous.enterpriseId || existing.orderId !== previous.id || existing.itemId !== item.id
      || requestFingerprint(existing.fact) !== requestFingerprint(fact)) throw new MultimodalError("operation_conflict", "原支付事件号已用于不同结果");
    return previous;
  }
  const terminal = ["succeeded", "failed", "closed"].includes(fact.state), terminalItem = ["succeeded", "failed", "closed"].includes(item.state);
  const mismatch = fact.amount !== item.amount || fact.merchantId !== item.merchant.merchantId || fact.currency !== previous.currency
    || !fact.integrationBinding || requestFingerprint(item.integrationBinding) !== requestFingerprint(fact.integrationBinding)
    || terminalItem && item.state !== fact.state || terminal && !fact.occurredAt
    || fact.occurredAt !== null && (Date.parse(fact.occurredAt) < Date.parse(dispatched.updatedAt)
      || Date.parse(fact.occurredAt) > now.getTime() || receivedAt !== undefined && Date.parse(fact.occurredAt) > Date.parse(receivedAt))
    || item.externalReference !== null && item.externalReference !== fact.externalReference
    || item.paymentConfirmedAt !== null && fact.state === "succeeded" && Date.parse(item.paymentConfirmedAt) !== Date.parse(fact.occurredAt ?? "");
  if (previous.revision >= Number.MAX_SAFE_INTEGER) return conflict("原付款修订已达上限");
  const at = now.toISOString(), stamp = { tenantId: actor.tenantId, enterpriseId: previous.enterpriseId, updatedBy: actor.userId, updatedAt: at };
  await repository.appendObservation(PaymentObservationSchema.parse({ ...stamp, id: randomUUID(), revision: 1, createdAt: at, createdBy: actor.userId,
    orderId: previous.id, itemId: item.id, sourceKey: key, fact, outcome: mismatch ? "discrepancy" : "applied",
    reason: mismatch ? "原子交易金额、商户、绑定、发生时间、外部号或已核终态冲突，保留原号及占额" : null }));
  const updated = PaymentOrderSchema.parse({ ...previous, ...stamp, revision: previous.revision + 1,
    items: previous.items.map(candidate => candidate.id !== item.id ? candidate : { ...candidate,
      state: mismatch ? candidate.state === "succeeded" ? "succeeded" : "unknown" : fact.state,
      externalReference: mismatch ? candidate.externalReference : candidate.externalReference ?? fact.externalReference,
      paymentConfirmedAt: !mismatch && fact.state === "succeeded" ? candidate.paymentConfirmedAt ?? fact.occurredAt : candidate.paymentConfirmedAt }) });
  const value = PaymentOrderSchema.parse({ ...updated, state: paymentOrderState(updated) });
  await repository.saveOrder(value, previous.revision); return value;
}

/** 仅由已验回调/原查询worker同Native调用；输入只有原证据号，不接受请求正文中的结果或权限。 */
export async function applyVerifiedPaymentObservationIn(context: VerifiedPaymentObservationContext, evidenceId: string, clock: () => Date) {
  const raw = await context.store.paymentIntegrations.evidence(Id.parse(evidenceId));
  if (!raw) return denied("原支付已验入站证据尚未持久保存");
  const evidence = PaymentEvidence.parse(raw), fact = evidence.fact, now = clock();
  if (evidence.id !== evidenceId || evidence.tenantId !== context.tenantId || !fact || evidence.reason !== null
    || evidence.sourceKey !== requestFingerprint({ tenantId: context.tenantId, configurationId: evidence.binding.configurationId, eventId: evidence.eventId })
    || eventOperationId(evidence.sourceKey) !== evidence.id || Date.parse(evidence.receivedAt) > now.getTime()) return denied("原支付证据身份、原号、完整性或接收时间不符");
  const previous = await context.store.settlements.paymentOrders.order(evidence.ownerEnterpriseId, evidence.binding.orderId);
  if (!previous) throw new MultimodalError("not_found", "已验结果的原付款总单不存在");
  const { receipt: dispatch, dispatched } = await originalDispatchIn(context.store, context.tenantId, previous);
  const item = previous.items.find(value => value.id === evidence.binding.itemId);
  if (!item || item.enterpriseId !== evidence.enterpriseId || previous.enterpriseId !== evidence.ownerEnterpriseId
    || item.merchant.sourceVersion !== `binding:${evidence.bindingId}:${evidence.bindingRevision}` || fact.eventId !== evidence.eventId
    || fact.itemId !== item.id || fact.orderId !== previous.id || fact.tenantId !== context.tenantId
    || requestFingerprint(evidence.binding) !== requestFingerprint(item.integrationBinding)
    || requestFingerprint(fact.integrationBinding) !== requestFingerprint(evidence.binding)
    || Date.parse(evidence.receivedAt) < Date.parse(dispatched.updatedAt)) return denied("原持久证据不属于该已派发商户子单");
  const fingerprint = requestFingerprint({ action: "payment-order-verified-observation", evidence });
  const original = await context.store.receipt(evidence.id);
  if (original) {
    if (original.actorId !== dispatch.actorId || original.fingerprint !== fingerprint || original.operationId !== evidence.id
      || original.enterprise.tenantId !== context.tenantId || original.enterprise.id !== previous.enterpriseId
      || original.settlement?.kind !== "payment_order" || original.settlement.value.id !== previous.id)
      throw new MultimodalError("operation_conflict", "支付证据原号已用于其他操作结果");
    const snapshot = PaymentOrderSchema.parse(original.settlement.value), snapshotItem = snapshot.items.find(value => value.id === item.id);
    assertPaymentTotal(snapshot);
    if (snapshot.tenantId !== context.tenantId || snapshot.enterpriseId !== previous.enterpriseId || snapshot.dispatchOperationId !== dispatch.operationId
      || paymentConfirmationFingerprint(snapshot) !== paymentConfirmationFingerprint(dispatched)
      || !snapshotItem || requestFingerprint(snapshotItem.integrationBinding) !== requestFingerprint(evidence.binding))
      return conflict("支付观察原收据的冻结内容或商户子单与原派发不符");
    const saved = await context.store.settlements.paymentOrders.observationBySource(sourceKey(fact));
    if (!saved || saved.tenantId !== context.tenantId || saved.enterpriseId !== previous.enterpriseId || saved.orderId !== previous.id || saved.itemId !== item.id
      || requestFingerprint(saved.fact) !== requestFingerprint(fact)) return conflict("原支付操作收据缺少同事务观察，不能补造成功");
    return { operationId: evidence.id, itemId: item.id, state: item.state };
  }
  // actorId沿原真实外发授权人留责；不创建该用户当前会话，也不赋予新的财务/发起权限。
  const value = await recordPaymentResultIn(context.store, previous, fact, { tenantId: context.tenantId, userId: dispatch.actorId }, now, evidence.receivedAt);
  const receipt = SettlementReceiptSchema.parse({ operationId: evidence.id, enterprise: dispatch.enterprise, settlement: { kind: "payment_order", value } });
  await context.store.saveReceipt({ ...receipt, actorId: dispatch.actorId, fingerprint });
  return { operationId: evidence.id, itemId: item.id, state: value.items.find(value => value.id === item.id)!.state };
}
