/** 原租户会话下的草稿/不可变发布/停用/执行查询。原执行账只追加/状态推进，不覆盖历史发布定义。
 * 每个定义由实际Core目录与当前授权校验；编辑不改变运行版本，停用只阻止新派发。 */
import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { AutomationRuleDefinitionSchema, type AutomationRuleDefinition, type CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import { AutomationRuleDisabledSchema } from "@rental-os/core-contracts/automation/http";
import { automationTriggerSourceKey, type AutomationEventRegistry } from "@rental-os/core-contracts/platform-events";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { AutomationRuleSummary, AutomationRuleListItem, AutomationRuleDisabled, AutomationExecutionSummary, AutomationPublicationLabel } from "@rental-os/platform-contracts/automation";
import type { AutomationManagementAuthority } from "./authority";
import { automationDefinitionHash, validateAutomationDefinition } from "./definition";
import { previewAutomationSchedule } from "./schedule";
import { AUTOMATION_POLICY, AUTOMATION_TRANSACTION_OPTIONS, lockAutomationTenant, parseAutomationJson, readAutomationExecution,
  readAutomationVersion, writeAutomationAudit, type AutomationDatabase, type AutomationTransaction, type StoredAutomationRule } from "./store";

export interface AutomationRuleAccess<Tx extends AutomationTransaction> {
  /** 发布/展示时复核所选Core当前状态/成员使用权和所声明字段权限；不从注册目录默认允许。 */
  assertDefinition(transaction: Tx, user: SystemUserRow, definition: AutomationRuleDefinition): Promise<void>;
  /** 事件/原结果详情仍由对象ACL决定，不因拥有规则管理权限释放业务定位。 */
  assertExecution(transaction: Tx, user: SystemUserRow, executionId: string): Promise<void>;
}

export class AutomationRulesApplication<Tx extends AutomationTransaction = AutomationTransaction> {
  constructor(private readonly database: AutomationDatabase<Tx>, private readonly authority: AutomationManagementAuthority<Tx>,
    private readonly events: AutomationEventRegistry, private readonly actions: CoreAutomationRegistry,
    private readonly access: AutomationRuleAccess<Tx>) {}
  private definition(input: unknown): AutomationRuleDefinition {
    try { return validateAutomationDefinition(input, this.events, this.actions); }
    catch { throw new BadRequestException("规则与当前事件/动作字段或有限计划不兼容，请核登记版本、字段绑定和计划政策"); }
  }
  private run<T>(work: (transaction: Tx, user: SystemUserRow) => Promise<T>, disablingRuleId?: string): Promise<T> {
    return this.database.$transaction(transaction => disablingRuleId !== undefined && this.authority.withDisable
      ? this.authority.withDisable(transaction, disablingRuleId, workUser => work(transaction, workUser))
      : this.authority.withCurrent(transaction, workUser => work(transaction, workUser)),
      AUTOMATION_TRANSACTION_OPTIONS);
  }
  private async rule(transaction: Tx, tenantId: string, id: string): Promise<StoredAutomationRule> {
    const rows = await transaction.$queryRaw<StoredAutomationRule[]>`
      SELECT * FROM automation_rules WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException("自动化规则不存在");
    return rows[0];
  }
  private async summary(transaction: Tx, row: StoredAutomationRule): Promise<AutomationRuleSummary<AutomationRuleDefinition>> {
    const published = row.publishedVersion === null ? null : await readAutomationVersion(transaction, row.tenantId, row.id, row.publishedVersion);
    return { id: row.id, name: row.name, revision: row.revision, enabled: Boolean(row.enabled),
      publishedVersion: row.publishedVersion, publishedHash: published?.definitionHash ?? null,
      delegateUserId: published?.delegateUserId ?? row.createdBy, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
      definition: AutomationRuleDefinitionSchema.parse(parseAutomationJson(row.draft)) };
  }
  // Project the exact publication, never the editable draft. A revoked or incompatible
  // definition must not hide the original stop control or block receipt recovery.
  private async publication(transaction: Tx, user: SystemUserRow, raw: unknown, hash: string | null): Promise<AutomationPublicationLabel | undefined> {
    if (!raw || !hash) return;
    try {
      const definition = validateAutomationDefinition(parseAutomationJson(raw), this.events, this.actions);
      if (automationDefinitionHash(definition) !== hash) return;
      await this.access.assertDefinition(transaction, user, definition);
      const { name, trigger, action, conditions } = definition;
      const eventTitle = trigger.kind !== "schedule" ? this.events.resolve(automationTriggerSourceKey(trigger)!, trigger.type, trigger.version)?.title : undefined;
      const actionTitle = action.kind === "core" ? this.actions.resolve(action.coreId, action.id, action.version)?.title : undefined;
      const schedule = trigger.kind === "schedule" ? { localTime: trigger.schedule.localTime, weekdays: trigger.schedule.weekdays,
        timeZone: trigger.schedule.timeZone, monthDays: trigger.schedule.monthDays } : undefined;
      return { name, trigger: trigger.kind, eventTitle, schedule, conditionCount: conditions.length, action: action.kind, actionTitle };
    } catch { return undefined; }
  }
  list(cursor: string | null = null) {
    if (cursor !== null && !/^rule_[a-f0-9-]{36}$/u.test(cursor)) throw new BadRequestException("规则游标无效");
    return this.run(async (transaction, user) => {
      const rows = await transaction.$queryRaw<Array<Pick<StoredAutomationRule, "id" | "name" | "revision" | "enabled" | "publishedVersion" | "updatedAt"> & { definition: unknown; definitionHash: string | null }>>`
        SELECT r."id", r."name", r."revision", r."enabled", r."publishedVersion", r."updatedAt", v."definition", v."definitionHash"
        FROM automation_rules r LEFT JOIN automation_rule_versions v
          ON v."tenantId" = r."tenantId" AND v."ruleId" = r."id" AND v."version" = r."publishedVersion"
        WHERE r."tenantId" = ${user.tenantId} AND r."id" > ${cursor ?? ""} ORDER BY r."id" LIMIT 31`;
      const summaries: AutomationRuleListItem[] = [];
      for (const row of rows.slice(0, 30)) {
        const publication = await this.publication(transaction, user, row.definition, row.definitionHash);
        summaries.push({ id: row.id, name: row.name, revision: row.revision, enabled: Boolean(row.enabled),
          publishedVersion: row.publishedVersion, updatedAt: row.updatedAt.toISOString(), ...(publication && { publication }) });
      }
      return { rows: summaries,
        nextCursor: rows.length > 30 ? rows[29].id : null };
    });
  }
  read(id: string) {
    return this.run(async (transaction, user) => {
      const row = await this.rule(transaction, user.tenantId, id), result = await this.summary(transaction, row);
      await this.access.assertDefinition(transaction, user, result.definition);
      return result;
    });
  }
  validate(input: unknown) {
    return this.run(async (transaction, user) => {
      const definition = this.definition(input);
      await this.access.assertDefinition(transaction, user, definition);
      return { definition, hash: automationDefinitionHash(definition) };
    });
  }
  save(input: { id?: string; revision?: number; definition: unknown }) {
    return this.run(async (transaction, user) => {
      const definition = this.definition(input.definition);
      await this.access.assertDefinition(transaction, user, definition);
      await lockAutomationTenant(transaction, user.tenantId);
      const draft = JSON.stringify(definition), id = input.id ?? `rule_${randomUUID()}`;
      if (input.id) {
        const row = await this.rule(transaction, user.tenantId, id);
        if (row.revision !== input.revision) throw new ConflictException("规则已变化，请读取当前版本");
        await transaction.$executeRaw`UPDATE automation_rules SET "name" = ${definition.name}, "draft" = CAST(${draft} AS JSONB), "revision" = "revision" + 1,
          "updatedBy" = ${user.id}, "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      } else {
        const counts = await transaction.$queryRaw<Array<{ total: bigint | number }>>`
          SELECT COUNT(*) AS "total" FROM automation_rules WHERE "tenantId" = ${user.tenantId}`;
        if (Number(counts[0].total) >= AUTOMATION_POLICY.tenantRules) throw new BadRequestException("自动化规则数量已达上限");
        await transaction.$executeRaw`INSERT INTO automation_rules
          ("tenantId", "id", "name", "revision", "enabled", "draft", "createdBy", "updatedBy", "createdAt", "updatedAt", "lastClaimedAt")
          VALUES (${user.tenantId}, ${id}, ${definition.name}, 1, FALSE, CAST(${draft} AS JSONB), ${user.id}, ${user.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
      }
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.rule.save", id, { definitionHash: automationDefinitionHash(definition) });
      return this.summary(transaction, await this.rule(transaction, user.tenantId, id));
    });
  }
  publish(id: string, revision: number, hash: string) {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      const row = await this.rule(transaction, user.tenantId, id);
      if (row.revision !== revision) throw new ConflictException("规则已变化，请重新预览发布");
      const definition = this.definition(parseAutomationJson(row.draft));
      if (automationDefinitionHash(definition) !== hash) throw new ConflictException("发布内容与预览不同");
      await this.access.assertDefinition(transaction, user, definition);
      const version = (row.publishedVersion ?? 0) + 1;
      if (version > 1000) throw new BadRequestException("单条规则已达1000个历史版本上限，请停用并建立新规则；原实例继续保留");
      await transaction.$executeRaw`INSERT INTO automation_rule_versions
        ("tenantId", "ruleId", "version", "definition", "definitionHash", "delegateUserId", "publishedAt")
        VALUES (${user.tenantId}, ${id}, ${version}, CAST(${JSON.stringify(definition)} AS JSONB), ${hash}, ${user.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
      await transaction.$executeRaw`UPDATE automation_rules SET "publishedVersion" = ${version}, "enabled" = TRUE, "revision" = "revision" + 1,
        "scheduleCursor" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), "updatedBy" = ${user.id}, "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.rule.publish", id, { version, definitionHash: hash });
      return this.summary(transaction, await this.rule(transaction, user.tenantId, id));
    });
  }
  disable(id: string, revision: number): Promise<AutomationRuleDisabled> {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      const row = await this.rule(transaction, user.tenantId, id);
      if (row.revision !== revision) throw new ConflictException("规则已变化，请重新读取");
      await transaction.$executeRaw`UPDATE automation_rules SET "enabled" = FALSE, "revision" = "revision" + 1, "updatedBy" = ${user.id}, "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.rule.disable", id, {});
      return AutomationRuleDisabledSchema.parse({ id, revision: row.revision + 1, enabled: false, publishedVersion: row.publishedVersion });
    }, id);
  }
  previewSchedule(input: unknown, after: string, through: string) {
    return this.run(async () => {
      try { return previewAutomationSchedule(input, after, through); }
      catch { throw new BadRequestException("计划时区、时刻或预览范围无效；范围最多366天"); }
    });
  }
  execution(id: string): Promise<AutomationExecutionSummary> {
    return this.run(async (transaction, user) => {
      const row = await readAutomationExecution(transaction, user.tenantId, id);
      if (!row) throw new NotFoundException("自动化执行不存在");
      await this.access.assertExecution(transaction, user, id);
      const version = await readAutomationVersion(transaction, user.tenantId, row.ruleId, row.ruleVersion);
      const result = parseAutomationJson<{ originalResult?: { type: string; id: string } | null } | null>(row.result);
      const publication = await this.publication(transaction, user, version.definition, version.definitionHash);
      return { id: row.id, ruleId: row.ruleId, ruleVersion: row.ruleVersion, ruleHash: version.definitionHash, actionKey: row.actionKey,
        ...(publication && { publication }),
        delegateUserId: version.delegateUserId,
        eventId: row.eventId, scheduledFor: row.scheduledFor?.toISOString() ?? null, state: row.status, reason: row.reason,
        attempt: row.attempt, maxAttempts: row.maxAttempts, nextAttemptAt: row.scheduledAt?.toISOString() ?? null,
        startedAt: row.startedAt?.toISOString() ?? null, finishedAt: row.finishedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
        originalResult: result?.originalResult ?? null, approvalReference: row.approvalReference,
        recovery: ["unknown", "running", "cancel_requested"].includes(row.status) || row.status === "manual" && row.dispatchedAt !== null ? "read_original_result"
          : row.status === "manual" ? "manual_review" : "none" };
    });
  }
  cancel(id: string) {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      const row = await readAutomationExecution(transaction, user.tenantId, id, true);
      if (!row) throw new NotFoundException("自动化执行不存在");
      await this.access.assertExecution(transaction, user, id);
      if (["success", "failed", "denied", "cancelled", "skipped"].includes(row.status)) return { id, state: row.status };
      const state = row.dispatchedAt ? "cancel_requested" : "cancelled";
      await transaction.$executeRaw`UPDATE "AsyncJob" SET "status" = ${state}, "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
        "finishedAt" = CASE WHEN ${state === "cancelled"} THEN (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ELSE NULL END WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      const reason = row.dispatchedAt ? "cancel_requested" : "cancelled_before_dispatch";
      await transaction.$executeRaw`UPDATE automation_executions SET "reason" = ${reason}, "fence" = "fence" + 1, "claimToken" = NULL, "leaseUntil" = NULL
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.execution.cancel", id, { state });
      return { id, state };
    });
  }
  reconcile(id: string) {
    return this.run(async (transaction, user) => {
      await lockAutomationTenant(transaction, user.tenantId);
      const row = await readAutomationExecution(transaction, user.tenantId, id, true);
      if (!row) throw new NotFoundException("自动化执行不存在");
      await this.access.assertExecution(transaction, user, id);
      if (!row.dispatchedAt || !["unknown", "manual", "cancel_requested"].includes(row.status))
        throw new ForbiddenException("只有已派发的原结果允许核对，不允许从此入口重发");
      await transaction.$executeRaw`UPDATE "AsyncJob" SET "status" = 'unknown', "scheduledAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), "updatedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${id}`;
      await writeAutomationAudit(transaction, user.tenantId, user.id, "automation.execution.reconcile", id, { actionKey: row.actionKey });
      return { id, state: "unknown" as const, recovery: "read_original_result" as const };
    });
  }
}
