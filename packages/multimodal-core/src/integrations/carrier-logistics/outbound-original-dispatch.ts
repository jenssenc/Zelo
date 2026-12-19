/** 只回读已派发的原请求供本地 resolveIn 核对；不授派发权，不准备、执行、重发或连接厂商。 */
import type { AutomationActionInvocation } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { readAutomationExecution, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { multimodalNative } from "../../postgres";
import { outboundResultBasisIn } from "../carrier-outbound-results/basis";
import { PostgresCarrierOutboundResultRepository } from "../carrier-outbound-results/postgres";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CarrierConnection, CarrierReference } from "../carriers/contracts";
import type { CarrierOutboundContext, CarrierOutboundMessage } from "../carriers/outbound";
import { fail } from "../carriers/rules";
import type { LogisticsAuthority } from "./authority";
import type { CarrierOriginalReadContext } from "./outbound-original-resolvers";
import { assertLogisticsFields } from "./queries";

type OriginalNative = CarrierSourceNative & AutomationTransaction;
type ReceiptStage = "read_original_result" | "execute";

export function createCarrierOriginalDispatchLoader<Native extends OriginalNative>(options: {
  action: ReturnType<typeof CarrierReference.parse>;
  /** 与 resolveIn 共用当前原委托回调；仅接受该回调中的实际执行调用。 */
  invocationContextIn(native: Native, invocation: AutomationActionInvocation, stage: ReceiptStage): Promise<CarrierOriginalReadContext<Native>>;
  logistics: Pick<LogisticsAuthority<Native>, "memberIn">;
}) {
  const action = Object.freeze(CarrierReference.parse(options.action));
  const contextIn = options.invocationContextIn.bind(options), memberIn = options.logistics.memberIn.bind(options.logistics);
  return async function loadOriginalDispatchIn(native: Native, invocation: AutomationActionInvocation,
    purpose: ReceiptStage): Promise<CarrierOutboundContext> {
    if (purpose !== "read_original_result" && purpose !== "execute" || invocation.actionVersion !== action.version || invocation.attempt < 1)
      return fail("denied", "只可读取本动作已派发的原承运请求");
    const requestHash = requestFingerprint(invocation), context = await contextIn(native, invocation, purpose);
    const { store, access, principal, tenantId } = context, revalidate = access.revalidate;
    const scopeHash = requestFingerprint({ principal, access });
    const assert = () => {
      if (requestFingerprint(invocation) !== requestHash || context.native !== native || context.store !== store
        || !Object.is(multimodalNative(store), native) || context.tenantId !== tenantId || context.access !== access || context.principal !== principal
        || requestFingerprint({ principal, access }) !== scopeHash || access.revalidate !== revalidate || typeof revalidate !== "function"
        || tenantId !== invocation.actor.tenantId || access.tenantId !== tenantId || access.userId !== invocation.actor.userId
        || principal.tenantId !== tenantId || principal.subjectId !== access.userId || principal.audience !== "operator"
        || access.supervisionRead || !access.carrierPermissions.includes("carrier-integrations:read"))
        return fail("denied", "读取原派发须保留本次 Native 与当前承运主体");
    };
    const read = async <T>(work: () => PromiseLike<T>) => { assert(); const value = await work(); assert(); return value; };
    await read(() => revalidate!.call(access));
    const repository = new PostgresCarrierOutboundResultRepository(native, tenantId, false);
    const command = await read(() => repository.commandRequestForExecution(invocation.executionId));
    const event = await read(() => repository.eventRequestForExecution(invocation.executionId));
    if (command && event) return fail("operation_conflict", "原执行同时关联命令与事件准备");
    const prepared = command ?? event;
    if (!prepared) return fail("state_conflict", "未找到本次执行的原承运准备记录");
    const binding = prepared.binding;
    if (binding.tenantId !== tenantId || binding.actorId !== access.userId || binding.executionId !== invocation.executionId
      || binding.actionKey !== invocation.actionKey || binding.ruleId !== invocation.ruleId || binding.ruleVersion !== invocation.ruleVersion
      || binding.ruleHash !== invocation.ruleHash || requestFingerprint(binding.action) !== requestFingerprint(action))
      return fail("denied", "原承运准备与当前授权的执行或动作不符");
    const historical = await read(() => store.carriers.version(binding.connectionId, binding.connectionRevision));
    const current = await read(() => store.carriers.connection(binding.connectionId));
    if (!current || !historical || current.tenantId !== tenantId || historical.tenantId !== tenantId
      || current.id !== binding.connectionId || historical.id !== binding.connectionId || historical.revision !== binding.connectionRevision
      || current.enterpriseId !== binding.enterpriseId || historical.enterpriseId !== binding.enterpriseId || historical.direction === "inbound")
      return fail("denied", "当前企业与固定连接版本不符");
    const connection = CarrierConnection.parse(historical);
    // 原号恢复可查旧目标；原执行不能借历史配置越过停用、修订或映射变化。
    if (purpose === "execute" && (current.state !== "active" || requestFingerprint(current) !== requestFingerprint(connection)))
      return fail("revision_conflict", "当前连接不是原派发准备的启用版本");
    for (const item of [connection, current]) assertLogisticsFields(item, "logistics.result.read", ["result"]);
    const message: CarrierOutboundMessage = command ? { kind: "command", value: command.message } : { kind: "event", value: event!.message };
    const type = message.kind === "command" ? message.value.object.type : message.value.event.object.objectType;
    if (type !== "commission" && type !== "waybill" && type !== "trip") return fail("denied", "不属于已接线的委托应答或运单结果");
    await read(() => memberIn(context, binding.enterpriseId, access.userId, type, type === "commission" ? "plans" : "waybills"));
    const original: CarrierOutboundContext = { message, connection, executionId: binding.executionId, actionKey: binding.actionKey,
      approval: { state: "ready", reference: prepared.approvalReference } };
    const originalHash = requestFingerprint(original);
    if (prepared.preparationHash !== originalHash) return fail("state_conflict", "原报文、批准或历史连接无法还原固定准备");
    const observed = await read(() => outboundResultBasisIn(context, original, invocation, { purpose }, action));
    // 原 basis 已锁同一次领取；仍须将准备摘要与 AsyncJob 的已派发事实逐项相对。
    const dispatched = await read(() => readAutomationExecution(native, tenantId, invocation.executionId));
    if (observed.attempt !== invocation.attempt || requestFingerprint(observed.binding) !== requestFingerprint(binding)
      || !dispatched || dispatched.id !== binding.executionId || dispatched.tenantId !== tenantId || !dispatched.dispatchedAt
      || dispatched.attempt !== observed.attempt || dispatched.fence !== observed.fence
      || dispatched.preparationHash !== prepared.preparationHash || dispatched.approvalReference !== prepared.approvalReference
      || requestFingerprint(original) !== originalHash) return fail("state_conflict", "原准备与本次派发证据不一致");
    await read(() => revalidate!.call(access));
    return original;
  };
}
