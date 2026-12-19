import { readMultimodalPlatformFact } from "../../platform-facts";
/** 原结果入库前锁读原AsyncJob及准确规则/连接/事件；不接受调用方自行拼接作业引用。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AutomationRuleDefinitionSchema, type AutomationActionInvocation } from "@rental-os/core-contracts/automation";
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { automationDefinitionHash, parseAutomationJson, readAutomationExecution, readAutomationVersion,
  type AutomationTransaction, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { CarrierCommand } from "../carriers/contracts";
import { CarrierOutboundEvent, type CarrierOutboundContext, type CarrierOutboundObservation } from "../carriers/outbound";
import type { CarrierContext } from "../carriers/ports";
import { commandDigest, fail } from "../carriers/rules";
import { OutboundResultBinding } from "./contracts";
import { originalReceiptIndexIn } from "./receipts";
export async function outboundResultBasisIn<Native extends AutomationTransaction>(context: CarrierContext<Native>,
  original: CarrierOutboundContext, invocation: AutomationActionInvocation, observation: CarrierOutboundObservation | { purpose: "prepare" }, action: { id: string; version: number }) {
  const { connection } = original, message = original.message.kind === "event" ? CarrierOutboundEvent.parse(original.message.value) : CarrierCommand.parse(original.message.value);
  if (context.tenantId !== invocation.actor.tenantId || invocation.actor.audience !== "operator" || connection.tenantId !== context.tenantId
    || original.executionId !== invocation.executionId || original.actionKey !== invocation.actionKey || message.connection.id !== connection.id
    || message.connection.version !== connection.revision || message.mappingVersion !== connection.mappingVersion || !connection.target
    || !["prepare", "execute", "read_original_result"].includes(observation.purpose)) return fail("denied", "出站观察的原主体、连接或作业不符");
  const savedConnection = await context.store.carriers.version(connection.id, connection.revision);
  if (!savedConnection || requestFingerprint(savedConnection) !== requestFingerprint(connection)) return fail("state_conflict", "原出站连接版本缺失或变化");
  const execution = await readAutomationExecution(context.native, context.tenantId, invocation.executionId, true), now = await serviceClock(context.native);
  if (!execution || execution.tenantId !== context.tenantId || execution.id !== invocation.executionId || execution.actionKey !== invocation.actionKey
    || execution.ruleId !== invocation.ruleId || execution.ruleVersion !== invocation.ruleVersion || execution.attempt !== invocation.attempt
    || invocation.attempt < 0 || observation.purpose !== "prepare" && (invocation.attempt < 1 || !execution.dispatchedAt)
    || !execution.claimToken || !execution.leaseUntil || execution.leaseUntil <= now
    || !["running", "unknown", "cancel_requested"].includes(execution.status) || observation.purpose !== "read_original_result" && execution.status !== "running")
    return fail("state_conflict", "原作业尝试、派发或当前领取依据失效");
  const version = await readAutomationVersion(context.native, context.tenantId, invocation.ruleId, invocation.ruleVersion), definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
  if (version.tenantId !== context.tenantId || version.delegateUserId !== invocation.actor.userId || version.ruleId !== invocation.ruleId || version.version !== invocation.ruleVersion
    || version.definitionHash !== invocation.ruleHash || version.definitionHash !== automationDefinitionHash(definition)
    || definition.action.kind !== "core" || definition.action.coreId !== "multimodal" || definition.action.id !== action.id
    || definition.action.version !== action.version || invocation.actionVersion !== action.version
    || (observation.purpose !== "prepare" || execution.dispatchedAt) && execution.approvalReference !== original.approval.reference)
    return fail("state_conflict", "原规则、办理主体或批准关联不符");
  let outboxId: string | null = null;
  if (execution.eventId) {
    const rows = await readMultimodalPlatformFact<StoredAutomationEvent[]>(context.native, "integrations.carrier_outbound_results.basis.1", [context.tenantId, execution.eventId]);
    if (rows.length !== 1) return fail("state_conflict", "原作业事件缺失或重复");
    const saved = rows[0], event = CoreEventEnvelopeSchema.parse(parseAutomationJson(saved.envelope));
    if (saved.state !== "recorded" || !saved.receiptReference || saved.id !== execution.eventId || saved.tenantId !== context.tenantId
      || saved.coreId !== "multimodal" || saved.eventType !== event.type || saved.eventVersion !== event.version
      || event.id !== saved.id || event.tenantId !== context.tenantId || event.coreId !== "multimodal" || event.object.tenantId !== context.tenantId
      || event.object.coreId !== "multimodal" || saved.fingerprint !== requestFingerprint(event)
      || !invocation.event || invocation.event.id !== event.id || definition.trigger.kind !== "event" || definition.trigger.coreId !== event.coreId
      || definition.trigger.type !== event.type || definition.trigger.version !== event.version) return fail("state_conflict", "原事件尚未形成可核的领域事实");
    if (!await originalReceiptIndexIn(context.native, context.tenantId, saved.receiptReference)) return fail("state_conflict", "原事件领域收据尚未持久");
    if (original.message.kind === "event") {
      const value = CarrierOutboundEvent.parse(message), row = await context.store.carriers.outboxEvent(connection.id, event.id);
      const { payload: _payload, ...eventHead } = event, { payload, ...messageHead } = value.event;
      if (!row || row.tenantId !== context.tenantId || row.enterpriseId !== connection.enterpriseId || row.connectionId !== connection.id || row.connectionRevision !== connection.revision
        || row.executionId !== execution.id || row.jobId !== execution.id || row.actionKey !== execution.actionKey || row.disposition !== "ready"
        || row.eventId !== event.id || row.eventType !== event.type || row.eventVersion !== event.version || row.objectId !== event.object.objectId
        || row.objectRevision !== event.object.revision || row.rootEventId !== event.rootEventId || row.causeEventId !== event.causeEventId || row.occurredAt !== event.occurredAt
        || requestFingerprint(row.target) !== requestFingerprint(connection.target) || requestFingerprint(row.fields) !== requestFingerprint(value.fields)
        || requestFingerprint(row.sourceSystems) !== requestFingerprint(value.sourceSystems) || requestFingerprint(eventHead) !== requestFingerprint(messageHead)
        || Object.keys(payload).some(key => !value.fields.includes(key) || requestFingerprint(payload[key]) !== requestFingerprint(event.payload[key])))
        return fail("state_conflict", "原出站、事件投影与作业未准确关联");
      outboxId = row.id;
    }
  } else if (invocation.event || original.message.kind === "event") return fail("state_conflict", "原出站事件不能脱离原作业");
  if (original.message.kind === "command") { const command = CarrierCommand.parse(message);
    if (commandDigest(command) !== command.requestDigest || command.source.system !== "multimodal-platform") return fail("state_conflict", "原出站命令摘要或来源不符"); }
  return { binding: OutboundResultBinding.parse({ tenantId: context.tenantId, enterpriseId: connection.enterpriseId, connectionId: connection.id,
    connectionRevision: connection.revision, operationId: message.operationId, outboxId, executionId: execution.id, jobId: execution.id,
    actionKey: execution.actionKey, kind: original.message.kind, eventId: execution.eventId, target: connection.target, mappingVersion: connection.mappingVersion,
    ruleId: invocation.ruleId, ruleVersion: invocation.ruleVersion, ruleHash: invocation.ruleHash, action, actorId: invocation.actor.userId, messageDigest: requestFingerprint(original.message),
    command: original.message.kind === "command" ? { capability: original.message.value.capability, object: original.message.value.object } : null }),
    attempt: execution.attempt, fence: execution.fence, recordedAt: now.toISOString() };
}
