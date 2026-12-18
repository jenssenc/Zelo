/** 只从原repository登记取同一Native，不创建仓储、连接或事务；额外类型由真实宿主检查后提供。 */
import { assertAutomationTransaction, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { withMultimodalNative, multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { PortalContext } from "../ports";
import type { ScheduledPublishingNatives } from "./ports";

export interface ScheduledPublishingNativeSource<Native extends MultimodalSqlTransaction & AutomationTransaction> {
  nativeIn(current: MultimodalSqlTransaction, context: Readonly<PortalContext>): Promise<Native | undefined>;
}
function withRegisteredNative<T>(context: PortalContext,
  work: (native: MultimodalSqlTransaction, assertCurrent: () => void) => Promise<T>): Promise<T> {
  const { store, access, principal } = context, accessPrincipal = access.principal;
  const fingerprint = requestFingerprint({ principal, access });
  const assertContext = () => {
    if (context.store !== store || context.access !== access || context.principal !== principal || access.principal !== accessPrincipal
      || !accessPrincipal || principal.audience !== "operator" || accessPrincipal.audience !== "operator"
      || !principal.tenantId || !principal.subjectId || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || accessPrincipal.tenantId !== access.tenantId || accessPrincipal.subjectId !== access.userId
      || requestFingerprint({ principal, access }) !== fingerprint) throw new MultimodalError("denied", "定时发布原租户、用户或主体已变化");
  };
  assertContext();
  // 此断言仅将原窄仓储对象用作WeakMap查询键，Native来自原登记；不从请求对象补造全域仓储。
  const repository = store as Parameters<typeof multimodalNative>[0];
  return withMultimodalNative(repository, async native => {
    const assertCurrent = () => {
      assertContext(); assertAutomationTransaction(native);
      if (multimodalNative(repository) !== native) throw new MultimodalError("denied", "定时发布原Native登记已变化");
    };
    assertCurrent();
    try { return await work(native, assertCurrent); }
    finally { assertCurrent(); }
  });
}
export function createPostgresScheduledPublishingNatives(): ScheduledPublishingNatives<MultimodalSqlTransaction>;
export function createPostgresScheduledPublishingNatives<Native extends MultimodalSqlTransaction & AutomationTransaction>(
  original: ScheduledPublishingNativeSource<Native>): ScheduledPublishingNatives<Native>;
export function createPostgresScheduledPublishingNatives<Native extends MultimodalSqlTransaction & AutomationTransaction>(
  original?: ScheduledPublishingNativeSource<Native>): ScheduledPublishingNatives<MultimodalSqlTransaction> | ScheduledPublishingNatives<Native> {
  if (original === undefined) {
    const mapped: ScheduledPublishingNatives<MultimodalSqlTransaction> = { withNative: (context, work) => withRegisteredNative(context, native => work(native)) };
    return mapped;
  }
  const mapped: ScheduledPublishingNatives<Native> = { withNative(context, work) {
    return withRegisteredNative(context, async (actual, assertCurrent) => {
      const native = await original.nativeIn(actual, context); assertCurrent();
      if (!native) throw new MultimodalError("state_conflict", "原定时发布宿主Native接点未装配");
      if (native !== actual) throw new MultimodalError("denied", "定时发布宿主必须返回同一原Native");
      return work(native);
    });
  } };
  return mapped;
}
