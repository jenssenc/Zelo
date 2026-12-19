/** 仅以调用方原Native保存当前待办和不可变版本；草稿表由中心迁移，不在运行时建表或执行迁移。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { InvoiceRedCorrectionTask, InvoiceRedCorrectionTaskEvent, RedTaskQuery } from "./contracts";
import type { InvoiceRedTaskRepository } from "./ports";
type Row = { id: string; revision: bigint | number; state: string; source_fingerprint: string; body: unknown };
const conflict = (message: string): never => { throw new MultimodalError("revision_conflict", message); };
export class PostgresInvoiceRedTaskRepository implements InvoiceRedTaskRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode(row: Row, enterpriseId: string) {
    const value = InvoiceRedCorrectionTask.parse(row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.id !== row.id || value.revision !== Number(row.revision)
      || value.state !== row.state || value.current.sourceFingerprint !== row.source_fingerprint) throw new Error("红冲待办索引与正文不一致");
    return value;
  }
  async get(enterpriseId: string, chargeId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,state,source_fingerprint,body FROM "multimodal_invoice_red_tasks"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${chargeId}`);
    if (rows.length > 1) throw new Error("红冲待办原费用索引重复");
    return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async candidates(enterpriseId: string, input: RedTaskQuery) {
    const query = RedTaskQuery.parse(input), predicate = sql`tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
      ${query.state ? sql`AND state=${query.state}` : empty}
      ${query.business ? sql`AND business_kind=${query.business.kind} AND business_id=${query.business.id}` : empty}`;
    const rows = await this.tx.$queryRaw<Array<{ total: bigint | number } & (Row | { id: null })>>(sql`WITH candidates AS (
      SELECT id,revision,state,source_fingerprint,body,created_at FROM "multimodal_invoice_red_tasks" WHERE ${predicate})
      SELECT counted.total,page.id,page.revision,page.state,page.source_fingerprint,page.body FROM (SELECT COUNT(*)::int AS total FROM candidates) counted
      LEFT JOIN (SELECT * FROM candidates ORDER BY created_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page.created_at DESC,page.id DESC`);
    if (!rows.length) throw new Error("红冲待办缺少原范围计数");
    const total = Number(rows[0].total); if (!Number.isSafeInteger(total) || total < 0) throw new Error("红冲待办计数超出精度");
    if (rows.some(row => Number(row.total) !== total) || rows.some(row => row.id === null) && (rows.length !== 1 || query.offset < total))
      throw new Error("红冲待办原范围计数或空页不一致");
    return { rows: rows.filter((row): row is Row & { total: bigint | number } => row.id !== null).map(row => this.decode(row, enterpriseId)), total };
  }
  async history(enterpriseId: string, chargeId: string) {
    const rows = await this.tx.$queryRaw<Array<{ task_id: string; revision: bigint | number; body: unknown }>>(sql`SELECT task_id,revision,body
      FROM "multimodal_invoice_red_task_events" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND task_id=${chargeId} ORDER BY revision`);
    return rows.map(row => {
      const value = InvoiceRedCorrectionTaskEvent.parse(row.body);
      if (value.taskId !== chargeId || value.taskId !== row.task_id || value.revision !== Number(row.revision)
        || value.record.tenantId !== this.tenantId || value.record.enterpriseId !== enterpriseId) throw new Error("红冲待办历史索引与正文不一致");
      return value;
    });
  }
  async save(input: InvoiceRedCorrectionTask, expectedRevision: number, rawEvent: InvoiceRedCorrectionTaskEvent) {
    const value = InvoiceRedCorrectionTask.parse(input), event = InvoiceRedCorrectionTaskEvent.parse(rawEvent);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能登记红冲待办");
    if (value.revision !== expectedRevision + 1 || event.taskId !== value.id || event.revision !== value.revision
      || event.operationId !== value.lastOperationId || requestFingerprint(event.record) !== requestFingerprint(value)) return conflict("红冲待办与原历史修订不一致");
    const previous = await this.get(value.enterpriseId, value.id);
    if ((previous?.revision ?? 0) !== expectedRevision) return conflict("红冲待办修订已变化");
    const kind = !previous ? "opened" : previous.state !== value.state ? value.state === "resolved" ? "resolved" : "reopened" : "updated";
    if (event.kind !== kind || !previous && (value.originOperationId !== value.lastOperationId || value.state !== "pending"
      || requestFingerprint(value.origin) !== requestFingerprint(value.current))) return conflict("红冲待办首次来源或状态事件不一致");
    if (previous && requestFingerprint({ ...previous, current: value.current, state: value.state, revision: value.revision,
      lastOperationId: value.lastOperationId, updatedBy: value.updatedBy, updatedAt: value.updatedAt, resolvedAt: value.resolvedAt }) !== requestFingerprint(value))
      throw new MultimodalError("state_conflict", "红冲待办初次来源、主体和原操作不能覆盖");
    if (!previous) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_red_tasks"
      (tenant_id,enterprise_id,id,business_kind,business_id,state,revision,source_fingerprint,created_at,updated_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.current.business.kind},${value.current.business.id},${value.state},${value.revision},
        ${value.current.sourceFingerprint},${new Date(value.createdAt)},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const count = await this.tx.$executeRaw(sql`UPDATE "multimodal_invoice_red_tasks" SET state=${value.state},revision=${value.revision},source_fingerprint=${value.current.sourceFingerprint},
        updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB) WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (count !== 1) return conflict("红冲待办并发更新冲突");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_red_task_events" (tenant_id,enterprise_id,task_id,revision,operation_id,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.revision},${event.operationId},CAST(${JSON.stringify(event)} AS JSONB))`);
  }
}
