/** 沿原公共持久operator委托及已签发Core范围进入同一Native；不从规则文字生成身份或授予通用规则管理权。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import { AUTOMATION_TRANSACTION_OPTIONS, assertAutomationTransaction, withAutomationDelegate, type AutomationDatabase, type AutomationIdentityReader,
  type AutomationIdentityTransaction, type CoreAutomationDelegation } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { multimodalNative } from "../../postgres";
import type { PublishingContext } from "../publishing/ports";
import type { ReportJobAuthority, ReportJobPurpose } from "./ports";
import { REPORT_SUBSCRIPTION_ACTION } from "./plan";

export interface ReportCoreNativeAuthority<Native extends AutomationIdentityTransaction> {
  /** 中心原Core身份/授权/仓储接点：business核当前准入；original_receipt只核当前原结果读权。
   * 须持有原multimodal租户锁，提供与MM13相同store/access，回调后flushCommunications及末次复权。 */
  withCurrentIn<T>(native: Native, user: SystemUserRow, invocation: AutomationAuthorityRequest, purpose: ReportJobPurpose,
    work: (context: PublishingContext) => Promise<T>): Promise<T>;
}
export function createReportJobAuthority<Native extends AutomationIdentityTransaction>(input: {
  database: AutomationDatabase<Native>; identities: AutomationIdentityReader<Native>; core: ReportCoreNativeAuthority<Native>;
  delegation?: CoreAutomationDelegation<Native>;
}): ReportJobAuthority<Native> {
  const frames = new WeakMap<Native, { fingerprint: string; purpose: ReportJobPurpose; context: PublishingContext; assertCurrent(): void }>();
  return {
    withCurrentAuthority(invocation, purpose, work) {
      const actor = invocation.actor, fingerprint = requestFingerprint(invocation);
      // 原请求会跨越身份和Core的await；不能把同一对象修改后的指纹当作最初授权。
      const assertInvocation = () => {
        if (!["prepare", "execute", "read_original_result"].includes(purpose) || invocation.actor !== actor
          || requestFingerprint(invocation) !== fingerprint) throw new MultimodalError("denied", "原报告作业调用已变化");
      };
      assertInvocation();
      return input.database.$transaction(async native => {
        let assertCurrent = assertInvocation;
        try {
          assertInvocation();
          const withDelegate = <T>(workUser: (user: SystemUserRow) => Promise<T>): Promise<T> => input.delegation
            ? input.delegation.withDelegate(native, input.identities,
              { action: { coreId: "multimodal", id: REPORT_SUBSCRIPTION_ACTION.id, version: REPORT_SUBSCRIPTION_ACTION.version }, invocation,
                purpose: purpose === "read_original_result" ? "original_receipt" : "business" }, workUser)
            : withAutomationDelegate(native, input.identities, actor, workUser);
          return await withDelegate(async user => {
            assertInvocation();
            try {
              return await input.core.withCurrentIn(native, user, invocation, purpose, async context => {
                const { principal, access, store } = context, accessPrincipal = access.principal;
                const contextFingerprint = requestFingerprint({ principal, access });
                assertCurrent = () => {
                  assertInvocation();
                  if (context.principal !== principal || context.access !== access || context.store !== store
                    || access.principal !== accessPrincipal || !accessPrincipal || principal.audience !== "operator"
                    || user.id !== actor.userId || user.tenantId !== actor.tenantId || !user.isActive || user.mustChangePassword || user.isSaasAdmin
                    || principal.subjectId !== actor.userId || principal.tenantId !== actor.tenantId
                    || access.userId !== actor.userId || access.tenantId !== actor.tenantId
                    || accessPrincipal.subjectId !== actor.userId || accessPrincipal.tenantId !== actor.tenantId
                    || accessPrincipal.audience !== "operator" || requestFingerprint({ principal, access }) !== contextFingerprint
                    || !Object.is(multimodalNative(store as Parameters<typeof multimodalNative>[0]), native))
                    throw new MultimodalError("denied", "原报告作业与当前Core上下文不符");
                  assertAutomationTransaction(native);
                };
                assertCurrent();
                if (frames.has(native)) throw new MultimodalError("denied", "原报告作业事务不能嵌套绑定");
                frames.set(native, { fingerprint, purpose, context, assertCurrent });
                try { return await work(native); }
                finally { try { assertCurrent(); } finally { frames.delete(native); } }
              });
            } finally { assertCurrent(); }
          });
        } finally { assertCurrent(); }
      }, AUTOMATION_TRANSACTION_OPTIONS);
    },
    async contextIn(native, invocation, purpose) {
      const value = frames.get(native);
      if (!value || value.purpose !== purpose || value.fingerprint !== requestFingerprint(invocation))
        throw new MultimodalError("denied", "缺少本次原委托事务上下文");
      value.assertCurrent();
      return value.context;
    }
  };
}
