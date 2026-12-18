/** 待处理报告保留原来源/正文；同一设置锁下与反馈原账去重，关联与正式反馈同事务，不运输。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import { serviceAudit } from "@rental-os/platform-server/service-identities";
import { CrmError } from "./contracts";
import { normalizeCrmContactPoint } from "./contact-point-service";
import { crmContactDestinationKey } from "./contact-destination-postgres";
import { PostgresCrmOutreachFeedback, crmOutreachFeedbackFingerprint, crmOutreachFeedbackSourceKey } from "./outreach-feedback-postgres";
import type { CrmOutreachFeedbackReceipt } from "./outreach-feedback-contracts";
import { CrmOutreachPendingReceiptSchema, type CrmOutreachPendingQuerySchema } from "./outreach-feedback-pending-contracts";
import { CrmAnyOutreachPendingSchema, crmOutreachFeedbackScope,
  type CrmAnyOutreachFeedbackReport, type CrmAnyOutreachPending } from "./lead-outreach-feedback-contracts";
import type { CrmOutreachFeedbackScope } from "./outreach-feedback-platform";
import type { z } from "zod";
import { PostgresCrmOutreachRuns } from "./outreach-run-postgres";
import { CrmAnyOutreachRunSchema } from "./lead-outreach-run-contracts";

type Row = { id: string; customerId: string | null; contactId: string | null; leadId?: string | null; ownerId: string; serviceId: string; sourceKey: string;
  fingerprint: string; destinationKey: string; kind: string; state: string; revision: number; recordedAt: Date; feedbackId: string | null; value: unknown };
const columns = (leads: boolean) => sql`id,"customer_id" AS "customerId","contact_id" AS "contactId","owner_id" AS "ownerId","service_id" AS "serviceId","source_key" AS "sourceKey",
  fingerprint,"destination_key" AS "destinationKey",kind,state,revision,"recorded_at" AS "recordedAt","linked_feedback_id" AS "feedbackId",value
  ${leads ? sql`,"lead_id" AS "leadId"` : empty}`;
const source = (principal: ServicePrincipal) => ({ kind: "service" as const, serviceId: principal.serviceId,
  ownerUserId: principal.ownerUserId, authentication: principal.authentication });
export class PostgresCrmOutreachPending<Tx extends PlatformCoreTransaction> {
  constructor(private readonly tx: Tx, private readonly tenantId: string, private readonly leadRecordsAvailable = false,
    private readonly runsAvailable = false) {}
  private decode(row: Row) {
    const value = CrmAnyOutreachPendingSchema.parse(typeof row.value === "string" ? JSON.parse(row.value) : row.value), report = value.report;
    const association = "leadId" in report ? this.leadRecordsAvailable && row.customerId === null && row.contactId === null && report.leadId === row.leadId
      : report.customerId === row.customerId && report.contactId === (row.contactId ?? undefined) && (row.leadId ?? null) === null;
    if (!association || value.id !== row.id || value.revision !== Number(row.revision) || value.state !== row.state || report.kind !== row.kind
      || value.source.ownerUserId !== row.ownerId || value.source.serviceId !== row.serviceId || value.recordedAt !== row.recordedAt.toISOString()
      || row.sourceKey !== crmOutreachFeedbackSourceKey(this.tenantId, report) || row.fingerprint !== crmOutreachFeedbackFingerprint(this.tenantId, report)
      || row.destinationKey !== crmContactDestinationKey("email", normalizeCrmContactPoint("email", report.recipient))
      || (value.resolution?.receipt.eventId ?? null) !== row.feedbackId || Date.parse(report.occurredAt) > Date.parse(value.recordedAt)
      || value.resolution && (value.resolution.source.serviceId !== value.source.serviceId || value.resolution.source.ownerUserId !== value.source.ownerUserId
        || value.resolution.receipt.intentId !== report.intentId || value.resolution.receipt.kind !== report.kind
        || Date.parse(value.resolution.at) < Date.parse(value.recordedAt)))
      throw new CrmError("state_conflict", "原待核报告与不可变来源、关联或结果不一致");
    return value;
  }
  private relation(scope: CrmOutreachFeedbackScope) {
    if ("leadId" in scope) {
      if (!this.leadRecordsAvailable) throw new CrmError("denied", "当前绑定尚未提供线索待核报告账");
      return sql`"lead_id"=${scope.leadId} AND "customer_id" IS NULL AND "contact_id" IS NULL`;
    }
    return sql`"customer_id"=${scope.customerId} AND "contact_id" IS NOT DISTINCT FROM ${scope.contactId ?? null}`;
  }
  private async original(report: CrmAnyOutreachFeedbackReport) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns(this.leadRecordsAvailable)} FROM "crm_outreach_feedback_pending"
      WHERE "tenant_id"=${this.tenantId} AND "source_key"=${crmOutreachFeedbackSourceKey(this.tenantId, report)} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "原待核报告不唯一"); return rows[0] && this.decode(rows[0]);
  }
  async assertOriginal(principal: ServicePrincipal, report: CrmAnyOutreachFeedbackReport) {
    this.relation(crmOutreachFeedbackScope(report));
    const value = await this.original(report);
    if (value && (value.source.serviceId !== principal.serviceId || value.source.ownerUserId !== principal.ownerUserId
      || crmOutreachFeedbackFingerprint(this.tenantId, value.report) !== crmOutreachFeedbackFingerprint(this.tenantId, report)))
      throw new CrmError("operation_conflict", "原来源事件已保留其他报告，只能沿原服务与原内容核定");
    return value;
  }
  async enqueue(principal: ServicePrincipal, report: CrmAnyOutreachFeedbackReport, at: Date) {
    const previous = await this.assertOriginal(principal, report);
    if (previous) { if (previous.state === "pending") await this.stopRuns(principal, previous, at); return this.receipt(previous); }
    const sourceKey = crmOutreachFeedbackSourceKey(this.tenantId, report), fingerprint = crmOutreachFeedbackFingerprint(this.tenantId, report);
    const recorded = await new PostgresCrmOutreachFeedback(this.tx, this.tenantId, this.leadRecordsAvailable).source(sourceKey);
    if (recorded && (recorded.fingerprint !== fingerprint || recorded.value.source.serviceId !== principal.serviceId
      || recorded.value.source.ownerUserId !== principal.ownerUserId)) throw new CrmError("operation_conflict", "原事件已有其他受信反馈");
    if (!Number.isFinite(at.getTime()) || new Date(report.occurredAt).toISOString() !== report.occurredAt || Date.parse(report.occurredAt) > at.getTime())
      throw new CrmError("state_conflict", "待核报告发生时间不可核定");
    if (!recorded) {
      const [count] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>(sql`SELECT COUNT(*)::int AS total FROM "crm_outreach_feedback_pending"
        WHERE "tenant_id"=${this.tenantId} AND ${this.relation(crmOutreachFeedbackScope(report))} AND state='pending'`);
      if (!count || Number(count.total) >= 100) throw new CrmError("state_conflict", "该范围待核报告已达有界容量，须先处理原事件");
    }
    const now = at.toISOString(), value = CrmAnyOutreachPendingSchema.parse({ id: `pf${sourceKey.slice(0,32)}`, revision: 1,
      state: recorded ? "linked" : "pending", report, source: source(principal), recordedAt: now,
      ...(recorded ? { resolution: { at: now, source: source(principal), receipt: recorded.value.receipt } } : {}) });
    if (await this.tx.$executeRaw(sql`INSERT INTO "crm_outreach_feedback_pending" ("tenant_id",id,"customer_id","contact_id","owner_id","service_id",
      "source_key",fingerprint,"destination_key",kind,state,revision,"recorded_at","linked_feedback_id",value ${this.leadRecordsAvailable ? sql`,"lead_id"` : empty})
      VALUES (${this.tenantId},${value.id},${"customerId" in report ? report.customerId : null},${"customerId" in report ? report.contactId ?? null : null},
        ${principal.ownerUserId},${principal.serviceId},${sourceKey},${fingerprint},
        ${crmContactDestinationKey("email", normalizeCrmContactPoint("email", report.recipient))},${report.kind},${value.state},1,(CAST(${at} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),
        ${value.resolution?.receipt.eventId ?? null},CAST(${JSON.stringify(value)} AS JSONB)
        ${this.leadRecordsAvailable ? sql`,${"leadId" in report ? report.leadId : null}` : empty})`) !== 1) throw new CrmError("state_conflict", "原待核报告未提交");
    await serviceAudit(this.tx, this.tenantId, null, "crm.outreach.feedback-pending", principal.serviceId,
      { pendingId: value.id, kind: report.kind, ownerUserId: principal.ownerUserId, fingerprint, state: value.state });
    if (value.state === "pending") await this.stopRuns(principal, value, at);
    return this.receipt(value);
  }
  private async stopRuns(principal: ServicePrincipal, pending: CrmAnyOutreachPending, at: Date) {
    // 新停止语义只写入0.6绑定；待核不是确认回复，按同一地址冻结后继而不改偏好。
    if (!this.runsAvailable || pending.report.kind === "delivered") return;
    const runs = new PostgresCrmOutreachRuns(this.tx, this.tenantId, value => serviceAudit(this.tx, this.tenantId, null,
      "crm.outreach-run.feedback-pending", principal.serviceId, { pendingId: pending.id, runId: value.runId,
        revision: value.revision, fingerprint: value.fingerprint, ownerUserId: principal.ownerUserId }), "service_feedback");
    const destination = crmContactDestinationKey("email", normalizeCrmContactPoint("email", pending.report.recipient));
    for (const run of await runs.feedbackRuns(principal.ownerUserId, crmOutreachFeedbackScope(pending.report), "", destination)) {
      if (run.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "原序列修订已达上限");
      const next = CrmAnyOutreachRunSchema.parse({ ...run, revision: run.revision + 1, state: "stopped", notice: "feedback_pending",
        nextAt: null, updatedAt: at.toISOString() });
      await runs.updateAny(run, next);
      await this.tx.$executeRaw`UPDATE "crm_outreach_runs" SET "lease_token"=NULL,"lease_until"=NULL WHERE "tenant_id"=${this.tenantId} AND id=${run.id}`;
    }
  }
  async resolve(principal: ServicePrincipal, report: CrmAnyOutreachFeedbackReport, receipt: CrmOutreachFeedbackReceipt, at: Date) {
    const previous = await this.assertOriginal(principal, report); if (!previous) return;
    if (previous.resolution) {
      if (previous.resolution.receipt.eventId !== receipt.eventId) throw new CrmError("operation_conflict", "原待核报告已经关联其他结果"); return;
    }
    if (previous.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "原待核报告修订已达上限");
    const value = CrmAnyOutreachPendingSchema.parse({ ...previous, revision: previous.revision + 1, state: "linked",
      resolution: { at: at.toISOString(), source: source(principal), receipt } });
    if (await this.tx.$executeRaw`UPDATE "crm_outreach_feedback_pending" SET state='linked',revision=${value.revision},"linked_feedback_id"=${receipt.eventId},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND id=${previous.id} AND "owner_id"=${principal.ownerUserId} AND "service_id"=${principal.serviceId}
        AND state='pending' AND revision=${previous.revision}` !== 1) throw new CrmError("revision_conflict", "原待核报告已变化");
    await serviceAudit(this.tx, this.tenantId, null, "crm.outreach.feedback-linked", principal.serviceId,
      { pendingId: value.id, eventId: receipt.eventId, ownerUserId: principal.ownerUserId, revision: value.revision });
  }
  async read(ownerId: string, scope: CrmOutreachFeedbackScope, id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns(this.leadRecordsAvailable)} FROM "crm_outreach_feedback_pending" WHERE "tenant_id"=${this.tenantId}
      AND "owner_id"=${ownerId} AND ${this.relation(scope)} AND id=${id}`);
    if (rows.length > 1) throw new CrmError("state_conflict", "待核报告不唯一"); return rows[0] && this.decode(rows[0]);
  }
  async list(ownerId: string, scope: CrmOutreachFeedbackScope, query: z.infer<typeof CrmOutreachPendingQuerySchema>) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns(this.leadRecordsAvailable)} FROM "crm_outreach_feedback_pending" WHERE "tenant_id"=${this.tenantId}
      AND "owner_id"=${ownerId} AND ${this.relation(scope)}
      ${query.kind ? sql`AND kind=${query.kind}` : empty} ${query.state ? sql`AND state=${query.state}` : empty}
      ${query.intentId ? sql`AND (value #>> '{report,intentId}')=${query.intentId}` : empty}
      ${query.before ? sql`AND ("recorded_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "recorded_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "recorded_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => this.decode(row));
  }
  private receipt(value: CrmAnyOutreachPending) {
    return CrmOutreachPendingReceiptSchema.parse({ id: value.id, revision: value.revision, state: value.state,
      outboundHeld: value.state === "pending" && value.report.kind !== "delivered", feedbackEventId: value.resolution?.receipt.eventId ?? null });
  }
}
