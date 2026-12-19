/** 从原主体锁的当前公共账号投影本人资料；不生成会话、不复制账号，也不提供未经身份服务确认的修改。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AccountFeature, AccountView } from "./customer-profile/contracts";
import type { AccountSources } from "./customer-profile/ports";
import type { MultimodalAccess } from "./service";
import { MultimodalError } from "./contracts";

export function profileAccountFromUser(user: SystemUserRow): AccountView {
  const fields = { displayName: user.displayName, account: user.account, contactAddress: null,
    phone: { value: user.phone ?? null, verification: "unavailable" as const },
    email: { value: null, verification: "unavailable" as const } };
  return AccountView.parse({ tenantId: user.tenantId, userId: user.id, availability: "connected",
    revision: requestFingerprint({ source: "platform-current-user", tenantId: user.tenantId, userId: user.id, fields }), fields, editable: [],
    features: AccountFeature.options.map(id => ({ id, status: id === "profile" ? "available" : "not_connected",
      detail: id === "profile" ? "本人资料来自当前公共账号；电话验证状态未提供。"
        : id === "password" ? "强制改密沿原登录入口办理，普通改密接点尚未接入。" : "原身份办理入口尚未接入。" })) });
}
export function createMultimodalAccountSource(): AccountSources {
  return { async readIn({ principal, access }) {
    const value = (access as MultimodalAccess).profileAccount;
    if (principal.audience !== "client" || !value || value.tenantId !== access.tenantId || value.userId !== access.userId)
      throw new MultimodalError("denied", "当前本人原身份资料不可用");
    return AccountView.parse(value);
  } };
}
