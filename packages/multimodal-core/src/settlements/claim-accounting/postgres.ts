/** 原租户锁内追加不可变理赔依据及准确历史分页；不创建事务，不更新旧版本或资金账。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import type { ClaimAccountingRecord, StoredClaimAccountingReceipt } from "./contracts";
import { assertClaimAccounting } from "./integrity";
import { createClaimAccountingOperations, type ClaimAccountingAudit } from "./operations";
import type { ClaimAccountingRepository } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { id: string; claimId: string; version: number | bigint; operationId: string; body: unknown };
export class PostgresClaimAccountingRepository implements ClaimAccountingRepository {
  private readonly operations: ReturnType<typeof createClaimAccountingOperations>;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string,
    private readonly writable: boolean, audit: ClaimAccountingAudit) {
    this.operations = createClaimAccountingOperations(tx, tenantId, writable, audit);
  }
  private decode(row: Row, enterpriseId: string, claimId: string) {
    const value = assertClaimAccounting(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.claimId !== claimId || row.claimId !== claimId
      || row.id !== value.id || !Number.isSafeInteger(Number(row.version)) || Number(row.version) !== value.version || row.operationId !== value.operationId)
      settlementConflict("理赔价税依据索引与原租户、版本或正文不一致");
    return value;
  }
  async latest(enterpriseId: string, claimId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(claimId);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,claim_id AS "claimId",version,operation_id AS "operationId",body
      FROM "multimodal_claim_accounting_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND claim_id=${claimId}
      ORDER BY version DESC LIMIT 1`);
    return rows[0] && this.decode(rows[0], enterpriseId, claimId);
  }
  async version(enterpriseId: string, claimId: string, version: number) {
    if (!Number.isSafeInteger(version) || version < 1) settlementConflict("原理赔依据版本无效");
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,claim_id AS "claimId",version,operation_id AS "operationId",body
      FROM "multimodal_claim_accounting_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND claim_id=${claimId} AND version=${version}`);
    if (rows.length > 1) settlementConflict("理赔财务依据版本重复");
    return rows[0] && this.decode(rows[0], enterpriseId, claimId);
  }
  async history(enterpriseId: string, claimId: string, offset: number, limit: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      settlementConflict("原理赔依据历史分页无效");
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(mmSql`WITH originals AS (
      SELECT * FROM "multimodal_claim_accounting_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND claim_id=${claimId})
      SELECT page.id,page.claim_id AS "claimId",page.version,page.operation_id AS "operationId",page.body,totals.total
      FROM (SELECT COUNT(*)::int AS total FROM originals) totals LEFT JOIN
        (SELECT * FROM originals ORDER BY version DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.version DESC`);
    if (!rows.length) settlementConflict("原理赔依据历史缺少同范围总数");
    const total = Number(rows[0].total), page = rows.filter(row => row.id !== null);
    if (!Number.isSafeInteger(total) || total < 0 || rows.some(row => Number(row.total) !== total)
      || page.length !== Math.min(limit, Math.max(0, total - offset)) || new Set(page.map(row => Number(row.version))).size !== page.length)
      settlementConflict("原理赔依据历史总数或分页不完整");
    return { total, rows: page.map(row => this.decode(row, enterpriseId, claimId)) };
  }
  async append(input: ClaimAccountingRecord, expectedVersion: number) {
    const value = assertClaimAccounting(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可追加理赔财务依据");
    const previous = await this.latest(value.enterpriseId, value.claimId);
    if ((previous?.version ?? 0) !== expectedVersion || value.version !== expectedVersion + 1 || value.replacesId !== (previous?.id ?? null))
      throw new MultimodalError("revision_conflict", "理赔财务依据已更新，请核对原版本");
    const count = await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_claim_accounting_bases"
      (tenant_id,enterprise_id,id,claim_id,claim_revision,version,replaces_id,operation_id,confirmed_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.claimId},${value.claimRevision},${value.version},${value.replacesId},
        ${value.operationId},${new Date(value.confirmedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (count !== 1) settlementConflict("理赔财务不可变依据未完整保存");
  }
  operation(operationId: string) { return this.operations.operation(operationId); }
  saveReceipt(receipt: StoredClaimAccountingReceipt) { return this.operations.saveReceipt(receipt); }
}
