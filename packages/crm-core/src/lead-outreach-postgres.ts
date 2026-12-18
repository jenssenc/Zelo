/** 线索触达参加原线索事务及配置/父行锁，共用客户触达的意图、版本、操作与审计账。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmMemberIdSchema } from "./contracts";
import type { CrmLead } from "./lead-contracts";
import type { CrmLeadAccess, CrmLeadExecution } from "./lead-ports";
import type { CrmLeadContactPointUnit } from "./lead-contact-point-service";
import { crmContactDestinationKey } from "./contact-destination-postgres";
import { CrmOutreachReceiptSchema } from "./outreach-contracts";
import { CrmLeadOutreachIntentSchema, CrmLeadOutreachReceiptSchema, type CrmLeadOutreachIntent } from "./lead-outreach-contracts";
import { crmLeadOutreachDeliveryColumns, decodeCrmLeadOutreachDelivery, type CrmLeadOutreachDeliveryRow } from "./outreach-dispatch-postgres";
import { hasCrmOutreachFeedbackStop, hasCrmOutreachPendingFeedback } from "./outreach-feedback-observation";
import { readCrmLeadOutreachTemplate } from "./outreach-template-observation";
import { matchesCrmOutreachTemplate } from "./outreach-template-service";
import type { CrmLeadOutreachRequest, CrmLeadOutreachExecution, CrmLeadOutreachStore, CrmLeadOutreachPoint } from "./lead-outreach-service";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type Row = { id: string; customerId: string | null; contactId: string | null; pointId: string | null; leadId: string | null;
  leadPointId: string | null; ownerId: string; sourceKey: string; contentHash: string; state: string; revision: number | bigint;
  createdAt: Date; expiresAt: Date; value: unknown };
const columns = sql`id,"customer_id" AS "customerId","contact_id" AS "contactId","point_id" AS "pointId","lead_id" AS "leadId","lead_point_id" AS "leadPointId",
  "owner_id" AS "ownerId","source_key" AS "sourceKey","content_hash" AS "contentHash",state,revision,"created_at" AS "createdAt","expires_at" AS "expiresAt",value`;
function decode(row: Row, leadId: string, ownerId: string) {
  const value = CrmLeadOutreachIntentSchema.parse(json(row.value)), snapshot = value.snapshot;
  if (row.customerId !== null || row.contactId !== null || row.pointId !== null || row.leadId !== leadId || row.leadPointId !== snapshot.pointId
    || value.id !== row.id || value.ownerId !== ownerId || row.ownerId !== ownerId || snapshot.leadId !== leadId
    || value.sourceKey !== row.sourceKey || value.contentHash !== row.contentHash || value.contentHash !== requestFingerprint(snapshot)
    || value.revision !== Number(row.revision) || value.state !== row.state || value.createdAt !== row.createdAt.toISOString()
    || snapshot.expiresAt !== row.expiresAt.toISOString() || Date.parse(value.createdAt) > Date.parse(value.updatedAt)
    || Date.parse(snapshot.expiresAt) <= Date.parse(value.createdAt)
    || value.state === "pending_approval" && Boolean(value.approval || value.cancellation)
    || value.state === "approved" && (!value.approval || value.cancellation || value.approval.at !== value.updatedAt)
    || value.approval && (value.approval.actorId !== ownerId || value.approval.contentHash !== value.contentHash)
    || value.state === "cancelled" && (!value.cancellation || value.cancellation.actorId !== ownerId || value.cancellation.at !== value.updatedAt))
    throw new CrmError("state_conflict", "线索触达与原主关联、固定内容或审核索引不一致");
  return value;
}
export { columns as crmLeadOutreachIntentColumns, decode as decodeCrmLeadOutreachIntent };

export function createPostgresCrmLeadOutreachStore<Tx extends PlatformCoreTransaction>(tx: Tx, access: CrmLeadAccess,
  request: CrmLeadOutreachRequest, lead: () => Promise<CrmLead>, points: CrmLeadContactPointUnit, audit: PlatformCoreBusinessAudit<Tx>): CrmLeadOutreachStore {
  const { tenantId, userId } = access, leadId = request.leadId;
  const currentLead = async () => {
    const value = await lead();
    if (value.tenantId !== tenantId || value.id !== leadId || value.ownerId !== userId)
      throw new CrmError("not_found", "线索触达不在当前本人归属范围");
    return value;
  };
  const point = async (id: string): Promise<CrmLeadOutreachPoint | undefined> => {
    const value = await points.read(id); if (!value || value.point.kind !== "email") return;
    return { ...value, destinationKey: crmContactDestinationKey("email", value.normalized) };
  };
  const store: CrmLeadOutreachStore = {
    deliveryRecordsAvailable: Boolean(access.leadOutreachDeliveryAvailable),
    feedbackRecordsAvailable: Boolean(access.leadOutreachFeedbackAvailable),
    templateAuthorizationsAvailable: Boolean(access.leadOutreachTemplatesAvailable),
    lead: currentLead,
    async points() {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_lead_contact_points"
        WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND kind='email' AND active=TRUE ORDER BY id LIMIT 101`;
      if (rows.length > 100) throw new CrmError("state_conflict", "线索邮箱超过单次核定上限，请先整理当前联系点");
      const values: CrmLeadOutreachPoint[] = [];
      for (const row of rows) { const value = await point(row.id); if (!value) throw new CrmError("state_conflict", "线索邮箱索引无法核定"); values.push(value); }
      return values;
    },
    point,
    feedbackStop: intent => access.leadOutreachFeedbackAvailable ? hasCrmOutreachFeedbackStop(tx, tenantId, intent.snapshot, intent.snapshot.purpose, intent.createdAt) : Promise.resolve(false),
    feedbackPending: intent => access.leadOutreachFeedbackAvailable ? hasCrmOutreachPendingFeedback(tx, tenantId, intent.snapshot, intent.snapshot.destinationKey) : Promise.resolve(false),
    async authorizationEligibility(intent, now) {
      const reference = intent.snapshot.template;
      if (reference.kind !== "published") return "eligible" as const;
      if (!access.leadOutreachTemplatesAvailable) return "authorization_unavailable" as const;
      const value = await readCrmLeadOutreachTemplate(tx, tenantId, userId, leadId, reference.authorizationId);
      if (!value || value.state !== "published") return "authorization_revoked" as const;
      if (Date.parse(value.definition.expiresAt) <= now.getTime()) return "authorization_expired" as const;
      return matchesCrmOutreachTemplate(intent, value) ? "eligible" as const : "authorization_changed" as const;
    },
    async decision(target, purpose) {
      const preference = target.point.preferences.find(value => value.channel === "email" && value.purpose === purpose);
      const held = await points.hasHold(target, "email", purpose);
      return held || preference?.decision === "denied" ? "denied" as const
        : preference?.decision === "allowed" && preference.scope === "relationship" ? "allowed" as const : "unknown" as const;
    },
    async list(query) {
      const rows = await tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_outreach_intents"
        WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND "owner_id"=${userId} ${query.state ? sql`AND state=${query.state}` : empty}
          ${query.before ? sql`AND ("created_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
        ORDER BY "created_at" DESC,id DESC LIMIT ${query.limit + 1}`);
      return rows.map(row => decode(row, leadId, userId));
    },
    async intent(id) {
      const [row] = await tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_outreach_intents"
        WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND "owner_id"=${userId} AND id=${id} FOR UPDATE`);
      return row && decode(row, leadId, userId);
    },
    async insert(value) {
      const original = CrmLeadOutreachIntentSchema.parse(value), current = await currentLead(), target = await point(original.snapshot.pointId);
      const preference = target?.point.preferences.find(p => p.channel === "email" && p.purpose === original.snapshot.purpose);
      const template = original.snapshot.template, automatic = template.kind === "published" && template.mode === "bounded_automatic";
      if (request.action !== "prepare" || original.ownerId !== userId || original.snapshot.leadId !== leadId || original.snapshot.leadRevision !== current.revision
        || current.archived || !["new", "following"].includes(current.state) || current.kind === "unknown" || original.revision !== 1
        || original.state !== (automatic ? "approved" : "pending_approval") || (automatic ? !original.approval : Boolean(original.approval))
        || original.cancellation || original.contentHash !== requestFingerprint(original.snapshot)
        || !target || target.point.retiredAt || target.point.revision !== original.snapshot.pointRevision || !preference
        || preference.revision !== original.snapshot.preferenceRevision || target.normalized !== original.snapshot.recipient
        || target.destinationKey !== original.snapshot.destinationKey || await store.decision(target, original.snapshot.purpose) !== "allowed")
        throw new CrmError("denied", "线索触达必须来自当前原关系、联系依据和原审核用途");
      if (template.kind === "manual" && request.templateAuthorization)
        throw new CrmError("denied", "手工线索意图不能借用模板授权");
      if (template.kind === "published") {
        const reference = request.templateAuthorization, authorization = access.leadOutreachTemplatesAvailable
          && await readCrmLeadOutreachTemplate(tx, tenantId, userId, leadId, template.authorizationId);
        if (!access.outreachTemplateUseAllowed || !reference || reference.authorizationId !== template.authorizationId
          || reference.publishedRevision !== template.publishedRevision || reference.definitionHash !== template.definitionHash
          || !authorization || authorization.state !== "published" || !matchesCrmOutreachTemplate(original, authorization)
          || Date.parse(authorization.definition.expiresAt) <= Date.parse(original.createdAt) || automatic && !access.automaticApprovalAllowed)
          throw new CrmError("denied", "模板线索意图须来自当前原有界授权，不能从普通准备入口绕过审核");
      }
      if (await store.feedbackPending(original) || await store.feedbackStop(original)) throw new CrmError("state_conflict", "原反馈或待核报告阻止准备这次线索触达");
      const count = await tx.$executeRaw`INSERT INTO "crm_outreach_intents"
        ("tenant_id",id,"customer_id","contact_id","point_id","lead_id","lead_point_id","owner_id","source_key","content_hash",state,revision,"created_at","expires_at",value)
        VALUES (${tenantId},${original.id},NULL,NULL,NULL,${leadId},${original.snapshot.pointId},${userId},${original.sourceKey},${original.contentHash},
          ${original.state},${original.revision},(CAST(${new Date(original.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(original.snapshot.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(original)} AS JSONB))`;
      if (count !== 1) throw new CrmError("state_conflict", "原线索触达意图未写入");
      await version(original);
    },
    async update(previous, value) {
      if (!["approve", "cancel"].includes(request.action) || previous.state === "cancelled" || request.action === "approve" && previous.state !== "pending_approval"
        || value.id !== previous.id || value.ownerId !== userId || value.snapshot.leadId !== leadId || value.revision !== previous.revision + 1
        || value.state !== (request.action === "approve" ? "approved" : "cancelled")
        || requestFingerprint([value.snapshot, value.sourceKey, value.contentHash, value.createdAt]) !== requestFingerprint([previous.snapshot, previous.sourceKey, previous.contentHash, previous.createdAt])
        || request.action === "approve" && (value.approval?.actorId !== userId || value.approval.contentHash !== value.contentHash || value.approval.basis || value.cancellation)
        || request.action === "cancel" && (value.cancellation?.actorId !== userId || requestFingerprint(value.approval ?? null) !== requestFingerprint(previous.approval ?? null)))
        throw new CrmError("denied", "批准或取消不能改写原线索、收件人、内容及来源");
      const count = await tx.$executeRaw`UPDATE "crm_outreach_intents" SET state=${value.state},revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND "owner_id"=${userId} AND id=${previous.id}
          AND revision=${previous.revision} AND state=${previous.state} AND "content_hash"=${previous.contentHash}`;
      if (count !== 1) throw new CrmError("revision_conflict", "原线索触达意图已变化");
      await version(value);
    },
    async receipt(id) {
      const [row] = await tx.$queryRaw<Array<{ intentId: string; actorId: string; fingerprint: string; result: unknown }>>`SELECT "intent_id" AS "intentId",
        "actor_id" AS "actorId",fingerprint,result FROM "crm_outreach_operations" WHERE "tenant_id"=${tenantId} AND "operation_id"=${id}`;
      if (!row) return;
      const raw = json(row.result);
      if (CrmOutreachReceiptSchema.safeParse(raw).success) throw new CrmError("operation_conflict", "原操作键已用于其他触达主关联，只能核对原请求");
      const result = CrmLeadOutreachReceiptSchema.parse(raw);
      if (result.operationId !== id || result.intentId !== row.intentId) throw new CrmError("state_conflict", "线索触达原收据与操作键不一致");
      return { actorId: CrmMemberIdSchema.parse(row.actorId), fingerprint: row.fingerprint, result };
    },
    async saveReceipt(value) {
      const { result, actorId, fingerprint } = value, intent = await store.intent(result.intentId);
      if (!intent || actorId !== userId || result.leadId !== leadId || result.revision !== intent.revision || !/^[a-f0-9]{64}$(?![\s\S])/.test(fingerprint)
        || result.action !== ({ read: undefined, prepare: "prepared", approve: "approved", cancel: "cancelled" } as const)[request.action])
        throw new CrmError("denied", "线索触达收据不符合当前原意图与动作");
      const count = await tx.$executeRaw`INSERT INTO "crm_outreach_operations" ("tenant_id","operation_id","intent_id","actor_id",fingerprint,result)
        VALUES (${tenantId},${result.operationId},${result.intentId},${actorId},${fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
      if (count !== 1) throw new CrmError("state_conflict", "原线索触达收据未保存");
      await audit.recordCoreBusinessReceipt(tx, { tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach", targetId: result.intentId,
        operationId: result.operationId, revision: result.revision, fingerprint, state: result.action });
    },
    async deliveryState(id) {
      if (access.leadOutreachDeliveryAvailable) {
        const [row] = await tx.$queryRaw<CrmLeadOutreachDeliveryRow[]>(sql`SELECT ${crmLeadOutreachDeliveryColumns} FROM "crm_outreach_deliveries"
          WHERE "tenant_id"=${tenantId} AND "intent_id"=${id} FOR UPDATE`);
        if (!row) return "not_dispatched" as const;
        const value = decodeCrmLeadOutreachDelivery(row), intent = await store.intent(id);
        if (!intent || value.leadId !== leadId || value.ownerId !== userId || value.contentHash !== intent.contentHash
          || row.destinationKey !== intent.snapshot.destinationKey || row.purpose !== intent.snapshot.purpose)
          throw new CrmError("state_conflict", "原线索派发与固定意图或主关联不一致");
        return value.state;
      }
      const rows = await tx.$queryRaw<Array<{ intentId: string }>>`SELECT "intent_id" AS "intentId" FROM "crm_outreach_deliveries"
        WHERE "tenant_id"=${tenantId} AND "intent_id"=${id}`;
      // 旧绑定没有线索派发列，任何同ID的客户派发不能被当作线索发送证明。
      if (rows.length) throw new CrmError("state_conflict", "原线索派发事实尚不可核定，请保留原键等待正式派发接点");
      return "not_dispatched" as const;
    }
  };
  async function version(value: CrmLeadOutreachIntent) {
    const count = await tx.$executeRaw`INSERT INTO "crm_outreach_versions" ("tenant_id","intent_id",revision,"actor_id",at,value)
      VALUES (${tenantId},${value.id},${value.revision},${userId},(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (count !== 1) throw new CrmError("state_conflict", "原线索触达版本未写入");
  }
  return store;
}

export function createCrmLeadOutreachExecution(leads: CrmLeadExecution): CrmLeadOutreachExecution {
  return { run: (request, work) => leads.run({ principal: request.principal, action: "read", purpose: request.purpose,
    outreach: { action: request.action } }, (unit, access) => {
    if (!unit.outreach || !access.leadOutreachAvailable) throw new CrmError("denied", "当前线索事务尚未提供触达意图");
    return work(unit.outreach(request), access);
  }) };
}

/** 原父行锁由调用方持有；按实际绑定读取原线索派发终态，未处理意图或未决围栏阻止丢失主关联。 */
export async function requireCrmLeadOutreachSettled(tx: PlatformCoreTransaction, tenantId: string, leadId: string,
  deliveryAvailable = false, feedbackAvailable = false, templatesAvailable = false, runsAvailable = false) {
  const [row] = deliveryAvailable ? await tx.$queryRaw<Array<{ pending: boolean | number | bigint }>>`SELECT EXISTS(SELECT 1 FROM "crm_outreach_intents" i
    LEFT JOIN "crm_outreach_deliveries" d ON d."tenant_id"=i."tenant_id" AND d."intent_id"=i.id
    WHERE i."tenant_id"=${tenantId} AND i."lead_id"=${leadId} AND (
      d."intent_id" IS NULL AND i.state IN ('pending_approval','approved')
      OR d."intent_id" IS NOT NULL AND (
        NOT (d."lead_id" IS NOT DISTINCT FROM i."lead_id") OR d."customer_id" IS NOT NULL OR d."contact_id" IS NOT NULL
        OR d."owner_id"<>i."owner_id" OR d."content_hash"<>i."content_hash"
        OR d.state NOT IN ('accepted','not_accepted')
        OR d.state='accepted' AND i.state<>'approved'
        OR d.state='not_accepted' AND i.state NOT IN ('approved','cancelled')
      )
    )) AS pending`
    : await tx.$queryRaw<Array<{ pending: boolean | number | bigint }>>`SELECT EXISTS(SELECT 1 FROM "crm_outreach_intents" i
    LEFT JOIN "crm_outreach_deliveries" d ON d."tenant_id"=i."tenant_id" AND d."intent_id"=i.id
    WHERE i."tenant_id"=${tenantId} AND i."lead_id"=${leadId} AND (i.state IN ('pending_approval','approved') OR d."intent_id" IS NOT NULL)) AS pending`;
  if (!row || ![true, false, 0, 1, 0n, 1n].includes(row.pending)) throw new CrmError("state_conflict", "线索触达依赖观察不完整");
  if (Boolean(row.pending)) throw new CrmError("state_conflict", "线索仍有待审核、待派发或待核对的触达，请先处理原意图与结果");
  if (templatesAvailable) {
    const values = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_outreach_templates"
      WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND state='published' LIMIT 1`;
    if (values.length) throw new CrmError("state_conflict", "线索仍有已发布触达授权，须先撤回原模板再变更归属或销售状态");
  }
  if (runsAvailable) {
    const runs = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_outreach_runs"
      WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND state IN ('running','waiting_approval','paused','requires_review') LIMIT 1`;
    if (runs.length) throw new CrmError("state_conflict", "线索仍有未结束有限序列，须先停止并核定原派发结果再变更归属或销售状态");
  }
  if (feedbackAvailable) {
    const pending = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_outreach_feedback_pending"
      WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND state='pending' AND kind IN ('reply','unsubscribe','permanent_failure') LIMIT 1`;
    if (pending.length) throw new CrmError("state_conflict", "线索仍有待核回复或拒绝报告，须先由原受信来源核定，不能转移处理归属");
  }
}
