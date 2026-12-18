/** 原退款一对一后继关系只追加；原Native写围栏和数据库唯一键共同防重复，不更新资金记录。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import type { RefundFollowupRecord, StoredRefundFollowupReceipt } from "./contracts";
import { assertRefundFollowup } from "./integrity";
import { createRefundFollowupOperations, type RefundFollowupAudit } from "./operations";
import type { RefundFollowupRepository } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";

type Row = { id: string; originalId: string; successorId: string; operationId: string; confirmedAt: Date; body: unknown };
export class PostgresRefundFollowupRepository implements RefundFollowupRepository {
  private readonly operations: ReturnType<typeof createRefundFollowupOperations>;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string,
    private readonly writable: boolean, audit: RefundFollowupAudit) { this.operations = createRefundFollowupOperations(tx, tenantId, writable, audit); }
  private decode(row: Row, enterpriseId: string) {
    const value = assertRefundFollowup(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || row.id !== value.id || row.originalId !== value.original.id
      || row.successorId !== value.successor.id || row.operationId !== value.operationId || !(row.confirmedAt instanceof Date)
      || !Number.isFinite(row.confirmedAt.getTime()) || row.confirmedAt.toISOString() !== value.confirmedAt)
      settlementConflict("退款后继关系索引与原范围或正文不一致");
    return value;
  }
  async from(enterpriseId: string, refundId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(refundId);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,original_refund_id AS "originalId",successor_refund_id AS "successorId",
      operation_id AS "operationId",confirmed_at AS "confirmedAt",body FROM "multimodal_refund_followups"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND original_refund_id=${refundId}`);
    if (rows.length > 1) settlementConflict("原失败退款有多个后继");
    const value = rows[0] && this.decode(rows[0], enterpriseId);
    if (value && value.original.id !== refundId) settlementConflict("原退款出向索引与正文不一致"); return value;
  }
  async to(enterpriseId: string, refundId: string) {
    SettlementId.parse(enterpriseId); SettlementId.parse(refundId);
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,original_refund_id AS "originalId",successor_refund_id AS "successorId",
      operation_id AS "operationId",confirmed_at AS "confirmedAt",body FROM "multimodal_refund_followups"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND successor_refund_id=${refundId}`);
    if (rows.length > 1) settlementConflict("同一退款结果被多个原失败意图占用");
    const value = rows[0] && this.decode(rows[0], enterpriseId);
    if (value && value.successor.id !== refundId) settlementConflict("原退款入向索引与正文不一致"); return value;
  }
  async append(input: RefundFollowupRecord) {
    const value = assertRefundFollowup(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可追加退款后继关联");
    if (await this.from(value.enterpriseId, value.original.id) || await this.to(value.enterpriseId, value.successor.id))
      throw new MultimodalError("revision_conflict", "原退款后继关系已有办理结果，请核原号");
    const count = await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_refund_followups"
      (tenant_id,enterprise_id,id,original_refund_id,successor_refund_id,operation_id,confirmed_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.original.id},${value.successor.id},${value.operationId},
        ${new Date(value.confirmedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (count !== 1) settlementConflict("退款后继不可变记录未完整保存");
  }
  operation(operationId: string) { return this.operations.operation(operationId); }
  saveReceipt(value: StoredRefundFollowupReceipt) { return this.operations.saveReceipt(value); }
}
