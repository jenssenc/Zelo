/** 原结果读取加入公共委托及已有 Native；不启动事务，不授予执行权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AutomationActionInvocation, AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { assertAutomationTransaction, assertCoreAutomationDelegation, readAutomationExecution, type AutomationIdentityReader,
  type AutomationIdentityTransaction, type CoreAutomationDelegation } from "@rental-os/platform-server/automation";
import { createPostgresMultimodalRepository, lockMultimodalTenant, multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalAccess } from "../../service";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import type { CarrierOriginalReadContext } from "./outbound-original-resolvers";

type OriginalNative = CarrierSourceNative & AutomationIdentityTransaction & MultimodalSqlTransaction;
type OperatorAccess = MultimodalAccess & { principal: CorePrincipal };
type ReceiptStage = "read_original_result" | "execute";
const authorityKey = ({ actor, actionKey, executionId, ruleId, ruleVersion, ruleHash, actionVersion, attempt }: AutomationAuthorityRequest) =>
  requestFingerprint({ actor, actionKey, executionId, ruleId, ruleVersion, ruleHash, actionVersion, attempt });

export function createCarrierOriginalReceiptContext<Native extends OriginalNative>(options: {
  actions: Parameters<typeof assertCoreAutomationDelegation<Native>>[1];
  delegation: CoreAutomationDelegation<Native>;
  identities: AutomationIdentityReader<Native>;
  /** 原宿主当前 operator 投影，仍核企业承运读权及已安装的 Core 绑定。 */
  accessForUser(native: Native, user: SystemUserRow, purpose: "original_receipt" | "business", audience: "operator",
    permission: "carrier-integrations:read"): Promise<OperatorAccess>;
}) {
  const { delegation, identities } = options;
  assertCoreAutomationDelegation(delegation, options.actions);
  if (delegation.coreId !== "multimodal") return fail("denied", "承运原结果须使用本 Core 已登记的自动化委托");
  const action = Object.freeze({ coreId: delegation.coreId, id: delegation.actionId, version: delegation.version });
  const project = options.accessForUser.bind(options), currentUser = identities.findUserByIdInPostgresTransaction.bind(identities);
  const frames = new WeakMap<Native, { request: AutomationAuthorityRequest; stage: ReceiptStage; context: CarrierOriginalReadContext<Native>; assert(): void }>();

  async function inReceiptStage<T>(native: Native, request: AutomationAuthorityRequest, stage: ReceiptStage,
    work: (native: Native) => Promise<T>): Promise<T> {
    assertAutomationTransaction(native);
    const purpose = stage === "execute" ? "business" : "original_receipt";
    const actor = request.actor, { tenantId, userId } = actor, pin = requestFingerprint(request);
    const query = native.$queryRaw, execute = native.$executeRaw;
    const assertRequest = () => {
      assertAutomationTransaction(native);
      if (native.$queryRaw !== query || native.$executeRaw !== execute || request.actor !== actor || requestFingerprint(request) !== pin
        || actor.audience !== "operator" || request.actionVersion !== action.version)
        return fail("denied", "承运原结果调用或原 Native 已变化");
    };
    assertRequest();
    if (frames.has(native)) return fail("denied", "承运原结果授权回调不能嵌套绑定");
    // 只由原平台委托核已派发的原规则和尝试；不靠 actor 字段自行认证。
    return delegation.withDelegate(native, identities, { action, invocation: request, purpose }, async user => {
      if (stage === "execute") {
        const execution = await readAutomationExecution(native, tenantId, request.executionId, true);
        assertRequest();
        if (!execution || execution.id !== request.executionId || execution.tenantId !== tenantId || execution.status !== "running"
          || request.attempt < 1 || execution.attempt !== request.attempt || !execution.dispatchedAt || !execution.claimToken || !execution.leaseUntil)
          return fail("denied", "执行收据须沿已派发且持原领取的同一次执行");
      }
      const scope = async (user: SystemUserRow) => {
        assertRequest();
        if (user.tenantId !== tenantId || user.id !== userId) return fail("denied", "当前主体不属于原执行");
        const access = await project(native, user, purpose, "operator", "carrier-integrations:read");
        assertRequest();
        if (access.tenantId !== tenantId || access.userId !== userId || access.principal.tenantId !== tenantId
          || access.principal.subjectId !== userId || access.principal.audience !== "operator" || access.supervisionRead
          || !access.carrierPermissions.includes("carrier-integrations:read")) return fail("denied", "当前主体无承运原结果读取权");
        return access;
      };
      const original = await scope(user), principal = original.principal, fingerprint = requestFingerprint(original);
      // 原执行宿主自行持原 Core 写锁；只读取件不先取共享锁再升级。
      if (stage === "read_original_result") await lockMultimodalTenant(native, tenantId, false);
      assertRequest();
      const store = createPostgresMultimodalRepository(native, tenantId, false);
      const revalidate = async () => {
        frame.assert();
        const latest = await currentUser(userId, native);
        await delegation.assertCurrent(native, latest, actor, purpose);
        if (!latest || requestFingerprint(await scope(latest)) !== fingerprint)
          return fail("denied", "当前承运权限或业务范围已变化");
        frame.assert();
      };
      const access = { ...original, revalidate }, context = { native, tenantId, store, principal, access };
      const frame = { request, stage, context, assert() {
        assertRequest();
        if (frames.get(native) !== frame || context.native !== native || context.store !== store || context.access !== access
          || context.principal !== principal || context.tenantId !== tenantId || !Object.is(multimodalNative(store), native)
          || access.revalidate !== revalidate || requestFingerprint(access) !== fingerprint)
          return fail("denied", "承运原结果已离开原主体和只读事务");
      } };
      if (frames.has(native)) return fail("denied", "承运原结果授权回调不能嵌套绑定");
      frames.set(native, frame);
      try { frame.assert(); const result = await work(native); await revalidate(); return result; }
      finally { frames.delete(native); }
    });
  }

  async function contextIn(native: Native, request: AutomationAuthorityRequest, purpose: "original_receipt") {
    const frame = frames.get(native);
    if (!frame || frame.stage !== "read_original_result" || frame.request !== request || purpose !== "original_receipt") return fail("denied", "缺少本次承运原结果委托上下文");
    frame.assert();
    return frame.context;
  }
  async function executeContextIn(native: Native, request: AutomationAuthorityRequest) {
    const frame = frames.get(native);
    if (!frame || frame.stage !== "execute" || frame.request !== request) return fail("denied", "缺少本次原执行主体上下文");
    frame.assert();
    return frame.context;
  }
  /** 自动化引擎复权后才构造完整调用；只比对原授权定位，仍须在同一阶段回调内。 */
  async function invocationContextIn(native: Native, invocation: AutomationActionInvocation, stage: ReceiptStage = "read_original_result") {
    const frame = frames.get(native);
    if (!frame || frame.stage !== stage) return fail("denied", "缺少本次对应阶段的承运委托上下文");
    frame.assert();
    if (authorityKey(frame.request) !== authorityKey(invocation)) return fail("denied", "本次执行调用与原授权定位不符");
    return frame.context;
  }
  return Object.freeze({
    readIn: <T>(native: Native, request: AutomationAuthorityRequest, work: (native: Native) => Promise<T>) =>
      inReceiptStage(native, request, "read_original_result", work),
    /** 接原 execute 的 Native 回调；不建立事务、不授业务写入。 */
    executeIn: <T>(native: Native, request: AutomationAuthorityRequest, work: (native: Native) => Promise<T>) =>
      inReceiptStage(native, request, "execute", work),
    contextIn, executeContextIn, invocationContextIn
  });
}
