/** 公共规则的受信CRM动作只在原执行事务创建原有限run；不运输、不启动Runtime、不生成登录会话。 */
import { ForbiddenException } from "@nestjs/common";
import type { CoreManifest, CorePrincipal } from "@rental-os/core-contracts";
import { registerCoreEvents } from "@rental-os/core-contracts/events";
import { AutomationRuleDefinitionSchema, type AutomationAuthorityRequest, type AutomationActionInvocation, type AutomationObservationPurpose,
  type CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { PlatformCoreAccess, PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { AUTOMATION_TRANSACTION_OPTIONS, withAutomationDelegate, readAutomationExecution, readAutomationVersion, parseAutomationJson,
  automationActionInput, type AutomationDatabase, type AutomationIdentityReader, type AutomationCoreParticipants } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { createCrmAutomationAuthority } from "./automation-platform";
import { createCrmOutreachAuthority } from "./outreach-platform";
import { createCrmOutreachRunAuthority } from "./outreach-run-platform";
import { createPostgresCrmOutreachTemplates } from "./outreach-template-postgres";
import { CrmOutreachTemplateService } from "./outreach-template-service";
import { PostgresCrmOutreachStore } from "./outreach-postgres";
import { PostgresCrmOutreachRuns } from "./outreach-run-postgres";
import { PostgresCrmOutreachRules } from "./outreach-automation-postgres";
import { createCrmOutreachAutomationActions, crmOutreachAutomationConfig } from "./outreach-automation-definition";
import { crmOutreachRuleOperationId, crmOutreachRuleInput, crmOutreachPublicSourceState } from "./outreach-automation-observation";
import { commitCrmOutreachSchedule, crmOutreachProductionKey } from "./outreach-run-schedule";
import { ScheduleCrmOutreachSchema } from "./outreach-run-contracts";
import { CrmOutreachAutomationService } from "./outreach-automation-service";
import type { CrmOutreachChannel } from "./outreach-delivery-service";
type Scope = { customerId: string; contactId?: string };
const actor = (request: AutomationAuthorityRequest): CorePrincipal => ({ tenantId: request.actor.tenantId, subjectId: request.actor.userId, audience: "operator" });
export function createCrmOutreachAutomation<Tx extends PlatformCoreTransaction>(input: {
  database: AutomationDatabase<Tx>; users: AutomationIdentityReader<Tx>; principals: PlatformPrincipalAuthority<Tx>;
  access: PlatformCoreAccess<Tx>; audit: PlatformCoreBusinessAudit<Tx>; manifest: CoreManifest; channel?: CrmOutreachChannel<Tx>;
  ruleWorkerState?: () => "disabled" | "stopped" | "running"; outreachWorkerState?: () => "disabled" | "stopped" | "running"
}, clock: () => Date = () => new Date()) {
  const actions = createCrmOutreachAutomationActions(input.manifest), events = registerCoreEvents([]);
  const authority = createCrmOutreachRunAuthority(input), management = createCrmAutomationAuthority(input), human = createCrmOutreachAuthority(input);
  const runStore = (tx: Tx, tenantId: string) => new PostgresCrmOutreachRuns(tx, tenantId, value => input.audit.recordCoreBusinessReceipt(tx, {
    tenantId, userId: value.actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach-run", targetId: value.runId,
    operationId: value.operationId, revision: value.revision, fingerprint: value.fingerprint, state: value.state }));
  const templates = (tx: Tx, delegated = false) => new CrmOutreachTemplateService(createPostgresCrmOutreachTemplates({
    database: { $transaction: work => work(tx) }, authorize: (delegated ? authority.delegated : human).authorizeTemplate,
    audit: (same, tenantId, { actorId, fingerprint, result }) => input.audit.recordCoreBusinessReceipt(same, {
      tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach-template", targetId: result.authorizationId,
      operationId: result.operationId, revision: result.revision, fingerprint, state: result.action }) }), clock);
  const context = async (tx: Tx, principal: CorePrincipal, scope: Scope, delegated = false) => {
    const request = { principal, scope, action: "read" as const, purpose: "original_receipt" as const };
    const lease = await (delegated ? authority.delegated : human).authorize(tx, request);
    await new PostgresCrmOutreachStore(tx, request, lease, async () => { throw Error("Public rule relationship read only"); }).context();
    await lease.revalidate();
  };
  async function locate(tx: Tx, request: AutomationAuthorityRequest, purpose: AutomationObservationPurpose) {
    const row = await readAutomationExecution(tx, request.actor.tenantId, request.executionId);
    if (request.actor.audience !== "operator" || !row || row.ruleId !== request.ruleId || row.ruleVersion !== request.ruleVersion
      || row.actionKey !== request.actionKey || row.attempt !== request.attempt || request.actionVersion !== 1 || row.eventId !== null || !row.scheduledFor)
      throw new ForbiddenException("有限触达动作不属于原公共定时执行");
    const mapping = await new PostgresCrmOutreachRules(tx, request.actor.tenantId, async () => { throw Error("Rule mapping read only"); }).read(row.ruleId);
    if (!mapping || mapping.ownerId !== request.actor.userId || mapping.publishedVersion !== request.ruleVersion || mapping.publishedHash !== request.ruleHash)
      throw new ForbiddenException("有限触达规则不在原委托人范围");
    const version = await readAutomationVersion(tx, request.actor.tenantId, row.ruleId, row.ruleVersion), definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
    const config = crmOutreachAutomationConfig(definition), scheduledFor = row.scheduledFor.toISOString();
    const triggerKey = requestFingerprint({ schedule: mapping.firstAt, request: "original" });
    const actionKey = `automation:${requestFingerprint({ tenantId: request.actor.tenantId, ruleId: mapping.id, version: mapping.publishedVersion, trigger: triggerKey })}`;
    if (version.delegateUserId !== request.actor.userId || version.definitionHash !== request.ruleHash || scheduledFor !== mapping.firstAt
      || row.triggerKey !== triggerKey || row.actionKey !== actionKey || requestFingerprint(config) !== requestFingerprint(crmOutreachRuleInput(mapping)))
      throw new ForbiddenException("有限触达输入或原期间不是原冻结规则");
    if (purpose === "business" && await crmOutreachPublicSourceState(tx, request.actor.tenantId, mapping) !== "current")
      throw new ForbiddenException("原公共触达规则已停用或发布依据变化");
    const principal = actor(request), operationId = crmOutreachRuleOperationId(actionKey);
    const fingerprint = requestFingerprint([request.actor.tenantId, request.actor.userId, "crm.outreach.public-rule", actionKey, config]);
    return { row, mapping, config, principal, operationId, fingerprint,
      invocation: { ...request, event: null, input: automationActionInput(definition, null, actions) } satisfies AutomationActionInvocation };
  }
  type Lease = { principal: CorePrincipal; hash: string; revalidate(): Promise<void> };
  const active = new WeakMap<Tx, { request: AutomationAuthorityRequest; purpose: "prepare" | "execute" | "read_original_result"; lease: Lease }>();
  async function plan(tx: Tx, invocation: AutomationActionInvocation, purpose: AutomationObservationPurpose) {
    const grant = active.get(tx), { event: _event, input: _input, ...request } = invocation;
    if (!grant || requestFingerprint(grant.request) !== requestFingerprint(request)
      || (grant.purpose === "read_original_result") !== (purpose === "original_receipt"))
      throw new ForbiddenException("有限触达只能在原公共执行事务回调内消费");
    const original = await locate(tx, invocation, purpose);
    if (requestFingerprint(original.invocation) !== requestFingerprint(invocation))
      throw new ForbiddenException("有限触达动作不是原规则的固定参数");
    await context(tx, grant.lease.principal, original.config, true);
    const store = runStore(tx, invocation.actor.tenantId), receipt = await store.receipt(original.operationId);
    if (receipt && (receipt.actorId !== invocation.actor.userId || receipt.fingerprint !== original.fingerprint))
      throw new CrmError("operation_conflict", "原公共动作键已关联其他触达请求");
    if (purpose === "original_receipt") {
      if (original.row.dispatchedAt === null) throw new ForbiddenException("尚未派发的规则不能从原结果入口执行");
      const run = receipt && (await store.read(receipt.result.runId))?.value;
      if (run && (run.ownerId !== invocation.actor.userId || run.customerId !== original.config.customerId || run.contactId !== original.config.contactId
        || run.authorizationId !== original.config.authorizationId || run.source?.actionKey !== invocation.actionKey
        || run.source.executionId !== invocation.executionId || receipt!.result.action !== "scheduled" || receipt!.result.revision !== 1))
        throw new CrmError("state_conflict", "原公共动作的有限委托关联不一致");
      await grant.lease.revalidate(); return { ...original, store, lease: grant.lease, originalRun: run };
    }
    if (grant.lease.hash !== original.mapping.delegationHash) throw new ForbiddenException("公共规则原成员、Core或触达委托修订已变化");
    const detail = await templates(tx, true).read(grant.lease.principal, original.config.customerId, original.config.authorizationId, { contactId: original.config.contactId });
    const authorization = detail.authorization, now = clock(), nominal = Date.parse(original.config.firstAt);
    if (!Number.isFinite(now.getTime()) || now.getTime() < nominal || now.getTime() >= nominal + 60000 || detail.eligibility !== "eligible"
      || !authorization.publication || authorization.revision !== original.config.expectedAuthorizationRevision || authorization.definitionHash !== original.config.definitionHash
      || original.config.occurrences > authorization.definition.totalIntentLimit - detail.consumedIntents)
      throw new CrmError("state_conflict", "原分钟窗口、模板或有限额度不允许生产，不补过期积压");
    const key = crmOutreachProductionKey(invocation.actor.tenantId, original.config, authorization.definition.purpose, original.config.firstAt);
    if (key !== original.mapping.productionKey) throw new CrmError("state_conflict", "原期间的处理归属不一致");
    await store.assertProductionOwner(key, invocation.actor.userId, invocation.ruleId);
    const { attempt: _attempt, ...identity } = invocation;
    const hash = requestFingerprint([identity, original.mapping, grant.lease.hash, authorization.publication, authorization.definitionHash, detail.consumedIntents]);
    const approvalReference = `crm.outreach.template:${authorization.id}:${authorization.publication.revision}:${authorization.definitionHash}`;
    await grant.lease.revalidate(); return { ...original, store, lease: grant.lease, now, hash, approvalReference };
  }
  const participant: CoreAutomationActionParticipant<Tx> = { coreId: CRM_CORE_ID, actionId: "outreach.schedule-template", version: 1,
    withCurrentAuthority: (request, purpose, work) => input.database.$transaction(tx => withAutomationDelegate(tx, input.users, request.actor, async () => {
      await new PostgresCrmRepository(tx, request.actor.tenantId, async () => { throw Error("Public outreach cannot change settings"); }).lockSettings();
      const original = await locate(tx, request, purpose === "read_original_result" ? "original_receipt" : "business");
      return authority.withProduction(tx, original.principal, original.config, purpose === "read_original_result" ? "original_receipt" : "business", async lease => {
        active.set(tx, { request: structuredClone(request), purpose, lease });
        try {
          const result = await work(tx); await locate(tx, request, purpose === "read_original_result" ? "original_receipt" : "business");
          await lease.revalidate(); return result;
        } finally { active.delete(tx); }
      });
    }), AUTOMATION_TRANSACTION_OPTIONS),
    async prepare(tx, invocation) {
      const planned = await plan(tx, invocation, "business");
      if (!("hash" in planned)) throw new ForbiddenException("原结果读取不能准备触达");
      return { state: "ready", preparationHash: planned.hash, approvalReference: planned.approvalReference };
    },
    async execute(tx, invocation, prepared) {
      if (active.get(tx)?.purpose !== "execute") throw new ForbiddenException("有限触达尚未进入原公共派发事务");
      const planned = await plan(tx, invocation, "business");
      if (!("hash" in planned) || prepared.preparationHash !== planned.hash || prepared.approvalReference !== planned.approvalReference
        || planned.row.dispatchedAt === null || planned.row.preparationHash !== planned.hash || planned.row.approvalReference !== planned.approvalReference)
        throw new CrmError("revision_conflict", "原公共围栏或有限触达准备依据变化");
      const { name: _name, customerId: _customer, authorizationId: _authorization, ...schedule } = planned.config;
      const command = ScheduleCrmOutreachSchema.parse({ ...schedule,
        operationId: planned.operationId, firstAt: planned.now.toISOString() });
      const result = await commitCrmOutreachSchedule({ store: planned.store, templates: templates(tx, true), principal: planned.lease.principal,
        scope: { customerId: planned.config.customerId, contactId: planned.config.contactId }, authorizationId: planned.config.authorizationId,
        command, fingerprint: planned.fingerprint, delegationHash: planned.lease.hash,
        productionAvailable: true, at: planned.now, source: { kind: "automation", ruleId: invocation.ruleId, executionId: invocation.executionId,
          actionKey: invocation.actionKey, ruleVersion: invocation.ruleVersion, ruleHash: invocation.ruleHash, scheduledFor: planned.config.firstAt } });
      await planned.lease.revalidate(); return { state: "succeeded", reference: { type: "crm.outreach-run", id: result.runId } };
    },
    async readOriginalResult(tx, invocation) {
      const planned = await plan(tx, invocation, "original_receipt");
      if (!("originalRun" in planned) || !planned.originalRun) return { state: "unknown", reference: null };
      await planned.lease.revalidate(); return { state: "succeeded", reference: { type: "crm.outreach-run", id: planned.originalRun.id } };
    }
  };
  const cores: AutomationCoreParticipants<Tx> = { events, actions, sources: [], participants: [participant],
    async eventFields() { throw new ForbiddenException("有限触达动作只接原固定时点，不消费事件正文"); },
    async assertDefinition(tx, user, definition) {
      const config = crmOutreachAutomationConfig(definition), principal: CorePrincipal = { tenantId: user.tenantId, subjectId: user.id, audience: "operator" };
      const lease = await authority.human(tx, principal, "schedule", config.contactId);
      if (!lease.productionAvailable) throw new ForbiddenException("当前绑定未提供公共触达规则");
      await new PostgresCrmRepository(tx, user.tenantId, async () => { throw Error("Public outreach cannot change settings"); }).lockSettings();
      const detail = await templates(tx).read(principal, config.customerId, config.authorizationId, { contactId: config.contactId });
      if (detail.eligibility !== "eligible" || detail.authorization.revision !== config.expectedAuthorizationRevision || detail.authorization.definitionHash !== config.definitionHash)
        throw new ForbiddenException("当前原模板与公共触达规则不一致");
      await lease.revalidate();
    },
    async assertExecution(tx, user, id, purpose) {
      const row = await readAutomationExecution(tx, user.tenantId, id); if (!row) throw new ForbiddenException("原公共触达执行不可读");
      const version = await readAutomationVersion(tx, user.tenantId, row.ruleId, row.ruleVersion);
      const original = await locate(tx, { actor: { tenantId: user.tenantId, userId: user.id, audience: "operator" }, actionKey: row.actionKey,
        executionId: row.id, ruleId: row.ruleId, ruleVersion: row.ruleVersion, ruleHash: version.definitionHash, actionVersion: 1, attempt: row.attempt }, purpose);
      const lease = await authority.human(tx, original.principal, "read", original.config.contactId);
      await context(tx, original.principal, original.config); await lease.revalidate();
    }
  };
  const rules = new CrmOutreachAutomationService({ ...input, authority: management, runAuthority: authority, events, actions,
    ruleAccess: { assertDefinition: cores.assertDefinition, assertExecution: (tx, user, id) => cores.assertExecution(tx, user, id, "original_receipt") },
    templates: tx => templates(tx), runStore, context: (tx, principal, scope) => context(tx, principal, scope) }, clock);
  return { cores, rules, executionRetention: { id: "crm.outreach-rule", async retain(tx: Tx, tenantId: string, executionId: string) {
    const row = await readAutomationExecution(tx, tenantId, executionId);
    return Boolean(row && (await tx.$queryRaw<Array<{ id: string }>>`SELECT "rule_id" AS id FROM "crm_outreach_rule_requests"
      WHERE "tenant_id"=${tenantId} AND "rule_id"=${row.ruleId} LIMIT 1`).length);
  } } };
}
