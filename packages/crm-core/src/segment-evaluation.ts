/** 只从本人当前客户/商机活动及已核原邮件回复计算条件；SMTP受理不被当作有效联系。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmCustomerSchema } from "./customer-contracts";
import { CrmManualActivitySchema } from "./manual-activity-contracts";
import { CrmOutreachFeedbackSchema } from "./outreach-feedback-contracts";
import { CrmSegmentMatchSchema, type CrmSegmentInput, type CrmSegmentMatch } from "./segment-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;

/** 历史入组依据仍按当前来源对象核权；商机转交后不释放原活动ID和发生时间。 */
export async function crmSegmentContactBasisReadable(tx: CoreHostSqlTransaction, tenantId: string, ownerId: string,
  customerId: string, basis: CrmSegmentMatch["lastContact"]) {
  if (!basis) return true;
  if (basis.kind === "feedback") return Boolean((await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "crm_outreach_feedback" WHERE "tenant_id"=${tenantId} AND id=${basis.id}
      AND "customer_id"=${customerId} AND "owner_id"=${ownerId} AND kind='reply'`).length);
  return Boolean((await tx.$queryRaw<Array<{ id: string }>>`
    SELECT a.id FROM "crm_manual_activities" a WHERE a."tenant_id"=${tenantId} AND a.id=${basis.id}
      AND ((a."object_type"='customer' AND a."object_id"=${customerId}) OR (a."object_type"='opportunity' AND EXISTS (
        SELECT 1 FROM "crm_opportunities" o WHERE o."tenant_id"=a."tenant_id" AND o.id=a."object_id"
          AND o."customer_id"=${customerId} AND o."owner_id"=${ownerId})))`).length);
}

/** 分群和维护共用同一个有效联系定义，不从运输受理或打开/点击推断客户互动。 */
export async function readCrmCustomerLastContact(tx: CoreHostSqlTransaction, tenantId: string, ownerId: string, customerId: string, at: Date) {
  let lastContact: CrmSegmentMatch["lastContact"] = null;
  const activityRows = await tx.$queryRaw<Array<{ id: string; revision: number | bigint; occurredAt: Date; objectType: string; objectId: string; value: unknown }>>(sql`
    SELECT a.id,a.revision,a."occurred_at" AS "occurredAt",a."object_type" AS "objectType",a."object_id" AS "objectId",a.value
    FROM "crm_manual_activities" a
    WHERE a."tenant_id"=${tenantId} AND a.revoked=FALSE AND a."occurred_at"<=(CAST(${at} AS TIMESTAMPTZ) AT TIME ZONE 'UTC')
      AND (a.value #>> '{recordedAt}')<=${at.toISOString()}
      AND ((a."object_type"='customer' AND a."object_id"=${customerId}) OR (a."object_type"='opportunity' AND EXISTS (
        SELECT 1 FROM "crm_opportunities" o WHERE o."tenant_id"=a."tenant_id" AND o.id=a."object_id" AND o."customer_id"=${customerId} AND o."owner_id"=${ownerId})))
    ORDER BY a."occurred_at" DESC,a.id DESC LIMIT 1`);
  const activityRow = activityRows[0];
  if (activityRow) {
    const activity = CrmManualActivitySchema.parse(json(activityRow.value));
    if (activity.id !== activityRow.id || activity.revision !== Number(activityRow.revision) || activity.revoked
      || activity.occurredAt !== activityRow.occurredAt.toISOString() || activity.scope.objectType !== activityRow.objectType || activity.scope.objectId !== activityRow.objectId)
      throw new CrmError("state_conflict", "原联系活动的主关联或修订不一致");
    lastContact = { kind: "activity", id: activity.id, at: activity.occurredAt, revision: activity.revision };
  }
  const [feedbackRow] = await tx.$queryRaw<Array<{ id: string; occurredAt: Date; value: unknown }>>`
    SELECT id,"occurred_at" AS "occurredAt",value FROM "crm_outreach_feedback"
    WHERE "tenant_id"=${tenantId} AND "customer_id"=${customerId} AND "owner_id"=${ownerId} AND kind='reply'
      AND "occurred_at"<=(CAST(${at} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND "recorded_at"<=(CAST(${at} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') ORDER BY "occurred_at" DESC,id DESC LIMIT 1`;
  if (feedbackRow) {
    const feedback = CrmOutreachFeedbackSchema.parse(json(feedbackRow.value));
    if (feedback.id !== feedbackRow.id || feedback.report.kind !== "reply" || feedback.report.customerId !== customerId
      || feedback.source.ownerUserId !== ownerId || feedback.report.occurredAt !== feedbackRow.occurredAt.toISOString())
      throw new CrmError("state_conflict", "原邮件回复关联不一致");
    if (!lastContact || feedback.report.occurredAt > lastContact.at) lastContact = { kind: "feedback", id: feedback.id, at: feedback.report.occurredAt };
  }
  return lastContact;
}

export async function readCrmSegmentMatches(tx: CoreHostSqlTransaction, tenantId: string, ownerId: string, definition: CrmSegmentInput, at: Date,
  customerId?: string) {
  if (!Number.isFinite(at.getTime())) throw new CrmError("state_conflict", "分群观察时刻不可核定");
  const criteria = definition.criteria, definitionHash = requestFingerprint(definition);
  const rows = await tx.$queryRaw<Array<{ id: string; ownerId: string; revision: number | bigint; value: unknown }>>(sql`
    SELECT id,"owner_id" AS "ownerId",revision,value FROM "crm_customers"
    WHERE "tenant_id"=${tenantId} AND "owner_id"=${ownerId} AND archived=FALSE
    ${customerId ? sql`AND id=${customerId}` : empty}
    ${criteria.kind ? sql`AND kind=${criteria.kind}` : empty}
    ${criteria.lifecycle ? sql`AND lifecycle=${criteria.lifecycle}` : empty}
    ${criteria.sourceId ? sql`AND (value #>> '{sourceId}')=${criteria.sourceId}` : empty}
    CAST(${criteria.tagsAll.length ? sql`AND ((value #> '{tags}') @> CAST(${JSON.stringify(criteria.tagsAll)} AS JSONB))` : empty} AS JSONB)
    ORDER BY id LIMIT ${definition.maxCustomers + 1} FOR UPDATE`);
  if (rows.length > definition.maxCustomers) throw new CrmError("state_conflict", "当前候选超过原分群人数上限，请缩小条件；不保存部分名单");
  const matches: CrmSegmentMatch[] = [];
  for (const row of rows) {
    const customer = CrmCustomerSchema.parse(json(row.value));
    if (customer.tenantId !== tenantId || customer.id !== row.id || customer.ownerId !== ownerId || row.ownerId !== ownerId
      || customer.revision !== Number(row.revision) || customer.archived || customer.mergedIntoId)
      throw new CrmError("state_conflict", "当前分群客户主关联或修订不可核定");
    if (customer.createdAt > at.toISOString()) continue;
    if (criteria.kind && customer.kind !== criteria.kind || criteria.lifecycle && customer.lifecycle !== criteria.lifecycle
      || criteria.sourceId && customer.sourceId !== criteria.sourceId || criteria.tagsAll.some(tag => !customer.tags.includes(tag)))
      throw new CrmError("state_conflict", "分群客户持久字段与实际条件不一致");
    if (criteria.minimumAgeDays && at.getTime() - Date.parse(customer.createdAt) < criteria.minimumAgeDays * 86400000) continue;
    const lastContact = criteria.sinceContactDays ? await readCrmCustomerLastContact(tx, tenantId, ownerId, customer.id, at) : null;
    const baselineAt = lastContact && lastContact.at > customer.createdAt ? lastContact.at : customer.createdAt;
    if (criteria.sinceContactDays && at.getTime() - Date.parse(baselineAt) < criteria.sinceContactDays * 86400000) continue;
    matches.push(CrmSegmentMatchSchema.parse({ customerId: customer.id, customerRevision: customer.revision, name: customer.name,
      kind: customer.kind, lifecycle: customer.lifecycle, definitionHash, baselineAt, lastContact }));
  }
  return matches;
}
