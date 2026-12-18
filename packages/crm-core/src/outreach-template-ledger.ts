/** 客户与线索共用原模板版本、总额度、用途和收据账；对象授权与父行锁由各自适配持有。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError, CrmMemberIdSchema } from "./contracts";
import { CrmOutreachTemplateUseSchema, type CrmOutreachTemplateUse } from "./outreach-template-contracts";
import { CrmAnyOutreachTemplateReceiptSchema, type CrmAnyOutreachTemplate, type CrmAnyOutreachTemplateReceipt } from "./lead-outreach-template-contracts";
import type { CrmOutreachIntent } from "./outreach-contracts";
import type { CrmLeadOutreachIntent } from "./lead-outreach-contracts";
import { matchesCrmOutreachTemplate } from "./outreach-template-service";

export class PostgresCrmOutreachTemplateFacts<Tx extends CoreHostSqlTransaction> {
  constructor(private readonly tx: Tx, private readonly tenantId: string, private readonly ownerId: string) {}
  async version(value: CrmAnyOutreachTemplate) {
    if (value.ownerId !== this.ownerId) throw new CrmError("denied", "模板版本不在原本人范围");
    if (await this.tx.$executeRaw`INSERT INTO "crm_outreach_template_versions" ("tenant_id","authorization_id",revision,"actor_id",at,value)
      VALUES (${this.tenantId},${value.id},${value.revision},${this.ownerId},(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原模板版本未保存");
  }
  async consumedIntents(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_outreach_template_uses"
      WHERE "tenant_id"=${this.tenantId} AND "authorization_id"=${id}`;
    const total = Number(row?.total);
    if (!Number.isSafeInteger(total) || total < 0 || total > 100) throw new CrmError("state_conflict", "原授权总额度占用无法核定");
    return total;
  }
  async use(input: CrmOutreachTemplateUse, authorization: CrmAnyOutreachTemplate, intent: CrmOutreachIntent | CrmLeadOutreachIntent) {
    const value = CrmOutreachTemplateUseSchema.parse(input);
    if (authorization.ownerId !== this.ownerId || authorization.state !== "published" || !authorization.publication
      || value.authorizationId !== authorization.id || value.publishedRevision !== authorization.publication.revision
      || value.definitionHash !== authorization.definitionHash || value.sourceKey !== intent.sourceKey || value.at !== intent.createdAt
      || value.intentId !== intent.id || !matchesCrmOutreachTemplate(intent, authorization)
      || await this.consumedIntents(authorization.id) >= authorization.definition.totalIntentLimit)
      throw new CrmError("state_conflict", "模板意图不能绕过固定总额度或原唯一来源");
    if (await this.tx.$executeRaw`INSERT INTO "crm_outreach_template_uses"
      ("tenant_id","authorization_id","source_key","intent_id","operation_id","published_revision","definition_hash",at,value)
      VALUES (${this.tenantId},${value.authorizationId},${value.sourceKey},${value.intentId},${value.operationId},${value.publishedRevision},
        ${value.definitionHash},(CAST(${new Date(value.at)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原模板总额度未占用");
  }
  async receipt(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ actorId: string; authorizationId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId","authorization_id" AS "authorizationId",fingerprint,result FROM "crm_outreach_template_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${id}`;
    if (!row) return;
    const result = CrmAnyOutreachTemplateReceiptSchema.parse(typeof row.result === "string" ? JSON.parse(row.result) : row.result);
    if (result.operationId !== id || result.authorizationId !== row.authorizationId
      || (result.action === "intent_prepared") !== Boolean(result.intentId && result.intentRevision)
      || !/^[a-f0-9]{64}$(?![\s\S])/.test(row.fingerprint)) throw new CrmError("state_conflict", "原模板操作收据不一致");
    return { actorId: CrmMemberIdSchema.parse(row.actorId), fingerprint: row.fingerprint, result };
  }
  async saveReceipt(value: { actorId: string; fingerprint: string; result: CrmAnyOutreachTemplateReceipt }) {
    const result = CrmAnyOutreachTemplateReceiptSchema.parse(value.result);
    if (value.actorId !== this.ownerId || !/^[a-f0-9]{64}$(?![\s\S])/.test(value.fingerprint))
      throw new CrmError("denied", "模板收据只能记录原本人操作");
    if (await this.tx.$executeRaw`INSERT INTO "crm_outreach_template_operations" ("tenant_id","operation_id","authorization_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${result.operationId},${result.authorizationId},${value.actorId},${value.fingerprint},CAST(${JSON.stringify(result)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原模板操作未记录");
  }
}
