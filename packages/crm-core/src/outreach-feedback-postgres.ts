/** 原事件、联系拒绝、有限run停止及服务审计同事务。这里不运输邮件，不改原批准或SMTP结果。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import { serviceAudit } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmContactPreferenceSchema, type CrmContactPreference } from "./contact-point-contracts";
import { PostgresCrmContactPointStore } from "./contact-point-postgres";
import { nextCrmContactPreference, normalizeCrmContactPoint } from "./contact-point-service";
import { crmContactDestinationKey } from "./contact-destination-postgres";
import { crmOutreachIntentColumns, decodeCrmOutreachIntent, type CrmOutreachIntentRow } from "./outreach-postgres";
import { crmOutreachDeliveryColumns, decodeCrmOutreachDelivery, type CrmOutreachDeliveryRow } from "./outreach-delivery-postgres";
import { crmLeadOutreachDeliveryColumns, decodeCrmLeadOutreachDelivery, type CrmLeadOutreachDeliveryRow } from "./outreach-dispatch-postgres";
import { crmLeadOutreachIntentColumns, decodeCrmLeadOutreachIntent } from "./lead-outreach-postgres";
import { createPostgresCrmLeadContactPointUnit } from "./lead-contact-point-postgres";
import { lockCrmLeadParent } from "./lead-postgres";
import { PostgresCrmOutreachRuns } from "./outreach-run-postgres";
import { CrmAnyOutreachRunSchema } from "./lead-outreach-run-contracts";
import { CrmOutreachFeedbackReceiptSchema, type CrmOutreachFeedbackQuerySchema } from "./outreach-feedback-contracts";
import { CrmAnyOutreachFeedbackSchema, crmOutreachFeedbackScope, type CrmAnyOutreachFeedbackReport } from "./lead-outreach-feedback-contracts";
import type { CrmOutreachFeedbackScope } from "./outreach-feedback-platform";
import type { z } from "zod";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type FeedbackRow = { id: string; intentId: string; customerId: string | null; contactId: string | null; pointId: string | null;
  leadId?: string | null; leadPointId?: string | null; ownerId: string;
  serviceId: string; sourceKey: string; fingerprint: string; kind: string; purpose: string; occurredAt: Date; recordedAt: Date; value: unknown };
const columns = (leads: boolean) => sql`id,"intent_id" AS "intentId","customer_id" AS "customerId","contact_id" AS "contactId","point_id" AS "pointId","owner_id" AS "ownerId",
  "service_id" AS "serviceId","source_key" AS "sourceKey",fingerprint,kind,purpose,"occurred_at" AS "occurredAt","recorded_at" AS "recordedAt",value
  ${leads ? sql`,"lead_id" AS "leadId","lead_point_id" AS "leadPointId"` : empty}`;
export const crmOutreachFeedbackSourceKey = (tenantId: string, report: CrmAnyOutreachFeedbackReport) =>
  requestFingerprint([tenantId, "crm.outreach.feedback", report.channel.id, report.channel.accountId, report.sourceEventId]);
export const crmOutreachFeedbackFingerprint = (tenantId: string, report: CrmAnyOutreachFeedbackReport) =>
  requestFingerprint([tenantId, "crm.outreach.feedback.report", report]);

export class PostgresCrmOutreachFeedback<Tx extends PlatformCoreTransaction> {
  constructor(private readonly tx: Tx, private readonly tenantId: string, private readonly leadRecordsAvailable = false,
    private readonly runsAvailable = false) {}
  private decode(row: FeedbackRow) {
    const value = CrmAnyOutreachFeedbackSchema.parse(json(row.value)), report = value.report;
    const association = "leadId" in report ? this.leadRecordsAvailable && report.leadId === row.leadId
      && row.customerId === null && row.contactId === null && row.pointId === null && value.pointId === row.leadPointId
      : report.customerId === row.customerId && report.contactId === (row.contactId ?? undefined) && value.pointId === row.pointId
        && (row.leadId ?? null) === null && (row.leadPointId ?? null) === null;
    if (!association || value.id !== row.id || report.intentId !== row.intentId
      || value.source.ownerUserId !== row.ownerId || value.source.serviceId !== row.serviceId
      || value.purpose !== row.purpose || report.kind !== row.kind || report.occurredAt !== row.occurredAt.toISOString() || value.recordedAt !== row.recordedAt.toISOString()
      || row.sourceKey !== crmOutreachFeedbackSourceKey(this.tenantId, report) || row.fingerprint !== crmOutreachFeedbackFingerprint(this.tenantId, report)
      || value.receipt.eventId !== value.id || value.receipt.intentId !== report.intentId || value.receipt.kind !== report.kind
      || value.receipt.outboundStopped !== (report.kind !== "delivered")
      || value.receipt.contactDecision !== (report.kind === "unsubscribe" || report.kind === "permanent_failure" ? "denied" : "unchanged")
      || Boolean(value.preferenceRevision) !== (value.receipt.contactDecision === "denied") || Date.parse(report.occurredAt) > Date.parse(value.recordedAt))
      throw new CrmError("state_conflict", "受信反馈与原运输关联或不可变结果不一致");
    return value;
  }
  private relation(scope: CrmOutreachFeedbackScope) {
    if ("leadId" in scope) {
      if (!this.leadRecordsAvailable) throw new CrmError("denied", "当前绑定尚未提供线索反馈账");
      return sql`"lead_id"=${scope.leadId} AND "customer_id" IS NULL AND "contact_id" IS NULL`;
    }
    return sql`"customer_id"=${scope.customerId} AND "contact_id" IS NOT DISTINCT FROM ${scope.contactId ?? null}`;
  }
  async source(key: string) {
    const rows = await this.tx.$queryRaw<FeedbackRow[]>(sql`SELECT ${columns(this.leadRecordsAvailable)} FROM "crm_outreach_feedback"
      WHERE "tenant_id"=${this.tenantId} AND "source_key"=${key} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "原反馈事件不唯一");
    return rows[0] && { value: this.decode(rows[0]), fingerprint: rows[0].fingerprint };
  }
  async read(ownerId: string, scope: CrmOutreachFeedbackScope, id: string) {
    const rows = await this.tx.$queryRaw<FeedbackRow[]>(sql`SELECT ${columns(this.leadRecordsAvailable)} FROM "crm_outreach_feedback"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${ownerId} AND ${this.relation(scope)} AND id=${id}`);
    if (rows.length > 1) throw new CrmError("state_conflict", "原反馈不唯一"); return rows[0] && this.decode(rows[0]);
  }
  async list(ownerId: string, scope: CrmOutreachFeedbackScope, query: z.infer<typeof CrmOutreachFeedbackQuerySchema>) {
    const rows = await this.tx.$queryRaw<FeedbackRow[]>(sql`SELECT ${columns(this.leadRecordsAvailable)} FROM "crm_outreach_feedback"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${ownerId} AND ${this.relation(scope)}
        ${query.intentId ? sql`AND "intent_id"=${query.intentId}` : empty} ${query.kind ? sql`AND kind=${query.kind}` : empty}
        ${query.before ? sql`AND ("recorded_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "recorded_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "recorded_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => this.decode(row));
  }
  async receive(principal: ServicePrincipal, report: CrmAnyOutreachFeedbackReport, at: Date) {
    const scope = crmOutreachFeedbackScope(report); this.relation(scope);
    const sourceKey = crmOutreachFeedbackSourceKey(this.tenantId, report), fingerprint = crmOutreachFeedbackFingerprint(this.tenantId, report);
    const previous = await this.source(sourceKey);
    if (previous) {
      if (previous.fingerprint !== fingerprint || previous.value.source.serviceId !== principal.serviceId
        || previous.value.source.ownerUserId !== principal.ownerUserId) throw new CrmError("operation_conflict", "原来源事件已用于其他反馈，只能核原结果");
      return previous.value.receipt;
    }
    const readIntent = async () => {
      if ("leadId" in scope) {
        const rows = await this.tx.$queryRaw<Parameters<typeof decodeCrmLeadOutreachIntent>[0][]>(sql`SELECT ${crmLeadOutreachIntentColumns} FROM "crm_outreach_intents"
          WHERE "tenant_id"=${this.tenantId} AND id=${report.intentId} AND "owner_id"=${principal.ownerUserId} AND "lead_id"=${scope.leadId} FOR UPDATE`);
        if (rows.length !== 1) throw new CrmError("not_found", "反馈没有当前可核定的原线索邮件意图");
        return decodeCrmLeadOutreachIntent(rows[0], scope.leadId, principal.ownerUserId);
      }
      const rows = await this.tx.$queryRaw<CrmOutreachIntentRow[]>(sql`SELECT ${crmOutreachIntentColumns} FROM "crm_outreach_intents"
        WHERE "tenant_id"=${this.tenantId} AND id=${report.intentId} AND "owner_id"=${principal.ownerUserId}
          AND "customer_id"=${scope.customerId} AND "contact_id" IS NOT DISTINCT FROM ${scope.contactId ?? null} FOR UPDATE`);
      if (rows.length !== 1) throw new CrmError("not_found", "反馈没有当前可核定的原邮件意图");
      return decodeCrmOutreachIntent(rows[0], principal.ownerUserId, scope, true);
    };
    const intent = await readIntent();
    const deliveries = await this.tx.$queryRaw<Array<CrmOutreachDeliveryRow | CrmLeadOutreachDeliveryRow>>(sql`SELECT
      ${"leadId" in scope ? crmLeadOutreachDeliveryColumns : crmOutreachDeliveryColumns} FROM "crm_outreach_deliveries"
      WHERE "tenant_id"=${this.tenantId} AND "intent_id"=${intent.id} FOR UPDATE`);
    const delivery = deliveries[0] && ("leadId" in scope ? decodeCrmLeadOutreachDelivery(deliveries[0] as CrmLeadOutreachDeliveryRow)
      : decodeCrmOutreachDelivery(deliveries[0] as CrmOutreachDeliveryRow));
    const association = delivery && ("leadId" in delivery ? "leadId" in scope && delivery.leadId === scope.leadId
      : "customerId" in scope && delivery.customerId === scope.customerId && delivery.contactId === scope.contactId);
    if (deliveries.length !== 1 || !delivery || !association || delivery.ownerId !== principal.ownerUserId
      || delivery.contentHash !== intent.contentHash || deliveries[0].destinationKey !== intent.snapshot.destinationKey
      || deliveries[0].purpose !== intent.snapshot.purpose || delivery.dispatchKey !== requestFingerprint([this.tenantId, "crm.outreach", intent.id])
      || report.dispatchKey !== delivery.dispatchKey || report.messageId !== delivery.messageId
      || requestFingerprint(report.channel) !== requestFingerprint(delivery.channel)
      || normalizeCrmContactPoint("email", report.recipient) !== normalizeCrmContactPoint("email", intent.snapshot.recipient))
      throw new CrmError("state_conflict", "反馈的消息、收件人或通道账户不能关联原派发");
    const occurredAt = new Date(report.occurredAt);
    if (!Number.isFinite(at.getTime()) || !Number.isFinite(occurredAt.getTime()) || occurredAt.toISOString() !== report.occurredAt
      || occurredAt < new Date(delivery.fencedAt) || occurredAt > at)
      throw new CrmError("state_conflict", "反馈发生时间不在原派发至当前观察之间");
    const leadPoints = "leadId" in scope ? createPostgresCrmLeadContactPointUnit(this.tx, { tenantId: this.tenantId, userId: principal.ownerUserId }, scope.leadId,
      () => lockCrmLeadParent(this.tx, this.tenantId, principal.ownerUserId, scope.leadId, false), {
        recordCoreBusinessReceipt: (tx, receipt) => serviceAudit(tx, this.tenantId, null, "crm.outreach.feedback-contact-receipt", principal.serviceId,
          { operationId: receipt.operationId, targetId: receipt.targetId, fingerprint: receipt.fingerprint })
      }) : undefined;
    const customerPoints = "customerId" in scope ? new PostgresCrmContactPointStore(this.tx, this.tenantId,
      async () => { throw Error("Feedback uses its original event receipt"); }, true) : undefined;
    const current = "leadId" in scope ? await leadPoints!.read(intent.snapshot.pointId) : await customerPoints!.point(scope, intent.snapshot.pointId);
    if (!current || current.point.kind !== "email" || "mergedIntoId" in current.point && current.point.mergedIntoId
      || current.normalized !== normalizeCrmContactPoint("email", intent.snapshot.recipient)
      || crmContactDestinationKey("email", current.normalized) !== intent.snapshot.destinationKey)
      throw new CrmError("state_conflict", "原反馈的联系点或地址依据已变化，不能改派其他关系");
    const id = `fb${sourceKey.slice(0,32)}`, now = at.toISOString();
    let preferenceRevision: number | undefined;
    if (report.kind === "unsubscribe" || report.kind === "permanent_failure") {
      const purposes: Array<CrmContactPreference["purpose"]> = report.kind === "permanent_failure" ? ["sales_follow_up", "service", "marketing"] : [intent.snapshot.purpose];
      let point = current.point;
      for (const purpose of purposes) {
        if (point.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "原联系点修订已达上限");
        const evidence = CrmContactPreferenceSchema.parse({ ...nextCrmContactPreference(point, { channel: "email", purpose, decision: "denied",
          scope: report.kind === "permanent_failure" ? "destination" : "relationship", source: `CRM受信${report.kind === "unsubscribe" ? "退订" : "永久退信"}事件 ${id}`,
          observedAt: report.occurredAt }, principal.ownerUserId, now), recordingSource: { kind: "service", serviceId: principal.serviceId, eventId: id } });
        const changed = { ...point, revision: evidence.revision, preferences: [...point.preferences.filter(value => value.channel !== "email" || value.purpose !== purpose), evidence] };
        if ("leadId" in changed) await leadPoints!.update({ point: changed, normalized: current.normalized }, point.revision, evidence);
        else await customerPoints!.update({ point: changed, normalized: current.normalized }, point.revision, evidence);
        point = changed;
      }
      preferenceRevision = point.revision;
    }
    let stoppedRuns = 0;
    if (report.kind !== "delivered" && ("customerId" in scope || this.runsAvailable)) {
      const runs = new PostgresCrmOutreachRuns(this.tx, this.tenantId, value => serviceAudit(this.tx, this.tenantId, null,
        "crm.outreach-run.feedback-stopped", principal.serviceId, { eventId: id, runId: value.runId, revision: value.revision,
          fingerprint: value.fingerprint, ownerUserId: principal.ownerUserId }), "service_feedback");
      for (const run of await runs.feedbackRuns(principal.ownerUserId, scope, intent.snapshot.purpose,
        report.kind === "permanent_failure" ? intent.snapshot.destinationKey : undefined, this.runsAvailable)) {
        if (run.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "原触达修订已达上限");
        const notice = report.kind === "reply" ? "reply_received" : report.kind === "unsubscribe" ? "contact_unsubscribed" : "destination_rejected";
        const changed = CrmAnyOutreachRunSchema.parse({ ...run, revision: run.revision + 1, state: "stopped", notice,
          nextAt: null, updatedAt: now, feedbackEventId: id });
        await runs.updateAny(run, changed);
        await this.tx.$executeRaw`UPDATE "crm_outreach_runs" SET "lease_token"=NULL,"lease_until"=NULL WHERE "tenant_id"=${this.tenantId} AND id=${run.id}`;
        stoppedRuns++;
      }
    }
    const receipt = CrmOutreachFeedbackReceiptSchema.parse({ eventId: id, intentId: intent.id, kind: report.kind, status: "recorded",
      outboundStopped: report.kind !== "delivered", stoppedRuns, contactDecision: preferenceRevision ? "denied" : "unchanged", originalDeliveryState: delivery.state });
    const value = CrmAnyOutreachFeedbackSchema.parse({ id, report, pointId: current.point.id, purpose: intent.snapshot.purpose, recordedAt: now,
      source: { kind: "service", serviceId: principal.serviceId, ownerUserId: principal.ownerUserId, authentication: principal.authentication }, receipt,
      ...(preferenceRevision ? { preferenceRevision } : {}) });
    if (await this.tx.$executeRaw(sql`INSERT INTO "crm_outreach_feedback" ("tenant_id",id,"intent_id","customer_id","contact_id","point_id","owner_id",
      "service_id","source_key",fingerprint,kind,purpose,"occurred_at","recorded_at",value ${this.leadRecordsAvailable ? sql`,"lead_id","lead_point_id"` : empty})
      VALUES (${this.tenantId},${id},${intent.id},${"customerId" in scope ? scope.customerId : null},${"customerId" in scope ? scope.contactId ?? null : null},
        ${"customerId" in scope ? current.point.id : null},${principal.ownerUserId},${principal.serviceId},${sourceKey},${fingerprint},${report.kind},
        ${intent.snapshot.purpose},(CAST(${occurredAt} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${at} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB)
        ${this.leadRecordsAvailable ? sql`,${"leadId" in scope ? scope.leadId : null},${"leadId" in scope ? current.point.id : null}` : empty})`) !== 1)
      throw new CrmError("state_conflict", "原反馈事件未提交");
    await serviceAudit(this.tx, this.tenantId, null, "crm.outreach.feedback-recorded", principal.serviceId,
      { eventId: id, intentId: intent.id, kind: report.kind, ownerUserId: principal.ownerUserId, fingerprint, stoppedRuns });
    return receipt;
  }
}
