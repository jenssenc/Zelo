/** 有界授权、意图、不可释放的总额度、原收据和审计共用短事务；不运输消息。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmOutreachStore } from "./outreach-postgres";
import { matchesCrmOutreachTemplate } from "./outreach-template-service";
import type { CrmOutreachTemplateStore, CrmOutreachTemplateRequest, CrmOutreachTemplateAccess,
  CrmOutreachTemplateExecution, CrmStoredOutreachTemplateReceipt } from "./outreach-template-service";
import { CrmOutreachTemplateReceiptSchema, CrmOutreachTemplateUseSchema, type CrmOutreachTemplate,
  type CrmOutreachTemplateQuery, type CrmOutreachTemplateUse } from "./outreach-template-contracts";
import { readCrmOutreachTemplate, decodeCrmOutreachTemplate, crmOutreachTemplateColumns, type CrmOutreachTemplateRow } from "./outreach-template-observation";
import type { CrmOutreachIntent } from "./outreach-contracts";
import { hasCrmOutreachFeedbackStop, hasCrmOutreachPendingFeedback } from "./outreach-feedback-observation";
import { PostgresCrmOutreachTemplateFacts } from "./outreach-template-ledger";

export class PostgresCrmOutreachTemplateStore<Tx extends CoreHostSqlTransaction> implements CrmOutreachTemplateStore {
  constructor(private readonly tx: Tx, private readonly request: CrmOutreachTemplateRequest, private readonly access: CrmOutreachTemplateAccess,
    private readonly audit: (value: CrmStoredOutreachTemplateReceipt) => Promise<void>) {}
  private get facts() { return new PostgresCrmOutreachTemplateFacts(this.tx, this.access.tenantId, this.access.userId); }
  get outreach() {
    return new PostgresCrmOutreachStore(this.tx, { principal: this.request.principal, scope: this.request.scope, action: "read", purpose: this.request.purpose },
      this.access, async () => { throw new CrmError("denied", "模板不能更新原联系同意或手工触达"); });
  }
  async list(query: CrmOutreachTemplateQuery) {
    const rows = await this.tx.$queryRaw<CrmOutreachTemplateRow[]>(sql`SELECT ${crmOutreachTemplateColumns} FROM "crm_outreach_templates"
      WHERE "tenant_id"=${this.access.tenantId} AND "customer_id"=${this.request.scope.customerId} AND "owner_id"=${this.access.userId}
        AND "contact_id" IS NOT DISTINCT FROM ${this.request.scope.contactId ?? null}
        ${query.before ? sql`AND ("created_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "created_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => decodeCrmOutreachTemplate(row, this.access.userId, this.request.scope));
  }
  authorization(id: string) { return readCrmOutreachTemplate(this.tx, this.access.tenantId, this.access.userId, this.request.scope, id); }
  feedbackStop(authorization: CrmOutreachTemplate) {
    return this.access.feedbackRecordsAvailable ? hasCrmOutreachFeedbackStop(this.tx, this.access.tenantId,
      authorization.definition, authorization.definition.purpose, authorization.createdAt) : Promise.resolve(false);
  }
  feedbackPending(authorization: CrmOutreachTemplate) {
    return this.access.pendingFeedbackRecordsAvailable ? hasCrmOutreachPendingFeedback(this.tx, this.access.tenantId,
      authorization.definition, authorization.definition.destinationKey) : Promise.resolve(false);
  }
  async insert(value: CrmOutreachTemplate) {
    if (this.request.action !== "create" || value.ownerId !== this.access.userId || value.state !== "draft" || value.revision !== 1
      || value.publication || value.revocation || value.definitionHash !== requestFingerprint(value.definition)
      || value.definition.customerId !== this.request.scope.customerId || value.definition.contactId !== this.request.scope.contactId)
      throw new CrmError("denied", "模板草稿只能固定当前获权关系");
    const written = await this.tx.$executeRaw`INSERT INTO "crm_outreach_templates"
      ("tenant_id",id,"customer_id","contact_id","point_id","owner_id",state,revision,"definition_hash","created_at","expires_at",value)
      VALUES (${this.access.tenantId},${value.id},${value.definition.customerId},${value.definition.contactId ?? null},${value.definition.pointId},${value.ownerId},
        ${value.state},${value.revision},${value.definitionHash},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(value.definition.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (written !== 1) throw new CrmError("state_conflict", "模板原授权未写入"); await this.version(value);
  }
  async update(previous: CrmOutreachTemplate, value: CrmOutreachTemplate) {
    const publish = this.request.action === "publish", revoke = this.request.action === "revoke";
    if (!publish && !revoke || previous.ownerId !== this.access.userId || value.ownerId !== previous.ownerId || value.id !== previous.id
      || value.revision !== previous.revision + 1 || previous.state === "revoked" || publish && previous.state !== "draft"
      || value.state !== (publish ? "published" : "revoked")
      || requestFingerprint([value.definition, value.definitionHash, value.createdAt]) !== requestFingerprint([previous.definition, previous.definitionHash, previous.createdAt])
      || publish && (value.publication?.actorId !== this.access.userId || value.publication.revision !== value.revision || value.revocation
        || value.definition.mode === "bounded_automatic" && !this.access.automaticApprovalAllowed)
      || revoke && (value.revocation?.actorId !== this.access.userId || requestFingerprint(value.publication ?? null) !== requestFingerprint(previous.publication ?? null)))
      throw new CrmError("denied", "原模板发布或撤回不能修改内容、范围、版本和额度");
    const changed = await this.tx.$executeRaw`UPDATE "crm_outreach_templates" SET state=${value.state},revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.access.tenantId} AND id=${previous.id} AND "owner_id"=${this.access.userId} AND "customer_id"=${this.request.scope.customerId}
        AND "contact_id" IS NOT DISTINCT FROM ${this.request.scope.contactId ?? null} AND revision=${previous.revision} AND state=${previous.state} AND "definition_hash"=${previous.definitionHash}`;
    if (changed !== 1) throw new CrmError("revision_conflict", "原模板授权已变化"); await this.version(value);
  }
  private async version(value: CrmOutreachTemplate) {
    await this.facts.version(value);
  }
  async consumedIntents(id: string) {
    return this.facts.consumedIntents(id);
  }
  async insertIntent(value: CrmOutreachIntent, authorization: CrmOutreachTemplate) {
    const current = await this.authorization(authorization.id);
    if (this.request.action !== "use" || !current || current.state !== "published" || requestFingerprint(current) !== requestFingerprint(authorization)
      || !matchesCrmOutreachTemplate(value, current) || current.definition.mode === "bounded_automatic" && !this.access.automaticApprovalAllowed)
      throw new CrmError("denied", "意图必须匹配当前原模板授权与批准资格");
    const store = new PostgresCrmOutreachStore(this.tx, { principal: this.request.principal, scope: this.request.scope, action: "prepare", purpose: "business",
      templateAuthorization: { authorizationId: current.id, publishedRevision: current.publication!.revision, definitionHash: current.definitionHash } }, this.access,
      async () => { throw new CrmError("denied", "模板意图使用自己的原操作收据"); });
    await store.insert(value);
  }
  async use(input: CrmOutreachTemplateUse, authorization: CrmOutreachTemplate) {
    const value = CrmOutreachTemplateUseSchema.parse(input), intent = await this.outreach.intent(value.intentId), current = await this.authorization(authorization.id);
    if (this.request.action !== "use" || !current || current.state !== "published" || requestFingerprint(current) !== requestFingerprint(authorization)
      || !intent)
      throw new CrmError("state_conflict", "模板意图不能绕过固定总额度或原唯一来源");
    await this.facts.use(value, current, intent);
  }
  async receipt(id: string) {
    const row = await this.facts.receipt(id);
    if (!row) return;
    if ("leadId" in row.result) throw new CrmError("operation_conflict", "原模板操作键已用于线索主关联，只能核对原请求");
    return { ...row, result: CrmOutreachTemplateReceiptSchema.parse(row.result) };
  }
  async saveReceipt(value: CrmStoredOutreachTemplateReceipt) {
    if (value.actorId !== this.access.userId || value.result.customerId !== this.request.scope.customerId || value.result.contactId !== this.request.scope.contactId)
      throw new CrmError("denied", "模板收据只能记录原本人关系");
    await this.facts.saveReceipt(value);
    await this.audit(value);
  }
}
export function createPostgresCrmOutreachTemplates<Tx extends CoreHostSqlTransaction>(input: {
  database: CoreHostSqlClient<Tx>; authorize(tx: Tx, request: CrmOutreachTemplateRequest): Promise<CrmOutreachTemplateAccess>;
  audit(tx: Tx, tenantId: string, value: CrmStoredOutreachTemplateReceipt): Promise<void>;
}): CrmOutreachTemplateExecution {
  return { run: (request, work) => input.database.$transaction(async tx => {
    const access = await input.authorize(tx, request);
    if (request.action !== "read") await new PostgresCrmRepository(tx, access.tenantId, async () => { throw Error("Templates cannot change CRM settings"); }).lockSettings();
    const result = await work(new PostgresCrmOutreachTemplateStore(tx, request, access, value => input.audit(tx, access.tenantId, value)), access);
    await access.revalidate(); return result;
  }, { isolationLevel: "ReadCommitted" }) };
}
