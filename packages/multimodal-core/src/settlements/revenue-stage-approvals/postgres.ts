/** 原 Native 内追加不可变阶段净额核准；不更新原费用、收入或其他财务账。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { ConfirmRevenueStageApproval, RevenueStageApproval, hasValidRevenueStageRevision } from "./contracts";
import type { RevenueStageApprovalRecords } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { id: string; chargeId: string; performanceId: string; revision: number | bigint; previousApprovalId: string | null;
  decisionReference: string; operationId: string; approvedAt: Date; body: unknown };
export class PostgresRevenueStageApprovalRecords implements RevenueStageApprovalRecords {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode(enterpriseId: string, row: Row) {
    const value = RevenueStageApproval.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.id !== row.id || value.chargeId !== row.chargeId
      || value.performanceId !== row.performanceId || value.source.id !== row.performanceId || value.decisionReference !== row.decisionReference
      || value.operationId !== row.operationId || !(row.approvedAt instanceof Date) || value.approvedAt !== row.approvedAt.toISOString()
      || value.revision !== Number(row.revision) || (value.previousApprovalId ?? null) !== row.previousApprovalId
      || !hasValidRevenueStageRevision(value)) return settlementConflict("原阶段核准正文与存储索引不一致");
    return value;
  }
  async forCharge(enterpriseId: string, chargeId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(chargeId);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,charge_id AS "chargeId",performance_id AS "performanceId",revision,previous_approval_id AS "previousApprovalId",
      decision_reference AS "decisionReference",operation_id AS "operationId",approved_at AS "approvedAt",body
      FROM "multimodal_revenue_stage_approvals" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${chargeId} ORDER BY approved_at,id`);
    return rows.map(row => this.decode(enterpriseId, row));
  }
  async get(enterpriseId: string, id: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(id);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,charge_id AS "chargeId",performance_id AS "performanceId",revision,previous_approval_id AS "previousApprovalId",
      decision_reference AS "decisionReference",operation_id AS "operationId",approved_at AS "approvedAt",body
      FROM "multimodal_revenue_stage_approvals" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    if (rows.length > 1) return settlementConflict("原阶段核准编号重复");
    return rows[0] && this.decode(enterpriseId, rows[0]);
  }
  async byReference(enterpriseId: string, input: string) {
    SettlementId.parse(enterpriseId); const reference = ConfirmRevenueStageApproval.shape.decisionReference.parse(input);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,charge_id AS "chargeId",performance_id AS "performanceId",revision,previous_approval_id AS "previousApprovalId",
      decision_reference AS "decisionReference",operation_id AS "operationId",approved_at AS "approvedAt",body
      FROM "multimodal_revenue_stage_approvals" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND decision_reference=${reference}`);
    if (rows.length > 1) return settlementConflict("原阶段核准单号及行号重复");
    return rows[0] && this.decode(enterpriseId, rows[0]);
  }
  async append(input: RevenueStageApproval) {
    const value = RevenueStageApproval.parse(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写入阶段净额核准");
    if (value.source.id !== value.performanceId || !hasValidRevenueStageRevision(value)) return settlementConflict("阶段核准须有准确原节点、净额及连续版本");
    const count = await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_revenue_stage_approvals"
      (tenant_id,enterprise_id,id,charge_id,performance_id,revision,previous_approval_id,decision_reference,operation_id,approved_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.chargeId},${value.performanceId},${value.revision},${value.previousApprovalId ?? null},${value.decisionReference},
        ${value.operationId},${new Date(value.approvedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (count !== 1) return settlementConflict("原阶段核准未完整写入");
  }
}
