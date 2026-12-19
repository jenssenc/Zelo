/** 原租户写锁内追加完整成本期间后继；唯一版本/前版约束保护不可变历史。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalInstantSql as sql } from "../../postgres-sql";
import { MultimodalError } from "../../contracts";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { CostPeriodApproval } from "./contracts";
import { assertStoredCostPeriodApproval } from "./integrity";
import type { CostPeriodRepository } from "./ports";
type Row = { id: string; chargeId: string; revision: number | bigint; previousId: string | null; operationId: string; reference: string; approvedAt: Date; body: unknown };
export class PostgresCostPeriodRepository implements CostPeriodRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode(enterpriseId: string, row: Row) {
    const value = CostPeriodApproval.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.chargeId !== row.chargeId
      || value.revision !== Number(row.revision) || value.previousId !== row.previousId || value.operationId !== row.operationId || value.decisionReference !== row.reference
      || !(row.approvedAt instanceof Date) || value.approvedAt !== row.approvedAt.toISOString()) return settlementConflict("成本期间正文与原存储索引不一致");
    assertStoredCostPeriodApproval(value);
    return value;
  }
  async latest(enterpriseId: string, chargeId: string, cutoff = "9999-12-31T23:59:59.999Z") {
    SettlementId.parse(enterpriseId); SettlementId.parse(chargeId);
    if (!Number.isFinite(Date.parse(cutoff))) return settlementConflict("成本期间读取截止无效");
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,charge_id AS "chargeId",revision,previous_id AS "previousId",operation_id AS "operationId",
      decision_reference AS reference,approved_at AS "approvedAt",body FROM "multimodal_cost_period_approvals"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${chargeId} AND approved_at<=${new Date(cutoff)} ORDER BY revision DESC LIMIT 1`);
    return rows[0] && this.decode(enterpriseId, rows[0]);
  }
  async get(enterpriseId: string, id: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(id);
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,charge_id AS "chargeId",revision,previous_id AS "previousId",operation_id AS "operationId",
      decision_reference AS reference,approved_at AS "approvedAt",body FROM "multimodal_cost_period_approvals"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    if (rows.length > 1) return settlementConflict("成本期间原编号重复"); return rows[0] && this.decode(enterpriseId, rows[0]);
  }
  async byReference(enterpriseId: string, reference: string) {
    SettlementId.parse(enterpriseId);
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,charge_id AS "chargeId",revision,previous_id AS "previousId",operation_id AS "operationId",
      decision_reference AS reference,approved_at AS "approvedAt",body FROM "multimodal_cost_period_approvals"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND decision_reference=${reference}`);
    if (rows.length > 1) return settlementConflict("成本期间原核准单号重复"); return rows[0] && this.decode(enterpriseId, rows[0]);
  }
  async append(input: CostPeriodApproval) {
    const value = CostPeriodApproval.parse(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可追加成本期间");
    const previous = await this.latest(value.enterpriseId, value.chargeId);
    if ((previous?.id ?? null) !== value.previousId || value.revision !== (previous?.revision ?? 0) + 1
      || previous && (Date.parse(previous.approvedAt) > Date.parse(value.approvedAt) || previous.chargeRevision > value.chargeRevision))
      return settlementConflict("成本期间后继须引用当前准确前版");
    assertStoredCostPeriodApproval(value);
    const count = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_cost_period_approvals"
      (tenant_id,enterprise_id,id,charge_id,revision,previous_id,operation_id,decision_reference,approved_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.chargeId},${value.revision},${value.previousId},${value.operationId},${value.decisionReference},${new Date(value.approvedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (count !== 1) return settlementConflict("成本期间核准未完整写入");
  }
}
