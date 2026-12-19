/** 原Native中的商户版本与证据；不启事务、不执行DDL，不维护第二支付/作业/操作账。 */
import { z } from "zod";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../../operation-index";
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import type { MultimodalSqlTransaction } from "../../postgres";
import { EnterpriseSchema, type Enterprise } from "../../enterprise-contracts";
import { MerchantBinding, PaymentEvidence, PaymentIntegrationReceipt, Ref, type PaymentIntegrationQuery } from "./contracts";
import type { PaymentIntegrationRepository, StoredPaymentIntegrationReceipt } from "./ports";
import { fail } from "./rules";
const StoredReceipt = PaymentIntegrationReceipt.extend({ actorId: Ref, fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type PaymentIntegrationOperationRow = { actorId: string; fingerprint: string; enterpriseId: string; result: unknown; paymentIntegrationResult: unknown };
export function decodePaymentIntegrationReceipt(tenantId: string, operationId: string, row: PaymentIntegrationOperationRow): StoredPaymentIntegrationReceipt | undefined {
  if (row.paymentIntegrationResult == null) return undefined;
  const receipt = StoredReceipt.parse(row.paymentIntegrationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || receipt.actorId !== row.actorId
    || receipt.fingerprint !== row.fingerprint || enterprise.tenantId !== tenantId || enterprise.id !== row.enterpriseId) throw new Error("支付集成原收据索引不符"); return receipt;
}
export interface PaymentIntegrationOriginalStorage {
  enterprise(id: string): Promise<Enterprise | undefined>;
  audit(receipt: StoredPaymentIntegrationReceipt): Promise<void>;
}
type Row = { id: string; enterpriseId: string; revision: number | bigint; provider: string; merchantId: string; body: unknown };
const fields = sql`v.id,v.enterprise_id AS "enterpriseId",v.revision,c.provider,c.merchant_id AS "merchantId",v.body`;
export class PostgresPaymentIntegrationRepository implements PaymentIntegrationRepository {
  constructor(readonly tx: MultimodalSqlTransaction, readonly tenantId: string, readonly writable: boolean, readonly original: PaymentIntegrationOriginalStorage) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) fail("denied", "当前事务不能写支付集成"); }
  private decode(row: Row) {
    const value = MerchantBinding.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.revision !== Number(row.revision)
      || value.provider !== row.provider || value.merchantId !== row.merchantId) throw new Error("企业商户版本索引不符"); return value;
  }
  async binding(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${fields} FROM "multimodal_payment_merchant_bindings" c JOIN "multimodal_payment_merchant_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} ${this.writable ? sql`FOR UPDATE OF c` : empty}`);
    return rows[0] && this.decode(rows[0]);
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${fields} FROM "multimodal_payment_merchant_bindings" c JOIN "multimodal_payment_merchant_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND v.revision=${revision}`);
    return rows[0] && this.decode(rows[0]);
  }
  async page(enterpriseId: string, query: PaymentIntegrationQuery) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${fields} FROM "multimodal_payment_merchant_bindings" c JOIN "multimodal_payment_merchant_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.enterprise_id=${enterpriseId})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN (SELECT * FROM visible ORDER BY id LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.id`);
    if (!rows.length) throw new Error("商户列表缺少总数"); return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  async merchantOwner(provider: MerchantBinding["provider"], merchantId: string) {
    const rows = await this.tx.$queryRaw<Array<{ enterpriseId: string }>>(sql`SELECT enterprise_id AS "enterpriseId" FROM "multimodal_payment_merchant_owners" WHERE tenant_id=${this.tenantId} AND provider=${provider} AND merchant_id=${merchantId}`);
    return rows[0]?.enterpriseId;
  }
  async configurationBindings(configurationId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${fields} FROM "multimodal_payment_merchant_bindings" c JOIN "multimodal_payment_merchant_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.configuration_id=${configurationId} ORDER BY c.id LIMIT 1001`);
    if (rows.length > 1000) fail("state_conflict", "商户配置依赖超过有界核验范围"); return rows.map(row => this.decode(row));
  }
  async saveBinding(raw: MerchantBinding, expectedRevision: number) {
    const value = MerchantBinding.parse(raw); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) fail("revision_conflict", "商户绑定版本须连续追加");
    // 唯一归属行与绑定版本共同提交，两个企业不能并发认领同一真实商户。
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_merchant_owners" (tenant_id,provider,merchant_id,enterprise_id) VALUES (${this.tenantId},${value.provider},${value.merchantId},${value.enterpriseId}) ON CONFLICT (tenant_id,provider,merchant_id) DO NOTHING`);
    const owner = await this.tx.$queryRaw<Array<{ enterpriseId: string }>>(sql`SELECT enterprise_id AS "enterpriseId" FROM "multimodal_payment_merchant_owners" WHERE tenant_id=${this.tenantId} AND provider=${value.provider} AND merchant_id=${value.merchantId} FOR UPDATE`);
    if (owner[0]?.enterpriseId !== value.enterpriseId) fail("state_conflict", "真实商户已归其他企业");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_merchant_bindings" (tenant_id,id,enterprise_id,provider,merchant_id,configuration_id,revision) VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.provider},${value.merchantId},${value.configurationId},${value.revision})`);
    else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_payment_merchant_bindings" SET revision=${value.revision} WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id=${value.enterpriseId} AND provider=${value.provider} AND merchant_id=${value.merchantId} AND configuration_id=${value.configurationId} AND revision=${expectedRevision}`) !== 1) fail("revision_conflict", "商户绑定版本已变化");
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_merchant_versions" (tenant_id,id,enterprise_id,revision,body) VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  private evidenceRow(row: { id: string; enterpriseId: string; itemId: string; sourceKey: string; body: unknown }) {
    const value = PaymentEvidence.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.binding.itemId !== row.itemId || value.sourceKey !== row.sourceKey) throw new Error("支付证据索引不符"); return value;
  }
  private async evidenceRows(where: ReturnType<typeof sql>, limit: number) {
    const rows = await this.tx.$queryRaw<Parameters<PostgresPaymentIntegrationRepository["evidenceRow"]>[0][]>(sql`SELECT id,enterprise_id AS "enterpriseId",item_id AS "itemId",source_key AS "sourceKey",body FROM "multimodal_payment_evidence" WHERE tenant_id=${this.tenantId} AND ${where} ORDER BY received_at DESC,id LIMIT ${limit}`);
    return rows.map(row => this.evidenceRow(row));
  }
  async evidence(id: string) { return (await this.evidenceRows(sql`id=${id}`, 1))[0]; }
  async evidenceBySource(sourceKey: string) { return (await this.evidenceRows(sql`source_key=${sourceKey}`, 1))[0]; }
  itemEvidence(itemId: string) { return this.evidenceRows(sql`item_id=${itemId}`, 100); }
  async appendEvidence(raw: PaymentEvidence) {
    const value = PaymentEvidence.parse(raw); this.write(value.tenantId);
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_evidence" (tenant_id,id,enterprise_id,item_id,source_key,received_at,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.binding.itemId},${value.sourceKey},${new Date(value.receivedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<PaymentIntegrationOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,payment_integration_result AS "paymentIntegrationResult" FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (rows.length > 1) fail("state_conflict", "商户原操作索引重复");
    if (!rows.length) return { status: await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? "other" as const : "absent" as const };
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodePaymentIntegrationReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(raw: StoredPaymentIntegrationReceipt) {
    const receipt = StoredReceipt.parse(raw); this.write(receipt.tenantId);
    const enterprise = await this.original.enterprise(receipt.enterpriseId); if (!enterprise || enterprise.tenantId !== this.tenantId) fail("not_found", "原企业不存在");
    if ((await this.operation(receipt.operationId)).status !== "absent") fail("operation_conflict", "原操作号已经存在");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: receipt.operationId,
      actorId: receipt.actorId, fingerprint: receipt.fingerprint, enterpriseId: receipt.enterpriseId, enterprise: EnterpriseSchema.parse(enterprise) });
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,payment_integration_result)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.actorId},${receipt.fingerprint},${receipt.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    await this.original.audit(receipt);
  }
}
