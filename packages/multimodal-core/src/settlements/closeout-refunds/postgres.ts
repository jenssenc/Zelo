/** 只列原业务涉及的退款/申请号，保留申请旧款项引用；金额与状态仍回原仓储读取。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import { BusinessReference, SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import type { CloseoutRefundCandidate, CloseoutRefundCandidates } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


export class PostgresCloseoutRefundCandidates implements CloseoutRefundCandidates {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string) {}
  async page(enterpriseId: string, input: BusinessReference, offset: number, limit: number) {
    SettlementId.parse(enterpriseId); const business = BusinessReference.parse(input);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      settlementConflict("结单退款候选分页无效");
    const rows = await this.tx.$queryRaw<Array<{ kind: CloseoutRefundCandidate["kind"] | null; id: string | null; total: bigint | number }>>(mmSql`
      WITH business_movements AS (
        SELECT m.id FROM "multimodal_money_movements" m WHERE m.tenant_id=${this.tenantId} AND m.enterprise_id=${enterpriseId} AND
          ((m.business_kind=${business.kind} AND m.business_id=${business.id}) OR EXISTS (
            SELECT 1 FROM "multimodal_settlement_allocations" a INNER JOIN "multimodal_charges" c
              ON c.tenant_id=a.tenant_id AND c.enterprise_id=a.enterprise_id AND c.id=a.charge_id
            WHERE a.tenant_id=m.tenant_id AND a.enterprise_id=m.enterprise_id AND a.movement_id=m.id
              AND c.business_kind=${business.kind} AND c.business_id=${business.id}))),
      refunds AS (SELECT r.id FROM "multimodal_refunds" r WHERE r.tenant_id=${this.tenantId} AND r.enterprise_id=${enterpriseId}
        AND r.movement_id IN (SELECT id FROM business_movements)),
      candidates AS (SELECT 'refund' AS kind,id FROM refunds UNION ALL
        SELECT 'refund_application' AS kind,a.id FROM "multimodal_refund_applications" a
        WHERE a.tenant_id=${this.tenantId} AND a.enterprise_id=${enterpriseId} AND (a.refund_id IN (SELECT id FROM refunds)
          OR COALESCE((a.body #>> '{draft,movementId}'), jsonb_typeof((a.body #> '{draft,movementId}'))) IN (SELECT id FROM business_movements)))
      SELECT totals.total,page.kind,page.id FROM (SELECT COUNT(*)::int AS total FROM candidates) totals
        LEFT JOIN (SELECT kind,id FROM candidates ORDER BY kind,id LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.kind,page.id`);
    const total = rows.length ? Number(rows[0].total) : NaN;
    if (!Number.isSafeInteger(total) || total < 0 || rows.some(row => Number(row.total) !== total))
      settlementConflict("结单退款候选缺少一致的完整计数");
    const values = rows.filter(row => row.id !== null).map(row => {
      if (row.kind !== "refund" && row.kind !== "refund_application") return settlementConflict("结单退款候选种类不符");
      return { kind: row.kind, id: SettlementId.parse(row.id) };
    });
    if (values.length !== Math.min(limit, Math.max(0, total - offset))
      || rows.some(row => row.id === null) && (rows.length !== 1 || offset < total || rows[0].kind !== null)
      || new Set(values.map(value => `${value.kind}:${value.id}`)).size !== values.length)
      settlementConflict("结单退款候选分页不完整或重复");
    return { rows: values, total };
  }
}
