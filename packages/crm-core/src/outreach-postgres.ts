import { crmPlatformData } from "./platform-data-port";
/** CRM触达账与原收据/版本/审计同事务。只读取原关系，不投递邮件、不修改联系同意。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmMemberIdSchema } from "./contracts";
import { PostgresCrmContactRepository } from "./contact-postgres";
import { PostgresCrmRepository } from "./postgres";
import { CrmContactPointSchema } from "./contact-point-contracts";
import { normalizeCrmContactPoint, sameContactPointRelation } from "./contact-point-service";
import { crmContactDestinationKey, readCrmContactDestinationHold } from "./contact-destination-postgres";
import { CrmOutreachIntentSchema, CrmOutreachReceiptSchema, type CrmOutreachIntent, type CrmOutreachQuery } from "./outreach-contracts";
import { CrmLeadOutreachReceiptSchema } from "./lead-outreach-contracts";
import type { CrmOutreachAccess, CrmOutreachRequest, CrmOutreachExecution, CrmOutreachStore, CrmOutreachPoint, CrmStoredOutreachReceipt } from "./outreach-service";
import { readCrmOutreachTemplate } from "./outreach-template-observation";
import { matchesCrmOutreachTemplate } from "./outreach-template-service";
import { CrmOutreachTemplateUseSchema } from "./outreach-template-contracts";
import { hasCrmOutreachFeedbackStop, hasCrmOutreachPendingFeedback } from "./outreach-feedback-observation";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
const flag = (value: unknown) => {
  if (![true, false, 0, 1, 0n, 1n].includes(value as boolean | number | bigint)) throw new CrmError("state_conflict", "触达索引观察不完整");
  return value === true || value === 1 || value === 1n;
};
export type CrmOutreachIntentRow = { id: string; customerId: string; contactId: string | null; pointId: string; ownerId: string; sourceKey: string;
  contentHash: string; state: string; revision: bigint | number; createdAt: Date; expiresAt: Date; value: unknown };
export const crmOutreachIntentColumns = sql`id,"customer_id" AS "customerId","contact_id" AS "contactId","point_id" AS "pointId","owner_id" AS "ownerId","source_key" AS "sourceKey",
  "content_hash" AS "contentHash",state,revision,"created_at" AS "createdAt","expires_at" AS "expiresAt",value`;

export function decodeCrmOutreachIntent(row: CrmOutreachIntentRow, ownerId: string, scope: { customerId: string; contactId?: string }, authorizationsAvailable: boolean) {
    const value = CrmOutreachIntentSchema.parse(json(row.value)), snapshot = value.snapshot;
    if (value.id !== row.id || value.ownerId !== ownerId || value.ownerId !== row.ownerId || value.sourceKey !== row.sourceKey
      || !sameContactPointRelation(snapshot, scope) || snapshot.customerId !== row.customerId || snapshot.contactId !== (row.contactId ?? undefined)
      || snapshot.pointId !== row.pointId || value.contentHash !== row.contentHash || value.contentHash !== requestFingerprint(snapshot)
      || value.state !== row.state || value.revision !== Number(row.revision) || value.createdAt !== row.createdAt.toISOString() || snapshot.expiresAt !== row.expiresAt.toISOString()
      || value.state === "pending_approval" && Boolean(value.approval || value.cancellation)
      || value.state === "approved" && (!value.approval || value.cancellation || value.approval.at !== value.updatedAt)
      || value.approval && (value.approval.contentHash !== value.contentHash || value.approval.actorId !== value.ownerId)
      || snapshot.template.kind === "manual" && Boolean(value.approval?.basis)
      || snapshot.template.kind === "published" && (!authorizationsAvailable
        || snapshot.template.mode === "bounded_automatic" && (value.state === "pending_approval" || !value.approval?.basis
          || value.approval.basis.authorizationId !== snapshot.template.authorizationId
          || value.approval.basis.publishedRevision !== snapshot.template.publishedRevision || value.approval.basis.definitionHash !== snapshot.template.definitionHash)
        || snapshot.template.mode === "per_message_review" && Boolean(value.approval?.basis))
      || value.state === "cancelled" && (!value.cancellation || value.cancellation.at !== value.updatedAt || value.cancellation.actorId !== value.ownerId)
      || Date.parse(value.createdAt) > Date.parse(value.updatedAt) || Date.parse(value.snapshot.expiresAt) <= Date.parse(value.createdAt))
      throw new CrmError("state_conflict", "原触达意图与固定内容索引不一致");
    return value;
  }

export class PostgresCrmOutreachStore<Tx extends CoreHostSqlTransaction> implements CrmOutreachStore {
  private readonly contacts: PostgresCrmContactRepository<Tx>;
  constructor(private readonly tx: Tx, private readonly request: CrmOutreachRequest, private readonly access: CrmOutreachAccess,
    private readonly audit: (value: CrmStoredOutreachReceipt) => Promise<void>) {
    this.contacts = new PostgresCrmContactRepository(tx, access.tenantId, async () => { throw Error("Outreach cannot change contacts"); });
  }
  async context() {
    const { customerId, contactId } = this.request.scope;
    // 取消后合并仍保留原意图。旧ID只定位最终客户，当前本人/关系读权仍在最终对象重核。
    const currentId = this.request.purpose === "original_receipt" ? await this.contacts.resolveCustomerId(customerId) : customerId;
    const customer = currentId ? await this.contacts.customer(currentId, this.access.userId) : undefined;
    if (!customer || customer.id !== currentId || customer.tenantId !== this.access.tenantId || customer.ownerId !== this.access.userId)
      throw new CrmError("not_found", "客户不存在或不在当前本人触达范围");
    const contact = contactId && customer.kind === "organization" ? (await this.contacts.contact(customer.id, contactId))?.relation : undefined;
    if (contactId && !contact) throw new CrmError("not_found", "原企业联系人关系不可读");
    return { customer, contact };
  }
  private relationKey() { return this.request.scope.contactId ? `contact:${this.request.scope.contactId}` : "customer"; }
  private async readPoints(id?: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; contactId: string | null; normalized: string; destinationKey: string; active: unknown; revision: number | bigint; value: unknown }>>(sql`
      SELECT id,"contact_id" AS "contactId",normalized,"destination_key" AS "destinationKey",active,revision,value FROM "crm_contact_points"
      WHERE "tenant_id"=${this.access.tenantId} AND "customer_id"=${this.request.scope.customerId} AND "relation_key"=${this.relationKey()}
        AND kind='email' ${id ? sql`AND id=${id}` : sql`AND active=TRUE`} ORDER BY id LIMIT ${id ? 1 : 101}`);
    if (rows.length > 100) throw new CrmError("state_conflict", "邮箱联系点超过本次可核定范围，请先整理原关系");
    return rows.map(row => {
      const point = CrmContactPointSchema.parse(json(row.value));
      if (!sameContactPointRelation(point, this.request.scope) || point.id !== row.id || point.kind !== "email" || point.contactId !== (row.contactId ?? undefined)
        || point.revision !== Number(row.revision) || Boolean(point.retiredAt) === flag(row.active)
        || normalizeCrmContactPoint(point.kind, point.value) !== row.normalized || crmContactDestinationKey(point.kind, row.normalized) !== row.destinationKey)
        throw new CrmError("state_conflict", "联系点索引与原触达关系不一致");
      return { point, normalized: row.normalized, destinationKey: row.destinationKey };
    });
  }
  points() { return this.readPoints(); }
  async point(id: string) { return (await this.readPoints(id))[0]; }
  async decision(target: CrmOutreachPoint, purpose: CrmOutreachIntent["snapshot"]["purpose"]) {
    const preference = target.point.preferences.find(value => value.channel === "email" && value.purpose === purpose);
    const blocked = await readCrmContactDestinationHold(this.tx, { tenantId: this.access.tenantId, ...this.request.scope,
      kind: "email", normalized: target.normalized, channel: "email", purpose, includeLeads: true });
    return blocked || preference?.decision === "denied" ? "denied" as const
      : preference?.decision === "allowed" && preference.scope === "relationship" ? "allowed" as const : "unknown" as const;
  }
  private decode(row: CrmOutreachIntentRow) { return decodeCrmOutreachIntent(row, this.access.userId, this.request.scope, Boolean(this.access.authorizationsAvailable)); }
  async list(query: CrmOutreachQuery) {
    const rows = await this.tx.$queryRaw<CrmOutreachIntentRow[]>(sql`SELECT ${crmOutreachIntentColumns} FROM "crm_outreach_intents"
      WHERE "tenant_id"=${this.access.tenantId} AND "customer_id"=${this.request.scope.customerId} AND "owner_id"=${this.access.userId}
        AND "contact_id" IS NOT DISTINCT FROM ${this.request.scope.contactId ?? null} ${query.state ? sql`AND state=${query.state}` : empty}
        ${query.before ? sql`AND ("created_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "created_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => this.decode(row));
  }
  async intent(id: string) {
    const rows = await this.tx.$queryRaw<CrmOutreachIntentRow[]>(sql`SELECT ${crmOutreachIntentColumns} FROM "crm_outreach_intents"
      WHERE "tenant_id"=${this.access.tenantId} AND id=${id} AND "customer_id"=${this.request.scope.customerId}
        AND "owner_id"=${this.access.userId} AND "contact_id" IS NOT DISTINCT FROM ${this.request.scope.contactId ?? null} FOR UPDATE`);
    return rows[0] && this.decode(rows[0]);
  }
  async insert(value: CrmOutreachIntent) {
    const template = value.snapshot.template, automatic = template.kind === "published" && template.mode === "bounded_automatic";
    if (this.request.action !== "prepare" || value.ownerId !== this.access.userId || !sameContactPointRelation(value.snapshot, this.request.scope)
      || value.state !== (automatic ? "approved" : "pending_approval") || value.revision !== 1 || !automatic && value.approval
      || value.cancellation || value.contentHash !== requestFingerprint(value.snapshot)
      || template.kind === "manual" && this.request.templateAuthorization)
      throw new CrmError("denied", "触达创建不符合当前固定关系与动作");
    if (template.kind === "published") {
      const reference = this.request.templateAuthorization;
      const authorization = this.access.authorizationsAvailable && await readCrmOutreachTemplate(this.tx, this.access.tenantId, this.access.userId, this.request.scope, template.authorizationId);
      if (!reference || reference.authorizationId !== template.authorizationId || reference.publishedRevision !== template.publishedRevision
        || reference.definitionHash !== template.definitionHash || !authorization || authorization.state !== "published"
        || !matchesCrmOutreachTemplate(value, authorization) || automatic && !this.access.automaticApprovalAllowed)
        throw new CrmError("denied", "模板意图必须来自当前原有界授权，不能从普通准备入口绕过审核");
    }
    const changed = await this.tx.$executeRaw`INSERT INTO "crm_outreach_intents"
      ("tenant_id",id,"customer_id","contact_id","point_id","owner_id","source_key","content_hash",state,revision,"created_at","expires_at",value)
      VALUES (${this.access.tenantId},${value.id},${value.snapshot.customerId},${value.snapshot.contactId ?? null},${value.snapshot.pointId},${value.ownerId},${value.sourceKey},
        ${value.contentHash},${value.state},${value.revision},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(value.snapshot.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("state_conflict", "触达原意图未写入");
    await this.version(value);
  }
  async update(previous: CrmOutreachIntent, value: CrmOutreachIntent) {
    const expected = this.request.action === "approve" ? "approved" : "cancelled";
    if (!["approve", "cancel"].includes(this.request.action) || previous.state === "cancelled" || this.request.action === "approve" && previous.state !== "pending_approval"
      || value.id !== previous.id || value.ownerId !== this.access.userId || value.state !== expected || value.revision !== previous.revision + 1
      || requestFingerprint([value.snapshot, value.contentHash, value.sourceKey, value.createdAt]) !== requestFingerprint([previous.snapshot, previous.contentHash, previous.sourceKey, previous.createdAt])
      || this.request.action === "approve" && (value.approval?.actorId !== this.access.userId || value.approval.contentHash !== value.contentHash || value.cancellation)
      || this.request.action === "cancel" && (value.cancellation?.actorId !== this.access.userId || requestFingerprint(value.approval ?? null) !== requestFingerprint(previous.approval ?? null)))
      throw new CrmError("denied", "批准或取消不能改变原收件人、正文、来源和有效期");
    const changed = await this.tx.$executeRaw`UPDATE "crm_outreach_intents" SET state=${value.state},revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.access.tenantId} AND id=${previous.id} AND "customer_id"=${this.request.scope.customerId} AND "owner_id"=${this.access.userId}
        AND "contact_id" IS NOT DISTINCT FROM ${this.request.scope.contactId ?? null} AND revision=${previous.revision} AND state=${previous.state} AND "content_hash"=${previous.contentHash}`;
    if (changed !== 1) throw new CrmError("revision_conflict", "原触达意图已变化");
    await this.version(value);
  }
  private async version(value: CrmOutreachIntent) {
    const inserted = await this.tx.$executeRaw`INSERT INTO "crm_outreach_versions" ("tenant_id","intent_id",revision,"actor_id",at,value)
      VALUES (${this.access.tenantId},${value.id},${value.revision},${this.access.userId},(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (inserted !== 1) throw new CrmError("state_conflict", "原触达版本未写入");
  }
  async receipt(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ intentId: string; actorId: string; fingerprint: string; result: unknown }>>`SELECT "intent_id" AS "intentId",
      "actor_id" AS "actorId",fingerprint,result FROM "crm_outreach_operations" WHERE "tenant_id"=${this.access.tenantId} AND "operation_id"=${id}`;
    if (!row) return;
    const raw = json(row.result);
    if (CrmLeadOutreachReceiptSchema.safeParse(raw).success) throw new CrmError("operation_conflict", "原操作键已用于其他触达主关联，只能核对原请求");
    const result = CrmOutreachReceiptSchema.parse(raw);
    if (result.operationId !== id || result.intentId !== row.intentId) throw new CrmError("state_conflict", "原触达收据与原键不一致");
    return { actorId: CrmMemberIdSchema.parse(row.actorId), fingerprint: row.fingerprint, result };
  }
  async saveReceipt(value: CrmStoredOutreachReceipt) {
    const inserted = await this.tx.$executeRaw`INSERT INTO "crm_outreach_operations" ("tenant_id","operation_id","intent_id","actor_id",fingerprint,result)
      VALUES (${this.access.tenantId},${value.result.operationId},${value.result.intentId},${value.actorId},${value.fingerprint},CAST(${JSON.stringify(value.result)} AS JSONB))`;
    if (inserted !== 1) throw new CrmError("state_conflict", "触达原操作未写入");
    await this.audit(value);
  }
  async deliveryState(id: string) {
    if (!this.access.deliveryRecordsAvailable) return "not_dispatched" as const;
    const [row] = await this.tx.$queryRaw<Array<{ state: string }>>`SELECT state FROM "crm_outreach_deliveries"
      WHERE "tenant_id"=${this.access.tenantId} AND "intent_id"=${id}`;
    if (!row) return "not_dispatched" as const;
    if (!["dispatch_fenced", "accepted", "not_accepted", "unknown"].includes(row.state)) throw new CrmError("state_conflict", "原派发状态无法核定");
    return row.state as "dispatch_fenced" | "accepted" | "not_accepted" | "unknown";
  }
  feedbackStop(intent: CrmOutreachIntent) {
    return this.access.feedbackRecordsAvailable ? hasCrmOutreachFeedbackStop(this.tx, this.access.tenantId,
      intent.snapshot, intent.snapshot.purpose, intent.createdAt) : Promise.resolve(false);
  }
  feedbackPending(intent: CrmOutreachIntent) {
    return this.access.pendingFeedbackRecordsAvailable ? hasCrmOutreachPendingFeedback(this.tx, this.access.tenantId,
      intent.snapshot, intent.snapshot.destinationKey) : Promise.resolve(false);
  }
  async assertUndispatched(id: string) {
    const state = await this.deliveryState(id);
    if (state !== "not_dispatched" && state !== "not_accepted") throw new CrmError("state_conflict", "原意图已跨派发围栏，取消不能证明邮件撤回");
  }
  async authorizationEligibility(intent: CrmOutreachIntent, now: Date) {
    const reference = intent.snapshot.template;
    if (reference.kind !== "published") return "eligible" as const;
    if (!this.access.authorizationsAvailable) return "authorization_unavailable" as const;
    const authorization = await readCrmOutreachTemplate(this.tx, this.access.tenantId, this.access.userId, this.request.scope, reference.authorizationId);
    if (!authorization || !authorization.publication || !matchesCrmOutreachTemplate(intent, authorization)) return "authorization_changed" as const;
    if (authorization.state === "revoked") return "authorization_revoked" as const;
    if (this.access.feedbackRecordsAvailable && await hasCrmOutreachFeedbackStop(this.tx, this.access.tenantId,
      authorization.definition, authorization.definition.purpose, authorization.createdAt)) return "feedback_received" as const;
    if (authorization.state !== "published" || Date.parse(authorization.definition.expiresAt) <= now.getTime()
      || reference.mode === "bounded_automatic" && !this.access.automaticApprovalAllowed) return "authorization_changed" as const;
    const [row] = await this.tx.$queryRaw<Array<{ sourceKey: string; operationId: string; publishedRevision: number | bigint; definitionHash: string; at: Date; value: unknown }>>`
      SELECT "source_key" AS "sourceKey","operation_id" AS "operationId","published_revision" AS "publishedRevision","definition_hash" AS "definitionHash",at,value
      FROM "crm_outreach_template_uses" WHERE "tenant_id"=${this.access.tenantId} AND "authorization_id"=${authorization.id} AND "intent_id"=${intent.id}`;
    if (!row) return "authorization_changed" as const;
    const use = CrmOutreachTemplateUseSchema.parse(json(row.value));
    if (use.authorizationId !== authorization.id || use.intentId !== intent.id || use.sourceKey !== row.sourceKey || use.sourceKey !== intent.sourceKey
      || use.operationId !== row.operationId || use.publishedRevision !== Number(row.publishedRevision) || use.publishedRevision !== reference.publishedRevision
      || use.definitionHash !== row.definitionHash || use.definitionHash !== reference.definitionHash || use.at !== row.at.toISOString() || use.at !== intent.createdAt)
      throw new CrmError("state_conflict", "原模板意图缺少一致的授权占用依据");
    return "eligible" as const;
  }
}
export function createPostgresCrmOutreachExecution<Tx extends CoreHostSqlTransaction>(input: {
  database: CoreHostSqlClient<Tx>; authorize(tx: Tx, request: CrmOutreachRequest): Promise<CrmOutreachAccess>;
  audit(tx: Tx, tenantId: string, value: CrmStoredOutreachReceipt): Promise<void>;
}): CrmOutreachExecution {
  return { run: (request, work) => input.database.$transaction(async tx => {
    const access = await input.authorize(tx, request);
    if (request.action !== "read") await new PostgresCrmRepository(tx, access.tenantId, async () => { throw Error("Outreach cannot change CRM settings"); }).lockSettings();
    const result = await work(new PostgresCrmOutreachStore(tx, request, access, value => input.audit(tx, access.tenantId, value)), access);
    await access.revalidate(); return result;
  }, { isolationLevel: "ReadCommitted" }) };
}
/** 不释放联系资料的依赖观察；原客户锁由调用者持有，未取消意图不能随合并/归档丢失。 */
export async function hasCrmPendingOutreach(tx: CoreHostSqlTransaction, tenantId: string, customerId: string, deliveryRecordsAvailable = false, runsAvailable = false, rulesAvailable = false, pendingFeedbackAvailable = false) {
  const rows = await crmPlatformData(tx).readPlatformFact5<Array<{ pending: unknown }>>([deliveryRecordsAvailable, tenantId, customerId, deliveryRecordsAvailable, runsAvailable, tenantId, customerId, rulesAvailable, tenantId, customerId, pendingFeedbackAvailable, tenantId, customerId]);
  if (rows.length !== 1) throw new CrmError("state_conflict", "触达依赖观察不完整");
  return flag(rows[0].pending);
}
