/** 原租户写锁内追加核准费用依据与独立收据；原引用及版本唯一，不更新旧记录或成本账。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import type { DirectCostBasisRecord, StoredDirectCostBasisReceipt } from "./contracts";
import { assertDirectCostBasis } from "./integrity";
import { createDirectCostBasisOperations, type DirectCostBasisAudit } from "./operations";
import type { DirectCostBasisRepository } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { id: string; basisId: string; externalReference: string; version: number | bigint; operationId: string; body: unknown };
export class PostgresDirectCostBasisRepository implements DirectCostBasisRepository {
  private readonly operations: ReturnType<typeof createDirectCostBasisOperations>;
  constructor(readonly native: MultimodalSqlTransaction, readonly tenantId: string, private readonly writable: boolean, audit: DirectCostBasisAudit) {
    this.operations = createDirectCostBasisOperations(native, tenantId, writable, audit);
  }
  private decode(row: Row, enterpriseId: string, basisId?: string) {
    const value = assertDirectCostBasis(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || row.id !== value.id || row.basisId !== value.basisId
      || basisId !== undefined && value.basisId !== basisId || row.externalReference !== value.fields.externalReference
      || !Number.isSafeInteger(Number(row.version)) || Number(row.version) !== value.version || row.operationId !== value.operationId)
      settlementConflict("原成本依据索引、租户、版本或外部引用与正文不一致");
    return value;
  }
  async record(enterpriseId: string, id: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(id);
    const rows = await this.native.$queryRaw<Row[]>(mmSql`SELECT id,basis_id AS "basisId",external_reference AS "externalReference",version,operation_id AS "operationId",body
      FROM "multimodal_direct_cost_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    if (rows.length > 1) settlementConflict("成本依据原记录重复");
    return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async latest(enterpriseId: string, basisId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(basisId);
    const rows = await this.native.$queryRaw<Row[]>(mmSql`SELECT id,basis_id AS "basisId",external_reference AS "externalReference",version,operation_id AS "operationId",body
      FROM "multimodal_direct_cost_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND basis_id=${basisId}
      ORDER BY version DESC LIMIT 1`);
    return rows[0] && this.decode(rows[0], enterpriseId, basisId);
  }
  async byReference(enterpriseId: string, reference: string) {
    SettlementId.parse(enterpriseId);
    const rows = await this.native.$queryRaw<Row[]>(mmSql`SELECT id,basis_id AS "basisId",external_reference AS "externalReference",version,operation_id AS "operationId",body
      FROM "multimodal_direct_cost_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND external_reference=${reference}
      ORDER BY version DESC LIMIT 1`);
    return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async history(enterpriseId: string, basisId: string, offset: number, limit: number) {
    SettlementId.parse(enterpriseId); SettlementId.parse(basisId);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      settlementConflict("原成本依据历史分页无效");
    const rows = await this.native.$queryRaw<Array<Row & { total: number | bigint }>>(mmSql`WITH originals AS (
      SELECT * FROM "multimodal_direct_cost_bases" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND basis_id=${basisId})
      SELECT page.id,page.basis_id AS "basisId",page.external_reference AS "externalReference",page.version,page.operation_id AS "operationId",page.body,totals.total
      FROM (SELECT COUNT(*)::int AS total FROM originals) totals LEFT JOIN
        (SELECT * FROM originals ORDER BY version DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.version DESC`);
    if (!rows.length) settlementConflict("原成本依据缺少同范围历史总数");
    const total = Number(rows[0].total), page = rows.filter(row => row.id !== null);
    if (!Number.isSafeInteger(total) || total < 0 || rows.some(row => Number(row.total) !== total)
      || page.length !== Math.min(limit, Math.max(0, total - offset)) || new Set(page.map(row => Number(row.version))).size !== page.length)
      settlementConflict("原成本依据历史总数或分页不完整");
    return { total, rows: page.map(row => this.decode(row, enterpriseId, basisId)) };
  }
  async append(input: DirectCostBasisRecord, expectedVersion: number) {
    const value = assertDirectCostBasis(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可核准成本依据");
    const previous = await this.latest(value.enterpriseId, value.basisId), reference = await this.byReference(value.enterpriseId, value.fields.externalReference);
    if ((previous?.version ?? 0) !== expectedVersion || value.version !== expectedVersion + 1 || value.replacesId !== (previous?.id ?? null)
      || reference && reference.basisId !== value.basisId || previous && (previous.fields.externalReference !== value.fields.externalReference
        || Date.parse(value.confirmedAt) < Date.parse(previous.confirmedAt)))
      throw new MultimodalError("revision_conflict", "原费用依据已变化或原引用属于其他对象");
    const count = await this.native.$executeRaw(mmSql`INSERT INTO "multimodal_direct_cost_bases"
      (tenant_id,enterprise_id,id,basis_id,external_reference,version,replaces_id,operation_id,confirmed_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.basisId},${value.fields.externalReference},${value.version},${value.replacesId},
        ${value.operationId},${new Date(value.confirmedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (count !== 1) settlementConflict("原核准成本依据未完整保存");
  }
  operation(operationId: string) { return this.operations.operation(operationId); }
  saveReceipt(receipt: StoredDirectCostBasisReceipt) { return this.operations.saveReceipt(receipt); }
}
