/** 只读原命令的持久双方观察；逐对象核当前合同/委托，不以结果表授予权限或产生外发。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AutomationRuleDefinitionSchema } from "@rental-os/core-contracts/automation";
import { automationDefinitionHash, parseAutomationJson, readAutomationExecution, readAutomationVersion } from "@rental-os/platform-server/automation";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { Id } from "../../enterprise-contracts";
import type { CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { fail } from "../carriers/rules";
import { OutboundCommandResult } from "../carrier-outbound-results/contracts";
import type { CarrierLogisticsOptions } from "./ports";
import type { LogisticsAuthority, LogisticsFacts } from "./authority";
import type { LogisticsAnchor } from "./contracts";
import { assertLogisticsFields } from "./queries";
import { originalRecordIn } from "./records";
import { exchangeRecordAllowed, transportFamily } from "./record-access";
import { OutboundJob } from "./outbound-contracts";
import { OutboundCommandOriginal, OutboundCommandOriginalQuery, OutboundCommandPage, OutboundCommandQuery, OutboundCommandView } from "./command-contracts";
import { projectBusinessResult } from "./projections";
type Basis<Native extends CarrierSourceNative> = { context: CarrierContext<Native>; connection: CarrierConnection; facts: LogisticsFacts<Native>;
  userId: string; serviceIdentityId?: string; complete: boolean };
const originalReference = z.object({ type: z.literal("carrier-operation"), id: Id }).strict();
export function createCarrierCommandReader<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, authority: LogisticsAuthority<Native>) {
  const basisIn = async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string, anchor: LogisticsAnchor, serviceIdentityId?: string): Promise<Basis<Native>> => {
    if (connection.tenantId !== context.tenantId || serviceIdentityId && connection.serviceIdentityId !== serviceIdentityId) return fail("denied", "当前命令连接不属于此身份");
    assertLogisticsFields(connection, "logistics.result.read", ["result"]);
    const facts = await authority.anchorIn(context, connection, anchor);
    for (const kind of ["plan", "waybill", "handover"] as const) await authority.memberIn(context, connection.enterpriseId, userId, kind);
    return { context, connection, facts, userId, serviceIdentityId, complete: true };
  };
  const inspect = async (basis: Basis<Native>, input: OutboundCommandResult): Promise<OutboundCommandView | undefined> => {
    const raw = OutboundCommandResult.parse(input), snapshot = raw.snapshot, b = raw.binding, { context, connection, facts, userId } = basis;
    if (b.tenantId !== context.tenantId || b.enterpriseId !== connection.enterpriseId || b.connectionId !== connection.id || b.kind !== "command")
      return fail("state_conflict", "原命令结果归属或类型不符");
    const saved = await context.store.carriers.version(connection.id, b.connectionRevision);
    if (!saved) { basis.complete = false; return undefined; }
    if (saved.tenantId !== context.tenantId || saved.enterpriseId !== connection.enterpriseId || saved.id !== connection.id || saved.revision !== b.connectionRevision
      || requestFingerprint(saved.target) !== requestFingerprint(b.target) || saved.mappingVersion !== b.mappingVersion) return fail("state_conflict", "原命令连接版本或目标不符");
    if (basis.serviceIdentityId && saved.serviceIdentityId !== basis.serviceIdentityId) return undefined;
    assertConnectionScope(saved, facts.scope); assertConnectionScope(connection, facts.scope);
    assertLogisticsFields(saved, "logistics.result.read", ["result"]);
    if ([saved, connection].some(value => value.historyFrom && Date.parse(raw.firstRecordedAt) < Date.parse(value.historyFrom))) return undefined;
    const command = b.command, object = command?.object, ref = object && transportFamily(object.type, Boolean(facts.scope.projectId));
    if (!command || !object?.id || !object.expectedRevision) { basis.complete = false; return undefined; }
    if (!ref) return undefined;
    if (!saved.capabilities.some(cap => cap.kind === "command" && cap.operation === command.capability.id && cap.version === command.capability.version))
      return fail("state_conflict", "原命令能力未在历史连接声明");
    const original = await originalRecordIn(facts.source, ref.family, ref.kind, object.id, object.expectedRevision, facts);
    if (!original) { basis.complete = false; return undefined; }
    if (!await exchangeRecordAllowed(context, authority, facts, userId, original)) return undefined;
    // 状态投影也不能带入同次操作中其他合同的结果。
    for (const item of [...(snapshot?.local.records ?? []), ...(snapshot?.remote.business?.records ?? [])]) {
      const family = transportFamily(item.type, Boolean(facts.scope.projectId));
      if (!family) { basis.complete = false; return undefined; }
      const record = await originalRecordIn(facts.source, family.family, family.kind, item.id, item.revision, facts);
      if (!record) { basis.complete = false; return undefined; }
      if (!await exchangeRecordAllowed(context, authority, facts, userId, record)) return undefined;
    }
    const execution = await readAutomationExecution(context.native, context.tenantId, b.executionId);
    if (!execution) { basis.complete = false; return undefined; }
    if (execution.tenantId !== b.tenantId || execution.id !== b.executionId || b.jobId !== execution.id || execution.actionKey !== b.actionKey
      || execution.eventId !== b.eventId || execution.ruleId !== b.ruleId || execution.ruleVersion !== b.ruleVersion
      || snapshot && (execution.attempt < snapshot.attempt || execution.fence < snapshot.fence)) return fail("state_conflict", "原命令与作业或尝试不符");
    if (raw.prepared && execution.dispatchedAt && (execution.preparationHash !== raw.prepared.preparationHash || execution.approvalReference !== raw.prepared.approvalReference))
      return fail("state_conflict", "原命令与已派发准备或批准不符");
    const rule = await readAutomationVersion(context.native, context.tenantId, b.ruleId, b.ruleVersion), definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(rule.definition));
    if (rule.tenantId !== b.tenantId || rule.ruleId !== b.ruleId || rule.version !== b.ruleVersion || rule.delegateUserId !== b.actorId
      || rule.definitionHash !== b.ruleHash || automationDefinitionHash(definition) !== b.ruleHash || definition.action.kind !== "core"
      || definition.action.coreId !== "multimodal" || definition.action.id !== b.action.id || definition.action.version !== b.action.version)
      return fail("state_conflict", "原命令规则、主体或动作版本不符");
    const result = parseAutomationJson<{ originalResult?: unknown } | null>(execution.result), reference = originalReference.safeParse(result?.originalResult);
    if (result?.originalResult != null && !reference.success || reference.success && reference.data.id !== b.operationId)
      return fail("state_conflict", "原命令作业结果引用不符，不能替换原号");
    const job = OutboundJob.parse({ id: execution.id, actionKey: execution.actionKey, state: execution.status, reason: execution.reason,
      attempt: execution.attempt, maxAttempts: execution.maxAttempts, dispatchedAt: execution.dispatchedAt?.toISOString() ?? null,
      finishedAt: execution.finishedAt?.toISOString() ?? null, originalOperationId: b.operationId,
      originalReferenceSource: reference.success ? "job_result" : raw.prepared ? "persisted_outbound_request" : "persisted_outbound_result" });
    const issues: string[] = [];
    let technical: OutboundCommandView["technical"] = snapshot?.remote.technical ?? "unavailable";
    let business: OutboundCommandView["business"] = snapshot?.local.state ?? "unavailable";
    if (!snapshot) issues.push("原命令已保存，尚无原双方结果；派发与执行情况须沿原作业核对");
    else if (execution.attempt !== snapshot.attempt || !execution.dispatchedAt) {
      technical = "unknown"; business = "unknown";
      issues.push(`原观察属于第${snapshot.attempt}次尝试；当前第${execution.attempt}次尝试尚无对应的派发结果，须继续核原号`);
    }
    else if (!["success", "failed"].includes(job.state) || job.state === "success" && (business !== "completed" || snapshot.remote.business?.state !== "completed" || technical !== "received" || !snapshot.remote.evidenceReference)
      || job.state === "failed" && (business !== "rejected" || snapshot.remote.business?.state !== "rejected" || technical !== "received" || !snapshot.remote.evidenceReference)) {
      business = "unknown"; issues.push("原作业与双方业务终态尚未一致");
    }
    return OutboundCommandView.parse({ id: b.operationId, operationId: b.operationId, capability: command.capability,
      connectionId: b.connectionId, connectionRevision: b.connectionRevision, firstRecordedAt: raw.firstRecordedAt,
      objectType: object.type, objectId: object.id, objectRevision: object.expectedRevision, job, technical, business, issues,
      resultRecordedAt: snapshot?.recordedAt ?? null, remoteBusiness: projectBusinessResult(snapshot?.remote.business), localBusiness: projectBusinessResult(snapshot?.local),
      evidenceDigest: requestFingerprint({ raw, job }), recovery: ["completed", "rejected"].includes(business) ? "none" : "read_original_result" });
  };
  const evidenceIn = async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string, input: unknown, serviceIdentityId?: string) => {
    const query = OutboundCommandOriginalQuery.parse(input), basis = await basisIn(context, connection, userId, query.anchor, serviceIdentityId),
      source = await options.commandResultIn?.(context, connection.id, query.operationId);
    if (source && source.binding.operationId !== query.operationId) return fail("state_conflict", "原命令号不符");
    const view = source && await inspect(basis, source);
    return source && view ? { source, view } : undefined;
  };
  return {
    /** 内部关闭参加者使用同次已核证据；普通HTTP仍只投影view。 */
    evidenceIn,
    async pageIn(context: CarrierContext<Native>, connection: CarrierConnection, userId: string, input: unknown, serviceIdentityId?: string) {
      const query = OutboundCommandQuery.parse(input), basis = await basisIn(context, connection, userId, query.anchor, serviceIdentityId), now = await serviceClock(context.native), cutoffAt = query.cutoffAt ?? now.toISOString();
      if (Date.parse(cutoffAt) > now.getTime() || Date.parse(query.from) >= Date.parse(cutoffAt) || Date.parse(cutoffAt) - Date.parse(query.from) > 31 * 86400000
        || query.cursor && !query.cutoffAt) return fail("state_conflict", "命令结果历史须保留最多31日的原截止窗口");
      const source = await options.commandResultsIn?.(context, connection.id, query.from, cutoffAt), values: OutboundCommandView[] = [];
      if (source && (!Number.isInteger(source.sourceCount) || source.sourceCount < source.rows.length || source.sourceCount > 1000 || source.rows.length > 1000
        || new Set(source.rows.map(row => row.binding.operationId)).size !== source.rows.length
        || source.rows.some(row => Date.parse(row.firstRecordedAt) < Date.parse(query.from) || Date.parse(row.firstRecordedAt) >= Date.parse(cutoffAt))))
        return fail("state_conflict", "原命令结果窗口或数量不符");
      for (const row of source?.rows ?? []) { const value = await inspect(basis, row); if (value) values.push(value); }
      const scopeDigest = requestFingerprint({ connection, anchor: query.anchor, userId, serviceIdentityId: serviceIdentityId ?? null, from: query.from, cutoffAt }),
        digest = requestFingerprint({ scopeDigest, source: source ?? null, results: values.map(value => value.evidenceDigest) }), complete = Boolean(source?.complete && basis.complete);
      let offset = 0;
      if (query.cursor) { const parts = /^(\d+):([a-f0-9]{64})$/.exec(query.cursor); if (!parts || parts[2] !== digest) return fail("revision_conflict", "命令结果或当前范围已变化");
        offset = Number(parts[1]); if (!Number.isSafeInteger(offset) || offset > values.length) return fail("revision_conflict", "命令结果游标无效"); }
      return OutboundCommandPage.parse({ coverage: "persisted_command_sources", rows: values.slice(offset, offset + query.limit), window: { from: query.from, cutoffAt,
        scopeDigest, watermark: complete ? digest : null, complete, total: complete ? values.length : null, sourceCount: source?.sourceCount ?? 0, sourceLimit: 1000,
        nextCursor: offset + query.limit < values.length ? `${offset + query.limit}:${digest}` : null } });
    },
    async originalIn(context: CarrierContext<Native>, connection: CarrierConnection, userId: string, input: unknown, serviceIdentityId?: string) {
      const query = OutboundCommandOriginalQuery.parse(input), value = (await evidenceIn(context, connection, userId, query, serviceIdentityId))?.view;
      return OutboundCommandOriginal.parse({ status: value ? "recorded" : "unavailable", operationId: query.operationId, value: value ?? null });
    }
  };
}
