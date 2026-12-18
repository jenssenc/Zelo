/** 原AsyncJob的有界、按租户公平领取。fence只约束本台账写入，不冒充外部业务fence或撤回已提交动作。
 * dispatch标记持久化后只核原动作；过期claim、重启和失应答都不产生第二次派发。 */
import { randomBytes, randomUUID } from "node:crypto";
import { AutomationRuleDefinitionSchema, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import { AutomationEventEnvelopeSchema, isPlatformEvent, type AutomationEventEnvelope } from "@rental-os/core-contracts/platform-events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PlatformEventState } from "@rental-os/platform-contracts/events";
import type { AutomationExecutionReason, AutomationExecutionState } from "@rental-os/platform-contracts/automation";
import { AUTOMATION_POLICY, AUTOMATION_TRANSACTION_OPTIONS, lockAutomationTenant, parseAutomationJson,
  readAutomationExecution, readAutomationVersion, type AutomationClaim, type AutomationDatabase, type AutomationTransaction,
  type LoadedAutomationExecution, type StoredAutomationEvent, type StoredAutomationExecution, type StoredAutomationRuleVersion } from "./store";

export class AutomationQueue<Tx extends AutomationTransaction = AutomationTransaction> {
  constructor(readonly database: AutomationDatabase<Tx>) {}

  async materializeEvent(transaction: Tx, event: AutomationEventEnvelope, version: StoredAutomationRuleVersion, state: PlatformEventState): Promise<void> {
    const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
    const reason: AutomationExecutionReason = state === "late" ? "late_event" : state === "sequence_gap" ? "sequence_gap"
      : state === "unsupported_version" ? "unsupported_version" : event.depth >= definition.limits.maxDepth ? "loop_limit" : "event_received";
    // 同一因果链最多触发同一规则一次；不是仅限制直接父事件，避免规则间往返循环。
    const repeated = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT e."id" FROM automation_executions e JOIN automation_events v ON v."tenantId" = e."tenantId" AND v."id" = e."eventId"
      WHERE e."tenantId" = ${event.tenantId} AND e."ruleId" = ${version.ruleId}
        AND v."envelope"->>'rootEventId' = ${event.rootEventId} LIMIT 1`;
    await this.enqueueInTransaction(transaction, version, { eventId: event.id, scheduledFor: null,
      triggerKey: requestFingerprint({ eventId: event.id, request: "original" }),
      reason: repeated.length ? "loop_limit" : reason, state: !repeated.length && reason === "event_received" ? "queued" : "manual" }, !isPlatformEvent(event));
  }

  async enqueue(transaction: Tx, version: StoredAutomationRuleVersion,
    input: { triggerKey: string; eventId: string | null; scheduledFor: Date | null;
      reason: AutomationExecutionReason; state: AutomationExecutionState }): Promise<string> {
    return this.enqueueInTransaction(transaction, version, input, true);
  }

  /** 只有已由事件权威确认的原平台事实可在冻结租户登记；普通显式入队始终要求active。 */
  private async enqueueInTransaction(transaction: Tx, version: StoredAutomationRuleVersion,
    input: { triggerKey: string; eventId: string | null; scheduledFor: Date | null;
      reason: AutomationExecutionReason; state: AutomationExecutionState }, requireActive: boolean): Promise<string> {
    await lockAutomationTenant(transaction, version.tenantId, requireActive);
    const existing = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM automation_executions WHERE "tenantId" = ${version.tenantId} AND "ruleId" = ${version.ruleId}
        AND "ruleVersion" = ${version.version} AND "triggerKey" = ${input.triggerKey}`;
    if (existing.length) return existing[0].id;
    const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
    const counts = await transaction.$queryRaw<Array<{ total: bigint | number; ruleCount: bigint | number }>>`
      SELECT COUNT(*) AS "total", COUNT(*) FILTER (WHERE e."ruleId" = ${version.ruleId}) AS "ruleCount"
      FROM automation_executions e JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
      WHERE e."tenantId" = ${version.tenantId} AND j."status" NOT IN ('success', 'failed', 'denied', 'cancelled', 'skipped')`;
    if (Number(counts[0].total) >= AUTOMATION_POLICY.tenantBacklog || Number(counts[0].ruleCount) >= definition.limits.backlog)
      throw new Error("automation_backlog_capacity");
    const id = `auto_${randomUUID()}`, actionKey = `automation:${requestFingerprint({ tenantId: version.tenantId,
      ruleId: version.ruleId, version: version.version, trigger: input.triggerKey })}`;
    const payload = JSON.stringify({ format: "zelo-automation-job-1", ruleId: version.ruleId, ruleVersion: version.version });
    // 重叠计划可直接终结而不经过领取；结束时间仍在原AsyncJob同事务记录，供90天保留清理使用。
    const terminal = ["success", "failed", "denied", "cancelled", "skipped"].includes(input.state);
    await transaction.$executeRaw`INSERT INTO "AsyncJob"
      ("id", "tenantId", "jobType", "businessType", "status", "attempt", "maxAttempts", "scheduledAt", "operator", "payload", "createdAt", "updatedAt", "finishedAt")
      VALUES (${id}, ${version.tenantId}, 'automation.execute', 'automation', ${input.state}, 0, ${definition.limits.maxAttempts},
        (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), ${version.delegateUserId}, CAST(${payload} AS JSONB), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), CASE WHEN ${terminal} THEN (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ELSE NULL END)`;
    await transaction.$executeRaw`INSERT INTO automation_executions
      ("id", "tenantId", "ruleId", "ruleVersion", "triggerKey", "actionKey", "eventId", "scheduledFor", "fence", "reason")
      VALUES (${id}, ${version.tenantId}, ${version.ruleId}, ${version.version}, ${input.triggerKey}, ${actionKey}, ${input.eventId}, ${input.scheduledFor}, 0, ${input.reason})`;
    return id;
  }

  async claim(tenantId: string | null = null): Promise<AutomationClaim | null> {
    return this.database.$transaction(async transaction => {
      // 查询实际到期集合而非后台80条列表。每次只占一个租户，原Tenant锁按统一锁序取得。
      const tenants = await transaction.$queryRaw<Array<{ tenantId: string }>>`
        SELECT t."tenantId" FROM automation_tenants t JOIN "Tenant" tenant ON tenant."id" = t."tenantId" AND tenant."status"::text = 'active'
        WHERE t."paused" = FALSE AND (CAST(${tenantId} AS TEXT) IS NULL OR t."tenantId" = ${tenantId}) AND EXISTS (
          SELECT 1 FROM automation_executions e JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
          WHERE e."tenantId" = t."tenantId" AND (e."leaseUntil" IS NULL OR e."leaseUntil" <= (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))
            AND (j."scheduledAt" IS NULL OR j."scheduledAt" <= (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))
            AND j."status" IN ('queued', 'retry_wait', 'waiting_approval', 'running', 'unknown', 'cancel_requested'))
        ORDER BY t."lastClaimedAt", t."tenantId" LIMIT 32`;
      for (const candidate of tenants) {
        const tenantsLocked = await transaction.$queryRaw<Array<{ id: string; status: string }>>`
          SELECT "id", "status"::text AS "status" FROM "Tenant" WHERE "id" = ${candidate.tenantId} FOR UPDATE SKIP LOCKED`;
        if (tenantsLocked.length !== 1 || tenantsLocked[0].status.toLowerCase() !== "active") continue;
        const current = await transaction.$queryRaw<Array<{ paused: boolean | number }>>`
          SELECT "paused" FROM automation_tenants WHERE "tenantId" = ${candidate.tenantId} FOR UPDATE`;
        if (current.length !== 1) throw new Error("automation_tenant_controls_missing");
        if (current[0].paused) continue;
        const jobs = await transaction.$queryRaw<StoredAutomationExecution[]>`
          WITH candidates AS (
            SELECT e."id", ROW_NUMBER() OVER (PARTITION BY e."ruleId"
              ORDER BY (e."dispatchedAt" IS NOT NULL) DESC, j."scheduledAt", j."createdAt", e."id") AS position
            FROM automation_executions e JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
            WHERE e."tenantId" = ${candidate.tenantId} AND j."jobType" = 'automation.execute'
              AND (e."leaseUntil" IS NULL OR e."leaseUntil" <= (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))
              AND (j."scheduledAt" IS NULL OR j."scheduledAt" <= (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))
              AND j."status" IN ('queued', 'retry_wait', 'waiting_approval', 'running', 'unknown', 'cancel_requested'))
          SELECT e.*, j."status", j."attempt", j."maxAttempts", j."scheduledAt", j."startedAt", j."finishedAt", j."createdAt", j."result"
          FROM candidates c JOIN automation_executions e ON e."id" = c."id"
          JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
          JOIN automation_rules r ON r."tenantId" = e."tenantId" AND r."id" = e."ruleId"
          WHERE c.position = 1 ORDER BY r."lastClaimedAt", e."ruleId" LIMIT 20 FOR UPDATE OF e, j, r`;
        for (const execution of jobs) {
          await transaction.$executeRaw`UPDATE automation_rules SET "lastClaimedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
            WHERE "tenantId" = ${execution.tenantId} AND "id" = ${execution.ruleId}`;
          const recovery = execution.dispatchedAt !== null;
          const version = await readAutomationVersion(transaction, execution.tenantId, execution.ruleId, execution.ruleVersion);
          const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
          if (!recovery) {
            const active = await transaction.$queryRaw<Array<{ total: bigint | number; ruleCount: bigint | number }>>`
              SELECT COUNT(*) AS "total", COUNT(*) FILTER (WHERE e."ruleId" = ${execution.ruleId}) AS "ruleCount"
              FROM automation_executions e JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
              WHERE e."tenantId" = ${execution.tenantId} AND e."id" <> ${execution.id}
                AND (e."dispatchedAt" IS NOT NULL AND j."status" IN ('running', 'unknown', 'cancel_requested')
                  OR e."leaseUntil" > (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AND j."status" = 'running')`;
            if (Number(active[0].total) >= AUTOMATION_POLICY.tenantConcurrency || Number(active[0].ruleCount) >= definition.limits.concurrency) continue;
            const recent = await transaction.$queryRaw<Array<{ total: number }>>`
              SELECT CASE WHEN "rateWindowStart" > ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') - INTERVAL '1 minute') THEN "rateCount" ELSE 0 END AS "total"
              FROM automation_rules WHERE "tenantId" = ${execution.tenantId} AND "id" = ${execution.ruleId}`;
            if (Number(recent[0].total) >= definition.limits.perMinute) continue;
          }
          const token = randomBytes(32).toString("hex"), fence = execution.fence + 1;
          if (!Number.isSafeInteger(fence) || fence > 2_000_000_000) throw new Error("automation_fence_exhausted");
          await transaction.$executeRaw`UPDATE automation_executions SET "fence" = ${fence}, "claimToken" = ${token},
            "leaseUntil" = ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') + INTERVAL '60 seconds') WHERE "id" = ${execution.id} AND "tenantId" = ${execution.tenantId}`;
          const status = recovery ? execution.status === "cancel_requested" ? "cancel_requested" : "unknown" : "running";
          await transaction.$executeRaw`UPDATE "AsyncJob" SET "status" = ${status}, "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
            WHERE "id" = ${execution.id} AND "tenantId" = ${execution.tenantId}`;
          await transaction.$executeRaw`UPDATE automation_tenants SET "lastClaimedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "tenantId" = ${execution.tenantId}`;
          return { execution: { ...execution, status, fence, claimToken: token }, token, fence, recovery };
        }
        // 容量受限租户也推进公平位置，避免前32个饱和租户永久挡住其余租户。
        await transaction.$executeRaw`UPDATE automation_tenants SET "lastClaimedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "tenantId" = ${candidate.tenantId}`;
      }
      return null;
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }

  async load(claim: AutomationClaim): Promise<LoadedAutomationExecution> {
    return this.database.$transaction(async transaction => {
      const execution = await this.held(transaction, claim);
      const version = await readAutomationVersion(transaction, execution.tenantId, execution.ruleId, execution.ruleVersion);
      const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      if (requestFingerprint(definition) !== version.definitionHash) throw new Error("automation_rule_integrity_invalid");
      let event: AutomationEventEnvelope | null = null;
      if (execution.eventId) {
        const rows = await transaction.$queryRaw<StoredAutomationEvent[]>`
          SELECT * FROM automation_events WHERE "tenantId" = ${execution.tenantId} AND "id" = ${execution.eventId}`;
        if (rows.length !== 1) throw new Error("automation_event_missing");
        event = AutomationEventEnvelopeSchema.parse(parseAutomationJson(rows[0].envelope));
        if (requestFingerprint(event) !== rows[0].fingerprint) throw new Error("automation_event_integrity_invalid");
      }
      return { execution, definition, version, event };
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }

  /** 此短事务必须先提交，原Core回调随后在自己的正式授权/事务内执行。 */
  async markDispatched(claim: AutomationClaim, prepared: { preparationHash: string; approvalReference: string | null }): Promise<number> {
    return this.database.$transaction(async transaction => {
      await lockAutomationTenant(transaction, claim.execution.tenantId);
      const execution = await this.held(transaction, claim);
      if (execution.dispatchedAt || execution.status !== "running" || execution.attempt >= execution.maxAttempts)
        throw new Error("automation_dispatch_not_allowed");
      const controls = await transaction.$queryRaw<Array<{ enabled: boolean | number; paused: boolean | number }>>`
        SELECT r."enabled", t."paused" FROM automation_rules r JOIN automation_tenants t ON t."tenantId" = r."tenantId"
        WHERE r."tenantId" = ${execution.tenantId} AND r."id" = ${execution.ruleId}`;
      if (controls.length !== 1 || !controls[0].enabled || controls[0].paused) throw new Error("automation_dispatch_disabled");
      const version = await readAutomationVersion(transaction, execution.tenantId, execution.ruleId, execution.ruleVersion);
      const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      const occupied = await transaction.$executeRaw`UPDATE automation_rules
        SET "rateCount" = CASE WHEN "rateWindowStart" > ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') - INTERVAL '1 minute') THEN "rateCount" + 1 ELSE 1 END,
          "rateWindowStart" = CASE WHEN "rateWindowStart" > ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') - INTERVAL '1 minute') THEN "rateWindowStart" ELSE (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') END
        WHERE "tenantId" = ${execution.tenantId} AND "id" = ${execution.ruleId}
          AND ("rateWindowStart" IS NULL OR "rateWindowStart" <= ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') - INTERVAL '1 minute') OR "rateCount" < ${definition.limits.perMinute})`;
      if (occupied !== 1) throw new Error("automation_dispatch_rate_limited");
      await transaction.$executeRaw`UPDATE automation_executions SET "dispatchedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
        "preparationHash" = ${prepared.preparationHash}, "approvalReference" = ${prepared.approvalReference}
        WHERE "id" = ${execution.id} AND "tenantId" = ${execution.tenantId}`;
      await transaction.$executeRaw`UPDATE "AsyncJob" SET "attempt" = "attempt" + 1, "startedAt" = COALESCE("startedAt", (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')), "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
        WHERE "id" = ${execution.id} AND "tenantId" = ${execution.tenantId}`;
      return execution.attempt + 1;
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }

  /** 原动作事务中末次复核领取与停派发，持有同一租户锁直到原动作提交，关闭标记到调用之间的窗口。 */
  async assertDispatch(transaction: Tx, claim: AutomationClaim): Promise<void> {
    await lockAutomationTenant(transaction, claim.execution.tenantId);
    const execution = await this.held(transaction, claim);
    if (!execution.dispatchedAt || execution.status !== "running") throw new Error("automation_dispatch_not_allowed");
    const rows = await transaction.$queryRaw<Array<{ enabled: boolean | number; paused: boolean | number }>>`
      SELECT r."enabled", t."paused" FROM automation_rules r JOIN automation_tenants t ON t."tenantId" = r."tenantId"
      WHERE r."tenantId" = ${execution.tenantId} AND r."id" = ${execution.ruleId}`;
    if (rows.length !== 1 || !rows[0].enabled || rows[0].paused) throw new Error("automation_dispatch_disabled");
  }

  async finish(claim: AutomationClaim, input: { state: AutomationExecutionState; reason: AutomationExecutionReason;
    reference?: { type: string; id: string } | null; delaySeconds?: number; approvalReference?: string | null;
    /** 标记事务应答不确定时，从当前原账判断；不能由调用栈是否进入execute推断未派发。 */
    inspectUncertainDispatch?: boolean;
    /** 只能在原执行者明确确认未提交时释放派发标记；结果核对路径不得自动重发。 */
    provenNotSubmitted?: boolean }): Promise<boolean> {
    return this.database.$transaction(async transaction => {
      await lockAutomationTenant(transaction, claim.execution.tenantId);
      let execution: StoredAutomationExecution;
      try { execution = await this.held(transaction, claim); } catch { return false; }
      if (input.inspectUncertainDispatch && execution.dispatchedAt !== null)
        input = { ...input, state: "unknown", reason: "original_result_required", provenNotSubmitted: false };
      if (input.provenNotSubmitted && (claim.recovery || input.state !== "retry_wait")) throw new Error("automation_retry_evidence_invalid");
      if (input.delaySeconds !== undefined && (!Number.isInteger(input.delaySeconds) || input.delaySeconds < 1 || input.delaySeconds > 86400))
        throw new Error("automation_delay_invalid");
      const terminal = ["success", "failed", "denied", "cancelled", "skipped"].includes(input.state);
      const previous = parseAutomationJson<{ attempts?: unknown[] } | null>(execution.result);
      const attempts = Array.isArray(previous?.attempts) ? previous.attempts.slice(-5) : [];
      if (input.reference && execution.attempt > 0) attempts.push({ attempt: execution.attempt, state: input.state, originalResult: input.reference });
      const result = JSON.stringify({ reason: input.reason, originalResult: input.reference ?? null, attempts: attempts.slice(-5) });
      const delay = input.delaySeconds ?? AUTOMATION_POLICY.reconcileSeconds;
      await transaction.$executeRaw`UPDATE "AsyncJob" SET "status" = ${input.state}, "result" = CAST(${result} AS JSONB), "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
        "scheduledAt" = ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') + make_interval(secs => ${delay})),
        "finishedAt" = CASE WHEN ${terminal} THEN (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ELSE NULL END WHERE "id" = ${execution.id} AND "tenantId" = ${execution.tenantId}`;
      await transaction.$executeRaw`UPDATE automation_executions SET "reason" = ${input.reason}, "claimToken" = NULL, "leaseUntil" = NULL,
        "dispatchedAt" = CASE WHEN ${Boolean(input.provenNotSubmitted)} THEN NULL ELSE "dispatchedAt" END,
        "approvalReference" = COALESCE(CAST(${input.approvalReference ?? null} AS TEXT), "approvalReference")
        WHERE "id" = ${execution.id} AND "tenantId" = ${execution.tenantId}`;
      return true;
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }

  private async held(transaction: Tx, claim: AutomationClaim): Promise<StoredAutomationExecution> {
    const execution = await readAutomationExecution(transaction, claim.execution.tenantId, claim.execution.id, true);
    const clocks = await transaction.$queryRaw<Array<{ now: Date }>>`SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS "now"`;
    if (!execution || execution.fence !== claim.fence || execution.claimToken !== claim.token
      || !execution.leaseUntil || execution.leaseUntil <= clocks[0].now) throw new Error("automation_claim_lost");
    return execution;
  }
}
