/** 已验渠道事实同Native入站；技术回调应答只表示证据已提交，业务状态始终由原付款服务裁定。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { normalizeIntegrationPaymentResult } from "../../settlements/payment-orders/integration";
import { paymentFingerprint } from "../../settlements/payment-orders/rules";
import { PaymentEvidence } from "./contracts";
import type { OriginalPayment, PaymentIntegrationContext, PaymentIntegrationSources } from "./ports";
import type { PaymentConfigurations } from "./configuration";
import { assertOriginalPayment } from "./sources";
import { channelId, eventOperationId, fail, hash, unavailable } from "./rules";
import { verifiedPaymentObservation, type VerifiedPaymentObservation } from "./transport";
export async function recordPaymentObservationIn<Native>(context: PaymentIntegrationContext<Native>, observation: VerifiedPaymentObservation,
  configurations: PaymentConfigurations<Native>, sources: PaymentIntegrationSources<Native>, expected?: OriginalPayment, clock = () => new Date()) {
  const { data, configuration } = verifiedPaymentObservation(observation);
  const original = expected ?? await sources.originalForProviderIn(context, data.configurationId, data.merchantOrderNo);
  if (!original) return fail("not_found", "已验回调未找到本Core原子单");
  const reference = assertOriginalPayment(context, original), binding = await context.store.paymentIntegrations.version(reference.bindingId, reference.bindingRevision);
  if (!binding || binding.id !== reference.bindingId || binding.revision !== reference.bindingRevision || binding.tenantId !== context.tenantId || binding.enterpriseId !== original.item.enterpriseId
    || binding.configurationId !== reference.binding.configurationId || binding.configurationVersion !== reference.binding.configurationVersion
    || binding.provider !== reference.binding.provider || binding.merchantId !== reference.binding.merchantId || data.configurationId !== reference.binding.configurationId
    || data.configurationVersion !== reference.binding.configurationVersion || data.provider !== reference.binding.provider || data.appId !== binding.appId
    || data.merchantOrderNo !== reference.binding.merchantOrderNo) return fail("denied", "原配置、应用、原号或企业绑定不符");
  // 历史观察核原已派发事实；账号停用或核验换版不消灭原支付，也不恢复新收款资格。
  if (!sources.originalMerchantIdentityIn) return unavailable("原支付历史商户身份来源 originalMerchantIdentityIn");
  const identity = await sources.originalMerchantIdentityIn(context, binding, original), merchant = original.item.merchant;
  if (!identity || !binding.verification || identity.tenantId !== context.tenantId || identity.enterpriseId !== binding.enterpriseId
    || identity.accountId !== binding.accountId || identity.provider !== binding.provider || identity.merchantId !== binding.merchantId || identity.appId !== binding.appId
    || identity.configurationId !== binding.configurationId || identity.configurationVersion !== binding.configurationVersion || identity.reference !== binding.verificationReference)
    return fail("denied", "原支付商户历史身份未通过核验");
  const verification = { reference: identity.reference, sourceVersion: identity.sourceVersion, verifiedBy: identity.verifiedBy, verifiedAt: identity.verifiedAt,
    legalName: identity.legalName, creditCode: identity.creditCode, accountRevision: identity.accountRevision, accountName: identity.accountName,
    accountNumberHash: hash(identity.accountNumber), maximumAmount: identity.maximumAmount };
  if (requestFingerprint(verification) !== requestFingerprint(binding.verification) || merchant.enterpriseId !== identity.enterpriseId || merchant.legalName !== identity.legalName
    || merchant.merchantId !== identity.merchantId || merchant.channelId !== channelId(binding) || merchant.sourceVersion !== `binding:${binding.id}:${binding.revision}`
    || merchant.authorization !== identity.reference || merchant.account.id !== identity.accountId || merchant.account.revision !== identity.accountRevision
    || merchant.account.accountName !== identity.accountName || merchant.account.bankName !== identity.bankName || merchant.account.accountNumber !== identity.accountNumber)
    return fail("denied", "原子单商户、账户快照或绑定核验证据不符");
  await configurations.assertObservationIn(context, binding, configuration);
  let reason = data.reason, fact: PaymentEvidence["fact"] = null;
  if (data.merchantId !== binding.merchantId || data.currency !== reference.binding.currency) reason = "原渠道商户或币种不符，保留原号及占额";
  if (data.occurredAt && Date.parse(data.occurredAt) > clock().getTime()) reason = "原渠道发生时间在未来，保留原号及占额";
  if (!reason && data.result) {
    const result = normalizeIntegrationPaymentResult(original.order, original.item, { binding: reference.binding, eventId: data.eventId, occurredAt: data.occurredAt,
      evidence: `payment-evidence:${data.payloadHash}`, result: data.result });
    if (result.status === "known") fact = result.fact; else reason = result.reason;
  }
  if (!fact && !reason) reason = "原渠道未提供完整已验结果";
  const sourceKey = requestFingerprint({ tenantId: context.tenantId, configurationId: data.configurationId, eventId: data.eventId });
  let evidence = await context.store.paymentIntegrations.evidenceBySource(sourceKey);
  if (evidence) {
    if (evidence.bindingId !== reference.bindingId || evidence.bindingRevision !== reference.bindingRevision || evidence.payloadHash !== data.payloadHash
      || requestFingerprint(evidence.binding) !== requestFingerprint(reference.binding) || requestFingerprint(evidence.fact) !== requestFingerprint(fact)) fail("operation_conflict", "原支付事件号已有不同证据，不能覆盖或重做");
  } else {
    evidence = PaymentEvidence.parse({ id: eventOperationId(sourceKey), tenantId: context.tenantId, enterpriseId: original.item.enterpriseId, ownerEnterpriseId: original.order.enterpriseId,
      bindingId: reference.bindingId, bindingRevision: reference.bindingRevision, binding: reference.binding, origin: data.origin, eventId: data.eventId, sourceKey,
      payloadHash: data.payloadHash, receivedAt: clock().toISOString(), fact, reason });
    await context.store.paymentIntegrations.appendEvidence(evidence);
    await sources.auditEvidenceIn(context, evidence);
  }
  if (!evidence.fact || !sources.applyObservationIn) return { evidenceId: evidence.id, technical: "recorded" as const, business: "unresolved" as const,
    reason: evidence.reason ?? "原付款结果同事务参加者尚未接入" };
  const result = await sources.applyObservationIn(context, original, evidence);
  if (result.operationId !== evidence.id || result.itemId !== original.item.id) fail("operation_conflict", "原付款服务返回了其他操作或子单");
  const receipt = await context.store.receipt(evidence.id), saved = await context.store.settlements.paymentOrders.order(original.order.enterpriseId, original.order.id);
  const applied = await context.store.settlements.paymentOrders.observationBySource(paymentFingerprint([evidence.fact.channelId, evidence.fact.eventId, evidence.fact.itemId]));
  if (!receipt || receipt.operationId !== evidence.id || receipt.enterprise.tenantId !== context.tenantId || receipt.enterprise.id !== original.order.enterpriseId
    || receipt.settlement?.kind !== "payment_order" || receipt.settlement.value.id !== original.order.id || !applied
    || requestFingerprint(applied.fact) !== requestFingerprint(evidence.fact) || !saved) fail("state_conflict", "原付款结果、观察和唯一操作收据尚未同事务保存");
  const savedItem = saved!.items.find(item => item.id === original.item.id);
  if (!savedItem || requestFingerprint(savedItem.integrationBinding) !== requestFingerprint(reference.binding)) fail("state_conflict", "原子单的已保存结果绑定不符");
  return { evidenceId: evidence.id, technical: "recorded" as const, business: savedItem!.state, reason: applied!.reason };
}
