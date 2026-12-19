/** 在原 Native 保存不可变核准；独立原号和审计由同事务的收据端口处理。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { SettlementId } from "../contracts";
import { moneyCents, settlementConflict } from "../ledger";
import { RefundApprovalReference, RefundChangeApproval } from "./contracts";
import type { RefundChangeApprovalRecords } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { id: string; movementId: string; allocationId: string; chargeId: string; decisionReference: string; operationId: string; approvedAt: Date; body: unknown };

export class PostgresRefundChangeApprovalRecords implements RefundChangeApprovalRecords {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode(enterpriseId: string, row: Row) {
    const value = RefundChangeApproval.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.id !== row.id || value.movementId !== row.movementId
      || value.allocationId !== row.allocationId || value.chargeId !== row.chargeId || value.decisionReference !== row.decisionReference
      || value.operationId !== row.operationId || value.approvedAt !== row.approvedAt.toISOString() || moneyCents(value.maximumAmount) <= 0n)
      settlementConflict("原退款核准正文与存储索引不一致");
    return value;
  }
  async forMovement(enterpriseId: string, movementId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(movementId);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,movement_id AS "movementId",allocation_id AS "allocationId",charge_id AS "chargeId",
      decision_reference AS "decisionReference",operation_id AS "operationId",approved_at AS "approvedAt",body FROM "multimodal_refund_change_approvals"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND movement_id=${movementId} ORDER BY approved_at,id`);
    return rows.map(row => this.decode(enterpriseId, row));
  }
  async get(enterpriseId: string, id: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(id);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,movement_id AS "movementId",allocation_id AS "allocationId",charge_id AS "chargeId",
      decision_reference AS "decisionReference",operation_id AS "operationId",approved_at AS "approvedAt",body FROM "multimodal_refund_change_approvals"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    if (rows.length > 1) settlementConflict("原退款核准编号重复");
    return rows[0] && this.decode(enterpriseId, rows[0]);
  }
  async byReference(enterpriseId: string, input: string) {
    SettlementId.parse(enterpriseId); const reference = RefundApprovalReference.parse(input);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,movement_id AS "movementId",allocation_id AS "allocationId",charge_id AS "chargeId",
      decision_reference AS "decisionReference",operation_id AS "operationId",approved_at AS "approvedAt",body FROM "multimodal_refund_change_approvals"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND decision_reference=${reference}`);
    if (rows.length > 1) settlementConflict("原财务核准单号及行号重复");
    return rows[0] && this.decode(enterpriseId, rows[0]);
  }
  async append(input: RefundChangeApproval) {
    const value = RefundChangeApproval.parse(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写入原退款核准");
    if (moneyCents(value.maximumAmount) <= 0n) settlementConflict("财务核准金额须大于零");
    const count = await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_refund_change_approvals"
      (tenant_id,enterprise_id,id,movement_id,allocation_id,charge_id,decision_reference,operation_id,approved_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.movementId},${value.allocationId},${value.chargeId},
        ${value.decisionReference},${value.operationId},${new Date(value.approvedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (count !== 1) settlementConflict("原退款核准未完整写入");
  }
}
