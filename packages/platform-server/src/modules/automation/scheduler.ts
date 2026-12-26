/** 定时计划与事件共用原AsyncJob执行链。计划游标、稳定触发键和实例在同一事务提交；停用不回滚旧事实。 */
import { AutomationRuleDefinitionSchema, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { AutomationQueue } from "./queue";
import { dueAutomationSchedule } from "./schedule";
import { AUTOMATION_TRANSACTION_OPTIONS, AutomationTenantUnavailableError, lockAutomationTenant, parseAutomationJson, readAutomationVersion,
  type AutomationTransaction, type StoredAutomationRule } from "./store";

export class AutomationScheduler<Tx extends AutomationTransaction = AutomationTransaction> {
  constructor(private readonly queue: AutomationQueue<Tx>, private readonly collectPlatform?:
    (transaction: Tx, tenantId: string, definition: AutomationRuleDefinition) => Promise<number>) {}
  async runOnce(tenantId: string | null = null): Promise<{ examined: number; created: number; collected: number }> {
    const candidates = await this.queue.database.$transaction(async transaction => await transaction.$queryRaw<Array<{ tenantId: string; id: string }>>`
      SELECT r."tenantId", r."id" FROM automation_rules r JOIN automation_tenants t ON t."tenantId" = r."tenantId"
      JOIN "Tenant" tenant ON tenant."id" = r."tenantId" AND tenant."status"::text = 'active'
      JOIN automation_rule_versions v ON v."tenantId" = r."tenantId" AND v."ruleId" = r."id" AND v."version" = r."publishedVersion"
      WHERE r."enabled" = TRUE AND t."paused" = FALSE AND (CAST(${tenantId} AS TEXT) IS NULL OR r."tenantId" = ${tenantId})
        AND (v."definition"->'trigger'->>'kind' = 'schedule'
          OR (${!!this.collectPlatform} AND v."definition"->'trigger'->>'kind' = 'platform_event'))
        AND (r."scheduleCursor" IS NULL OR r."scheduleCursor" < ((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') - INTERVAL '5 seconds'))
      ORDER BY r."scheduleCursor", r."tenantId", r."id" LIMIT 20`, AUTOMATION_TRANSACTION_OPTIONS);
    let created = 0, collected = 0, unavailable = false;
    for (const candidate of candidates) {
      try {
        const result = await this.queue.database.$transaction(async transaction => {
          await lockAutomationTenant(transaction, candidate.tenantId);
          const controls = await transaction.$queryRaw<Array<{ paused: boolean | number }>>`
            SELECT "paused" FROM automation_tenants WHERE "tenantId" = ${candidate.tenantId} FOR UPDATE`;
          if (controls.length !== 1) throw new Error("automation_tenant_controls_missing");
          if (controls[0].paused) return { created: 0, collected: 0 };
          const rows = await transaction.$queryRaw<StoredAutomationRule[]>`
            SELECT * FROM automation_rules WHERE "tenantId" = ${candidate.tenantId} AND "id" = ${candidate.id} FOR UPDATE`;
          const rule = rows[0];
          if (!rule?.enabled || rule.publishedVersion === null) return { created: 0, collected: 0 };
          const version = await readAutomationVersion(transaction, rule.tenantId, rule.id, rule.publishedVersion);
          const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
          if (definition.trigger.kind === "platform_event" && this.collectPlatform) {
            const count = await this.collectPlatform(transaction, rule.tenantId, definition);
            await transaction.$executeRaw`UPDATE automation_rules SET "scheduleCursor" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "tenantId" = ${rule.tenantId} AND "id" = ${rule.id}`;
            return { created: 0, collected: count };
          }
          if (definition.trigger.kind !== "schedule") return { created: 0, collected: 0 };
          const clocks = await transaction.$queryRaw<Array<{ now: Date }>>`SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS "now"`;
          const now = clocks[0].now;
          const due = dueAutomationSchedule(definition.trigger.schedule, (rule.scheduleCursor ?? version.publishedAt).toISOString(), now.toISOString());
          let count = 0;
          for (const occurrence of due.occurrences) {
            const busy = await transaction.$queryRaw<Array<{ active: bigint | number; waiting: bigint | number }>>`
              SELECT COUNT(*) FILTER (WHERE j."status" IN ('running', 'unknown', 'cancel_requested')) AS "active",
                COUNT(*) FILTER (WHERE j."status" IN ('queued', 'retry_wait', 'waiting_approval', 'manual')) AS "waiting"
              FROM automation_executions e JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
              WHERE e."tenantId" = ${rule.tenantId} AND e."ruleId" = ${rule.id}`;
            const overlaps = Number(busy[0].active) + Number(busy[0].waiting) > 0;
            const skip = overlaps && (definition.trigger.schedule.overlap === "skip" || Number(busy[0].waiting) > 0);
            await this.queue.enqueue(transaction, version, { eventId: null, scheduledFor: new Date(occurrence.at),
              triggerKey: requestFingerprint({ schedule: occurrence.at, request: "original" }),
              state: skip ? "skipped" : "queued", reason: skip ? "overlap_skipped" : "scheduled" });
            count++;
          }
          // CURRENT_TIMESTAMP 是同一事务的取样。避免 Date 回绑后按连接时区转换成无时区的游标。
          await transaction.$executeRaw`UPDATE automation_rules SET "scheduleCursor" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
            WHERE "tenantId" = ${rule.tenantId} AND "id" = ${rule.id}`;
          return { created: count, collected: 0 };
        }, AUTOMATION_TRANSACTION_OPTIONS);
        created += result.created; collected += result.collected;
      } catch (error) {
        // 已选中后冻结/失权只结束本候选事务；不推进失败游标，也不影响本批其他租户。
        if (!(error instanceof AutomationTenantUnavailableError || error instanceof ForbiddenException || error instanceof UnauthorizedException))
          unavailable = true;
      }
    }
    // 未知读库/结构/提交错误保留失败结果。固定20项处理完后只报告一个脱敏错误，不重试或假报全部成功。
    if (unavailable) throw new Error("automation_scheduler_unavailable");
    return { examined: candidates.length, created, collected };
  }
}
