/** 原事务保存预收用途与不可变历史；不运行迁移，不更新原银行收款或运输合同。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { PrepaidCarryover, PrepaidEvent, type PrepaidSelection } from "./contracts";
import type { PrepaidOperations, PrepaidRepository, StoredPrepaidReceipt } from "./ports";
import { assertPrepaidIntegrity, assertPrepaidTransition, prepaidConflict } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { id: string; revision: number | bigint; customer_id: string; movement_id: string;
  business_kind: string; business_id: string; proposal_fingerprint: string; state: string; body: unknown };
export class PostgresPrepaidRepository implements PrepaidRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: PrepaidOperations) {
    if (!tx || "$transaction" in tx) throw new MultimodalError("denied", "预收用途只能参加原Native事务");
  }
  private decode(row: Row, enterpriseId: string) {
    const value = assertPrepaidIntegrity(PrepaidCarryover.parse(row.body));
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.revision !== Number(row.revision)
      || value.customerId !== row.customer_id || value.plan.movementId !== row.movement_id || value.plan.business.kind !== row.business_kind
      || value.plan.business.id !== row.business_id || value.proposalFingerprint !== row.proposal_fingerprint || value.state !== row.state)
      throw new Error("原预收用途索引与正文不一致");
    return value;
  }
  async get(enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,revision,customer_id,movement_id,business_kind,business_id,proposal_fingerprint,state,body
      FROM "multimodal_prepaid_carryovers" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    if (rows.length > 1) throw new Error("原预收用途主键重复"); return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async forProposal(enterpriseId: string, movementId: string, proposalFingerprint: string) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,revision,customer_id,movement_id,business_kind,business_id,proposal_fingerprint,state,body
      FROM "multimodal_prepaid_carryovers" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
      AND movement_id=${movementId} AND proposal_fingerprint=${proposalFingerprint}`);
    if (rows.length > 1) throw new Error("原预收同源方案重复"); return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async movementRecords(enterpriseId: string, movementId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,revision,customer_id,movement_id,business_kind,business_id,proposal_fingerprint,state,body
      FROM "multimodal_prepaid_carryovers" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND movement_id=${movementId} ORDER BY id`);
    return rows.map(row => this.decode(row, enterpriseId));
  }
  async businessRecords(enterpriseId: string, customerId: string, business: PrepaidSelection["business"]) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,revision,customer_id,movement_id,business_kind,business_id,proposal_fingerprint,state,body
      FROM "multimodal_prepaid_carryovers" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
      AND customer_id=${customerId} AND business_kind=${business.kind} AND business_id=${business.id} ORDER BY created_at DESC,id DESC`);
    return rows.map(row => this.decode(row, enterpriseId));
  }
  async history(enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<Array<{ carryover_id: string; revision: number | bigint; operation_id: string; action: string; body: unknown }>>(mmSql`
      SELECT carryover_id,revision,operation_id,action,body FROM "multimodal_prepaid_events"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND carryover_id=${id} ORDER BY revision`);
    return rows.map(row => {
      const value = PrepaidEvent.parse(row.body);
      if (value.carryoverId !== id || value.carryoverId !== row.carryover_id || value.revision !== Number(row.revision)
        || value.operationId !== row.operation_id || value.action !== row.action || value.record.tenantId !== this.tenantId
        || value.record.enterpriseId !== enterpriseId || value.record.id !== id || value.record.revision !== value.revision
        || value.record.lastOperationId !== value.operationId) throw new Error("原预收用途历史索引与正文不符");
      assertPrepaidIntegrity(value.record); return value;
    });
  }
  async save(input: PrepaidCarryover, expectedRevision: number, rawEvent: PrepaidEvent) {
    const value = assertPrepaidIntegrity(input), event = PrepaidEvent.parse(rawEvent);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不可保存预收用途");
    if (value.revision !== expectedRevision + 1 || event.carryoverId !== value.id || event.revision !== value.revision
      || event.operationId !== value.lastOperationId || requestFingerprint(event.record) !== requestFingerprint(value)) prepaidConflict("原预收用途与历史修订不一致");
    const previous = await this.get(value.enterpriseId, value.id);
    if ((previous?.revision ?? 0) !== expectedRevision) throw new MultimodalError("revision_conflict", "原预收用途修订已变化");
    assertPrepaidTransition(previous, value, event.action);
    if (!previous) await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_prepaid_carryovers"
      (tenant_id,enterprise_id,id,customer_id,movement_id,business_kind,business_id,proposal_fingerprint,state,revision,created_at,updated_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.customerId},${value.plan.movementId},${value.plan.business.kind},${value.plan.business.id},
        ${value.proposalFingerprint},${value.state},${value.revision},${new Date(value.createdAt)},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const count = await this.tx.$executeRaw(mmSql`UPDATE "multimodal_prepaid_carryovers" SET state=${value.state},revision=${value.revision},
        updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (count !== 1) throw new MultimodalError("revision_conflict", "原预收用途并发更新冲突");
    }
    await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_prepaid_events" (tenant_id,enterprise_id,carryover_id,revision,operation_id,action,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.revision},${event.operationId},${event.action},CAST(${JSON.stringify(event)} AS JSONB))`);
  }
  operation(id: string) { return this.original.operation(id); }
  saveReceipt(value: StoredPrepaidReceipt) {
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不可保存预收原收据");
    return this.original.saveReceipt(value);
  }
}
