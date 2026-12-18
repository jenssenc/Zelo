/** 租户原锁内追加附加费不可变依据；历史与结单读取准确范围，不创建事务或改旧费用。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { BusinessReference, SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import type { AdditionalChargeRecord, StoredAdditionalChargeReceipt } from "./contracts";
import { assertAdditionalRecord } from "./integrity";
import { createAdditionalChargeOperations, type AdditionalChargeAudit } from "./operations";
import type { AdditionalChargeRepository } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { id: string | null; basisId: string | null; version: number | bigint | null; operationId: string | null;
  businessKind: string | null; businessId: string | null; body: unknown };
export class PostgresAdditionalChargeRepository implements AdditionalChargeRepository {
  private readonly operations: ReturnType<typeof createAdditionalChargeOperations>;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean, audit: AdditionalChargeAudit) {
    this.operations = createAdditionalChargeOperations(tx, tenantId, writable, audit);
  }
  private decode(row: Row, enterpriseId: string, basisId: string) {
    const value = assertAdditionalRecord(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.basisId !== basisId || row.basisId !== basisId
      || row.id !== value.id || row.version === null || !Number.isSafeInteger(Number(row.version)) || Number(row.version) !== value.version
      || row.operationId !== value.operationId || row.businessKind !== value.basis.business.kind || row.businessId !== value.basis.business.id)
      settlementConflict("附加费依据索引与原租户、合同、版本或正文不一致");
    return value;
  }
  async latest(enterpriseId: string, basisId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(basisId);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,basis_id AS "basisId",version,operation_id AS "operationId",business_kind AS "businessKind",business_id AS "businessId",body
      FROM "multimodal_additional_charge_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND basis_id=${basisId}
      ORDER BY version DESC LIMIT 1`);
    return rows[0] && this.decode(rows[0], enterpriseId, basisId);
  }
  async version(enterpriseId: string, basisId: string, version: number) {
    SettlementId.parse(enterpriseId); SettlementId.parse(basisId);
    if (!Number.isSafeInteger(version) || version < 1) settlementConflict("原附加费依据版本无效");
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,basis_id AS "basisId",version,operation_id AS "operationId",business_kind AS "businessKind",business_id AS "businessId",body
      FROM "multimodal_additional_charge_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND basis_id=${basisId} AND version=${version}`);
    if (rows.length > 1) settlementConflict("原附加费依据版本重复");
    return rows[0] && this.decode(rows[0], enterpriseId, basisId);
  }
  async history(enterpriseId: string, basisId: string, offset: number, limit: number) {
    SettlementId.parse(enterpriseId); SettlementId.parse(basisId);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      settlementConflict("原附加费依据历史分页无效");
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(mmSql`WITH originals AS (
      SELECT * FROM "multimodal_additional_charge_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND basis_id=${basisId})
      SELECT page.id,page.basis_id AS "basisId",page.version,page.operation_id AS "operationId",page.business_kind AS "businessKind",page.business_id AS "businessId",page.body,totals.total
      FROM (SELECT COUNT(*)::int AS total FROM originals) totals LEFT JOIN
        (SELECT * FROM originals ORDER BY version DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.version DESC`);
    if (!rows.length) settlementConflict("原附加费历史缺少同范围总数");
    const total = Number(rows[0].total), page = rows.filter(row => row.id !== null);
    if (!Number.isSafeInteger(total) || total < 0 || rows.some(row => Number(row.total) !== total)
      || page.length !== Math.min(limit, Math.max(0, total - offset)) || new Set(page.map(row => Number(row.version))).size !== page.length)
      settlementConflict("原附加费历史总数或分页不完整");
    return { total, rows: page.map(row => this.decode(row, enterpriseId, basisId)) };
  }
  async business(enterpriseId: string, input: BusinessReference) {
    SettlementId.parse(enterpriseId); const business = BusinessReference.parse(input);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT original.id,original.basis_id AS "basisId",original.version,original.operation_id AS "operationId",
      original.business_kind AS "businessKind",original.business_id AS "businessId",original.body FROM "multimodal_additional_charge_bases" original
      WHERE original.tenant_id=${this.tenantId} AND original.enterprise_id=${enterpriseId}
        AND original.business_kind=${business.kind} AND original.business_id=${business.id} AND NOT EXISTS (
          SELECT 1 FROM "multimodal_additional_charge_bases" newer WHERE newer.tenant_id=original.tenant_id
            AND newer.enterprise_id=original.enterprise_id AND newer.basis_id=original.basis_id AND newer.version>original.version)
      ORDER BY original.basis_id`);
    return rows.map(row => {
      if (!row.basisId) return settlementConflict("结单附加费来源缺少原依据索引");
      const value = this.decode(row, enterpriseId, row.basisId);
      if (value.basis.business.kind !== business.kind || value.basis.business.id !== business.id) settlementConflict("结单附加费来源越出原业务范围");
      return value;
    });
  }
  async append(input: AdditionalChargeRecord, expectedVersion: number) {
    const value = assertAdditionalRecord(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可追加附加费依据");
    const previous = await this.latest(value.enterpriseId, value.basisId);
    if ((previous?.version ?? 0) !== expectedVersion || value.version !== expectedVersion + 1 || value.replacesId !== (previous?.id ?? null))
      throw new MultimodalError("revision_conflict", "附加费核准依据已更新，请核原版本");
    const count = await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_additional_charge_bases"
      (tenant_id,enterprise_id,id,basis_id,source_kind,source_id,source_line_id,business_kind,business_id,version,replaces_id,operation_id,confirmed_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.basisId},${value.source.kind},${value.source.id},${value.source.lineId},
        ${value.basis.business.kind},${value.basis.business.id},${value.version},${value.replacesId},${value.operationId},${new Date(value.confirmedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (count !== 1) settlementConflict("附加费不可变核准依据未完整保存");
  }
  operation(operationId: string) { return this.operations.operation(operationId); }
  saveReceipt(receipt: StoredAdditionalChargeReceipt) { return this.operations.saveReceipt(receipt); }
}
