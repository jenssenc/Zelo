/** 维护只消费原待办/模板/有限run；每个触发一个不可变结果，外部运输与频控仍由原触达执行者承担。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { AutomationActionInvocation } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError } from "./contracts";
import { createCrmOutreachAuthority } from "./outreach-platform";
import { createCrmOutreachRunAuthority } from "./outreach-run-platform";
import { createPostgresCrmOutreachTemplates } from "./outreach-template-postgres";
import { CrmOutreachTemplateService } from "./outreach-template-service";
import { PostgresCrmOutreachRuns } from "./outreach-run-postgres";
import { commitCrmOutreachSchedule, crmOutreachProductionKey } from "./outreach-run-schedule";
import { ScheduleCrmOutreachSchema } from "./outreach-run-contracts";
import { CrmCustomerTaskService } from "./customer-task-service";
import { createPostgresCrmCustomerTaskExecution } from "./customer-task-postgres";
import { CrmMaintenanceEffectSchema, CrmMaintenanceOutreachOptionsSchema,
  type CrmMaintenanceInput, type CrmMaintenancePublication, type CrmMaintenanceTrigger, type CrmMaintenanceEffect } from "./maintenance-contracts";
import { PostgresCrmMaintenanceEffects, crmMaintenanceEffectId } from "./maintenance-effect-postgres";
import type { CrmMaintenanceDependencies } from "./maintenance-service";
type Lease = { revalidate(): Promise<void> };
export function createCrmMaintenanceActions<Tx extends PlatformCoreTransaction>(input: CrmMaintenanceDependencies<Tx>, clock: () => Date) {
  const human = createCrmOutreachAuthority(input), authority = createCrmOutreachRunAuthority(input, clock);
  const worker = () => !input.channel ? "unavailable" as const : input.outreachWorkerState?.() ?? "unavailable" as const;
  const templates = (tx: Tx, delegated = false) => new CrmOutreachTemplateService(createPostgresCrmOutreachTemplates({
    database: { $transaction: work => work(tx) }, authorize: (delegated ? authority.delegated : human).authorizeTemplate,
    audit: () => { throw Error("Maintenance reads existing template authorization only"); }
  }), clock, undefined, worker);
  const runs = (tx: Tx, tenantId: string) => new PostgresCrmOutreachRuns(tx, tenantId, value => input.audit.recordCoreBusinessReceipt(tx, {
    tenantId, userId: value.actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach-run", targetId: value.runId,
    operationId: value.operationId, revision: value.revision, fingerprint: value.fingerprint, state: value.state }));
  function tasks(tx: Tx, principal: CorePrincipal, customerId: string, purpose: "create" | "read", lease: Lease) {
    return new CrmCustomerTaskService(createPostgresCrmCustomerTaskExecution({ database: { $transaction: work => work(tx) }, audit: input.audit,
      authorize: async (same, request) => {
        if (same !== tx || request.principal !== principal || request.customerId !== customerId || request.action !== purpose
          || request.purpose !== (purpose === "create" ? "business" : "original_receipt")) throw new CrmError("denied", "维护仅在原事务消费该客户的原待办动作");
        await lease.revalidate(); return { tenantId: principal.tenantId, userId: principal.subjectId, revalidate: lease.revalidate };
      } }), clock);
  }
  async function options(tx: Tx, principal: CorePrincipal) {
    const signed = await input.principals.lock(tx, principal, principal.tenantId), assertRead = async () => {
      const user = await signed.revalidate();
      if (["crm:outreach-template:read", "crm:outreach:read", "crm:outreach-run:read"].some(code => !user.permissions.includes(code)))
        throw new CrmError("denied", "维护模板选择须具有原触达与授权读取权");
    };
    await assertRead();
    const available = [];
    for (let offset = 0; ; offset += 100) {
      const rows = await tx.$queryRaw<Array<{ id: string; customerId: string; contactId: string | null }>>`
        SELECT id,"customer_id" AS "customerId","contact_id" AS "contactId" FROM "crm_outreach_templates"
        WHERE "tenant_id"=${principal.tenantId} AND "owner_id"=${principal.subjectId} AND "customer_id" IS NOT NULL AND state='published'
        ORDER BY "created_at" DESC,id DESC LIMIT 100 OFFSET ${offset}`;
      for (const row of rows) {
        try {
          const detail = await templates(tx).read(principal, row.customerId, row.id, { contactId: row.contactId ?? undefined });
          if (detail.eligibility !== "eligible") continue;
          const value = detail.authorization, definition = value.definition;
          available.push({ customerId: row.customerId, ...(row.contactId ? { contactId: row.contactId } : {}), authorizationId: value.id,
            expectedAuthorizationRevision: value.revision, definitionHash: value.definitionHash, name: definition.name,
            customerName: definition.template.variables.customerName, contactName: definition.template.variables.contactName,
            mode: definition.mode, purpose: definition.purpose, expiresAt: definition.expiresAt, remainingIntents: definition.totalIntentLimit - detail.consumedIntents });
        } catch (error) {
          if (!(error instanceof CrmError && ["denied", "not_found"].includes(error.code))) throw error;
          // 当前无权关系在数量限制前剔除，不返回其客户、联系点或数量。
        }
      }
      if (available.length > 100) throw new CrmError("state_conflict", "当前可选维护授权超过上限，请先整理原授权");
      if (rows.length < 100) break;
      if (offset >= 900) throw new CrmError("state_conflict", "当前授权查询范围不能完整核定，请先整理原授权");
    }
    await assertRead(); return CrmMaintenanceOutreachOptionsSchema.parse({ rows: available, worker: worker() });
  }
  async function verifyRead(tx: Tx, principal: CorePrincipal, definition: CrmMaintenanceInput) {
    if (definition.action?.kind !== "outreach") return;
    for (const target of definition.action.targets)
      await templates(tx).read(principal, target.customerId, target.authorizationId, { contactId: target.contactId });
  }
  async function verifyPublication(tx: Tx, principal: CorePrincipal, definition: CrmMaintenanceInput, startsAt: string) {
    const action = definition.action; if (!action || action.kind === "task") return;
    if (worker() !== "running") throw new CrmError("state_conflict", "实际触达参加者与有限Worker须就绪，才能发布维护外发动作");
    for (const target of action.targets) {
      const lease = await authority.human(tx, principal, "schedule", target.contactId);
      const detail = await templates(tx).read(principal, target.customerId, target.authorizationId, { contactId: target.contactId });
      if (detail.eligibility !== "eligible" || detail.authorization.revision !== target.expectedAuthorizationRevision
        || detail.authorization.definitionHash !== target.definitionHash || action.occurrences > detail.authorization.definition.totalIntentLimit - detail.consumedIntents
        || Date.parse(startsAt) + (action.occurrences - 1) * action.intervalHours * 3600000 >= Date.parse(detail.authorization.definition.expiresAt))
        throw new CrmError("state_conflict", "每个客户须具有吻合的原已发布模板、期限与剩余额度");
      await lease.revalidate();
    }
  }
  async function execute(tx: Tx, invocation: AutomationActionInvocation, publication: CrmMaintenancePublication,
    trigger: CrmMaintenanceTrigger, period: string, lease: Lease) {
    const action = publication.definition.action; if (!action) return;
    const store = new PostgresCrmMaintenanceEffects(tx, invocation.actor.tenantId, invocation.actor.userId), previous = await store.read(trigger, publication);
    if (previous) return previous;
    const at = clock(), principal: CorePrincipal = { tenantId: invocation.actor.tenantId, subjectId: invocation.actor.userId, audience: "operator" };
    const id = crmMaintenanceEffectId(principal.tenantId, trigger.id), base = { id, operationId: id, triggerId: trigger.id, recipeId: publication.recipeId,
      version: publication.version, ownerId: principal.subjectId, customerId: trigger.customerId, evaluationId: trigger.evaluationId,
      definitionHash: publication.definitionHash, basisHash: trigger.basisHash, kind: action.kind, at: at.toISOString() };
    let outcome: Pick<CrmMaintenanceEffect, "state" | "notice" | "taskId" | "runId" | "authorizationId">;
    if (action.kind === "task") {
      const [pending] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_customer_tasks"
        WHERE "tenant_id"=${principal.tenantId} AND "customer_id"=${trigger.customerId} AND state='pending' LIMIT 1 FOR UPDATE`;
      if (pending) outcome = { state: "suppressed", notice: "existing_task" };
      else {
        const receipt = await tasks(tx, principal, trigger.customerId, "create", lease).create(principal, trigger.customerId, {
          operationId: id, title: action.title, dueAt: new Date(Date.parse(period) + action.delayHours * 3600000).toISOString() });
        outcome = { state: "task_created", notice: "none", taskId: receipt.taskId };
      }
    } else {
      const target = action.targets.find(item => item.customerId === trigger.customerId);
      if (!target) outcome = { state: "suppressed", notice: "authorization_required" };
      else outcome = await authority.withProduction(tx, principal, target, "business", async grant => {
        if (worker() !== "running") throw new CrmError("state_conflict", "原触达Worker不可用，维护不记录模拟排期");
        const template = templates(tx, true), detail = await template.read(grant.principal, target.customerId, target.authorizationId, { contactId: target.contactId });
        const definition = detail.authorization.definition;
        if (detail.authorization.revision !== target.expectedAuthorizationRevision || detail.authorization.definitionHash !== target.definitionHash)
          return { state: "suppressed", notice: "authorization_changed", authorizationId: target.authorizationId } as const;
        if (detail.eligibility !== "eligible" || action.occurrences > definition.totalIntentLimit - detail.consumedIntents
          || at.getTime() + (action.occurrences - 1) * action.intervalHours * 3600000 >= Date.parse(definition.expiresAt))
          return { state: "suppressed", notice: "eligibility_changed", authorizationId: target.authorizationId } as const;
        const key = crmOutreachProductionKey(principal.tenantId, target, definition.purpose, period);
        const [existing] = await tx.$queryRaw<Array<{ id: string }>>`SELECT r.id FROM "crm_outreach_runs" r
          JOIN "crm_outreach_templates" a ON a."tenant_id"=r."tenant_id" AND a.id=r."authorization_id"
          WHERE r."tenant_id"=${principal.tenantId} AND ((r."customer_id"=${target.customerId} AND r."contact_id" IS NOT DISTINCT FROM ${target.contactId ?? null}
            AND r.state IN ('running','waiting_approval','paused','requires_review') AND (a.value #>> '{definition,purpose}')=${definition.purpose})
            OR r."production_key"=${key}) LIMIT 1 FOR UPDATE`;
        const [reserved] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "rule_id" AS id FROM "crm_outreach_rule_requests"
          WHERE "tenant_id"=${principal.tenantId} AND "production_key"=${key} LIMIT 1 FOR UPDATE`;
        const runStore = runs(tx, principal.tenantId);
        if (existing || reserved || await runStore.hasLegacyProduction(target, definition.purpose, period))
          return { state: "suppressed", notice: "existing_outreach", authorizationId: target.authorizationId } as const;
        const command = ScheduleCrmOutreachSchema.parse({ operationId: id, expectedAuthorizationRevision: target.expectedAuthorizationRevision,
          definitionHash: target.definitionHash, contactId: target.contactId, firstAt: at.toISOString(), occurrences: action.occurrences,
          intervalHours: action.intervalHours, reason: "原维护配方的固定有限触达动作" });
        const result = await commitCrmOutreachSchedule({ store: runStore, templates: template, principal: grant.principal,
          scope: { customerId: target.customerId, contactId: target.contactId }, authorizationId: target.authorizationId, command,
          fingerprint: requestFingerprint(["crm.maintenance.schedule", trigger.id, publication]), delegationHash: grant.hash, productionAvailable: true, at,
          source: { kind: "maintenance", recipeId: publication.recipeId, recipeVersion: publication.version, triggerId: trigger.id, evaluationId: trigger.evaluationId,
            ruleId: invocation.ruleId, ruleVersion: invocation.ruleVersion, ruleHash: invocation.ruleHash, executionId: invocation.executionId,
            actionKey: invocation.actionKey, scheduledFor: period } });
        await grant.revalidate(); return { state: "outreach_scheduled", notice: "none", runId: result.runId, authorizationId: target.authorizationId } as const;
      });
    }
    const value = CrmMaintenanceEffectSchema.parse({ ...base, ...outcome }); await store.insert(trigger, publication, value);
    await input.audit.recordCoreBusinessReceipt(tx, { tenantId: principal.tenantId, userId: principal.subjectId, coreId: CRM_CORE_ID,
      targetType: "crm-maintenance-effect", targetId: value.id, operationId: value.operationId, revision: 1, fingerprint: requestFingerprint(value), state: value.state });
    await lease.revalidate(); return value;
  }
  async function original(tx: Tx, principal: CorePrincipal, publication: CrmMaintenancePublication, trigger: CrmMaintenanceTrigger, lease: Lease) {
    const effect = await new PostgresCrmMaintenanceEffects(tx, principal.tenantId, principal.subjectId).read(trigger, publication); if (!effect) return;
    if (effect.taskId) {
      const result = await tasks(tx, principal, trigger.customerId, "read", lease).receipt(principal, trigger.customerId, effect.operationId);
      if (result.status !== "recorded" || result.receipt.taskId !== effect.taskId || result.receipt.action !== "created" || result.receipt.revision !== 1) return;
    } else if (effect.runId) {
      const target = publication.definition.action?.kind === "outreach" && publication.definition.action.targets.find(value => value.authorizationId === effect.authorizationId);
      if (!target) return;
      const recorded = await authority.withProduction(tx, principal, target, "original_receipt", async grant => {
        await templates(tx, true).read(grant.principal, target.customerId, target.authorizationId, { contactId: target.contactId });
        const result = await runs(tx, principal.tenantId).receipt(effect.operationId), run = (await runs(tx, principal.tenantId).read(effect.runId!))?.value;
        return Boolean(result && result.actorId === principal.subjectId && result.result.runId === effect.runId && result.result.action === "scheduled" && result.result.revision === 1
          && run && run.ownerId === principal.subjectId && run.customerId === trigger.customerId && run.source?.kind === "maintenance" && run.source.triggerId === trigger.id
          && run.source.evaluationId === effect.evaluationId && run.authorizationId === effect.authorizationId);
      });
      if (!recorded) return;
    }
    await lease.revalidate(); return effect;
  }
  return { options, verifyRead, verifyPublication, execute, original };
}
