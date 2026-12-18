import { crmPlatformData } from "./platform-data-port";
/** 本人公共触达规则门面：原会话发布、同事务公共规则/CRM归属/收据；通道观察在事务外，未知只读原键。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { registerPlatformEvents, combineAutomationEvents } from "@rental-os/core-contracts/platform-events";
import type { CoreEventRegistry } from "@rental-os/core-contracts/events";
import type { CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { AutomationRulesApplication, PlatformAutomationManagementAuthority, AUTOMATION_TRANSACTION_OPTIONS,
  type AutomationDatabase, type AutomationRuleAccess } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import type { createCrmAutomationAuthority } from "./automation-platform";
import type { createCrmOutreachRunAuthority } from "./outreach-run-platform";
import type { CrmOutreachChannel } from "./outreach-delivery-service";
import type { CrmOutreachTemplateService } from "./outreach-template-service";
import type { PostgresCrmOutreachRuns } from "./outreach-run-postgres";
import { CrmOutreachRelationSchema } from "./outreach-contracts";
import { crmOutreachProductionKey } from "./outreach-run-schedule";
import { PostgresCrmOutreachRules } from "./outreach-automation-postgres";
import { crmOutreachAutomationDefinition } from "./outreach-automation-definition";
import { crmOutreachPublicSourceState, readCrmOutreachPublicRule } from "./outreach-automation-observation";
import { PublishCrmOutreachRuleSchema, StopCrmOutreachRuleSchema, CrmOutreachPublicRuleIdSchema,
  CrmOutreachRuleRequestSchema, CrmOutreachRuleViewSchema, CrmOutreachRuleQuerySchema, CrmOutreachRulePageSchema,
  CrmOutreachRuleReceiptSchema, CrmOutreachRuleReceiptLookupSchema, type CrmOutreachRuleRequest } from "./outreach-automation-contracts";
type Scope = { customerId: string; contactId?: string };
export class CrmOutreachAutomationService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly input: { database: AutomationDatabase<Tx>; principals: PlatformPrincipalAuthority<Tx>;
    authority: ReturnType<typeof createCrmAutomationAuthority<Tx>>; runAuthority: ReturnType<typeof createCrmOutreachRunAuthority<Tx>>;
    audit: PlatformCoreBusinessAudit<Tx>; events: CoreEventRegistry; actions: CoreAutomationRegistry; ruleAccess: AutomationRuleAccess<Tx>;
    channel?: CrmOutreachChannel<Tx>; templates(tx: Tx): CrmOutreachTemplateService; runStore(tx: Tx, tenantId: string): PostgresCrmOutreachRuns<Tx>;
    context(tx: Tx, actor: CorePrincipal, scope: Scope): Promise<void>;
    ruleWorkerState?: () => "disabled" | "stopped" | "running"; outreachWorkerState?: () => "disabled" | "stopped" | "running"
  }, private readonly clock: () => Date = () => new Date()) {}
  private store(tx: Tx, tenantId: string) {
    return new PostgresCrmOutreachRules(tx, tenantId, (actorId, fingerprint, result) => this.input.audit.recordCoreBusinessReceipt(tx, {
      tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach-rule", targetId: result.ruleId,
      operationId: result.operationId, revision: result.revision, fingerprint, state: result.action }));
  }
  private run<T>(actor: CorePrincipal, scope: Scope, action: "read" | "publish", purpose: "business" | "original_receipt",
    work: (tx: Tx, store: PostgresCrmOutreachRules<Tx>, rules: AutomationRulesApplication<Tx>) => Promise<T>, requireContext = true) {
    CrmIdSchema.parse(scope.customerId);
    return this.input.database.$transaction(async tx => {
      const lease = await this.input.authority.management(tx, actor, action, purpose, "0.1.41");
      await new PostgresCrmRepository(tx, actor.tenantId, async () => { throw Error("Outreach rule cannot change settings"); }).lockSettings();
      if (requireContext) await this.input.context(tx, actor, scope);
      const rules = new AutomationRulesApplication({ $transaction: consume => consume(tx) },
        new PlatformAutomationManagementAuthority(this.input.principals), combineAutomationEvents(this.input.events, registerPlatformEvents([])),
        this.input.actions, this.input.ruleAccess);
      const result = await work(tx, this.store(tx, actor.tenantId), rules); await lease.revalidate(); return result;
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }
  private own(value: CrmOutreachRuleRequest | undefined, actor: CorePrincipal, scope: Scope): CrmOutreachRuleRequest {
    if (!value || value.ownerId !== actor.subjectId || value.customerId !== scope.customerId || value.contactId !== scope.contactId)
      throw new CrmError("not_found", "原公共触达规则不在当前本人关系范围");
    return value;
  }
  private async previous(store: PostgresCrmOutreachRules<Tx>, actor: CorePrincipal, scope: Scope, operationId: string, fingerprint: string) {
    const original = await store.receipt(operationId);
    if (!original) return;
    if (original.actorId !== actor.subjectId || original.fingerprint !== fingerprint)
      throw new CrmError("operation_conflict", "原公共规则操作键已用于不同请求");
    this.own(await store.read(original.result.ruleId), actor, scope); return original.result;
  }
  publish(actor: CorePrincipal, customerId: string, input: unknown) {
    const command = PublishCrmOutreachRuleSchema.parse(input), scope = { customerId, contactId: command.contactId };
    if (command.customerId !== customerId) throw new CrmError("denied", "规则不能跨当前客户关系");
    const fingerprint = requestFingerprint([actor.tenantId, actor.subjectId, "crm.outreach.rule.publish", command]);
    return this.publishCurrent(actor, scope, command, fingerprint);
  }
  private async publishCurrent(actor: CorePrincipal, scope: Scope, command: ReturnType<typeof PublishCrmOutreachRuleSchema.parse>, fingerprint: string) {
    const previous = await this.run(actor, scope, "publish", "original_receipt",
      (_tx, store) => this.previous(store, actor, scope, command.operationId, fingerprint), false);
    if (previous) return previous;
    if (!this.input.channel || await this.input.channel.status(actor.tenantId) !== "configured")
      throw new CrmError("state_conflict", "当前没有可用的实际触达通道，公共规则不可发布");
    return this.run(actor, scope, "publish", "business", async (tx, store, rules) => {
      const original = await this.previous(store, actor, scope, command.operationId, fingerprint); if (original) return original;
      const lease = await this.input.runAuthority.human(tx, actor, "schedule", scope.contactId);
      if (!lease.productionAvailable) throw new CrmError("denied", "当前绑定未提供公共触达规则归属");
      const detail = await this.input.templates(tx).read(actor, scope.customerId, command.authorizationId, { contactId: scope.contactId });
      const authorization = detail.authorization, at = this.clock();
      if (!Number.isFinite(at.getTime()) || detail.eligibility !== "eligible" || !authorization.publication
        || authorization.revision !== command.expectedAuthorizationRevision || authorization.definitionHash !== command.definitionHash
        || command.occurrences > authorization.definition.totalIntentLimit - detail.consumedIntents
        || Date.parse(command.firstAt) <= at.getTime()
        || Date.parse(command.firstAt) + (command.occurrences - 1) * command.intervalHours * 3600000 >= Date.parse(authorization.definition.expiresAt))
        throw new CrmError("state_conflict", "原授权、未来时点或有限额度不允许该规则");
      const runs = this.input.runStore(tx, actor.tenantId), productionKey = crmOutreachProductionKey(actor.tenantId, scope, authorization.definition.purpose, command.firstAt);
      await runs.assertProductionOwner(productionKey, actor.subjectId);
      if (await runs.production(productionKey) || await runs.hasLegacyProduction(scope, authorization.definition.purpose, command.firstAt))
        throw new CrmError("state_conflict", "同一关系、目的和原期间已有触达结果，只能核原委托");
      const { operationId: _operation, ...fields } = command, definition = crmOutreachAutomationDefinition(fields);
      const validated = await rules.validate(definition), saved = await rules.save({ definition });
      const actual = await rules.publish(saved.id, saved.revision, validated.hash);
      if (actual.delegateUserId !== actor.subjectId || !actual.enabled || actual.publishedVersion !== 1 || !actual.publishedHash)
        throw new CrmError("state_conflict", "公共规则未保留原首次发布委托");
      const value = CrmOutreachRuleRequestSchema.parse({ ...fields, id: actual.id, ownerId: actor.subjectId, revision: actual.revision,
        enabled: actual.enabled, publishedVersion: actual.publishedVersion, publishedHash: actual.publishedHash, productionKey,
        delegationHash: lease.hash, createdAt: actual.createdAt, updatedAt: actual.updatedAt });
      await store.insert(value);
      const receipt = CrmOutreachRuleReceiptSchema.parse({ operationId: command.operationId, ruleId: value.id, revision: value.revision, action: "published" });
      await store.saveReceipt(actor.subjectId, fingerprint, receipt); await lease.revalidate(); return receipt;
    });
  }
  private async view(tx: Tx, tenantId: string, value: CrmOutreachRuleRequest) {
    const { productionKey: _key, delegationHash: _delegation, ...rule } = value;
    const store = this.input.runStore(tx, tenantId);
    const run = await store.production(value.productionKey);
    if (run && (run.source?.ruleId !== value.id || run.ownerId !== value.ownerId || run.authorizationId !== value.authorizationId))
      throw new CrmError("state_conflict", "原公共规则和有限委托归属不一致");
    return CrmOutreachRuleViewSchema.parse({ rule, run: run ? await store.view(run, this.input.outreachWorkerState?.() ?? "disabled") : null,
      ruleWorker: this.input.ruleWorkerState?.() ?? "disabled", outreachWorker: this.input.outreachWorkerState?.() ?? "disabled",
      source: await crmOutreachPublicSourceState(tx, store.tenantId, value) });
  }
  query(actor: CorePrincipal, customerId: string, input: unknown) {
    const query = CrmOutreachRuleQuerySchema.parse(input), scope = { customerId, contactId: query.contactId };
    return this.run(actor, scope, "read", "original_receipt", async (tx, store) => {
      const values = await store.list(actor.subjectId, customerId, query), page = values.slice(0, query.limit);
      const rows = await Promise.all(page.map(value => this.view(tx, actor.tenantId, value))), last = page.at(-1);
      return CrmOutreachRulePageSchema.parse({ rows, next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  read(actor: CorePrincipal, customerId: string, id: string, input: unknown) {
    const scope = { customerId, ...CrmOutreachRelationSchema.parse(input) }; CrmOutreachPublicRuleIdSchema.parse(id);
    return this.run(actor, scope, "read", "original_receipt", (tx, store) => {
      return store.read(id).then(value => this.view(tx, actor.tenantId, this.own(value, actor, scope)));
    });
  }
  stop(actor: CorePrincipal, customerId: string, id: string, input: unknown) {
    const command = StopCrmOutreachRuleSchema.parse(input), scope = { customerId, contactId: command.contactId }; CrmOutreachPublicRuleIdSchema.parse(id);
    const fingerprint = requestFingerprint([actor.tenantId, actor.subjectId, "crm.outreach.rule.stop", id, command]);
    return this.run(actor, scope, "publish", "original_receipt", async (tx, store, rules) => {
      const original = await this.previous(store, actor, scope, command.operationId, fingerprint); if (original) return original;
      const current = this.own(await store.read(id), actor, scope);
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "原公共触达规则已变化，请重新读取");
      if (!current.enabled) throw new CrmError("state_conflict", "原公共触达规则已经停用");
      const publicRule = await readCrmOutreachPublicRule(tx, actor.tenantId, current);
      const actual = await rules.disable(id, publicRule.revision);
      const [time] = await crmPlatformData(tx).readAutomationRule<Array<{ updatedAt: Date }>>([actor.tenantId, id]);
      if (!time) throw new CrmError("state_conflict", "原公共规则停用时间缺失");
      const next = CrmOutreachRuleRequestSchema.parse({ ...current, enabled: false, revision: actual.revision, updatedAt: time.updatedAt.toISOString() });
      await store.stop(current, next);
      const receipt = CrmOutreachRuleReceiptSchema.parse({ operationId: command.operationId, ruleId: id, revision: next.revision, action: "disabled" });
      await store.saveReceipt(actor.subjectId, fingerprint, receipt); return receipt;
    }, false);
  }
  receipt(actor: CorePrincipal, customerId: string, operationId: string, input: unknown) {
    const scope = { customerId, ...CrmOutreachRelationSchema.parse(input) }; CrmIdSchema.parse(operationId);
    return this.run(actor, scope, "read", "original_receipt", async (_tx, store) => {
      const original = await store.receipt(operationId);
      if (!original || original.actorId !== actor.subjectId) return CrmOutreachRuleReceiptLookupSchema.parse({ status: "unavailable" });
      this.own(await store.read(original.result.ruleId), actor, scope);
      return CrmOutreachRuleReceiptLookupSchema.parse({ status: "recorded", receipt: original.result });
    }, false);
  }
}
