/** CRM映射只指向原公共规则与有限run。生产归属在CRM设置锁内预留，原发布和原结果不覆盖。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmOutreachRuleRequestSchema, CrmOutreachRuleReceiptSchema,
  type CrmOutreachRuleRequest, type CrmOutreachRuleReceipt, type CrmOutreachRuleQuerySchema } from "./outreach-automation-contracts";
import type { z } from "zod";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type Row = { tenantId: string; ruleId: string; ownerId: string; customerId: string; contactId: string | null; authorizationId: string;
  productionKey: string; revision: number | bigint; enabled: boolean | number | bigint; publishedVersion: number | bigint;
  publishedHash: string; createdAt: Date; value: unknown };
const columns = sql`"tenant_id" AS "tenantId","rule_id" AS "ruleId","owner_id" AS "ownerId","customer_id" AS "customerId","contact_id" AS "contactId",
  "authorization_id" AS "authorizationId","production_key" AS "productionKey",revision,enabled,"published_version" AS "publishedVersion",
  "published_hash" AS "publishedHash","created_at" AS "createdAt",value`;
export class PostgresCrmOutreachRules<Tx extends CoreHostSqlTransaction> {
  constructor(private readonly tx: Tx, readonly tenantId: string,
    private readonly audit: (actorId: string, fingerprint: string, result: CrmOutreachRuleReceipt) => Promise<void>) {}
  private decode(row: Row) {
    const value = CrmOutreachRuleRequestSchema.parse(json(row.value));
    if (row.tenantId !== this.tenantId || value.id !== row.ruleId || value.ownerId !== row.ownerId || value.customerId !== row.customerId
      || value.contactId !== (row.contactId ?? undefined) || value.authorizationId !== row.authorizationId || value.productionKey !== row.productionKey
      || value.revision !== Number(row.revision) || ![true, false, 0, 1, 0n, 1n].includes(row.enabled)
      || value.enabled !== Boolean(row.enabled) || value.publishedVersion !== Number(row.publishedVersion) || value.publishedHash !== row.publishedHash
      || value.createdAt !== row.createdAt.toISOString()) throw new CrmError("state_conflict", "公共触达规则的原映射不一致");
    return value;
  }
  async read(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_outreach_rule_requests"
      WHERE "tenant_id"=${this.tenantId} AND "rule_id"=${id} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "原公共触达规则映射不唯一");
    return rows[0] && this.decode(rows[0]);
  }
  async list(ownerId: string, customerId: string, query: z.infer<typeof CrmOutreachRuleQuerySchema>) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_outreach_rule_requests" WHERE "tenant_id"=${this.tenantId}
      AND "owner_id"=${ownerId} AND "customer_id"=${customerId} AND "contact_id" IS NOT DISTINCT FROM ${query.contactId ?? null}
      ${query.before ? sql`AND ("created_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND "rule_id"<${query.before.id})` : empty}
      ORDER BY "created_at" DESC,"rule_id" DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => this.decode(row));
  }
  async insert(value: CrmOutreachRuleRequest) {
    if (!value.enabled || value.publishedVersion !== 1 || value.revision !== 2)
      throw new CrmError("state_conflict", "有限规则须沿同一事务的原首次发布");
    if (await this.tx.$executeRaw`INSERT INTO "crm_outreach_rule_requests"
      ("tenant_id","rule_id","owner_id","customer_id","contact_id","authorization_id","production_key",revision,enabled,"published_version","published_hash","created_at",value)
      VALUES (${this.tenantId},${value.id},${value.ownerId},${value.customerId},${value.contactId ?? null},${value.authorizationId},${value.productionKey},
        ${value.revision},${value.enabled},${value.publishedVersion},${value.publishedHash},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原公共触达规则未保存");
  }
  async stop(previous: CrmOutreachRuleRequest, value: CrmOutreachRuleRequest) {
    if (value.enabled || value.revision <= previous.revision || requestFingerprint({ ...value, revision: previous.revision,
      enabled: previous.enabled, updatedAt: previous.updatedAt }) !== requestFingerprint(previous))
      throw new CrmError("state_conflict", "停用不能改写原公共规则范围或发布版本");
    if (await this.tx.$executeRaw`UPDATE "crm_outreach_rule_requests" SET enabled=FALSE,revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "rule_id"=${previous.id} AND "owner_id"=${previous.ownerId} AND revision=${previous.revision}` !== 1)
      throw new CrmError("revision_conflict", "原公共触达规则已变化");
  }
  async receipt(operationId: string) {
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; ruleId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId","rule_id" AS "ruleId",fingerprint,result FROM "crm_outreach_rule_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!rows.length) return;
    const result = CrmOutreachRuleReceiptSchema.parse(json(rows[0].result));
    if (rows.length !== 1 || result.ruleId !== rows[0].ruleId || result.operationId !== operationId)
      throw new CrmError("state_conflict", "公共触达规则的原收据不一致");
    return { actorId: rows[0].actorId, fingerprint: rows[0].fingerprint, result };
  }
  async saveReceipt(actorId: string, fingerprint: string, result: CrmOutreachRuleReceipt) {
    if (await this.tx.$executeRaw`INSERT INTO "crm_outreach_rule_operations" ("tenant_id","operation_id","rule_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${result.operationId},${result.ruleId},${actorId},${fingerprint},CAST(${JSON.stringify(result)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "公共触达规则的原操作未保存");
    await this.audit(actorId, fingerprint, result);
  }
}
