import { crmPlatformData } from "./platform-data-port";
/** CRM模板门面在同一Native事务复用公共RulesApplication；原键、映射和公共版本原子提交。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreEventRegistry } from "@rental-os/core-contracts/events";
import type { CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import { combineAutomationEvents, registerPlatformEvents } from "@rental-os/core-contracts/platform-events";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { AutomationRulesApplication, PlatformAutomationManagementAuthority, AUTOMATION_TRANSACTION_OPTIONS,
  type AutomationDatabase, type AutomationRuleAccess } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { CrmAutomationReceiptSchema, CrmFirstFollowUpRuleSchema, SaveCrmFirstFollowUpSchema,
  PublishCrmFirstFollowUpSchema, DisableCrmFirstFollowUpSchema, CrmFirstFollowUpInputSchema, type CrmAutomationReceipt } from "./automation-contracts";
import { crmFirstFollowUpConfig, crmFirstFollowUpDefinition } from "./automation-definition";
import type { CrmAutomationManagementAction, createCrmAutomationAuthority } from "./automation-platform";

const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
type RuleRow = { ruleId: string; revision: bigint | number; value: unknown };
export class CrmAutomationRulesService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly input: { database: AutomationDatabase<Tx>; principals: PlatformPrincipalAuthority<Tx>;
    authority: ReturnType<typeof createCrmAutomationAuthority<Tx>>; audit: PlatformCoreBusinessAudit<Tx>;
    events: CoreEventRegistry; actions: CoreAutomationRegistry; ruleAccess: AutomationRuleAccess<Tx>; eventHandoffConfigured: boolean;
    workerState?: () => "disabled" | "stopped" | "running" }) {}

  private run<T>(principal: CorePrincipal, action: CrmAutomationManagementAction, work: (tx: Tx, rules: AutomationRulesApplication<Tx>) => Promise<T>,
    purpose: "business" | "original_receipt" = "business") {
    return this.input.database.$transaction(async tx => {
      const lease = await this.input.authority.management(tx, principal, action, purpose);
      const native = { $transaction: <Result>(consume: (same: Tx) => Promise<Result>) => consume(tx) };
      const originalAccess = this.input.ruleAccess;
      const access: AutomationRuleAccess<Tx> = {
        async assertDefinition(transaction, user, definition) {
          if (transaction !== tx || user.tenantId !== principal.tenantId || user.id !== principal.subjectId)
            throw new CrmError("denied", "模板管理必须沿原操作者和同一事务");
          crmFirstFollowUpConfig(definition);
          // 本人固定模板没有客户正文；读取/草稿不取得后台执行权，发布另核完整原委托。
          if (action === "publish") await originalAccess.assertDefinition(transaction, user, definition);
        },
        assertExecution: originalAccess.assertExecution
      };
      const rules = new AutomationRulesApplication(native, new PlatformAutomationManagementAuthority(this.input.principals),
        combineAutomationEvents(this.input.events, registerPlatformEvents([])), this.input.actions, access);
      const result = await work(tx, rules); await lease.revalidate(); return result;
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }
  private async stored(tx: Tx, principal: CorePrincipal) {
    const rows = await tx.$queryRaw<RuleRow[]>`SELECT "rule_id" AS "ruleId",revision,value FROM "crm_first_followup_rules"
      WHERE "tenant_id"=${principal.tenantId} AND "owner_id"=${principal.subjectId} FOR UPDATE`;
    if (!rows.length) return;
    const value = CrmFirstFollowUpRuleSchema.parse(json(rows[0].value));
    if (rows.length !== 1 || value.id !== rows[0].ruleId || value.revision !== Number(rows[0].revision) || value.ownerId !== principal.subjectId)
      throw new CrmError("state_conflict", "CRM自动化模板映射不一致");
    return value;
  }
  private async current(tx: Tx, rules: AutomationRulesApplication<Tx>, principal: CorePrincipal) {
    const stored = await this.stored(tx, principal);
    if (!stored) return;
    const actual = await rules.read(stored.id);
    if (actual.delegateUserId !== principal.subjectId) throw new CrmError("denied", "原规则不属于本人创建或发布委托");
    const value = CrmFirstFollowUpRuleSchema.parse({ id: actual.id, ownerId: stored.ownerId, revision: actual.revision,
      enabled: actual.enabled, publishedVersion: actual.publishedVersion, publishedHash: actual.publishedHash,
      draft: crmFirstFollowUpConfig(actual.definition), updatedAt: actual.updatedAt });
    if (requestFingerprint(value) !== requestFingerprint(stored))
      throw new CrmError("revision_conflict", "原公共规则已变化，需核对CRM模板的原版本映射");
    return value;
  }
  read(principal: CorePrincipal) {
    return this.run(principal, "read", async (tx, rules) => ({ rule: await this.current(tx, rules, principal) ?? null,
      eventHandoff: this.input.eventHandoffConfigured ? "configured" as const : "unavailable" as const,
      worker: this.input.workerState?.() ?? "unavailable" as const }));
  }
  preview(principal: CorePrincipal, input: unknown) {
    return this.run(principal, "manage", async (_tx, rules) => {
      const definition = crmFirstFollowUpDefinition(CrmFirstFollowUpInputSchema.parse(input));
      const result = await rules.validate(definition); return { draft: crmFirstFollowUpConfig(result.definition), hash: result.hash };
    });
  }
  private fingerprint(principal: CorePrincipal, action: string, command: unknown) {
    return requestFingerprint([principal.tenantId, principal.subjectId, `crm.automation.${action}`, command]);
  }
  private async previous(tx: Tx, principal: CorePrincipal, operationId: string, fingerprint: string) {
    const rows = await tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId",fingerprint,result FROM "crm_automation_operations"
      WHERE "tenant_id"=${principal.tenantId} AND "operation_id"=${operationId}`;
    if (!rows.length) return;
    if (rows.length !== 1 || rows[0].actorId !== principal.subjectId || rows[0].fingerprint !== fingerprint)
      throw new CrmError("operation_conflict", "原自动化操作键已用于不同请求");
    const receipt = CrmAutomationReceiptSchema.parse(json(rows[0].result)), rule = await this.stored(tx, principal);
    if (!rule || receipt.ruleId !== rule.id || receipt.operationId !== operationId) throw new CrmError("denied", "原自动化规则不在本人范围");
    return receipt;
  }
  private async persist(tx: Tx, principal: CorePrincipal, actual: Awaited<ReturnType<AutomationRulesApplication<Tx>["read"]>>,
    operationId: string, action: CrmAutomationReceipt["action"], fingerprint: string, exists: boolean) {
    if (actual.delegateUserId !== principal.subjectId) throw new CrmError("denied", "模板映射不能接管他人的原规则");
    const value = CrmFirstFollowUpRuleSchema.parse({ id: actual.id, ownerId: principal.subjectId, revision: actual.revision,
      enabled: actual.enabled, publishedVersion: actual.publishedVersion, publishedHash: actual.publishedHash,
      draft: crmFirstFollowUpConfig(actual.definition), updatedAt: actual.updatedAt });
    const changed = exists ? await tx.$executeRaw`UPDATE "crm_first_followup_rules" SET revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${principal.tenantId} AND "owner_id"=${principal.subjectId} AND "rule_id"=${value.id} AND revision=${value.revision - 1}`
      : await tx.$executeRaw`INSERT INTO "crm_first_followup_rules" ("tenant_id","owner_id","rule_id",revision,value)
        VALUES (${principal.tenantId},${principal.subjectId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("revision_conflict", "CRM自动化模板已变化");
    const receipt = CrmAutomationReceiptSchema.parse({ operationId, ruleId: value.id, revision: value.revision, action, publishedVersion: value.publishedVersion });
    await tx.$executeRaw`INSERT INTO "crm_automation_operations" ("tenant_id","operation_id","actor_id",fingerprint,result)
      VALUES (${principal.tenantId},${operationId},${principal.subjectId},${fingerprint},CAST(${JSON.stringify(receipt)} AS JSONB))`;
    await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: principal.tenantId, userId: principal.subjectId, coreId: "crm",
      targetType: "crm-automation-rule", targetId: value.id, operationId, revision: value.revision, fingerprint, state: action });
    return receipt;
  }
  save(principal: CorePrincipal, input: unknown) {
    const command = SaveCrmFirstFollowUpSchema.parse(input), fingerprint = this.fingerprint(principal, "save", command);
    return this.run(principal, "manage", async (tx, rules) => {
      const previous = await this.previous(tx, principal, command.operationId, fingerprint); if (previous) return previous;
      const current = await this.current(tx, rules, principal);
      if ((current?.revision ?? 0) !== command.expectedRevision || current?.revision === Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "自动化模板已变化，请重新读取");
      const { operationId, expectedRevision, ...fields } = command;
      const actual = await rules.save({ ...(current ? { id: current.id, revision: current.revision } : {}), definition: crmFirstFollowUpDefinition(fields) });
      return this.persist(tx, principal, actual, operationId, "saved", fingerprint, Boolean(current));
    });
  }
  publish(principal: CorePrincipal, input: unknown) {
    const command = PublishCrmFirstFollowUpSchema.parse(input), fingerprint = this.fingerprint(principal, "publish", command);
    return this.run(principal, "publish", async (tx, rules) => {
      const previous = await this.previous(tx, principal, command.operationId, fingerprint); if (previous) return previous;
      if (!this.input.eventHandoffConfigured) throw new CrmError("state_conflict", "当前宿主未接入客户创建事件，不能发布自动跟进");
      const current = await this.current(tx, rules, principal);
      if (!current || current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "自动化模板已变化，请重新预览");
      const actual = await rules.publish(current.id, current.revision, command.draftHash);
      return this.persist(tx, principal, actual, command.operationId, "published", fingerprint, true);
    });
  }
  disable(principal: CorePrincipal, input: unknown) {
    const command = DisableCrmFirstFollowUpSchema.parse(input), fingerprint = this.fingerprint(principal, "disable", command);
    return this.run(principal, "publish", async (tx, rules) => {
      const previous = await this.previous(tx, principal, command.operationId, fingerprint); if (previous) return previous;
      // 停派发不释放草稿，仍定位本人原规则；不会停用其他Core的规则或暂停整个租户。
      const current = await this.stored(tx, principal);
      if (!current || current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "自动化模板已变化，请重新读取");
      const stopped = await rules.disable(current.id, current.revision);
      const actual = { ...current, ...stopped, definition: crmFirstFollowUpDefinition(current.draft),
        delegateUserId: principal.subjectId, name: current.draft.name, createdAt: current.updatedAt,
        updatedAt: (await crmPlatformData(tx).readAutomationRule<Array<{ updatedAt: Date }>>([principal.tenantId, current.id]))[0].updatedAt.toISOString() };
      return this.persist(tx, principal, actual, command.operationId, "disabled", fingerprint, true);
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId);
    return this.run(principal, "read", async tx => {
      const rows = await tx.$queryRaw<Array<{ actorId: string; result: unknown }>>`SELECT "actor_id" AS "actorId",result FROM "crm_automation_operations"
        WHERE "tenant_id"=${principal.tenantId} AND "operation_id"=${operationId}`;
      const current = await this.stored(tx, principal);
      if (rows.length !== 1 || rows[0].actorId !== principal.subjectId || !current) return { status: "unavailable" as const };
      const receipt = CrmAutomationReceiptSchema.parse(json(rows[0].result));
      if (receipt.ruleId !== current.id || receipt.operationId !== operationId) return { status: "unavailable" as const };
      return { status: "recorded" as const, receipt };
    }, "original_receipt");
  }
}
