/** 普通待办只使用原仓储登记的SQL Native；异步前后核同一主体与范围，不创建事务或身份。 */
import { assertAutomationTransaction } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { multimodalNative, withMultimodalNative } from "../../postgres";
import type { EventNatives } from "./ports";

export function createPostgresEventNatives(): EventNatives {
  return { withNative(context, work) {
    if (!context?.store || !context.access || !context.principal)
      throw new MultimodalError("denied", "原待办缺少当前Core上下文");
    const { store, access, principal } = context, accessPrincipal = access.principal;
    const principalHash = requestFingerprint(principal), accessHash = requestFingerprint(access);
    const assertContext = () => {
      if (context.store !== store || context.access !== access || context.principal !== principal || access.principal !== accessPrincipal
        || !accessPrincipal || !["operator", "client"].includes(principal.audience)
        || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
        || requestFingerprint(accessPrincipal) !== principalHash || requestFingerprint(principal) !== principalHash
        || requestFingerprint(access) !== accessHash)
        throw new MultimodalError("denied", "原待办主体、受众或当前授权范围已变化");
    };
    assertContext();
    return withMultimodalNative(store, async native => {
      const assertCurrent = () => {
        assertContext();
        if (multimodalNative(store) !== native) throw new MultimodalError("denied", "原待办仓储与Native登记不一致");
        assertAutomationTransaction(native);
      };
      assertCurrent();
      try { return await work(native); }
      finally { assertCurrent(); }
    });
  } };
}
