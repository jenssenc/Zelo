/** payments 的真实核验来源；当前有效资格只用于新办理，历史版本只回读证据、不恢复旧资格。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { OriginalPayment, PaymentIntegrationContext, PaymentIntegrationSources, VerifiedMerchantIdentity } from "../payments/ports";
import type { MerchantBinding } from "../payments/contracts";
import { assertOriginalPayment } from "../payments/sources";
import type { MerchantVerificationContext } from "./ports";
import { currentMerchantIdentityIn } from "./identity";
import { accountNumberHash, assertMerchantRecord, readMerchantVerificationReference } from "./rules";
export function createVerifiedMerchantIdentitySource<Native>(input: {
  /** 用支付调用已持有的 Native 构造本仓储，禁止另开事务或伪造 operator。 */
  contextIn(context: PaymentIntegrationContext<Native>): MerchantVerificationContext<Native>;
}): Pick<PaymentIntegrationSources<Native>, "verifiedMerchantIn"> {
  return { async verifiedMerchantIn(paymentContext, binding): Promise<VerifiedMerchantIdentity | undefined> {
    const context = input.contextIn(paymentContext), parsed = readMerchantVerificationReference(binding.verificationReference);
    if (!parsed || context.native !== paymentContext.native || context.tenantId !== paymentContext.tenantId || binding.tenantId !== context.tenantId) return undefined;
    const current = await context.store.merchantVerifications.get(parsed.id), original = await context.store.merchantVerifications.version(parsed.id, parsed.revision);
    if (!current || !original || current.tenantId !== context.tenantId || original.tenantId !== context.tenantId || current.enterpriseId !== binding.enterpriseId
      || original.enterpriseId !== binding.enterpriseId) return undefined;
    assertMerchantRecord(current); assertMerchantRecord(original);
    if (current.state !== "verified" || original.state !== "verified" || current.revision !== original.revision || !original.verification
      || original.verification.reference !== binding.verificationReference || !matchesBinding(original, binding)) return undefined;
    const enterprise = await context.store.find(binding.enterpriseId);
    if (!enterprise || enterprise.tenantId !== context.tenantId || enterprise.state !== "active") return undefined;
    const identity = await currentMerchantIdentityIn(context, binding.enterpriseId, original);
    // 企业资料修订本身不改变已核法律身份；法律主体及账户的实质/核验版本必须逐项不变。
    const { enterpriseRevision: _liveRevision, ...live } = identity, { enterpriseRevision: _oldRevision, ...saved } = original.verification.identity;
    if (requestFingerprint(live) !== requestFingerprint(saved)) return undefined;
    const account = await context.store.directory.account(binding.enterpriseId, binding.accountId); if (!account) return undefined;
    return { tenantId: context.tenantId, enterpriseId: binding.enterpriseId, legalName: identity.legalName, creditCode: identity.creditCode,
      accountId: identity.accountId, accountRevision: identity.accountRevision, accountName: identity.accountName, bankName: identity.bankName, accountNumber: account.accountNumber,
      provider: original.provider, configurationId: original.configurationId, configurationVersion: original.configurationVersion, appId: original.appId, merchantId: original.merchantId,
      reference: original.verification.reference, sourceVersion: original.verification.sourceVersion, verifiedBy: original.verification.verifiedBy,
      verifiedAt: original.verification.verifiedAt, maximumAmount: identity.maximumAmount };
  } };
}
function matchesBinding(value: { accountId: string; provider: string; configurationId: string; configurationVersion: string; appId: string; merchantId: string }, binding: MerchantBinding) {
  return value.accountId === binding.accountId && value.provider === binding.provider && value.configurationId === binding.configurationId
    && value.configurationVersion === binding.configurationVersion && value.appId === binding.appId && value.merchantId === binding.merchantId;
}
/** 仅供已保存原支付观察：以真实原单及绑定版本定位旧核验；不能接到新增收款 verifiedMerchantIn。 */
export function createOriginalMerchantIdentityReader<Native>(input: { contextIn(context: PaymentIntegrationContext<Native>): MerchantVerificationContext<Native> }) {
  return async (paymentContext: PaymentIntegrationContext<Native>, binding: MerchantBinding, original: OriginalPayment): Promise<VerifiedMerchantIdentity | undefined> => {
    const reference = assertOriginalPayment(paymentContext, original), context = input.contextIn(paymentContext);
    if (context.native !== paymentContext.native || context.tenantId !== paymentContext.tenantId || binding.tenantId !== context.tenantId
      || binding.id !== reference.bindingId || binding.revision !== reference.bindingRevision || binding.enterpriseId !== original.item.enterpriseId) return undefined;
    const order = await paymentContext.store.settlements.paymentOrders.order(original.order.enterpriseId, original.order.id);
    const item = order?.items.find(value => value.id === original.item.id), savedBinding = await paymentContext.store.paymentIntegrations.version(binding.id, binding.revision);
    if (!order || !item || order.tenantId !== context.tenantId || order.dispatchOperationId !== reference.dispatchOperationId
      || requestFingerprint(item.integrationBinding) !== requestFingerprint(reference.binding) || !savedBinding || requestFingerprint(savedBinding) !== requestFingerprint(binding)) return undefined;
    assertOriginalPayment(paymentContext, { order, item, reference });
    const parsed = readMerchantVerificationReference(binding.verificationReference); if (!parsed) return undefined;
    const raw = await context.store.merchantVerifications.version(parsed.id, parsed.revision); if (!raw) return undefined;
    const value = assertMerchantRecord(raw), proof = value.verification;
    if (value.tenantId !== context.tenantId || value.enterpriseId !== binding.enterpriseId || value.state !== "verified" || !proof
      || proof.reference !== binding.verificationReference || !matchesBinding(value, binding) || !binding.verification || binding.verification.sourceVersion !== proof.sourceVersion) return undefined;
    const account = await context.store.directory.account(value.enterpriseId, value.accountId), enterprise = await context.store.find(value.enterpriseId), identity = proof.identity;
    // MM02 已核账户不可改号，停用会增加修订但不改变历史账号身份。这里不恢复该账户的新收款资格。
    if (!enterprise || enterprise.id !== value.enterpriseId || enterprise.tenantId !== context.tenantId || enterprise.legalName !== identity.legalName || enterprise.creditCode !== identity.creditCode
      || !account || account.id !== identity.accountId || account.tenantId !== context.tenantId || account.enterpriseId !== value.enterpriseId || account.partyId !== null || account.currency !== "CNY"
      || !["verified", "disabled"].includes(account.state)
      || account.accountName !== identity.accountName || account.bankName !== identity.bankName || accountNumberHash(account.accountNumber) !== identity.accountNumberHash) return undefined;
    return { tenantId: context.tenantId, enterpriseId: value.enterpriseId, legalName: identity.legalName, creditCode: identity.creditCode, accountId: identity.accountId,
      accountRevision: identity.accountRevision, accountName: identity.accountName, bankName: identity.bankName, accountNumber: account.accountNumber,
      provider: value.provider, configurationId: value.configurationId, configurationVersion: value.configurationVersion, appId: value.appId, merchantId: value.merchantId,
      reference: proof.reference, sourceVersion: proof.sourceVersion, verifiedBy: proof.verifiedBy, verifiedAt: proof.verifiedAt, maximumAmount: identity.maximumAmount };
  };
}
