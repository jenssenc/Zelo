/** 线索模板使用原模板/版本/用途/收据账，在同一身份、配置和线索行锁内准备；不调用运输。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { lockCrmLeadParent } from "./lead-postgres";
import { createPostgresCrmLeadContactPointUnit } from "./lead-contact-point-postgres";
import { createPostgresCrmLeadOutreachStore } from "./lead-outreach-postgres";
import { matchesCrmOutreachTemplate } from "./outreach-template-service";
import { PostgresCrmOutreachTemplateFacts } from "./outreach-template-ledger";
import { readCrmLeadOutreachTemplate, decodeCrmLeadOutreachTemplate, crmLeadOutreachTemplateColumns,
  type CrmLeadOutreachTemplateRow } from "./outreach-template-observation";
import { hasCrmOutreachFeedbackStop, hasCrmOutreachPendingFeedback } from "./outreach-feedback-observation";
import { CrmLeadOutreachTemplateReceiptSchema, type CrmLeadOutreachTemplate, type CrmLeadOutreachTemplateQuery } from "./lead-outreach-template-contracts";
import type { CrmOutreachTemplateUse } from "./outreach-template-contracts";
import type { CrmLeadOutreachIntent } from "./lead-outreach-contracts";
import type { CrmLeadOutreachTemplateStore, CrmLeadOutreachTemplateRequest, CrmLeadOutreachTemplateAccess,
  CrmLeadOutreachTemplateExecution, CrmStoredLeadOutreachTemplateReceipt } from "./lead-outreach-template-service";

export class PostgresCrmLeadOutreachTemplateStore<Tx extends PlatformCoreTransaction> implements CrmLeadOutreachTemplateStore {
  constructor(private readonly tx: Tx, private readonly request: CrmLeadOutreachTemplateRequest,
    private readonly access: CrmLeadOutreachTemplateAccess, private readonly audit: PlatformCoreBusinessAudit<Tx>) {}
  private get facts() { return new PostgresCrmOutreachTemplateFacts(this.tx, this.access.tenantId, this.access.userId); }
  private parent = () => lockCrmLeadParent(this.tx, this.access.tenantId, this.access.userId, this.request.leadId, false);
  get outreach() {
    return createPostgresCrmLeadOutreachStore(this.tx, this.access, { principal: this.request.principal, leadId: this.request.leadId,
      action: "read", purpose: this.request.purpose }, this.parent,
      createPostgresCrmLeadContactPointUnit(this.tx, this.access, this.request.leadId, this.parent, this.audit), this.audit);
  }
  async list(query: CrmLeadOutreachTemplateQuery) {
    const rows = await this.tx.$queryRaw<CrmLeadOutreachTemplateRow[]>(sql`SELECT ${crmLeadOutreachTemplateColumns} FROM "crm_outreach_templates"
      WHERE "tenant_id"=${this.access.tenantId} AND "lead_id"=${this.request.leadId} AND "owner_id"=${this.access.userId}
        ${query.before ? sql`AND ("created_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "created_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => decodeCrmLeadOutreachTemplate(row, this.access.userId, this.request.leadId));
  }
  authorization(id: string) { return readCrmLeadOutreachTemplate(this.tx, this.access.tenantId, this.access.userId, this.request.leadId, id); }
  feedbackStop(value: CrmLeadOutreachTemplate) {
    return this.access.leadOutreachFeedbackAvailable ? hasCrmOutreachFeedbackStop(this.tx, this.access.tenantId,
      value.definition, value.definition.purpose, value.createdAt) : Promise.resolve(false);
  }
  feedbackPending(value: CrmLeadOutreachTemplate) {
    return this.access.leadOutreachFeedbackAvailable ? hasCrmOutreachPendingFeedback(this.tx, this.access.tenantId,
      value.definition, value.definition.destinationKey) : Promise.resolve(false);
  }
  async insert(value: CrmLeadOutreachTemplate) {
    if (this.request.action !== "create" || value.ownerId !== this.access.userId || value.state !== "draft" || value.revision !== 1
      || value.publication || value.revocation || value.definitionHash !== requestFingerprint(value.definition)
      || value.definition.leadId !== this.request.leadId) throw new CrmError("denied", "模板草稿只能固定当前本人线索");
    if (await this.tx.$executeRaw`INSERT INTO "crm_outreach_templates"
      ("tenant_id",id,"customer_id","contact_id","point_id","lead_id","lead_point_id","owner_id",state,revision,"definition_hash","created_at","expires_at",value)
      VALUES (${this.access.tenantId},${value.id},NULL,NULL,NULL,${value.definition.leadId},${value.definition.pointId},${value.ownerId},
        ${value.state},${value.revision},${value.definitionHash},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(value.definition.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原线索模板未写入");
    await this.facts.version(value);
  }
  async update(previous: CrmLeadOutreachTemplate, value: CrmLeadOutreachTemplate) {
    const publish = this.request.action === "publish", revoke = this.request.action === "revoke";
    if (!publish && !revoke || previous.ownerId !== this.access.userId || value.ownerId !== previous.ownerId || value.id !== previous.id
      || previous.definition.leadId !== this.request.leadId || value.revision !== previous.revision + 1 || previous.state === "revoked"
      || publish && previous.state !== "draft" || value.state !== (publish ? "published" : "revoked")
      || requestFingerprint([value.definition, value.definitionHash, value.createdAt]) !== requestFingerprint([previous.definition, previous.definitionHash, previous.createdAt])
      || publish && (value.publication?.actorId !== this.access.userId || value.publication.revision !== value.revision || value.revocation
        || value.definition.mode === "bounded_automatic" && !this.access.automaticApprovalAllowed)
      || revoke && (value.revocation?.actorId !== this.access.userId || requestFingerprint(value.publication ?? null) !== requestFingerprint(previous.publication ?? null)))
      throw new CrmError("denied", "发布或撤回不能修改原线索模板、内容、有效期及额度");
    if (await this.tx.$executeRaw`UPDATE "crm_outreach_templates" SET state=${value.state},revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.access.tenantId} AND id=${previous.id} AND "owner_id"=${this.access.userId} AND "lead_id"=${this.request.leadId}
        AND revision=${previous.revision} AND state=${previous.state} AND "definition_hash"=${previous.definitionHash}` !== 1)
      throw new CrmError("revision_conflict", "原线索模板已变化");
    await this.facts.version(value);
  }
  consumedIntents(id: string) { return this.facts.consumedIntents(id); }
  async insertIntent(value: CrmLeadOutreachIntent, authorization: CrmLeadOutreachTemplate) {
    const current = await this.authorization(authorization.id);
    if (this.request.action !== "use" || !current || current.state !== "published" || requestFingerprint(current) !== requestFingerprint(authorization)
      || !matchesCrmOutreachTemplate(value, current) || current.definition.mode === "bounded_automatic" && !this.access.automaticApprovalAllowed)
      throw new CrmError("denied", "线索意图须匹配当前原模板授权与批准资格");
    const store = createPostgresCrmLeadOutreachStore(this.tx, this.access, { principal: this.request.principal, leadId: this.request.leadId,
      action: "prepare", purpose: "business", templateAuthorization: { authorizationId: current.id,
        publishedRevision: current.publication!.revision, definitionHash: current.definitionHash } }, this.parent,
      createPostgresCrmLeadContactPointUnit(this.tx, this.access, this.request.leadId, this.parent, this.audit), this.audit);
    await store.insert(value);
  }
  async use(value: CrmOutreachTemplateUse, authorization: CrmLeadOutreachTemplate) {
    const current = await this.authorization(authorization.id), intent = await this.outreach.intent(value.intentId);
    if (this.request.action !== "use" || !current || current.state !== "published" || requestFingerprint(current) !== requestFingerprint(authorization) || !intent)
      throw new CrmError("state_conflict", "原线索模板、意图或使用事实已变化");
    await this.facts.use(value, current, intent);
  }
  async receipt(id: string) {
    const value = await this.facts.receipt(id); if (!value) return;
    if (!("leadId" in value.result)) throw new CrmError("operation_conflict", "原模板操作键已用于客户主关联，只能核原请求");
    return { ...value, result: CrmLeadOutreachTemplateReceiptSchema.parse(value.result) };
  }
  async saveReceipt(value: CrmStoredLeadOutreachTemplateReceipt) {
    if (value.actorId !== this.access.userId || value.result.leadId !== this.request.leadId)
      throw new CrmError("denied", "模板收据只能记录原本人线索");
    await this.facts.saveReceipt(value);
    await this.audit.recordCoreBusinessReceipt(this.tx, { tenantId: this.access.tenantId, userId: value.actorId, coreId: CRM_CORE_ID,
      targetType: "crm-outreach-template", targetId: value.result.authorizationId, operationId: value.result.operationId,
      revision: value.result.revision, fingerprint: value.fingerprint, state: value.result.action });
  }
}
export function createPostgresCrmLeadOutreachTemplates<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; audit: PlatformCoreBusinessAudit<Tx>;
  authorize(tx: Tx, request: CrmLeadOutreachTemplateRequest): Promise<CrmLeadOutreachTemplateAccess>;
}): CrmLeadOutreachTemplateExecution {
  return { run: (request, work) => input.database.$transaction(async tx => {
    if (!["read", "create", "publish", "revoke", "use"].includes(request.action) || !["business", "original_receipt"].includes(request.purpose)
      || request.purpose === "original_receipt" && !["read", "revoke"].includes(request.action)) throw new CrmError("denied", "线索模板用途未登记");
    const access = await input.authorize(tx, request);
    if (!access.leadOutreachTemplatesAvailable || access.tenantId !== request.principal.tenantId || access.userId !== request.principal.subjectId)
      throw new CrmError("denied", "当前绑定或主体未提供线索模板授权");
    await new PostgresCrmRepository(tx, access.tenantId, async () => { throw Error("Lead templates cannot write CRM settings"); }).lockSettings();
    const result = await work(new PostgresCrmLeadOutreachTemplateStore(tx, request, access, input.audit), access);
    await access.revalidate(); return result;
  }, { isolationLevel: "ReadCommitted" }) };
}
