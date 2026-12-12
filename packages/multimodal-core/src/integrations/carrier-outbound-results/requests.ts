/** 原prepare事务固定命令和事件；派发后只核原请求，不补写准备事实、不创建作业或执行业务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { readAutomationExecution, type AutomationTransaction } from "@rental-os/platform-server/automation";
import type { CarrierOutboundAuthority } from "../carriers/outbound";
import type { CarrierOutbox } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import { fail } from "../carriers/rules";
import { outboundResultBasisIn } from "./basis";
import { PreparedOutboundCommand, PreparedOutboundEvent } from "./contracts";
import type { OutboundResultOptions, OutboundResultRepository } from "./ports";
export function createOutboundRequests<Native extends AutomationTransaction>(options: OutboundResultOptions<Native>,
  repository: (context: CarrierContext<Native>, write: boolean) => OutboundResultRepository<Native>) {
  const recordPreparedIn: NonNullable<CarrierOutboundAuthority<Native>["recordPreparedIn"]> = async (native, original, invocation, prepared) => {
    const context = await options.joinIn(native, invocation.actor.tenantId, true);
    if (context.native !== native || context.tenantId !== invocation.actor.tenantId) return fail("denied", "原出站准备必须参加同一Native");
    if (original.approval.state !== "ready" || prepared.approvalReference !== original.approval.reference
      || prepared.preparationHash !== requestFingerprint({ message: original.message, connection: original.connection,
        executionId: original.executionId, actionKey: original.actionKey, approval: original.approval }))
      return fail("state_conflict", "原出站尚未形成准确的可派发准备");
    const basis = await outboundResultBasisIn(context, original, invocation, { purpose: "prepare" }, { id: options.actionId, version: options.version }),
      store = repository(context, true), existing = original.message.kind === "command"
        ? await store.commandRequest(basis.binding.operationId, true) : await store.eventRequest(basis.binding.operationId, true);
    if (original.message.kind === "command"
      ? await store.eventRequest(basis.binding.operationId) || await store.eventRequestForExecution(invocation.executionId)
      : await store.commandRequest(basis.binding.operationId) || await store.commandRequestForExecution(invocation.executionId))
      return fail("operation_conflict", "同号原请求不能改换命令或事件类型");
    if (existing) {
      if (requestFingerprint(existing.binding) !== requestFingerprint(basis.binding) || existing.preparationHash !== prepared.preparationHash
        || existing.approvalReference !== prepared.approvalReference || requestFingerprint(existing.message) !== requestFingerprint(original.message.value))
        return fail("operation_conflict", "同号原请求、目标或批准已固定，不能替换");
      return;
    }
    const execution = await readAutomationExecution(native, context.tenantId, invocation.executionId);
    if (!execution || execution.dispatchedAt || execution.attempt !== 0 || await store.read(basis.binding.operationId))
      return fail("state_conflict", "已派发或已有尝试，不能补造发送前原请求");
    const value = { binding: basis.binding, preparedAt: basis.recordedAt, message: original.message.value, ...prepared };
    if (original.message.kind === "command") await store.insertCommandRequest(PreparedOutboundCommand.parse(value));
    else await store.insertEventRequest(PreparedOutboundEvent.parse(value));
  };
  return { recordPreparedIn, ...createPreparedOutboundReader(repository) };
}
/** 恢复及历史查询共用原准备读取，不带请求登记或业务执行能力。 */
export function createPreparedOutboundReader<Native extends AutomationTransaction>(
  repository: (context: CarrierContext<Native>, write: boolean) => OutboundResultRepository<Native>
) {
  const checkedRequestIn = async <T extends PreparedOutboundCommand | PreparedOutboundEvent>(context: CarrierContext<Native>, executionId: string, value: T | undefined) => {
    if (!value) return undefined;
    const b = value.binding, execution = await readAutomationExecution(context.native, context.tenantId, executionId);
    if (!execution || execution.tenantId !== b.tenantId || execution.id !== b.executionId || execution.actionKey !== b.actionKey
      || execution.eventId !== b.eventId || execution.ruleId !== b.ruleId || execution.ruleVersion !== b.ruleVersion) return undefined;
    if (execution.dispatchedAt && (execution.preparationHash !== value.preparationHash || execution.approvalReference !== value.approvalReference))
      return fail("state_conflict", "原派发与已存出站准备或批准不符");
    return value;
  };
  const commandRequestIn = async (context: CarrierContext<Native>, executionId: string) =>
    checkedRequestIn(context, executionId, await repository(context, false).commandRequestForExecution(executionId));
  const eventRequestIn = async (context: CarrierContext<Native>, executionId: string) =>
    checkedRequestIn(context, executionId, await repository(context, false).eventRequestForExecution(executionId));
  const outboundRequestIn = async (context: CarrierContext<Native>, outbox: CarrierOutbox) => {
    if (outbox.tenantId !== context.tenantId) return fail("denied", "原出站不属于当前租户");
    if (!outbox.executionId) return undefined;
    const value = await eventRequestIn(context, outbox.executionId);
    if (!value) return undefined;
    const b = value.binding;
    if (b.tenantId !== context.tenantId || b.enterpriseId !== outbox.enterpriseId || b.connectionId !== outbox.connectionId
      || b.connectionRevision !== outbox.connectionRevision || b.outboxId !== outbox.id || b.eventId !== outbox.eventId
      || b.executionId !== outbox.executionId || b.jobId !== outbox.jobId || b.actionKey !== outbox.actionKey
      || requestFingerprint(b.target) !== requestFingerprint(outbox.target)) return fail("state_conflict", "原出站与发送前准备关联不符");
    return value;
  };
  return { commandRequestIn, eventRequestIn, outboundRequestIn };
}
