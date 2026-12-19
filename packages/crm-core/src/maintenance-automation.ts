import { crmPlatformData } from "./platform-data-port";
/** 原Worker同事务核定触发并消费原有限动作；发布/事实/委托/围栏缺一拒绝，unknown只读原结果。 */
import { ForbiddenException } from "@nestjs/common";
import { isCoreVersionSupported, type CorePrincipal } from "@rental-os/core-contracts";
import { registerCoreEvents, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { AutomationAuthorityRequest, AutomationActionInvocation, AutomationObservationPurpose, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { withAutomationDelegate, readAutomationExecution, readAutomationVersion, parseAutomationJson, automationActionInput, previewAutomationSchedule,
  AUTOMATION_TRANSACTION_OPTIONS, type AutomationCoreParticipants, type StoredAutomationRule } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmMaintenance } from "./maintenance-postgres";
import { createCrmMaintenanceAuthority } from "./maintenance-platform";
import { readCrmMaintenanceMatches } from "./maintenance-evaluation";
import { createCrmMaintenanceAutomationActions, crmMaintenanceAutomationConfig, crmMaintenanceAutomationDefinition } from "./maintenance-definition";
import { CrmMaintenanceService, type CrmMaintenanceDependencies } from "./maintenance-service";
import { createCrmMaintenanceActions } from "./maintenance-actions";
import { PostgresCrmMaintenanceEffects } from "./maintenance-effect-postgres";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { crmMaintenanceBasisReadable } from "./maintenance-evaluation";
export interface CrmMaintenanceEventReader<Tx> {
  /** 必须复用原创建收据和冻结事件权威；不以客户端对象ID或当前客户列表补造创建事件。 */
  read(tx: Tx, tenantId: string, eventId: string): Promise<CoreEventEnvelope>;
}
export function createCrmMaintenanceAutomation<Tx extends PlatformCoreTransaction>(input: CrmMaintenanceDependencies<Tx>,
  created: CrmMaintenanceEventReader<Tx>, clock: () => Date = () => new Date()) {
  const authority = createCrmMaintenanceAuthority(input), actions = createCrmMaintenanceAutomationActions(input.manifest), events = registerCoreEvents([]);
  const businessActions = createCrmMaintenanceActions(input, clock);
  const actor = (request: AutomationAuthorityRequest): CorePrincipal => ({ tenantId: request.actor.tenantId, subjectId: request.actor.userId, audience: "operator" });
  const now = () => { const at = clock(); if (!Number.isFinite(at.getTime())) throw new CrmError("state_conflict", "维护执行时钟不可核定"); return at; };
  async function locate(tx: Tx, request: AutomationAuthorityRequest, purpose: AutomationObservationPurpose) {
    const row = await readAutomationExecution(tx, request.actor.tenantId, request.executionId, true);
    if (request.actor.audience !== "operator" || !row || row.ruleId !== request.ruleId || row.ruleVersion !== request.ruleVersion
      || row.actionKey !== request.actionKey || row.attempt !== request.attempt || request.actionVersion !== 1)
      throw new ForbiddenException("维护动作不属于原公共执行");
    const version = await readAutomationVersion(tx, request.actor.tenantId, row.ruleId, row.ruleVersion), definition = parseAutomationJson(version.definition);
    const config = crmMaintenanceAutomationConfig(definition), repository = new PostgresCrmMaintenance(tx, request.actor.tenantId, request.actor.userId), recipe = await repository.read(config.recipeId);
    if (!recipe) throw new ForbiddenException("原维护配方不在当前本人范围");
    const publication = await repository.version(recipe.id, config.version);
    const expected = crmMaintenanceAutomationDefinition({ name: publication.definition.name, recipeId: recipe.id, version: publication.version,
      definitionHash: publication.definitionHash, schedule: publication.schedule, startsAt: publication.startsAt, endsAt: publication.endsAt });
    let event: CoreEventEnvelope | null = null, period: string;
    if (publication.schedule) {
      if (row.eventId !== null || !row.scheduledFor) throw new ForbiddenException("定时维护不得借用事件");
      period = row.scheduledFor.toISOString();
      if (previewAutomationSchedule(publication.schedule, new Date(row.scheduledFor.getTime() - 1).toISOString(), period, 1).occurrences[0]?.at !== period)
        throw new ForbiddenException("维护期间不在原冻结排期内");
    } else {
      if (!row.eventId || row.scheduledFor !== null || publication.definition.scenario.kind !== "welcome") throw new ForbiddenException("欢迎维护必须来自原客户创建事件");
      event = await created.read(tx, request.actor.tenantId, row.eventId); period = event.occurredAt;
      if (event.payload.createdBy !== request.actor.userId || event.object.tenantId !== request.actor.tenantId || event.object.objectType !== "customer")
        throw new ForbiddenException("欢迎事件不属于原委托人的新客户");
    }
    const triggerKey = requestFingerprint(event ? { eventId: event.id, request: "original" } : { schedule: period, request: "original" });
    const actionKey = `automation:${requestFingerprint({ tenantId: request.actor.tenantId, ruleId: request.ruleId, version: request.ruleVersion, trigger: triggerKey })}`;
    if (publication.ruleId !== request.ruleId || publication.ruleVersion !== request.ruleVersion || publication.ruleHash !== request.ruleHash
      || version.delegateUserId !== request.actor.userId || version.definitionHash !== request.ruleHash || requestFingerprint(definition) !== requestFingerprint(expected)
      || row.triggerKey !== triggerKey || request.actionKey !== actionKey || config.definitionHash !== publication.definitionHash
      || period < publication.startsAt || period >= publication.endsAt)
      throw new ForbiddenException("维护输入、原事件/期间或不可变发布来源不一致");
    if (purpose === "business") {
      const [actual] = await crmPlatformData(tx).readAutomationRule2<StoredAutomationRule[]>([request.actor.tenantId, request.ruleId]);
      if (!actual || actual.createdBy !== request.actor.userId || !Boolean(actual.enabled) || actual.revision !== recipe.ruleRevision || actual.publishedVersion !== request.ruleVersion
        || requestFingerprint(parseAutomationJson(actual.draft)) !== request.ruleHash || recipe.state !== "active" || requestFingerprint(recipe.publication) !== requestFingerprint(publication)
        || recipe.definitionHash !== publication.definitionHash) throw new ForbiddenException("原维护配方已停用或发布依据变化");
      const at = now();
      if (at.getTime() < Date.parse(period) || at.getTime() >= Date.parse(period) + 60000 || at.toISOString() >= publication.endsAt)
        throw new CrmError("state_conflict", "原维护时点已过期，不补发积压触发");
    }
    const invocation = { ...request, event, input: automationActionInput(expected, event, actions) } satisfies AutomationActionInvocation;
    const operationId = `me${requestFingerprint(["crm.maintenance.evaluate", request.actionKey]).slice(0, 32)}`;
    const fingerprint = requestFingerprint([request.actor.tenantId, request.actor.userId, "crm.maintenance.evaluate", request.actionKey, publication, period]);
    return { row, repository, recipe, publication, invocation, operationId, fingerprint, event, period };
  }
  type Lease = Awaited<ReturnType<typeof authority.delegate>>;
  const active = new WeakMap<Tx, { request: AutomationAuthorityRequest; purpose: "prepare" | "execute" | "read_original_result"; lease: Lease }>();
  async function plan(tx: Tx, invocation: AutomationActionInvocation, purpose: AutomationObservationPurpose) {
    const proof = active.get(tx), { event: _event, input: _input, ...request } = invocation;
    if (!proof || requestFingerprint(request) !== requestFingerprint(proof.request) || (proof.purpose === "read_original_result") !== (purpose === "original_receipt"))
      throw new ForbiddenException("维护只在原公共执行事务中消费");
    const original = await locate(tx, request, purpose);
    if (requestFingerprint(original.invocation) !== requestFingerprint(invocation)) throw new ForbiddenException("维护参数不是原规则及冻结事件");
    const { attempt: _attempt, ...identity } = request, hash = requestFingerprint([identity, original.publication, original.event, proof.lease.signature]);
    await proof.lease.revalidate(); return { ...original, proof, hash };
  }
  const matches = (tx: Tx, invocation: AutomationActionInvocation, original: Awaited<ReturnType<typeof locate>>) => readCrmMaintenanceMatches(tx,
    invocation.actor.tenantId, invocation.actor.userId, original.publication.definition, now(), original.event
      ? { customerId: original.event.object.objectId, eventId: original.event.id, at: original.event.occurredAt } : undefined);
  const participant: CoreAutomationActionParticipant<Tx> = { coreId: CRM_CORE_ID, actionId: "customer.maintenance.evaluate", version: 1,
    withCurrentAuthority: (request, purpose, work) => input.database.$transaction(tx => withAutomationDelegate(tx, input.users, request.actor, async () => {
      const observation = purpose === "read_original_result" ? "original_receipt" : "business", base = await authority.delegate(tx, request.actor, observation);
      await new PostgresCrmRepository(tx, request.actor.tenantId, async () => { throw Error("Maintenance cannot modify settings"); }).lockSettings();
      const original = await locate(tx, request, observation), lease = await authority.delegate(tx, request.actor, observation, original.publication.definition);
      if (observation === "business" && original.publication.definition.action && original.publication.delegationHash !== lease.signature)
        throw new ForbiddenException("原维护动作委托修订已变化，必须明确重新发布");
      active.set(tx, { request: structuredClone(request), purpose, lease });
      try { const result = await work(tx); await locate(tx, request, observation); await lease.revalidate(); await base.revalidate(); return result; }
      finally { active.delete(tx); }
    }), AUTOMATION_TRANSACTION_OPTIONS),
    async prepare(tx, invocation) {
      if (!["prepare", "execute"].includes(active.get(tx)?.purpose ?? "")) throw new ForbiddenException("维护尚未进入原准备或执行复验");
      const original = await plan(tx, invocation, "business"); await matches(tx, invocation, original); await original.proof.lease.revalidate();
      return { state: "ready", preparationHash: original.hash, approvalReference: null };
    },
    async execute(tx, invocation, prepared) {
      if (active.get(tx)?.purpose !== "execute") throw new ForbiddenException("维护尚未进入原派发事务");
      const original = await plan(tx, invocation, "business");
      if (prepared.preparationHash !== original.hash || prepared.approvalReference !== null || original.row.dispatchedAt === null
        || original.row.preparationHash !== original.hash || original.row.approvalReference !== null) throw new CrmError("revision_conflict", "原维护准备及派发围栏不一致");
      const existing = await original.repository.evaluation(invocation.actionKey, original.fingerprint);
      if (existing) return { state: "succeeded", reference: { type: "crm.maintenance-evaluation", id: existing.id } };
      const value = await original.repository.evaluate({ id: original.operationId, operationId: original.operationId, recipeId: original.recipe.id,
        version: original.publication.version, ownerId: invocation.actor.userId, actionKey: invocation.actionKey, executionId: invocation.executionId,
        eventId: original.event?.id ?? null, observedAt: now().toISOString() }, original.fingerprint, await matches(tx, invocation, original), original.event?.object.objectId);
      if (original.publication.definition.action) {
        const triggers = (await original.repository.triggers(original.recipe.id, original.publication.version)).filter(entry => entry.evaluationId === value.id && entry.revision === 1);
        if (triggers.length !== value.entered) throw new CrmError("state_conflict", "本次原维护触发与动作数量不一致");
        for (const trigger of triggers) await businessActions.execute(tx, invocation, original.publication, trigger, original.period, original.proof.lease);
      }
      await input.audit.recordCoreBusinessReceipt(tx, { tenantId: invocation.actor.tenantId, userId: invocation.actor.userId, coreId: CRM_CORE_ID,
        targetType: "crm-maintenance-recipe", targetId: original.recipe.id, operationId: value.operationId, revision: original.recipe.revision, fingerprint: original.fingerprint, state: "evaluated" });
      await original.proof.lease.revalidate(); return { state: "succeeded", reference: { type: "crm.maintenance-evaluation", id: value.id } };
    },
    async readOriginalResult(tx, invocation) {
      const original = await plan(tx, invocation, "original_receipt"), result = await original.repository.evaluation(invocation.actionKey, original.fingerprint);
      if (result && original.publication.definition.action) {
        const ids = await new PostgresCrmMaintenanceEffects(tx, invocation.actor.tenantId, invocation.actor.userId).forEvaluation(result.id);
        if (ids.length !== result.entered) return { state: "unknown", reference: null };
        const triggers = await original.repository.triggers(original.recipe.id, original.publication.version);
        const customerStore = new PostgresCrmCustomerRepository(tx, invocation.actor.tenantId, async () => { throw Error("Maintenance original result read only"); });
        for (const id of ids) {
          const trigger = triggers.find(value => value.id === id), customer = trigger && await customerStore.customer(trigger.customerId, invocation.actor.userId);
          if (!trigger || !customer || !await crmMaintenanceBasisReadable(tx, invocation.actor.tenantId, invocation.actor.userId, customer.id, trigger.basis)
            || !await businessActions.original(tx, actor(invocation), original.publication, trigger, original.proof.lease)) return { state: "unknown", reference: null };
        }
      }
      await original.proof.lease.revalidate(); return result ? { state: "succeeded", reference: { type: "crm.maintenance-evaluation", id: result.id } } : { state: "unknown", reference: null };
    }
  };
  const cores: AutomationCoreParticipants<Tx> = { events, actions, sources: [], participants: [participant],
    async eventFields() { throw new ForbiddenException("客户创建字段沿原事实权威读取"); },
    async assertDefinition(tx, user, definition) {
      const config = crmMaintenanceAutomationConfig(definition), principal: CorePrincipal = { tenantId: user.tenantId, subjectId: user.id, audience: "operator" };
      const base = await authority.human(tx, principal, "read"); await new PostgresCrmRepository(tx, user.tenantId, async () => { throw Error("Maintenance read only"); }).lockSettings();
      const recipe = await new PostgresCrmMaintenance(tx, user.tenantId, user.id).read(config.recipeId);
      if (!recipe?.publication || requestFingerprint(definition) !== recipe.publication.ruleHash) throw new ForbiddenException("维护通过本Core固定发布入口管理");
      const lease = await authority.human(tx, principal, "read", "business", recipe.publication.definition); await lease.revalidate(); await base.revalidate();
    },
    async assertExecution(tx, user, id, purpose) {
      const base = await authority.human(tx, { tenantId: user.tenantId, subjectId: user.id, audience: "operator" }, "read", purpose);
      await new PostgresCrmRepository(tx, user.tenantId, async () => { throw Error("Maintenance read only"); }).lockSettings();
      const row = await readAutomationExecution(tx, user.tenantId, id); if (!row) throw new ForbiddenException("原维护执行不可读");
      const version = await readAutomationVersion(tx, user.tenantId, row.ruleId, row.ruleVersion);
      const original = await locate(tx, { actor: { tenantId: user.tenantId, userId: user.id, audience: "operator" }, actionKey: row.actionKey, executionId: id,
        ruleId: row.ruleId, ruleVersion: row.ruleVersion, ruleHash: version.definitionHash, actionVersion: 1, attempt: row.attempt }, purpose);
      const lease = await authority.human(tx, actor(original.invocation), "read", purpose, original.publication.definition); await lease.revalidate(); await base.revalidate();
    }
  };
  return { cores, service: new CrmMaintenanceService(input, clock),
    eventRetention: { async retain(tx: Tx, tenantId: string, eventId: string) {
      const binding = await input.access.binding(tx, { tenantId, coreId: CRM_CORE_ID });
      if (!binding || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.8.0" })) return false;
      return Boolean((await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_maintenance_evaluations" WHERE "tenant_id"=${tenantId} AND "event_id"=${eventId} LIMIT 1`).length);
    } },
    executionRetention: { async retain(tx: Tx, tenantId: string, executionId: string) {
      const binding = await input.access.binding(tx, { tenantId, coreId: CRM_CORE_ID });
      if (!binding || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.8.0" })) return false;
      return Boolean((await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_maintenance_evaluations" WHERE "tenant_id"=${tenantId} AND "execution_id"=${executionId} LIMIT 1`).length);
    } }
  };
}
