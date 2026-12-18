/** 仅参加原 Native：核验历史追加、当前指针 CAS；商户归属复用支付原 owner，收据委托唯一 operations。 */
import { multimodalSql as sql } from "../../postgres-sql";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { MultimodalSqlTransaction } from "../../postgres";
import { MerchantVerificationFields, MerchantVerificationQuery, MerchantVerificationReceipt, MerchantVerificationRecord } from "./contracts";
import type { MerchantVerificationRepository, StoredMerchantVerificationReceipt } from "./ports";
import { assertMerchantRecord, merchantFail } from "./rules";
import { EnterpriseSchema } from "../../enterprise-contracts";
import { z } from "zod";
const StoredReceipt = MerchantVerificationReceipt.extend({ actorId: z.string().min(1).max(191), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export function decodeMerchantVerificationReceipt(tenantId: string, operationId: string, row: {
  actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; merchantVerificationResult: unknown;
}): StoredMerchantVerificationReceipt | undefined {
  if (row.merchantVerificationResult == null) return undefined;
  const receipt = StoredReceipt.parse(row.merchantVerificationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== receipt.enterpriseId || receipt.actorId !== row.actorId || receipt.fingerprint !== row.fingerprint) throw new Error("商户核验原收据与唯一 operations 索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export interface MerchantVerificationOriginalOperations {
  operation(id: string): ReturnType<MerchantVerificationRepository["operation"]>;
  /** 同 Native 写原 multimodal_operations 并追加原审计；调用方不能只返回内存成功。 */
  saveReceipt(value: StoredMerchantVerificationReceipt): Promise<void>;
}
type Row = { id: string; enterpriseId: string; revision: number | bigint; body: unknown };
const columns = sql`c.id,c.enterprise_id AS "enterpriseId",c.revision,v.body`;
const fieldsOf = (value: MerchantVerificationRecord) => MerchantVerificationFields.parse(Object.fromEntries(Object.keys(MerchantVerificationFields.shape).map(key => [key, value[key as keyof MerchantVerificationFields]])));
export class PostgresMerchantVerificationRepository implements MerchantVerificationRepository {
  constructor(readonly tx: MultimodalSqlTransaction, readonly tenantId: string, readonly writable: boolean, readonly original: MerchantVerificationOriginalOperations) {}
  private write(tenantId: string) { if (!this.writable || tenantId !== this.tenantId) merchantFail("denied", "当前事务不能写商户核验"); }
  private decode(row: Row) {
    const value = assertMerchantRecord(MerchantVerificationRecord.parse(row.body));
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.enterpriseId !== row.enterpriseId || value.revision !== Number(row.revision)) throw new Error("商户核验版本索引不符");
    return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_merchant_verifications" c JOIN "multimodal_merchant_verification_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id}`);
    return rows[0] && this.decode(rows[0]);
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,enterprise_id AS "enterpriseId",revision,body FROM "multimodal_merchant_verification_versions" WHERE tenant_id=${this.tenantId} AND id=${id} AND revision=${revision}`);
    return rows[0] && this.decode(rows[0]);
  }
  async page(enterpriseId: string, raw: MerchantVerificationQuery) {
    const query = MerchantVerificationQuery.parse(raw), rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns} FROM "multimodal_merchant_verifications" c JOIN "multimodal_merchant_verification_versions" v
        ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.enterprise_id=${enterpriseId})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
        (SELECT * FROM visible ORDER BY id LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.id`);
    if (!rows.length || !Number.isSafeInteger(Number(rows[0].total))) throw new Error("商户核验列表总数无效");
    return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  async save(raw: MerchantVerificationRecord, expectedRevision: number) {
    const value = assertMerchantRecord(raw); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) merchantFail("revision_conflict", "核验版本必须连续追加");
    const previous = expectedRevision ? await this.get(value.id) : undefined;
    if (expectedRevision && (!previous || previous.revision !== expectedRevision || previous.enterpriseId !== value.enterpriseId || previous.createdAt !== value.createdAt || previous.createdBy !== value.createdBy))
      merchantFail("revision_conflict", "原核验资料已变化");
    if (!previous && value.state !== "draft") merchantFail("state_conflict", "核验必须从原持久草稿办理");
    if (previous) {
      const sameFields = requestFingerprint(fieldsOf(previous)) === requestFingerprint(fieldsOf(value));
      if (previous.state === "disabled" || previous.state === "verified" && (value.state !== "disabled" || !sameFields || requestFingerprint(previous.verification) !== requestFingerprint(value.verification))
        || previous.state === "draft" && (value.state === "disabled" || value.state === "verified" && !sameFields))
        merchantFail("state_conflict", "原人工核验结论和身份不可覆盖");
    }
    if (value.state === "verified") {
      // 与支付绑定使用同一归属表；停用仍保留原商户所属企业，不能换企业认领历史商户。
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_merchant_owners" (tenant_id,provider,merchant_id,enterprise_id)
        VALUES (${this.tenantId},${value.provider},${value.merchantId},${value.enterpriseId}) ON CONFLICT (tenant_id,provider,merchant_id) DO NOTHING`);
      const owner = await this.tx.$queryRaw<Array<{ enterpriseId: string }>>(sql`SELECT enterprise_id AS "enterpriseId" FROM "multimodal_payment_merchant_owners"
        WHERE tenant_id=${this.tenantId} AND provider=${value.provider} AND merchant_id=${value.merchantId} FOR UPDATE`);
      if (owner[0]?.enterpriseId !== value.enterpriseId) merchantFail("state_conflict", "真实商户已属于另一企业，不能共用租户商户");
      const other = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_merchant_verifications"
        WHERE tenant_id=${this.tenantId} AND provider=${value.provider} AND merchant_id=${value.merchantId} AND state='verified' AND id<>${value.id} LIMIT 1`);
      if (other.length) merchantFail("state_conflict", "该商户已有有效人工核验；先停用旧版再核新版");
    }
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_merchant_verifications" (tenant_id,id,enterprise_id,provider,merchant_id,revision,state)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.provider},${value.merchantId},${value.revision},${value.state})`);
    else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_merchant_verifications" SET provider=${value.provider},merchant_id=${value.merchantId},revision=${value.revision},state=${value.state}
      WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id=${value.enterpriseId} AND revision=${expectedRevision}`) !== 1) merchantFail("revision_conflict", "核验资料已被其他办理修改");
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_merchant_verification_versions" (tenant_id,id,enterprise_id,revision,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  operation(id: string) { return this.original.operation(id); }
  async saveReceipt(value: StoredMerchantVerificationReceipt) {
    this.write(value.tenantId); MerchantVerificationReceipt.parse(Object.fromEntries(Object.keys(MerchantVerificationReceipt.shape).map(key => [key, value[key as keyof MerchantVerificationReceipt]])));
    if (!value.actorId || !/^[a-f0-9]{64}$/.test(value.fingerprint)) throw new Error("核验原收据缺少当前操作者或原请求摘要");
    if ((await this.operation(value.operationId)).status !== "absent") merchantFail("operation_conflict", "原操作号已经存在");
    await this.original.saveReceipt(value);
  }
}
export function merchantVerificationAuditProjection(receipt: StoredMerchantVerificationReceipt) {
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId, targetType: "multimodal-merchant-verification",
    targetId: receipt.recordId, revision: receipt.revision, fingerprint: receipt.fingerprint, state: receipt.state, action: receipt.action };
}
