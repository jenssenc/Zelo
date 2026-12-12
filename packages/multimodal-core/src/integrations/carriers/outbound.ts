/** 原automation动作参加者；厂商仅静态适配，派发/尝试/重试权仍在原AsyncJob，unknown只查原目标原号。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CoreEventFieldNameSchema, CoreEventNameSchema, CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import type { AutomationActionInvocation, AutomationActionOutcome, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { CarrierBusinessOutcome, CarrierCommand, CarrierQuery, CarrierQueryResult, CarrierReference, type CarrierActionResponsibility, type CarrierConnection } from "./contracts";
import { commandDigest, connectionAuthority, fail, unavailable } from "./rules";

export const CarrierOutboundEvent = z.object({ schemaVersion: z.literal("carrier-business-v1"), operationId: Id,
  connection: z.object({ id: Id, version: Revision }).strict(), mappingVersion: Revision, event: CoreEventEnvelopeSchema,
  sourceSystems: z.array(CoreEventNameSchema).min(1).max(8), fields: z.array(CoreEventFieldNameSchema).max(64) }).strict();
export type CarrierOutboundEvent = z.infer<typeof CarrierOutboundEvent>;
export const CarrierRemoteResult = z.object({ operationId: Id, technical: z.enum(["received", "not_received", "unknown"]),
  business: CarrierBusinessOutcome.nullable(), evidenceReference: PlatformId.nullable() }).strict();
export type CarrierRemoteResult = z.infer<typeof CarrierRemoteResult>;
export type CarrierOutboundMessage = { kind: "command"; value: CarrierCommand } | { kind: "event"; value: CarrierOutboundEvent };
export interface CarrierVendorAdapter {
  readonly target: z.infer<typeof CarrierReference>;
  readonly capabilities: readonly { operation: string; version: number; kind: "command" | "query" | "event"; fields: readonly string[];
    input?: z.ZodTypeAny; responsibility?: CarrierActionResponsibility }[];
  /** 宿主原受控HTTP/凭据/网络边界；只能访问target引用的固定HTTPS目标，不能读取报文URL。 */
  send(message: CarrierOutboundMessage, policy: CarrierVendorPolicy): Promise<CarrierRemoteResult>;
  readOriginal(input: { operationId: string; connection: { id: string; version: number } }, policy: CarrierVendorPolicy): Promise<CarrierRemoteResult>;
  query?(input: CarrierQuery, policy: CarrierVendorPolicy): Promise<CarrierQueryResult>;
}
export type CarrierVendorPolicy = { target: z.infer<typeof CarrierReference>; credentialReference: z.infer<typeof CarrierReference>;
  timeoutSeconds: number; perMinute: number; tenantId: string; enterpriseId: string };
export interface CarrierOutboundContext {
  /** 从原execution/job保存的准确版本读取；read_original_result不得替换为当前目标。 */
  connection: CarrierConnection; message: CarrierOutboundMessage;
  executionId: string; actionKey: string; approval: { state: "ready" | "waiting"; reference: string | null };
}
export type CarrierOutboundObservation = { purpose: "execute" | "read_original_result" };
export interface CarrierOutboundAuthority<Native extends AutomationTransaction> {
  withCurrentAuthority: CoreAutomationActionParticipant<Native>["withCurrentAuthority"];
  /** 来源、范围、字段、企业关系、原批准及原派发围栏逐次核验；原事件事务已提交才允许execute。 */
  loadIn(native: Native, invocation: AutomationActionInvocation, purpose: "prepare" | "execute" | "read_original_result"): Promise<CarrierOutboundContext>;
  /** 原prepare事务提交前固定已核命令/事件；派发后的prepare只能校验既有请求，不能补造发送前依据。 */
  recordPreparedIn?(native: Native, context: CarrierOutboundContext, invocation: AutomationActionInvocation,
    prepared: { preparationHash: string; approvalReference: string | null }): Promise<void>;
  /** 回执参加原领域服务及原operations，外部已付/已签收不能直接覆盖本地状态。 */
  applyResultIn(native: Native, context: CarrierOutboundContext, invocation: AutomationActionInvocation, result: CarrierRemoteResult, observation: CarrierOutboundObservation): Promise<CarrierBusinessOutcome>;
}
function identity(message: CarrierOutboundMessage) {
  if (message.kind === "command") { const value = CarrierCommand.parse(message.value);
    if (commandDigest(value) !== value.requestDigest || value.source.system !== "multimodal-platform" || value.cause.systems.at(-1) !== value.source.system
      || new Set(value.cause.systems).size !== value.cause.systems.length) fail("state_conflict", "出站命令来源、因果链或摘要不符");
    return { value, operation: value.capability.id, version: value.capability.version, operationId: value.operationId, fields: undefined }; }
  const value = CarrierOutboundEvent.parse(message.value);
  if (value.event.coreId !== "multimodal" || value.sourceSystems.at(-1) !== "multimodal-platform") fail("state_conflict", "出站事件来源不符");
  if (Object.keys(value.event.payload).some(field => !value.fields.includes(field))) fail("denied", "出站事件含未声明字段");
  return { value, operation: value.event.type, version: value.event.version, operationId: value.operationId, fields: value.fields };
}
/** 仅创建静态原动作参加者，不创建规则、作业、worker或网络连接。缺适配prepare返回真实拒绝。 */
export function createCarrierAutomationParticipant<Native extends AutomationTransaction>(options: {
  actionId: string; version: number; authority: CarrierOutboundAuthority<Native>; adapters: readonly CarrierVendorAdapter[];
}): CoreAutomationActionParticipant<Native> {
  CoreEventNameSchema.parse(options.actionId); Revision.parse(options.version);
  const adapters = new Map(options.adapters.map(value => [`${value.target.id}:${value.target.version}`, value]));
  if (adapters.size !== options.adapters.length) throw new Error("carrier_static_target_duplicate");
  const inspect = (context: CarrierOutboundContext, invocation: AutomationActionInvocation, historical: boolean) => {
    const connection = context.connection, message = identity(context.message);
    if (invocation.actionVersion !== options.version || connection.tenantId !== invocation.actor.tenantId || context.executionId !== invocation.executionId || context.actionKey !== invocation.actionKey
      || message.value.connection.id !== connection.id || message.value.connection.version !== connection.revision || message.value.mappingVersion !== connection.mappingVersion) fail("denied", "原作业、连接版本或映射不符");
    if (!historical && (connection.state !== "active" || connection.direction === "inbound")) fail("state_conflict", "此原连接未启用出站");
    if (!connection.target || !connection.credentialReference) return unavailable("原出站目标及企业授权");
    if (context.message.kind === "event" && (context.message.value.sourceSystems.includes(connection.sourceSystem) || new Set(context.message.value.sourceSystems).size !== context.message.value.sourceSystems.length || context.message.value.event.tenantId !== connection.tenantId)) fail("state_conflict", "事件不能回送来源或跨租户发送");
    if (context.message.kind === "command" && context.message.value.cause.systems.includes(connection.sourceSystem)) fail("state_conflict", "命令不能回送因果链中的来源系统");
    const declared = connection.capabilities.find(cap => cap.kind === context.message.kind && cap.operation === message.operation && cap.version === message.version);
    if (!declared) return fail("denied", "出站能力未授权");
    if (message.fields?.some(field => !declared.fields.includes(field))) fail("denied", "出站字段未授权");
    if (context.message.kind === "command" && declared.fields.some(field => connectionAuthority(connection, declared.domain, declared.operation, field)?.authority !== "carrier")) fail("state_conflict", "不能向非主办系统发送经营命令");
    const adapter = adapters.get(`${connection.target.id}:${connection.target.version}`), implementation = adapter?.capabilities.find(cap => cap.kind === declared.kind && cap.operation === declared.operation && cap.version === declared.version);
    if (!adapter || !implementation || declared.fields.some(field => !implementation.fields.includes(field))) return undefined;
    if (context.message.kind === "command") {
      if (!implementation.input || !implementation.responsibility) return undefined;
      if (declared.fields.some(field => connectionAuthority(connection, declared.domain, declared.operation, field)?.[implementation.responsibility!.kind] !== implementation.responsibility!.side))
        fail("state_conflict", "出站动作创建、审批、确认或纠正责任与原登记不符");
      if (requestFingerprint(implementation.input.parse(context.message.value.payload)) !== requestFingerprint(context.message.value.payload)) fail("state_conflict", "出站载荷须符合原领域规范化schema");
    }
    const policy: CarrierVendorPolicy = { tenantId: connection.tenantId, enterpriseId: connection.enterpriseId, target: connection.target, credentialReference: connection.credentialReference, timeoutSeconds: connection.timeoutSeconds, perMinute: connection.perMinute };
    return { adapter, policy, operationId: message.operationId, hash: requestFingerprint({ message: context.message, connection, executionId: context.executionId, actionKey: context.actionKey, approval: context.approval }) };
  };
  const outcome = async (native: Native, context: CarrierOutboundContext, invocation: AutomationActionInvocation, raw: unknown, purpose: CarrierOutboundObservation["purpose"]): Promise<AutomationActionOutcome> => {
    const result = CarrierRemoteResult.parse(raw), operationId = identity(context.message).operationId;
    if (result.operationId !== operationId || result.business && result.business.originalOperationId !== operationId) fail("operation_conflict", "对方原收据与原操作不符");
    const reference = { type: "carrier-operation", id: operationId };
    // 技术ACK与业务受理仍须原结果核对；只有原领域参加者能核定本平台最终业务结果。
    const business = CarrierBusinessOutcome.parse(await options.authority.applyResultIn(native, context, invocation, result, { purpose }));
    if (business.originalOperationId !== operationId) fail("operation_conflict", "原领域返回了其他操作结果");
    if (business.state === "completed" && result.technical === "received" && result.evidenceReference && result.business?.state === "completed") return { state: "succeeded", reference };
    if (business.state === "rejected" && result.technical === "received" && result.evidenceReference && result.business?.state === "rejected") return { state: "failed", reference, code: business.code ?? "carrier-business-rejected" };
    return { state: "unknown", reference };
  };
  return { coreId: "multimodal", actionId: options.actionId, version: options.version,
    withCurrentAuthority: options.authority.withCurrentAuthority.bind(options.authority),
    async prepare(native, invocation) {
      const context = await options.authority.loadIn(native, invocation, "prepare"), item = inspect(context, invocation, false);
      if (!item) return { state: "rejected", code: "carrier-not-connected" };
      if (context.approval.state === "waiting") { if (!context.approval.reference) fail("state_conflict", "缺少原批准引用"); return { state: "waiting_approval", approvalReference: context.approval.reference!, code: "carrier-original-approval-required" }; }
      const prepared = { preparationHash: item.hash, approvalReference: context.approval.reference };
      await options.authority.recordPreparedIn?.(native, context, invocation, prepared);
      return { state: "ready", ...prepared };
    },
    async execute(native, invocation, prepared) {
      const context = await options.authority.loadIn(native, invocation, "execute"), item = inspect(context, invocation, false);
      if (!item) return unavailable("原静态厂商适配");
      if (context.approval.state !== "ready" || item.hash !== prepared.preparationHash || context.approval.reference !== prepared.approvalReference) fail("state_conflict", "派发前原内容或批准已变化");
      await options.authority.recordPreparedIn?.(native, context, invocation, { preparationHash: item.hash, approvalReference: context.approval.reference });
      return outcome(native, context, invocation, await item.adapter.send(context.message, item.policy), "execute");
    },
    async readOriginalResult(native, invocation) {
      const context = await options.authority.loadIn(native, invocation, "read_original_result"), item = inspect(context, invocation, true);
      if (!item) return { state: "unknown", reference: { type: "carrier-operation", id: identity(context.message).operationId } };
      return outcome(native, context, invocation, await item.adapter.readOriginal({ operationId: item.operationId, connection: { id: context.connection.id, version: context.connection.revision } }, item.policy), "read_original_result");
    }
  };
}
