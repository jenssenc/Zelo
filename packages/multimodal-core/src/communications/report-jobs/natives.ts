/** 从原仓储登记取同一SQL Native；只核上下文和引用，不创建事务、身份或仓储。更强Native须由宿主真实收窄。 */
import { assertAutomationTransaction, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { withMultimodalNative, multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { PublishingContext } from "../publishing/ports";
import type { ReportJobNatives } from "./ports";

export interface PostgresReportJobNativeSource<Native extends MultimodalSqlTransaction & AutomationTransaction> {
  /** 从原宿主当前事务取得已核类型的同一引用；缺少真实额外接点返回undefined，不补身份方法。 */
  nativeIn(current: MultimodalSqlTransaction, context: Readonly<PublishingContext>): Promise<Native | undefined>;
}

function withRegisteredNative<T>(context: PublishingContext,
  work: (native: MultimodalSqlTransaction, assertCurrent: () => void) => Promise<T>): Promise<T> {
  if (!context || !context.store || !context.access || !context.principal)
    throw new MultimodalError("denied", "报告作业缺少原发布上下文");
  const { store, access, principal } = context, accessPrincipal = access.principal;
  const fixed = { tenantId: principal.tenantId, userId: principal.subjectId, audience: principal.audience };
  const assertContext = () => {
    if (context.store !== store || context.access !== access || context.principal !== principal || access.principal !== accessPrincipal
      || !accessPrincipal || typeof fixed.tenantId !== "string" || !fixed.tenantId || typeof fixed.userId !== "string" || !fixed.userId
      || !["operator", "staff", "client"].includes(fixed.audience)
      || principal.tenantId !== fixed.tenantId || principal.subjectId !== fixed.userId || principal.audience !== fixed.audience
      || access.tenantId !== fixed.tenantId || access.userId !== fixed.userId
      || accessPrincipal.tenantId !== fixed.tenantId || accessPrincipal.subjectId !== fixed.userId || accessPrincipal.audience !== fixed.audience)
      throw new MultimodalError("denied", "报告作业原租户、用户或主体已变化");
  };
  assertContext();
  // Publishing只暴露窄仓储。此断言只将原对象用作登记查询键；全域仓储及Native均由原WeakMap校验，不从字段推断。
  const repository = store as Parameters<typeof multimodalNative>[0];
  return withMultimodalNative(repository, async native => {
    const assertCurrent = () => {
      assertContext();
      if (multimodalNative(repository) !== native) throw new MultimodalError("denied", "报告作业原仓储与Native登记不一致");
      assertAutomationTransaction(native);
    };
    assertCurrent();
    try { return await work(native, assertCurrent); }
    finally { assertCurrent(); }
  });
}

export function createPostgresReportJobNatives(): ReportJobNatives<MultimodalSqlTransaction>;
export function createPostgresReportJobNatives<Native extends MultimodalSqlTransaction & AutomationTransaction>(
  original: PostgresReportJobNativeSource<Native>): ReportJobNatives<Native>;
export function createPostgresReportJobNatives<Native extends MultimodalSqlTransaction & AutomationTransaction>(
  original?: PostgresReportJobNativeSource<Native>): ReportJobNatives<MultimodalSqlTransaction> | ReportJobNatives<Native> {
  if (original === undefined) {
    const mapped: ReportJobNatives<MultimodalSqlTransaction> = { withNative: (context, work) => withRegisteredNative(context, native => work(native)) };
    return mapped;
  }
  if (!original || typeof original.nativeIn !== "function")
    throw new MultimodalError("state_conflict", "原报告宿主Native类型接点尚未装配");
  const mapped: ReportJobNatives<Native> = { withNative(context, work) {
    return withRegisteredNative(context, async (actual, assertCurrent) => {
      const native = await original.nativeIn(actual, context);
      assertCurrent();
      if (!native) throw new MultimodalError("state_conflict", "原报告宿主缺少当前Native的真实额外接点");
      if (native !== actual) throw new MultimodalError("denied", "报告宿主须返回原登记Native的同一引用");
      return work(native);
    });
  } };
  return mapped;
}
