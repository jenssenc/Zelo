import { readMultimodalPlatformFact } from "../../platform-facts";
/** 只读原carrier outbox、automation事件和AsyncJob；不领取、重试、调厂商或修改原结果。 */
import { z } from "zod";
import { sqltag as sql } from "@prisma/client/runtime/library";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { AutomationRuleDefinitionSchema } from "@rental-os/core-contracts/automation";
import { parseAutomationJson, readAutomationExecution, readAutomationVersion, automationDefinitionHash, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { Id } from "../../enterprise-contracts";
import { CarrierOutbox, type CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { fail } from "../carriers/rules";
import type { CarrierLogisticsOptions } from "./ports";
import type { LogisticsAuthority, LogisticsFacts } from "./authority";
import { assertLogisticsFields } from "./queries";
import { originalRecordIn } from "./records";
import { exchangeRecordAllowed, transportFamily } from "./record-access";
import { OutboundJob, OutboundOriginal, OutboundOriginalQuery, OutboundPage, OutboundQuery, OutboundView } from "./outbound-contracts";
import { PersistedOutboundResult } from "./outbound-evidence";
import { PreparedOutboundEvent } from "../carrier-outbound-results/contracts";
import { projectBusinessResult } from "./projections";
type Context<Native extends CarrierSourceNative> = { context: CarrierContext<Native>; connection: CarrierConnection; facts: LogisticsFacts<Native>; userId: string; serviceIdentityId?: string; complete: boolean };
type InspectedOutbound = { view: OutboundView; row: CarrierOutbox; evidence?: PersistedOutboundResult };
const originalReference = z.object({ type: z.literal("carrier-operation"), id: Id }).strict();
export function createCarrierOutboundReader<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, authority: LogisticsAuthority<Native>) {
  const inspect = async (basis: Context<Native>, row: CarrierOutbox): Promise<InspectedOutbound | undefined> => {
    const { context, connection, facts, userId } = basis;
    if (row.tenantId !== context.tenantId || row.enterpriseId !== connection.enterpriseId || row.connectionId !== connection.id) return fail("denied", "原出站企业归属不符");
    const version = await context.store.carriers.version(connection.id, row.connectionRevision);
    if (!version || version.tenantId !== context.tenantId || version.enterpriseId !== connection.enterpriseId || requestFingerprint(version.target) !== requestFingerprint(row.target))
      return fail("state_conflict", "原出站连接或目标版本不符");
    // 连接可以改绑服务身份；新身份不继承旧身份已经产生的历史结果。
    if (basis.serviceIdentityId && version.serviceIdentityId !== basis.serviceIdentityId) return undefined;
    assertConnectionScope(version, facts.scope); assertConnectionScope(connection, facts.scope);
    assertLogisticsFields(connection, "logistics.result.read", ["result"]);
    assertLogisticsFields(version, "logistics.result.read", ["result"]);
    if ([connection, version].some(value => value.historyFrom && Date.parse(row.createdAt) < Date.parse(value.historyFrom))) return undefined;
    const events = await readMultimodalPlatformFact<StoredAutomationEvent[]>(context.native, "integrations.carrier_logistics.outbound_reads.1", [context.tenantId, row.eventId]);
    if (events.length > 1) return fail("state_conflict", "原出站事件重复");
    if (!events.length) { basis.complete = false; return undefined; }
    const saved = events[0], event = CoreEventEnvelopeSchema.parse(parseAutomationJson(saved.envelope));
    if (saved.tenantId !== context.tenantId || saved.id !== row.eventId || saved.coreId !== "multimodal" || event.coreId !== "multimodal"
      || event.tenantId !== context.tenantId || event.object.tenantId !== context.tenantId || event.object.coreId !== "multimodal" || event.id !== row.eventId || saved.fingerprint !== requestFingerprint(event)
      || saved.eventType !== event.type || saved.eventVersion !== event.version
      || event.type !== row.eventType || event.version !== row.eventVersion || event.object.objectId !== row.objectId || event.object.revision !== row.objectRevision
      || event.rootEventId !== row.rootEventId || event.causeEventId !== row.causeEventId || event.occurredAt !== row.occurredAt)
      return fail("state_conflict", "原出站与持久事件不一致");
    const ref = transportFamily(event.object.objectType, Boolean(facts.scope.projectId)), revision = Number(row.objectRevision);
    if (!ref || !Number.isSafeInteger(revision) || revision < 1) return undefined;
    const record = await originalRecordIn(facts.source, ref.family, ref.kind, row.objectId, revision, facts);
    if (!record) { basis.complete = false; return undefined; }
    if (!await exchangeRecordAllowed(context, authority, facts, userId, record)) return undefined;
    const declared = version.capabilities.find(cap => cap.kind === "event" && cap.operation === row.eventType && cap.version === row.eventVersion);
    if (!declared || row.fields.some(field => !declared.fields.includes(field)) || row.sourceSystems.includes(version.sourceSystem)
      || row.sourceSystems.at(-1) !== "multimodal-platform" || new Set(row.sourceSystems).size !== row.sourceSystems.length) return fail("state_conflict", "原出站字段或来源链不符");
    const issues: string[] = [], sourceId = Id.safeParse(saved.receiptReference);
    if (saved.state !== "recorded") issues.push("原事件仍待核");
    let sourceOperationId: string | null = null;
    if (sourceId.success) {
      const repository = ref.family === "project_plans" ? facts.source.plans.projects : facts.source[ref.family], operation = await repository.operation(sourceId.data);
      if (operation.status === "recorded" && operation.receipt.tenantId === context.tenantId && operation.receipt.operationId === sourceId.data
        && operation.receipt.records.some(item => item.kind === ref.kind && item.id === row.objectId && item.revision === revision
          && (!("state" in item) || "state" in record.record.value && item.state === record.record.value.state))) sourceOperationId = sourceId.data;
    }
    if (!sourceOperationId) issues.push("原事件业务收据缺失");
    let job: z.infer<typeof OutboundJob> | null = null, evidence: PersistedOutboundResult | undefined, request: PreparedOutboundEvent | undefined;
    if (row.executionId && row.jobId && row.actionKey) {
      const execution = await readAutomationExecution(context.native, context.tenantId, row.executionId);
      if (!execution) issues.push("原执行或作业记录缺失");
      else {
        if (execution.tenantId !== context.tenantId || execution.id !== row.executionId || row.jobId !== execution.id || execution.actionKey !== row.actionKey || execution.eventId !== row.eventId)
          return fail("state_conflict", "原出站执行与作业引用不一致");
        const version = await readAutomationVersion(context.native, context.tenantId, execution.ruleId, execution.ruleVersion), definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
        if (version.tenantId !== context.tenantId || version.ruleId !== execution.ruleId || version.version !== execution.ruleVersion
          || version.definitionHash !== automationDefinitionHash(definition) || definition.action.kind !== "core" || definition.action.coreId !== "multimodal"
          || definition.trigger.kind !== "event" || definition.trigger.coreId !== event.coreId || definition.trigger.type !== event.type || definition.trigger.version !== event.version)
          return fail("state_conflict", "原出站动作规则不符");
        const result = parseAutomationJson<{ originalResult?: unknown } | null>(execution.result), original = originalReference.safeParse(result?.originalResult);
        if (result?.originalResult != null && !original.success) return fail("state_conflict", "原作业结果引用无效，不能替换原号");
        job = OutboundJob.parse({ id: execution.id, actionKey: execution.actionKey, state: execution.status, reason: execution.reason, attempt: execution.attempt,
          maxAttempts: execution.maxAttempts, dispatchedAt: execution.dispatchedAt?.toISOString() ?? null, finishedAt: execution.finishedAt?.toISOString() ?? null,
          originalOperationId: original.success ? original.data.id : null, originalReferenceSource: original.success ? "job_result" : null });
        const prepared = await options.outboundRequestIn?.(context, row);
        if (prepared) {
          request = PreparedOutboundEvent.parse(prepared);
          const b = request.binding, { payload: _payload, ...eventHead } = event, { payload, ...messageHead } = request.message.event;
          if (b.tenantId !== context.tenantId || b.enterpriseId !== row.enterpriseId || b.connectionId !== row.connectionId || b.connectionRevision !== row.connectionRevision
            || b.outboxId !== row.id || b.executionId !== execution.id || b.jobId !== row.jobId || b.actionKey !== row.actionKey || b.eventId !== row.eventId
            || b.ruleId !== execution.ruleId || b.ruleVersion !== execution.ruleVersion || b.ruleHash !== version.definitionHash || b.actorId !== version.delegateUserId
            || b.action.id !== definition.action.id || b.action.version !== definition.action.version || requestFingerprint(b.target) !== requestFingerprint(row.target)
            || original.success && b.operationId !== original.data.id || execution.dispatchedAt && (execution.preparationHash !== request.preparationHash || execution.approvalReference !== request.approvalReference)
            || requestFingerprint(eventHead) !== requestFingerprint(messageHead) || requestFingerprint(request.message.fields) !== requestFingerprint(row.fields)
            || requestFingerprint(request.message.sourceSystems) !== requestFingerprint(row.sourceSystems)
            || Object.keys(payload).some(field => !row.fields.includes(field) || requestFingerprint(payload[field]) !== requestFingerprint(event.payload[field])))
            return fail("state_conflict", "原事件准备、出站及作业引用不一致");
          if (!original.success) job = { ...job, originalOperationId: b.operationId, originalReferenceSource: "persisted_outbound_request" };
        }
        {
          const raw = original.success ? await options.outboundResultIn?.(context, row, original.data.id) : await options.outboundResultForIn?.(context, row);
          if (raw) {
            evidence = PersistedOutboundResult.parse(raw);
            if (evidence.tenantId !== context.tenantId || evidence.enterpriseId !== row.enterpriseId || evidence.connectionId !== row.connectionId
              || evidence.connectionRevision !== row.connectionRevision || evidence.outboxId !== row.id || evidence.executionId !== execution.id || evidence.jobId !== row.jobId
              || evidence.actionKey !== row.actionKey || evidence.attempt > execution.attempt || evidence.fence > execution.fence
              || original.success && evidence.operationId !== original.data.id || request && evidence.operationId !== request.binding.operationId || evidence.remote.operationId !== evidence.operationId
              || evidence.local.originalOperationId !== evidence.operationId || evidence.remote.business && evidence.remote.business.originalOperationId !== evidence.operationId)
              return fail("state_conflict", "原远端与领域收据关联不一致");
            if (!original.success && !request) job = { ...job, originalOperationId: evidence.operationId, originalReferenceSource: "persisted_outbound_result" };
          }
        }
      }
    } else if (row.executionId || row.jobId || row.actionKey) return fail("state_conflict", "原出站作业引用不完整");
    else issues.push("原出站尚未绑定作业");
    // 一份原事件结果可能包含其他合同对象；源事件可读不授予整次结果的状态投影。
    for (const item of [...(evidence?.local.records ?? []), ...(evidence?.remote.business?.records ?? [])]) {
      const family = transportFamily(item.type, Boolean(facts.scope.projectId));
      if (!family) { basis.complete = false; return undefined; }
      const record = await originalRecordIn(facts.source, family.family, family.kind, item.id, item.revision, facts);
      if (!record) { basis.complete = false; return undefined; }
      if (!await exchangeRecordAllowed(context, authority, facts, userId, record)) return undefined;
    }
    if (!evidence) issues.push("原远端和领域结果尚未持久接通");
    let technical: OutboundView["technical"] = evidence?.remote.technical ?? "unavailable", business: OutboundView["business"] = evidence?.local.state ?? "unavailable";
    if (evidence && job && (evidence.attempt !== job.attempt || !job.dispatchedAt)) {
      technical = "unknown"; business = "unknown";
      issues.push(`原观察属于第${evidence.attempt}次尝试；当前第${job.attempt}次尝试尚无对应的派发结果，须继续核原号`);
    }
    else if (evidence && (!sourceOperationId || saved.state !== "recorded" || !job || !["success", "failed"].includes(job.state)
      || job.state === "success" && (evidence.local.state !== "completed" || evidence.remote.business?.state !== "completed" || technical !== "received" || !evidence.remote.evidenceReference)
      || job.state === "failed" && (evidence.local.state !== "rejected" || evidence.remote.business?.state !== "rejected" || technical !== "received" || !evidence.remote.evidenceReference))) {
      business = "unknown"; issues.push("原作业与业务终态尚未一致");
    }
    const view = OutboundView.parse({ id: row.id, connectionId: row.connectionId, connectionRevision: row.connectionRevision, eventId: row.eventId,
      objectType: event.object.objectType, objectId: row.objectId, objectRevision: revision, createdAt: row.createdAt, occurredAt: row.occurredAt,
      disposition: row.disposition, reason: row.reason, sourceOperationId, job, technical, business, resultRecordedAt: evidence?.recordedAt ?? null,
      remoteBusiness: projectBusinessResult(evidence?.remote.business), localBusiness: projectBusinessResult(evidence?.local),
      evidenceDigest: requestFingerprint({ row, event: saved.fingerprint, sourceOperationId, job, request: request ?? null, evidence: evidence ?? null }),
      recovery: ["completed", "rejected"].includes(business) ? "none" : job?.originalOperationId ? "read_original_result" : "manual_review", issues });
    return { view, row, evidence };
  };
  const basis = async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string, anchor: z.infer<typeof OutboundQuery>["anchor"], serviceIdentityId?: string) => {
    if (serviceIdentityId && connection.serviceIdentityId !== serviceIdentityId) return fail("denied", "当前连接已不属于此服务身份");
    assertLogisticsFields(connection, "logistics.result.read", ["result"]);
    const facts = await authority.anchorIn(context, connection, anchor);
    for (const kind of ["plan", "waybill", "handover"] as const) await authority.memberIn(context, connection.enterpriseId, userId, kind);
    return { context, connection, userId, facts, serviceIdentityId, complete: true };
  };
  const evidenceIn = async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string, input: unknown, serviceIdentityId?: string) => {
    const query = OutboundOriginalQuery.parse(input), current = await basis(context, connection, userId, query.anchor, serviceIdentityId);
    const rows = await context.native.$queryRaw<Array<{ body: unknown }>>`SELECT body FROM "multimodal_carrier_outbox" WHERE tenant_id=${context.tenantId} AND connection_id=${connection.id} AND id=${query.outboxId}`;
    if (rows.length > 1) return fail("state_conflict", "原出站索引重复");
    const row = rows.length === 1 ? CarrierOutbox.parse(rows[0].body) : undefined;
    if (row && row.id !== query.outboxId) return fail("state_conflict", "原出站索引不符");
    return row && await inspect(current, row);
  };
  return {
    /** 仅服务器关闭参加者复用同次已核原证据，HTTP只投影view。 */
    evidenceIn,
    async pageIn(context: CarrierContext<Native>, connection: CarrierConnection, userId: string, input: unknown, serviceIdentityId?: string) {
      const query = OutboundQuery.parse(input), current = await basis(context, connection, userId, query.anchor, serviceIdentityId), now = await serviceClock(context.native), cutoffAt = query.cutoffAt ?? now.toISOString();
      if (Date.parse(cutoffAt) > now.getTime() || Date.parse(query.from) >= Date.parse(cutoffAt) || Date.parse(cutoffAt) - Date.parse(query.from) > 31 * 86400000
        || query.cursor && !query.cutoffAt) return fail("state_conflict", "出站历史须保留最多31日的原截止窗口");
      const rows = await context.native.$queryRaw<Array<{ body: unknown }>>(sql`SELECT body FROM "multimodal_carrier_outbox" WHERE tenant_id=${context.tenantId}
        AND connection_id=${connection.id} AND created_at>=${new Date(query.from)} AND created_at<${new Date(cutoffAt)} ORDER BY created_at,id LIMIT 1001`);
      const values = [], scans = rows.slice(0, 1000).map(row => CarrierOutbox.parse(row.body));
      if (new Set(scans.map(row => row.id)).size !== scans.length || scans.some(row => Date.parse(row.createdAt) < Date.parse(query.from) || Date.parse(row.createdAt) >= Date.parse(cutoffAt)))
        return fail("state_conflict", "原出站窗口索引不一致");
      for (const row of scans) { const value = await inspect(current, row); if (value) values.push(value.view); }
      const scopeDigest = requestFingerprint({ connection, anchor: query.anchor, userId, serviceIdentityId: serviceIdentityId ?? null, from: query.from, cutoffAt }), complete = rows.length <= 1000 && current.complete,
        digest = requestFingerprint({ scopeDigest, scanned: scans, results: values.map(value => value.evidenceDigest) });
      let offset = 0;
      if (query.cursor) { const parts = /^(\d+):([a-f0-9]{64})$/.exec(query.cursor); if (!parts || parts[2] !== digest) return fail("revision_conflict", "出站原来源、结果或当前范围已变化"); offset = Number(parts[1]);
        if (!Number.isSafeInteger(offset) || offset > values.length) return fail("revision_conflict", "出站游标无效"); }
      return OutboundPage.parse({ rows: values.slice(offset, offset + query.limit), window: { from: query.from, cutoffAt, scopeDigest, watermark: complete ? digest : null,
        complete, total: complete ? values.length : null, sourceCount: scans.length, sourceLimit: 1000, nextCursor: offset + query.limit < values.length ? `${offset + query.limit}:${digest}` : null } });
    },
    async originalIn(context: CarrierContext<Native>, connection: CarrierConnection, userId: string, input: unknown, serviceIdentityId?: string) {
      const query = OutboundOriginalQuery.parse(input), result = await evidenceIn(context, connection, userId, query, serviceIdentityId);
      return OutboundOriginal.parse({ status: result ? "recorded" : "unavailable", outboxId: query.outboxId, value: result?.view ?? null });
    }
  };
}
