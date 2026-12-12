/** MM02 是法律主体及本企业已核 CNY 账号的权威；保存摘要，不把绑定草稿或租户配置当签约事实。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AccountSchema } from "../../directory-contracts";
import { fromMoney } from "../../billing/decimal";
import type { MerchantVerificationContext } from "./ports";
import { MerchantIdentitySnapshot, type MerchantVerificationFields } from "./contracts";
import { accountNumberHash, merchantFail } from "./rules";
export async function currentMerchantIdentityIn<Native>(context: MerchantVerificationContext<Native>, enterpriseId: string, value: MerchantVerificationFields): Promise<MerchantIdentitySnapshot> {
  const enterprise = await context.store.find(enterpriseId), raw = await context.store.directory.account(enterpriseId, value.accountId);
  if (!enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== context.tenantId || !raw) return merchantFail("state_conflict", "原企业主体或收款账户不存在");
  const account = AccountSchema.parse(raw);
  if (account.id !== value.accountId || account.tenantId !== context.tenantId || account.enterpriseId !== enterpriseId || account.partyId !== null || account.state !== "verified"
    || account.currency !== "CNY" || account.accountName !== enterprise.legalName || !account.verifiedAt || !account.verifiedBy || !account.verificationEvidence)
    return merchantFail("state_conflict", "须使用本企业法律主体一致的已核 CNY 自有收款账户");
  if (fromMoney(value.maximumAmount).numerator <= 0n) return merchantFail("state_conflict", "单次收款上限须依据原签约资料填写正数");
  return MerchantIdentitySnapshot.parse({ legalName: enterprise.legalName, creditCode: enterprise.creditCode, enterpriseRevision: enterprise.revision,
    accountId: account.id, accountRevision: account.revision, accountName: account.accountName, bankName: account.bankName, accountNumberHash: accountNumberHash(account.accountNumber),
    accountLastFour: account.accountNumber.slice(-4), accountVerifiedBy: account.verifiedBy, accountVerifiedAt: account.verifiedAt, accountEvidenceHash: requestFingerprint(account.verificationEvidence),
    provider: value.provider, configurationId: value.configurationId, configurationVersion: value.configurationVersion, appId: value.appId, merchantId: value.merchantId, maximumAmount: value.maximumAmount });
}
