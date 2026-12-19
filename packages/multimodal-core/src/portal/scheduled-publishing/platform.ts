/** 正式持久发布者委托参加同一Core Native；必须原工厂签发范围，不回退通用管理员或伪造主体。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { AutomationAuthorityRequest, CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AUTOMATION_TRANSACTION_OPTIONS, assertAutomationTransaction, assertCoreAutomationDelegation,
  type AutomationDatabase, type AutomationIdentityReader, type AutomationIdentityTransaction, type CoreAutomationDelegation } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { multimodalNative } from "../../postgres";
import type { PortalContext } from "../ports";
import { PORTAL_SCHEDULED_PUBLISH_ACTION } from "./plan";
import type { ScheduledPublishingAuthority, ScheduledPublishingPurpose } from "./ports";

export interface ScheduledPublishingCoreAuthority<Native extends AutomationIdentityTransaction> {
  /** 复用原Core准入/数据版本、真实Portal身份和租户锁；回调后flush原事件并末次复权，原结果只按当前读权。 */
  withCurrentIn<T>(native: Native, user: SystemUserRow, invocation: AutomationAuthorityRequest, purpose: ScheduledPublishingPurpose,
    work: (context: PortalContext) => Promise<T>): Promise<T>;
}
export function createScheduledPublishingAuthority<Native extends AutomationIdentityTransaction>(input: {
  database: AutomationDatabase<Native>; identities: AutomationIdentityReader<Native>; actions: CoreAutomationRegistry;
  delegation: CoreAutomationDelegation<Native>; core: ScheduledPublishingCoreAuthority<Native>;
}): ScheduledPublishingAuthority<Native> {
  assertCoreAutomationDelegation(input.delegation, input.actions);
  if (input.delegation.coreId !== "multimodal" || input.delegation.actionId !== PORTAL_SCHEDULED_PUBLISH_ACTION.id
    || input.delegation.version !== PORTAL_SCHEDULED_PUBLISH_ACTION.version) throw new Error("portal_scheduled_delegation_source_invalid");
  const frames = new WeakMap<Native, { context: PortalContext; invocationHash: string; purpose: ScheduledPublishingPurpose; assertCurrent(): void }>();
  return {
    withCurrentAuthority(invocation, purpose, work) {
      const actor = invocation.actor, invocationHash = requestFingerprint(invocation);
      const assertInvocation = () => {
        if (!["prepare", "execute", "read_original_result"].includes(purpose) || invocation.actor !== actor
          || requestFingerprint(invocation) !== invocationHash) throw new MultimodalError("denied", "原定时发布调用已变化");
      };
      assertInvocation();
      // 仅此处由宿主的原自动化数据库开启动作权威事务；领域参加者及RulesApplication都复用这个Native。
      return input.database.$transaction(async native => {
        let assertCurrent = assertInvocation;
        try {
          assertInvocation(); assertAutomationTransaction(native);
          return await input.delegation.withDelegate(native, input.identities,
            { action: { coreId: "multimodal", id: PORTAL_SCHEDULED_PUBLISH_ACTION.id, version: PORTAL_SCHEDULED_PUBLISH_ACTION.version },
              invocation, purpose: purpose === "read_original_result" ? "original_receipt" : "business" }, async user => {
              assertInvocation();
              return input.core.withCurrentIn(native, user, invocation, purpose, async context => {
                const { principal, access, store } = context, accessPrincipal = access.principal;
                const contextHash = requestFingerprint({ principal, access });
                assertCurrent = () => {
                  assertInvocation(); assertAutomationTransaction(native);
                  if (context.principal !== principal || context.access !== access || context.store !== store || access.principal !== accessPrincipal
                    || !accessPrincipal || user.id !== actor.userId || user.tenantId !== actor.tenantId || !user.isActive || user.mustChangePassword || user.isSaasAdmin
                    || principal.audience !== "operator" || principal.tenantId !== actor.tenantId || principal.subjectId !== actor.userId
                    || access.tenantId !== actor.tenantId || access.userId !== actor.userId || accessPrincipal.audience !== "operator"
                    || accessPrincipal.tenantId !== actor.tenantId || accessPrincipal.subjectId !== actor.userId
                    || requestFingerprint({ principal, access }) !== contextHash
                    || !Object.is(multimodalNative(store as Parameters<typeof multimodalNative>[0]), native))
                    throw new MultimodalError("denied", "发布者、当前Core上下文或原Native不符");
                };
                assertCurrent();
                if (frames.has(native)) throw new MultimodalError("denied", "原定时发布权威不能嵌套绑定");
                frames.set(native, { context, invocationHash, purpose, assertCurrent });
                try { return await work(native); }
                finally { try { assertCurrent(); } finally { frames.delete(native); } }
              });
            });
        } finally { assertCurrent(); }
      }, AUTOMATION_TRANSACTION_OPTIONS);
    },
    async contextIn(native, invocation, purpose) {
      const value = frames.get(native);
      if (!value || value.purpose !== purpose || value.invocationHash !== requestFingerprint(invocation))
        throw new MultimodalError("denied", "缺少本次原持久委托的Portal上下文");
      value.assertCurrent(); return value.context;
    }
  };
}
