/** 显式暂停/原实例恢复/新版本重新处理与有限保留清理。只推进原账，不把人工确认或TTL当作未执行证明。 */
import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { AutomationRuleDefinitionSchema, type AutomationActor } from "@rental-os/core-contracts/automation";
import { AutomationEventEnvelopeSchema, automationEventSourceKey, automationTriggerSourceKey,
  type AutomationEventEnvelope } from "@rental-os/core-contracts/platform-events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { AutomationManagementAuthority } from "./authority";
import type { AutomationEngine } from "./engine";
import type { AutomationQueue } from "./queue";
import type { AutomationRuleAccess } from "./rules";
import type { AutomationScheduler } from "./scheduler";
import type { AutomationWorker } from "./worker";
import type { AutomationEventRetention, AutomationExecutionRetention } from "./events";
import { AUTOMATION_POLICY, AUTOMATION_TRANSACTION_OPTIONS, lockAutomationTenant, parseAutomationJson,
  readAutomationExecution, readAutomationVersion, writeAutomationAudit, type AutomationDatabase,
  type AutomationTransaction, type StoredAutomationEvent } from "./store";

export class AutomationControls<Tx extends AutomationTransaction = AutomationTransaction> {
  constructor(private readonly database: AutomationDatabase<Tx>, private readonly authority: AutomationManagementAuthority<Tx>,
    private readonly queue: AutomationQueue<Tx>, private readonly engine: AutomationEngine<Tx>,
    private readonly scheduler: AutomationScheduler<Tx>, private readonly worker: AutomationWorker<Tx>,
    private readonly access: AutomationRuleAccess<Tx>, private readonly eventFields: (transaction: Tx, actor: AutomationActor,
      event: AutomationEventEnvelope) => Promise<readonly string[]>, private readonly retention: readonly AutomationEventRetention<Tx>[] = [],
    private readonly executionRetention: readonly AutomationExecutionRetention<Tx>[] = []) {
    const freeze = <T extends AutomationEventRetention<Tx> | AutomationExecutionRetention<Tx>>(values: readonly T[]) => {
      if (values.length > 8 || new Set(values.map(value => value.id)).size !== values.length
        || values.some(value => !/^[a-z][a-z0-9.-]{0,79}$/u.test(value.id) || typeof value.retain !== "function"))
        throw new Error("automation_retention_registration_invalid");
      return Object.freeze(values.map(value => Object.freeze({ id: value.id, retain: value.retain.bind(value) })));
    };
    this.retention = freeze(retention); this.executionRetention = freeze(executionRetention);
  }
  private run<T>(work: (transaction: Tx, user: SystemUserRow) => Promise<T>): Promise<T> {
    return this.database.$transaction(transaction => this.authority.withCurrent(transaction,
      user => work(transaction, user)), AUTOMATION_TRANSACTION_OPTIONS);
  }
  state() {
    return this.run(async (transaction, user) => {
      const rows = await transaction.$queryRaw<Array<{ paused: boolean | number }>>`
        SELECT "paused" FROM automation_tenants WHERE "tenantId" = ${user.tenantId}`;
      return { worker: this.worker.state, paused: Boolean(rows[0]?.paused), policy: AUTOMATION_POLICY };
    });
  }
  pause(paused: boolean) {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      await transaction.$executeRaw`UPDATE automation_tenants SET "paused" = ${paused} WHERE "tenantId" = ${user.tenantId}`;
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.tenant.pause", user.tenantId, { paused });
      return { paused };
    });
  }
  async advance(limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > AUTOMATION_POLICY.cycleLimit) throw new BadRequestException("每轮推进限1至20条");
    const tenantId = await this.run(async (_transaction, user) => user.tenantId);
    // 不持有请求事务再开worker事务；业务执行以已发布委托逐次复权，不继承触发按钮操作者身份。
    const scheduled = await this.scheduler.runOnce(tenantId), result = await this.engine.runOnce(limit, tenantId);
    await this.run(async (transaction, user) => writeAutomationAudit(transaction, tenantId, user.id, "automation.advance", tenantId,
      { claimed: result.claimed, reconciled: result.reconciled, created: scheduled.created }));
    return { ...result, scheduled: scheduled.created };
  }
  resume(id: string) {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      const row = await readAutomationExecution(transaction, user.tenantId, id, true);
      if (!row) throw new NotFoundException("自动化执行不存在");
      await this.access.assertExecution(transaction, user, id);
      if (row.dispatchedAt || !["manual", "waiting_approval"].includes(row.status)
        || !["dependency_unavailable", "preparation_changed", "approval_required"].includes(row.reason)
        || row.attempt >= row.maxAttempts) throw new ForbiddenException("只能继续尚未派发的原实例；已派发请核原结果");
      const rules = await transaction.$queryRaw<Array<{ enabled: boolean | number; paused: boolean | number }>>`
        SELECT r."enabled", t."paused" FROM automation_rules r JOIN automation_tenants t ON t."tenantId" = r."tenantId"
        WHERE r."tenantId" = ${user.tenantId} AND r."id" = ${row.ruleId}`;
      if (!rules[0].enabled || rules[0].paused) throw new ForbiddenException("规则或租户当前已停派发");
      await transaction.$executeRaw`UPDATE "AsyncJob" SET "status" = 'queued', "scheduledAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.execution.resume", id, { ruleVersion: row.ruleVersion });
      return { id, state: "queued" as const, actionKey: row.actionKey };
    });
  }
  reprocess(id: string, input: { requestId: string; version: number; definitionHash: string }) {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      const original = await readAutomationExecution(transaction, user.tenantId, id, true);
      if (!original?.eventId) throw new NotFoundException("仅原事件实例可以显式按新版本处理");
      await this.access.assertExecution(transaction, user, id);
      // 在途/unknown不是创建新动作的许可，必须先核清原结果。
      if (!["success", "failed", "denied", "cancelled", "skipped"].includes(original.status))
        throw new ConflictException("原实例仍待处理或结果不明，请先核对原动作");
      const rules = await transaction.$queryRaw<Array<{ enabled: boolean | number; publishedVersion: number; paused: boolean | number }>>`
        SELECT r."enabled", r."publishedVersion", t."paused" FROM automation_rules r JOIN automation_tenants t ON t."tenantId" = r."tenantId"
        WHERE r."tenantId" = ${user.tenantId} AND r."id" = ${original.ruleId}`;
      if (!rules[0].enabled || rules[0].paused || rules[0].publishedVersion !== input.version || input.version <= original.ruleVersion)
        throw new ConflictException("须明确选择当前启用的新发布版本");
      const version = await readAutomationVersion(transaction, user.tenantId, original.ruleId, input.version);
      if (version.definitionHash !== input.definitionHash) throw new ConflictException("新版本摘要已变化");
      const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      await this.access.assertDefinition(transaction, user, definition);
      const events = await transaction.$queryRaw<StoredAutomationEvent[]>`
        SELECT * FROM automation_events WHERE "tenantId" = ${user.tenantId} AND "id" = ${original.eventId} AND "replayUntil" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')`;
      if (events.length !== 1) throw new ForbiddenException("已超出7天重放窗口；只能查询原记录");
      const event = AutomationEventEnvelopeSchema.parse(parseAutomationJson(events[0].envelope));
      await this.eventFields(transaction, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, event);
      if (events[0].state !== "recorded" || definition.trigger.kind === "schedule" || automationTriggerSourceKey(definition.trigger) !== automationEventSourceKey(event)
        || definition.trigger.type !== event.type || definition.trigger.version !== event.version || event.depth >= definition.limits.maxDepth)
        throw new ConflictException("原事件顺序或版本不符合新规则");
      const triggerKey = requestFingerprint({ request: "explicit_new_version", requestId: input.requestId });
      const existing = await transaction.$queryRaw<Array<{ id: string; eventId: string }>>`
        SELECT "id", "eventId" FROM automation_executions WHERE "tenantId" = ${user.tenantId} AND "ruleId" = ${original.ruleId}
          AND "ruleVersion" = ${input.version} AND "triggerKey" = ${triggerKey}`;
      if (existing.length && existing[0].eventId !== event.id) throw new ConflictException("重新处理请求已绑定其他原事件");
      const executionId = await this.queue.enqueue(transaction, version, { eventId: event.id, scheduledFor: null,
        triggerKey, state: "queued", reason: "event_received" });
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.execution.reprocess", executionId,
        { originalExecutionId: id, version: input.version, definitionHash: input.definitionHash, requestId: input.requestId });
      return { id: executionId, originalExecutionId: id, ruleVersion: input.version };
    });
  }
  /** 新版本请求失应答只读同一请求绑定；不存在仍是unknown，不能因此重发。 */
  readReprocess(id: string, input: { requestId: string; version: number; definitionHash: string }) {
    return this.run(async (transaction, user) => {
      const original = await readAutomationExecution(transaction, user.tenantId, id);
      if (!original) throw new NotFoundException("原执行不存在");
      await this.access.assertExecution(transaction, user, id);
      const version = await readAutomationVersion(transaction, user.tenantId, original.ruleId, input.version);
      if (version.definitionHash !== input.definitionHash) throw new ConflictException("原新版本请求摘要不一致");
      const triggerKey = requestFingerprint({ request: "explicit_new_version", requestId: input.requestId });
      const rows = await transaction.$queryRaw<Array<{ id: string; eventId: string }>>`
        SELECT "id", "eventId" FROM automation_executions WHERE "tenantId" = ${user.tenantId} AND "ruleId" = ${original.ruleId}
          AND "ruleVersion" = ${input.version} AND "triggerKey" = ${triggerKey}`;
      if (rows.length !== 1) return { state: "unknown" as const, id: null };
      if (rows[0].eventId !== original.eventId) throw new ConflictException("原新版本请求绑定不一致");
      await this.access.assertExecution(transaction, user, rows[0].id);
      return { state: "recorded" as const, id: rows[0].id };
    });
  }
  /** 仅清已终结且90天前的原记录；未知/人工处理/在途、原对象序号和收据游标始终保留。 */
  prune() {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      // 仅保存扫描位置到原清理审计，不作为删除/授权依据。每次仍核原终态及全部当前保留参加者。
      // 位置同事务推进，后继调用可越过永久保留的最老50条；扫描到底后从头复核已释放引用。
      const scanning = this.executionRetention.length > 0 || this.retention.length > 0;
      const history = scanning ? await transaction.$queryRaw<Array<{ detail: unknown; createdAt: Date }>>`
        SELECT "detail", "createdAt" FROM "OperationLog" WHERE "tenantId" = ${user.tenantId} AND "action" = 'automation.retention.prune'
          AND "createdAt" = (SELECT MAX(p."createdAt") FROM "OperationLog" p
            WHERE p."tenantId" = ${user.tenantId} AND p."action" = 'automation.retention.prune')
        ORDER BY COALESCE(NULLIF("detail"->>'scanSequence', '')::bigint, 0) DESC, "id" DESC LIMIT 1` : [];
      const last = history.length ? parseAutomationJson<Record<string, unknown>>(history[0].detail) : {};
      const observedAt = scanning ? (await transaction.$queryRaw<Array<{ now: Date }>>`SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS "now"`)[0].now : null;
      // 同毫秒的清理用原审计内的序号区分，保持createdAt为实际采样时间，不伪造更晚的业务时钟。
      if (observedAt && history[0] && observedAt < history[0].createdAt) throw new Error("automation_retention_clock_regressed");
      const previousSequence = last.scanSequence ?? 0;
      if (scanning && (typeof previousSequence !== "number" || !Number.isSafeInteger(previousSequence) || previousSequence < 0))
        throw new Error("automation_retention_cursor_invalid");
      const scanSequence = Number(previousSequence) + 1;
      if (scanning && !Number.isSafeInteger(scanSequence)) throw new Error("automation_retention_cursor_invalid");
      const cursor = (value: unknown): { at: Date | null; id: string } => {
        if (value === undefined || value === null) return { at: null, id: "" };
        if (typeof value !== "string") throw new Error("automation_retention_cursor_invalid");
        const parsed: unknown = JSON.parse(value);
        if (!Array.isArray(parsed) || parsed.length !== 2 || typeof parsed[0] !== "string" || typeof parsed[1] !== "string"
          || !parsed[1] || parsed[1].length > 191 || !Number.isFinite(Date.parse(parsed[0]))) throw new Error("automation_retention_cursor_invalid");
        return { at: new Date(parsed[0]), id: parsed[1] };
      };
      const executionCursor = this.executionRetention.length ? cursor(last.executionCursor) : cursor(null);
      const jobs = await transaction.$queryRaw<Array<{ id: string; finishedAt: Date }>>`
        SELECT e."id", j."finishedAt" FROM automation_executions e JOIN "AsyncJob" j ON j."tenantId" = e."tenantId" AND j."id" = e."id"
        WHERE e."tenantId" = ${user.tenantId} AND j."status" IN ('success', 'failed', 'denied', 'cancelled', 'skipped')
          AND j."finishedAt" < ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') - INTERVAL '90 days') AND e."claimToken" IS NULL
          AND (CAST(${executionCursor.at} AS TIMESTAMP(3)) IS NULL OR j."finishedAt" > ${executionCursor.at} OR (j."finishedAt" = ${executionCursor.at} AND e."id" > ${executionCursor.id}))
        ORDER BY j."finishedAt", e."id" LIMIT 50`;
      let deletedExecutions = 0, retainedExecutions = 0;
      for (const job of jobs) {
        let retained = false;
        for (const participant of this.executionRetention) {
          const required = await participant.retain(transaction, user.tenantId, job.id);
          if (typeof required !== "boolean") throw new Error("automation_retention_result_invalid");
          if (required) { retained = true; break; }
        }
        if (retained) { retainedExecutions++; continue; }
        await transaction.$executeRaw`DELETE FROM "NotificationSendLog" WHERE "tenantId" = ${user.tenantId}
          AND "businessId" = ${job.id} AND "templateCode" = 'automation-in-app-1'`;
        deletedExecutions += await transaction.$executeRaw`DELETE FROM automation_executions WHERE "tenantId" = ${user.tenantId} AND "id" = ${job.id}`;
        await transaction.$executeRaw`DELETE FROM "AsyncJob" WHERE "tenantId" = ${user.tenantId} AND "id" = ${job.id} AND "jobType" = 'automation.execute'`;
      }
      const eventCursor = this.retention.length ? cursor(last.eventCursor) : cursor(null);
      const events = await transaction.$queryRaw<Array<{ id: string; recordedAt: Date }>>`
        SELECT v."id", v."recordedAt" FROM automation_events v WHERE v."tenantId" = ${user.tenantId}
          AND v."recordedAt" < ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') - INTERVAL '90 days') AND v."replayUntil" < (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
          AND (CAST(${eventCursor.at} AS TIMESTAMP(3)) IS NULL OR v."recordedAt" > ${eventCursor.at} OR (v."recordedAt" = ${eventCursor.at} AND v."id" > ${eventCursor.id}))
          AND NOT EXISTS (SELECT 1 FROM automation_executions e WHERE e."tenantId" = v."tenantId" AND e."eventId" = v."id")
          AND NOT EXISTS (SELECT 1 FROM automation_events c WHERE c."tenantId" = v."tenantId"
            AND (c."envelope"->>'causeEventId' = v."id" OR c."envelope"->>'rootEventId' = v."id") AND c."id" <> v."id")
        ORDER BY v."recordedAt", v."id" LIMIT 50`;
      let deletedEvents = 0, retainedEvents = 0;
      for (const event of events) {
        let retained = false;
        for (const participant of this.retention) {
          // 读取失败传播并回滚原事务，绝不把失败当成无下游依赖。
          const required = await participant.retain(transaction, user.tenantId, event.id);
          if (typeof required !== "boolean") throw new Error("automation_retention_result_invalid");
          if (required) { retained = true; break; }
        }
        if (retained) { retainedEvents++; continue; }
        deletedEvents += await transaction.$executeRaw`DELETE FROM automation_events WHERE "tenantId" = ${user.tenantId} AND "id" = ${event.id}`;
      }
      const detail = { executions: deletedExecutions, events: deletedEvents,
        ...(this.executionRetention.length ? { retainedExecutions, executionCursor: jobs.length
          ? JSON.stringify([jobs.at(-1)!.finishedAt.toISOString(), jobs.at(-1)!.id]) : null } : {}),
        ...(this.retention.length ? { retainedEvents, eventCursor: events.length
          ? JSON.stringify([events.at(-1)!.recordedAt.toISOString(), events.at(-1)!.id]) : null } : {}) };
      if (scanning) {
        const json = JSON.stringify({ targetType: "automation", targetId: user.tenantId, ...detail, scanSequence });
        await transaction.$executeRaw`INSERT INTO "OperationLog" ("id", "tenantId", "userId", "action", "detail", "createdAt")
          VALUES (${randomUUID()}, ${user.tenantId}, ${user.id}, 'automation.retention.prune', CAST(${json} AS JSONB), ${observedAt})`;
      } else await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.retention.prune", user.tenantId, detail);
      return { executions: deletedExecutions, events: deletedEvents, retentionDays: AUTOMATION_POLICY.retentionDays,
        ...(this.retention.length ? { retainedEvents } : {}), ...(this.executionRetention.length ? { retainedExecutions } : {}) };
    });
  }
}
