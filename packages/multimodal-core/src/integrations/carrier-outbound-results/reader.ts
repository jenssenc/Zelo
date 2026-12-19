/** 只读原请求、双方观察、AsyncJob和操作索引；不要求业务执行器，也不生成缺失的业务结果。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AutomationRuleDefinitionSchema } from "@rental-os/core-contracts/automation";
import { automationDefinitionHash, parseAutomationJson, readAutomationExecution, readAutomationVersion, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { Id } from "../../enterprise-contracts";
import type { CarrierOutbox } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import { fail } from "../carriers/rules";
import { OutboundCommandResult, OutboundResultSnapshot, PersistedOutboundResult, PreparedOutboundEvent, type OutboundCommandWindow, type OutboundResultBinding } from "./contracts";
import type { OutboundResultReadOptions } from "./ports";
import { PostgresCarrierOutboundResultRepository } from "./postgres";
import { originalReceiptIndexIn } from "./receipts";
import { createPreparedOutboundReader } from "./requests";
import { createCommandRelations } from "./relations";
const originalReference = z.object({ type: z.literal("carrier-operation"), id: Id }).strict();

export function createCarrierOutboundResultReader<Native extends AutomationTransaction>(options: OutboundResultReadOptions<Native> = {}) {
  const repository = (context: CarrierContext<Native>, write: boolean) => {
    if (write) return fail("denied", "原出站查询不能写入请求或结果");
    const result = options.repositoryIn?.(context, false) ?? new PostgresCarrierOutboundResultRepository(context.native, context.tenantId, false);
    if (result.native !== context.native || result.tenantId !== context.tenantId || "$transaction" in context.native)
      return fail("denied", "出站结果仓储必须属于同一原Native");
    return result;
  };
  const requests = createPreparedOutboundReader(repository);
  const bindingExecutionIn = async (context: CarrierContext<Native>, b: OutboundResultBinding) => {
    const execution = await readAutomationExecution(context.native, context.tenantId, b.executionId);
    if (!execution) return undefined;
    if (execution.tenantId !== b.tenantId || execution.id !== b.executionId || b.jobId !== execution.id || execution.actionKey !== b.actionKey
      || execution.eventId !== b.eventId || execution.ruleId !== b.ruleId || execution.ruleVersion !== b.ruleVersion)
      return fail("state_conflict", "原出站结果与执行、作业或规则关联不符");
    const rule = await readAutomationVersion(context.native, context.tenantId, b.ruleId, b.ruleVersion), definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(rule.definition));
    if (rule.tenantId !== b.tenantId || rule.ruleId !== b.ruleId || rule.version !== b.ruleVersion || rule.delegateUserId !== b.actorId
      || rule.definitionHash !== b.ruleHash || automationDefinitionHash(definition) !== b.ruleHash || definition.action.kind !== "core"
      || definition.action.coreId !== "multimodal" || definition.action.id !== b.action.id || definition.action.version !== b.action.version)
      return fail("state_conflict", "原出站结果的规则、办理人或动作版本不符");
    const result = parseAutomationJson<{ originalResult?: unknown } | null>(execution.result), reference = originalReference.safeParse(result?.originalResult);
    if (result?.originalResult != null && !reference.success || reference.success && reference.data.id !== b.operationId)
      return fail("state_conflict", "原作业结果引用不符，不能替换原出站号");
    return execution;
  };
  const outboundResultIn = async (context: CarrierContext<Native>, outbox: CarrierOutbox, operationId: string): Promise<PersistedOutboundResult | undefined> => {
    if (outbox.tenantId !== context.tenantId) return fail("denied", "原出站不属于当前租户");
    const store = repository(context, false), raw = await store.read(operationId);
    if (!raw) return undefined;
    const value = OutboundResultSnapshot.parse(raw);
    const b = value.binding;
    if (b.kind !== "event" || b.operationId !== operationId || b.tenantId !== context.tenantId || b.enterpriseId !== outbox.enterpriseId
      || b.connectionId !== outbox.connectionId || b.connectionRevision !== outbox.connectionRevision || b.outboxId !== outbox.id || b.eventId !== outbox.eventId
      || b.executionId !== outbox.executionId || b.jobId !== outbox.jobId || b.actionKey !== outbox.actionKey || requestFingerprint(b.target) !== requestFingerprint(outbox.target))
      return fail("state_conflict", "原出站与双方结果的持久关联不符");
    const execution = await bindingExecutionIn(context, b);
    // 后续尝试或原引擎已核待重试仍须保留原观察；当前派发与业务结论由消费者另核。
    if (!execution || execution.attempt < value.attempt || execution.fence < value.fence) return undefined;
    // 独立读取也须核发送前依据；不能依赖外层页面已经检查过原准备和批准。
    const request = await store.eventRequest(operationId);
    if (request) {
      const prepared = PreparedOutboundEvent.parse(request);
      if (requestFingerprint(prepared.binding) !== requestFingerprint(b) || execution.dispatchedAt && (execution.preparationHash !== prepared.preparationHash
        || execution.approvalReference !== prepared.approvalReference))
        return fail("state_conflict", "原出站结果与发送前准备或批准不符");
    }
    if (value.domainReceipt) { const index = await originalReceiptIndexIn(context.native, context.tenantId, operationId);
      if (!index || requestFingerprint(index) !== requestFingerprint(value.domainReceipt)) return undefined; }
    return PersistedOutboundResult.parse({ tenantId: b.tenantId, enterpriseId: b.enterpriseId, connectionId: b.connectionId, connectionRevision: b.connectionRevision,
      outboxId: b.outboxId, executionId: b.executionId, jobId: b.jobId, actionKey: b.actionKey, operationId,
      attempt: value.attempt, fence: value.fence, recordedAt: value.recordedAt, remote: value.remote, local: value.local });
  };
  const outboundResultForIn = async (context: CarrierContext<Native>, outbox: CarrierOutbox) => {
    if (outbox.tenantId !== context.tenantId || !outbox.executionId) return undefined;
    const operationId = await repository(context, false).operationForOutbox(outbox.id, outbox.executionId);
    return operationId ? outboundResultIn(context, outbox, operationId) : undefined;
  };
  const commandResultIn = async (context: CarrierContext<Native>, connectionId: string, operationId: string): Promise<OutboundCommandResult | undefined> => {
    const store = repository(context, false), value = await store.read(operationId), prepared = await store.commandRequest(operationId);
    if (!value && !prepared) return undefined;
    const b = prepared?.binding ?? value!.binding;
    if (b.tenantId !== context.tenantId || b.connectionId !== connectionId || b.operationId !== operationId || b.kind !== "command")
      return fail("denied", "原命令结果不属于此连接");
    const firstRecordedAt = prepared?.preparedAt ?? await store.firstRecordedAt(operationId), execution = await bindingExecutionIn(context, b);
    // 原作业后续尝试或经原引擎核定的待重试不能抹掉已持久观察；消费者须区分其所属尝试。
    if (!firstRecordedAt || !execution || value && (execution.attempt < value.attempt || execution.fence < value.fence)) return undefined;
    if (prepared && execution.dispatchedAt && (execution.preparationHash !== prepared.preparationHash || execution.approvalReference !== prepared.approvalReference))
      return fail("state_conflict", "原命令派发准备与批准关联不符");
    if (value?.domainReceipt) { const index = await originalReceiptIndexIn(context.native, context.tenantId, operationId);
      if (!index || requestFingerprint(index) !== requestFingerprint(value.domainReceipt)) return undefined; }
    return OutboundCommandResult.parse({ firstRecordedAt, binding: b, prepared: prepared ?? null, snapshot: value ?? null });
  };
  const commandResultsIn = async (context: CarrierContext<Native>, connectionId: string, from: string, cutoffAt: string): Promise<OutboundCommandWindow> => {
    if (!Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(cutoffAt)) || Date.parse(from) >= Date.parse(cutoffAt)
      || Date.parse(cutoffAt) - Date.parse(from) > 31 * 86400000) return fail("state_conflict", "命令结果历史窗口须在31日以内");
    const source = await repository(context, false).commandOperations(connectionId, from, cutoffAt), selected = source.slice(0, 1000), rows: OutboundCommandResult[] = [];
    if (new Set(source.map(item => item.operationId)).size !== source.length || source.some(item => !Number.isFinite(Date.parse(item.firstRecordedAt))
      || Date.parse(item.firstRecordedAt) < Date.parse(from) || Date.parse(item.firstRecordedAt) >= Date.parse(cutoffAt))) return fail("state_conflict", "原命令结果窗口索引不符");
    let complete = source.length <= 1000;
    for (const item of selected) { const row = await commandResultIn(context, connectionId, item.operationId);
      if (!row) { complete = false; continue; }
      if (Date.parse(row.firstRecordedAt) !== Date.parse(item.firstRecordedAt)) return fail("state_conflict", "原命令首个观察时间不符");
      rows.push(row);
    }
    return { rows, complete, sourceCount: selected.length };
  };
  const commandResultsForEventIn = createCommandRelations(repository, commandResultIn);
  return { ...requests, outboundResultIn, outboundResultForIn, commandResultIn, commandResultsIn, commandResultsForEventIn };
}
