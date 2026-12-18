/** 同一原租户锁内的逐行对账CAS、不可变往返及冲减归属；不创建事务或写入资金账。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { StatementDisputeEvent, type StatementDisputeRecord, type StoredStatementDisputeReceipt } from "./contracts";
import { assertStatementDispute, assertStatementDisputeTransition, disputeConflict } from "./integrity";
import { createStatementDisputeOperations, type StatementDisputeAudit } from "./operations";
import type { StatementDisputeRepository } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { statementId: string; revision: number | bigint; state: string; body: unknown };
type EventRow = { statementId: string; revision: number | bigint; operationId: string; action: string; body: unknown };
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export class PostgresStatementDisputeRepository implements StatementDisputeRepository {
  private readonly operations: ReturnType<typeof createStatementDisputeOperations>;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean, audit: StatementDisputeAudit) {
    this.operations = createStatementDisputeOperations(tx, tenantId, writable, audit);
  }
  private decode(row: Row, enterpriseId: string) {
    const value = assertStatementDispute(json(row.body));
    if (value.id !== row.statementId || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId
      || value.revision !== Number(row.revision) || value.state !== row.state) disputeConflict("逐行对账索引与原正文范围不一致");
    return value;
  }
  private decodeEvent(row: EventRow, enterpriseId: string) {
    const event = StatementDisputeEvent.parse(json(row.body)), value = assertStatementDispute(event.record);
    if (event.statementId !== row.statementId || value.id !== event.statementId || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId
      || event.revision !== Number(row.revision) || value.revision !== event.revision || event.operationId !== row.operationId
      || value.lastOperationId !== event.operationId || event.action !== row.action) disputeConflict("逐行对账历史索引与不可变正文不一致");
    return event;
  }
  async get(enterpriseId: string, statementId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT statement_id AS "statementId",revision,state,body FROM "multimodal_statement_reviews"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND statement_id=${statementId}`);
    if (rows.length > 1) disputeConflict("原账单逐行对账记录重复"); return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async chargeRecords(enterpriseId: string, chargeId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT review.statement_id AS "statementId",review.revision,review.state,review.body
      FROM "multimodal_statement_reviews" review INNER JOIN "multimodal_statement_review_items" item
        ON item.tenant_id=review.tenant_id AND item.enterprise_id=review.enterprise_id AND item.statement_id=review.statement_id
      WHERE review.tenant_id=${this.tenantId} AND review.enterprise_id=${enterpriseId} AND item.charge_id=${chargeId} ORDER BY review.statement_id`);
    return rows.map(row => this.decode(row, enterpriseId));
  }
  async adjustmentOwner(enterpriseId: string, adjustmentId: string) {
    const rows = await this.tx.$queryRaw<Array<{ statementId: string; chargeId: string }>>(mmSql`SELECT statement_id AS "statementId",charge_id AS "chargeId"
      FROM "multimodal_statement_review_credits" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND adjustment_id=${adjustmentId}`);
    if (rows.length > 1) disputeConflict("同一原冲减被重复归入账单答复"); return rows[0];
  }
  async event(enterpriseId: string, statementId: string, revision: number) {
    const rows = await this.tx.$queryRaw<EventRow[]>(mmSql`SELECT statement_id AS "statementId",revision,operation_id AS "operationId",action,body
      FROM "multimodal_statement_review_events" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
        AND statement_id=${statementId} AND revision=${revision}`);
    if (rows.length > 1) disputeConflict("原逐行对账历史修订重复"); return rows[0] && this.decodeEvent(rows[0], enterpriseId);
  }
  async history(enterpriseId: string, statementId: string, offset: number, limit: number) {
    const rows = await this.tx.$queryRaw<Array<EventRow & { total: number | bigint }>>(mmSql`WITH history AS (
      SELECT * FROM "multimodal_statement_review_events" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND statement_id=${statementId})
      SELECT page.statement_id AS "statementId",page.revision,page.operation_id AS "operationId",page.action,page.body,totals.total
      FROM (SELECT COUNT(*)::int AS total FROM history) totals LEFT JOIN
        (SELECT * FROM history ORDER BY revision DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.revision DESC`);
    if (!rows.length) disputeConflict("原逐行对账历史缺少同范围总数");
    const total = Number(rows[0].total), selected = rows.filter(row => row.statementId !== null);
    if (!Number.isSafeInteger(total) || total < 0 || selected.length !== Math.min(limit, Math.max(0, total - offset))
      || rows.some(row => Number(row.total) !== total) || new Set(selected.map(row => Number(row.revision))).size !== selected.length)
      disputeConflict("原逐行对账历史分页不完整");
    return { total, rows: selected.map(row => this.decodeEvent(row, enterpriseId)) };
  }
  async save(input: StatementDisputeRecord, expectedRevision: number, rawEvent: StatementDisputeEvent) {
    if (!this.writable || input.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可保存逐行对账记录");
    const value = assertStatementDispute(input), event = StatementDisputeEvent.parse(rawEvent), previous = await this.get(value.enterpriseId, value.id);
    if ((previous?.revision ?? 0) !== expectedRevision) throw new MultimodalError("revision_conflict", "逐行对账已被其他办理更新");
    assertStatementDisputeTransition(previous, value, event.action);
    if (event.statementId !== value.id || event.revision !== value.revision || event.operationId !== value.lastOperationId
      || requestFingerprint(event.record) !== requestFingerprint(value)) disputeConflict("逐行对账与本次不可变历史不一致");
    if (!previous) {
      const count = await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_statement_reviews"
        (tenant_id,enterprise_id,statement_id,revision,state,created_at,updated_at,body)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.revision},${value.state},${new Date(value.createdAt)},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
      if (count !== 1) disputeConflict("原逐行对账未完整保存");
      for (const line of value.lines) await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_statement_review_items" (tenant_id,enterprise_id,statement_id,charge_id)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${line.chargeId})`);
    } else {
      const count = await this.tx.$executeRaw(mmSql`UPDATE "multimodal_statement_reviews" SET revision=${value.revision},state=${value.state},
        updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND statement_id=${value.id} AND revision=${expectedRevision}`);
      if (count !== 1) throw new MultimodalError("revision_conflict", "原逐行对账并发更新冲突");
    }
    for (const line of value.lines) for (const credit of line.credits) if (!previous?.lines.some(item => item.credits.some(saved => saved.id === credit.id))) {
      const owner = await this.adjustmentOwner(value.enterpriseId, credit.id);
      if (owner) disputeConflict("原冲减已用于其他账单答复");
      await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_statement_review_credits" (tenant_id,enterprise_id,adjustment_id,statement_id,charge_id)
        VALUES (${this.tenantId},${value.enterpriseId},${credit.id},${value.id},${line.chargeId})`);
    }
    await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_statement_review_events" (tenant_id,enterprise_id,statement_id,revision,operation_id,action,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.revision},${event.operationId},${event.action},CAST(${JSON.stringify(event)} AS JSONB))`);
  }
  operation(id: string) { return this.operations.operation(id); }
  saveReceipt(receipt: StoredStatementDisputeReceipt) { return this.operations.saveReceipt(receipt); }
}
