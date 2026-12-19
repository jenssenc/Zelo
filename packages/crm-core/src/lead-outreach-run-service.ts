/** 本人线索有限序列的人类门面；同一原run/步骤/收据账由唯一触达Worker消费，不直接运输。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CRM_CORE_ID, CrmError, CrmIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { lockCrmLeadParent } from "./lead-postgres";
import { createCrmLeadAuthority } from "./lead-platform";
import { createCrmOutreachRunAuthority } from "./outreach-run-platform";
import { createPostgresCrmLeadOutreachTemplates } from "./lead-outreach-template-postgres";
import { CrmLeadOutreachTemplateService } from "./lead-outreach-template-service";
import { CrmLeadOutreachDeliverySchema } from "./lead-outreach-delivery-contracts";
import { PostgresCrmOutreachRuns, type CrmOutreachRunAudit } from "./outreach-run-postgres";
import { controlCrmOutreachRun } from "./outreach-run-control";
import { CrmOutreachRunReceiptSchema, CrmOutreachRunReceiptLookupSchema, type CrmOutreachRunReceipt,
  type CrmOutreachRunStep } from "./outreach-run-contracts";
import { ScheduleCrmLeadOutreachSchema, ControlCrmLeadOutreachRunSchema, CrmLeadOutreachRunSchema,
  CrmLeadOutreachRunQuerySchema, CrmLeadOutreachRunPageSchema, type CrmLeadOutreachRun } from "./lead-outreach-run-contracts";
import type { CrmOutreachRunInput } from "./outreach-run-service";

export class CrmLeadOutreachRunService<Tx extends PlatformCoreTransaction> {
  private readonly authority;
  private readonly leadAuthority;
  constructor(private readonly input: CrmOutreachRunInput<Tx>, private readonly clock: () => Date = () => new Date()) {
    this.authority = createCrmOutreachRunAuthority(input); this.leadAuthority = createCrmLeadAuthority(input);
  }
  private audit = (tx: Tx, value: CrmOutreachRunAudit) => this.input.audit.recordCoreBusinessReceipt(tx, {
    tenantId: value.tenantId, userId: value.actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach-run", targetId: value.runId,
    operationId: value.operationId, revision: value.revision, fingerprint: value.fingerprint, state: value.state });
  private human<T>(principal: CorePrincipal, leadId: string, action: "read" | "schedule" | "control" | "resume",
    work: (tx: Tx, store: PostgresCrmOutreachRuns<Tx>, lease: Awaited<ReturnType<typeof this.authority.humanLead>>) => Promise<T>) {
    CrmIdSchema.parse(leadId);
    return this.input.database.$transaction(async tx => {
      const lease = await this.authority.humanLead(tx, principal, action, leadId);
      await new PostgresCrmRepository(tx, principal.tenantId, async () => { throw Error("Sequences cannot change CRM settings"); }).lockSettings();
      const result = await work(tx, new PostgresCrmOutreachRuns(tx, principal.tenantId, value => this.audit(tx, value)), lease);
      await lease.revalidate(); return result;
    }, { isolationLevel: "ReadCommitted" });
  }
  private templates(tx: Tx) {
    return new CrmLeadOutreachTemplateService(createPostgresCrmLeadOutreachTemplates({
      database: { $transaction: work => work(tx) }, audit: this.input.audit,
      authorize: async (same, request) => {
        const access = await this.leadAuthority.authorize(same, { principal: request.principal, action: "read", purpose: request.purpose,
          outreachTemplate: { action: request.action } });
        return { ...access, automaticApprovalAllowed: access.automaticApprovalAllowed === true };
      }
    }), this.clock, undefined, () => this.input.workerState?.() ?? "disabled");
  }
  private async context(tx: Tx, principal: CorePrincipal, leadId: string) {
    const access = await this.leadAuthority.authorize(tx, { principal, action: "read", purpose: "original_receipt", outreach: { action: "read" } });
    await lockCrmLeadParent(tx, access.tenantId, access.userId, leadId, false); await access.revalidate();
  }
  private own(run: CrmLeadOutreachRun | undefined, principal: CorePrincipal, leadId: string): CrmLeadOutreachRun {
    if (!run || run.ownerId !== principal.subjectId || run.leadId !== leadId) throw new CrmError("not_found", "原序列不在当前本人线索范围");
    return run;
  }
  private async original(store: PostgresCrmOutreachRuns<Tx>, principal: CorePrincipal, leadId: string, operationId: string, fingerprint: string) {
    const value = await store.receipt(operationId); if (!value) return;
    if (value.actorId !== principal.subjectId || value.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原有限序列键已用于其他请求");
    this.own((await store.readLead(value.result.runId))?.value, principal, leadId); return value.result;
  }
  async schedule(principal: CorePrincipal, leadId: string, authorizationId: string, input: unknown) {
    const command = ScheduleCrmLeadOutreachSchema.parse(input); CrmIdSchema.parse(authorizationId);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, { leadId }, "crm.outreach.schedule", authorizationId, command]);
    const original = await this.human(principal, leadId, "schedule", async (tx, store) => {
      await this.context(tx, principal, leadId); return this.original(store, principal, leadId, command.operationId, fingerprint);
    });
    if (original) return original;
    if (!this.input.channel || await this.input.channel.status(principal.tenantId) !== "configured")
      throw new CrmError("state_conflict", "当前没有可用的实际触达通道，有限序列不可启动");
    return this.human(principal, leadId, "schedule", async (tx, store, lease) => {
      const original = await this.original(store, principal, leadId, command.operationId, fingerprint); if (original) return original;
      const detail = await this.templates(tx).read(principal, leadId, authorizationId, {}), authorization = detail.authorization, at = this.now();
      if (detail.eligibility !== "eligible" || authorization.revision !== command.expectedAuthorizationRevision
        || authorization.definitionHash !== command.definitionHash || !authorization.publication
        || command.occurrences > authorization.definition.totalIntentLimit - detail.consumedIntents)
        throw new CrmError("state_conflict", "原模板、本人线索或剩余额度不允许该有限序列");
      if (Date.parse(command.firstAt) < at.getTime()
        || Date.parse(command.firstAt) + (command.occurrences - 1) * command.intervalHours * 3600000 >= Date.parse(authorization.definition.expiresAt))
        throw new CrmError("state_conflict", "排期须在当前时刻及原授权期限内，不能补发积压");
      const key = requestFingerprint([principal.tenantId, "crm.outreach.original-period", "lead", leadId, authorization.definition.purpose, command.firstAt]);
      await store.assertProductionOwner(key, principal.subjectId);
      if (await store.productionLead(key)) throw new CrmError("state_conflict", "同一线索、目的和原期间已有序列，只能核原结果");
      const iso = at.toISOString(), run = CrmLeadOutreachRunSchema.parse({ leadId, id: randomUUID(), ownerId: principal.subjectId, authorizationId,
        publishedRevision: authorization.publication.revision, definitionHash: authorization.definitionHash, mode: authorization.definition.mode,
        revision: 1, state: "running", notice: "none", firstAt: command.firstAt, nextAt: command.firstAt, intervalHours: command.intervalHours,
        occurrences: command.occurrences, confirmed: 0, expiresAt: authorization.definition.expiresAt, createdAt: iso, updatedAt: iso,
        delegationHash: lease.hash!, reason: command.reason });
      await store.insertLead(run, key);
      const result = CrmOutreachRunReceiptSchema.parse({ operationId: command.operationId, runId: run.id, revision: 1, action: "scheduled" });
      await store.saveReceipt(principal.subjectId, fingerprint, result, command.reason); return result;
    });
  }
  query(principal: CorePrincipal, leadId: string, input: unknown) {
    const query = CrmLeadOutreachRunQuerySchema.parse(input);
    return this.human(principal, leadId, "read", async (tx, store) => {
      await this.context(tx, principal, leadId); const values = await store.listLead(principal.subjectId, leadId, query);
      const rows = await Promise.all(values.slice(0, query.limit).map(run => store.viewLead(run, this.input.workerState?.() ?? "disabled"))), last = rows.at(-1);
      return CrmLeadOutreachRunPageSchema.parse({ rows, next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  read(principal: CorePrincipal, leadId: string, id: string, input: unknown) {
    CrmLeadOutreachRunQuerySchema.pick({}).strict().parse(input); CrmIdSchema.parse(id);
    return this.human(principal, leadId, "read", async (tx, store) => {
      await this.context(tx, principal, leadId); return store.viewLead(this.own((await store.readLead(id))?.value, principal, leadId), this.input.workerState?.() ?? "disabled");
    });
  }
  control(principal: CorePrincipal, leadId: string, id: string, action: "pause" | "resume" | "stop" | "reconcile", input: unknown) {
    const command = ControlCrmLeadOutreachRunSchema.parse(input); CrmIdSchema.parse(id);
    if (!["pause", "resume", "stop", "reconcile"].includes(action) || action !== "resume" && command.firstAt)
      throw new CrmError("denied", "序列动作或继续时间未登记");
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, { leadId }, `crm.outreach.${action}`, id, command]);
    return this.human(principal, leadId, action === "resume" ? "resume" : "control", async (tx, store, lease) => {
      const original = await this.original(store, principal, leadId, command.operationId, fingerprint); if (original) return original;
      const run = this.own((await store.readLead(id))?.value, principal, leadId);
      if (run.revision !== command.expectedRevision) throw new CrmError("revision_conflict", "原序列已变化，请重读");
      const changes = await controlCrmOutreachRun({ run, action, firstAt: command.firstAt, now: this.now(), delegationHash: lease.hash,
        step: () => store.step(run.id, run.confirmed + 1), template: () => this.templates(tx).read(principal, leadId, run.authorizationId, {}),
        intent: async step => {
          // 原模板读口沿同一线索/联系点权，不用run读取权代替意图权。
          const execution = createPostgresCrmLeadOutreachTemplates({ database: { $transaction: work => work(tx) }, audit: this.input.audit,
            authorize: async (same, request) => {
              const access = await this.leadAuthority.authorize(same, { principal: request.principal, action: "read", purpose: request.purpose,
                outreachTemplate: { action: request.action } });
              return { ...access, automaticApprovalAllowed: access.automaticApprovalAllowed === true };
            } });
          return execution.run({ principal, leadId, action: "read", purpose: "original_receipt" }, current => current.outreach.intent(step.intentId));
        }, delivery: step => this.delivery(tx, principal.tenantId, run, step), saveStep: step => store.saveStep(step) });
      if (run.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "原序列修订已达上限");
      const next = CrmLeadOutreachRunSchema.parse({ ...run, ...changes, revision: run.revision + 1, updatedAt: this.now().toISOString() });
      await store.updateAny(run, next);
      await tx.$executeRaw`UPDATE "crm_outreach_runs" SET "lease_token"=NULL,"lease_until"=NULL WHERE "tenant_id"=${principal.tenantId} AND id=${run.id}`;
      const result = CrmOutreachRunReceiptSchema.parse({ operationId: command.operationId, runId: run.id, revision: next.revision,
        action: ({ pause: "paused", resume: "resumed", stop: "stopped", reconcile: "reconciled" } as const)[action] });
      await store.saveReceipt(principal.subjectId, fingerprint, result, command.reason); return result;
    });
  }
  receipt(principal: CorePrincipal, leadId: string, id: string, input: unknown) {
    CrmLeadOutreachRunQuerySchema.pick({}).strict().parse(input); CrmIdSchema.parse(id);
    return this.human(principal, leadId, "read", async (_tx, store) => {
      const value = await store.receipt(id);
      if (!value || value.actorId !== principal.subjectId) return CrmOutreachRunReceiptLookupSchema.parse({ status: "unavailable" });
      this.own((await store.readLead(value.result.runId))?.value, principal, leadId);
      return CrmOutreachRunReceiptLookupSchema.parse({ status: "recorded", receipt: value.result });
    });
  }
  private async delivery(tx: Tx, tenantId: string, run: CrmLeadOutreachRun, step: CrmOutreachRunStep) {
    const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_outreach_deliveries" WHERE "tenant_id"=${tenantId} AND "intent_id"=${step.intentId} FOR UPDATE`;
    if (!row) return; const value = CrmLeadOutreachDeliverySchema.parse(typeof row.value === "string" ? JSON.parse(row.value) : row.value);
    if (value.tenantId !== tenantId || value.leadId !== run.leadId || value.ownerId !== run.ownerId || value.intentId !== step.intentId
      || value.contentHash !== step.contentHash || value.dispatchKey !== requestFingerprint([tenantId, "crm.outreach", step.intentId]))
      throw new CrmError("state_conflict", "原线索步骤运输结果关联无法核定");
    return value;
  }
  private now() { const at = this.clock(); if (!Number.isFinite(at.getTime())) throw new CrmError("state_conflict", "序列时钟不可核定"); return at; }
}
