/** 按原依据任一版本涉及的业务列当前版本；历史移出业务仍须待原成本实际替代，不能漏掉旧责任。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import { BusinessReference, SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import type { CloseoutCostBasisCandidates } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


export class PostgresCloseoutCostBasisCandidates implements CloseoutCostBasisCandidates {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string) {}
  async page(enterpriseId: string, input: BusinessReference, offset: number, limit: number) {
    SettlementId.parse(enterpriseId); const business = BusinessReference.parse(input);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      settlementConflict("结单成本依据分页无效");
    const rows = await this.tx.$queryRaw<Array<{ basisId: string | null; sourceId: string | null; scopeSourceId: string | null; total: bigint | number }>>(mmSql`
      WITH scoped AS (
        SELECT b.basis_id,MIN(b.id) AS scope_source_id FROM "multimodal_direct_cost_bases" b
        WHERE b.tenant_id=${this.tenantId} AND b.enterprise_id=${enterpriseId}
          AND ((b.body #> '{fields,items}') @> CAST(jsonb_build_object('business', jsonb_build_object('kind', CAST(${business.kind} AS TEXT), 'id', CAST(${business.id} AS TEXT))) AS JSONB))
        GROUP BY b.basis_id),
      current_bases AS (
        SELECT b.basis_id,b.id,s.scope_source_id FROM "multimodal_direct_cost_bases" b INNER JOIN scoped s ON s.basis_id=b.basis_id
        WHERE b.tenant_id=${this.tenantId} AND b.enterprise_id=${enterpriseId} AND NOT EXISTS (
          SELECT 1 FROM "multimodal_direct_cost_bases" newer WHERE newer.tenant_id=b.tenant_id AND newer.enterprise_id=b.enterprise_id
            AND newer.basis_id=b.basis_id AND newer.version>b.version))
      SELECT totals.total,page.basis_id AS "basisId",page.id AS "sourceId",page.scope_source_id AS "scopeSourceId"
        FROM (SELECT COUNT(*)::int AS total FROM current_bases) totals LEFT JOIN
        (SELECT * FROM current_bases ORDER BY basis_id LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.basis_id`);
    const total = rows.length ? Number(rows[0].total) : NaN;
    if (!Number.isSafeInteger(total) || total < 0 || rows.some(row => Number(row.total) !== total)) settlementConflict("结单成本依据缺少完整原计数");
    const values = rows.filter(row => row.basisId !== null).map(row => ({ basisId: SettlementId.parse(row.basisId),
      sourceId: SettlementId.parse(row.sourceId), scopeSourceId: SettlementId.parse(row.scopeSourceId) }));
    if (values.length !== Math.min(limit, Math.max(0, total - offset)) || new Set(values.map(value => value.basisId)).size !== values.length
      || rows.some(row => row.basisId === null) && (rows.length !== 1 || offset < total || rows[0].sourceId !== null || rows[0].scopeSourceId !== null))
      settlementConflict("结单成本依据分页不完整或重复");
    return { rows: values, total };
  }
}
