/** 只读消费原client-session最小资料；普通改密、验证、支付和注销未有正式接点时不声明可办。 */
import type { PlatformClientSession } from "@rental-os/platform-contracts/client-session";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AccountFeature, AccountView } from "./contracts";
import type { AccountSources, ProfileContext } from "./ports";
import { profileDenied } from "./rules";
export function createClientSessionAccountSource(readSessionIn: (context: ProfileContext) => Promise<PlatformClientSession>): AccountSources {
  return { async readIn(context) {
    const session = await readSessionIn(context);
    if (context.principal.audience !== "client" || session.audience !== "client" || session.tenant.id !== context.access.tenantId || session.user.id !== context.access.userId
      || session.user.mustChangePassword) profileDenied("须先完成原客户登录及强制改密");
    return AccountView.parse({ tenantId: session.tenant.id, userId: session.user.id, availability: "connected",
      revision: requestFingerprint({ session: session.sessionRevision, authorization: session.authorizationRevision, displayName: session.user.displayName }),
      fields: { displayName: session.user.displayName, account: null, contactAddress: null,
        phone: { value: null, verification: "unavailable" }, email: { value: null, verification: "unavailable" } }, editable: [],
      features: AccountFeature.options.map(id => ({ id, status: id === "profile" ? "available" : "not_connected",
        detail: id === "profile" ? "显示名来自原客户会话；联系资料修改接点尚未接入" : id === "password" ? "强制改密由原登录外壳办理；普通安全设置入口尚未接入" : "原办理入口尚未接入" })) });
  } };
}
