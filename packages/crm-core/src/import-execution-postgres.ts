/** 原预览保持不变；逐行占用、结果和停止委托在同一租户/批次锁内保存。
 * 领域收据和 committed 行同事务，核未知时以原行锁撤销旧占用，不按超时推断可重发。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError } from "./contracts";
import { CrmImportExecutionSummarySchema, CrmImportCountsSchema, type CrmImportBatch, type CrmImportCounts,
  type CrmImportStoredRow } from "./import-contracts";
import { CrmImportExecutionRowSchema, CrmImportExecutionSchema, type CrmImportExecution, type CrmImportExecutionRow } from "./import-execution-contracts";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export function crmImportExecutionSummary(run: CrmImportExecution) {
  const { tenantId: _tenant, batchId: _batch, ownerId: _owner, contentHash: _source, mappingHash: _mapping,
    submittedOperationId: _operation, bindingId: _binding, bindingRevision: _revision, ...summary } = run;
  return CrmImportExecutionSummarySchema.parse(summary);
}
export function crmImportExecutionBatchState(run: CrmImportExecution): CrmImportBatch["state"] {
  if (run.counts.unknown || run.state === "stopped" && run.counts.processing) return "reconciling";
  if (run.state === "stopped") return "stopped";
  if (run.state === "active") return "running";
  return run.counts.committed === Object.values(run.counts).reduce((n, count) => n + count, 0) ? "completed" : "partial";
}

export class PostgresCrmImportExecutionRepository<Tx extends CoreHostSqlTransaction> {
  constructor(readonly tx: Tx, readonly tenantId: string, readonly batchId: string, readonly ownerId: string) {}
  async run(id: string): Promise<CrmImportExecution> {
    const rows = await this.tx.$queryRaw<Array<{ id: string; previewId: string; ownerId: string; revision: number | bigint; state: string; value: unknown }>>`
      SELECT id,"preview_id" AS "previewId","owner_id" AS "ownerId",revision,state,value FROM "crm_import_executions"
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND id=${id} AND "owner_id"=${this.ownerId} FOR UPDATE`;
    const row = rows[0]; if (!row) throw new CrmError("not_found", "原导入执行不在当前本人批次范围");
    const value = CrmImportExecutionSchema.parse(json(row.value));
    if (value.tenantId !== this.tenantId || value.batchId !== this.batchId || value.id !== row.id || value.ownerId !== row.ownerId
      || value.ownerId !== this.ownerId || value.previewId !== row.previewId || value.revision !== Number(row.revision)
      || value.state !== row.state || (value.state === "stopped") !== Boolean(value.stopReason))
      throw new CrmError("state_conflict", "原导入委托与索引不一致");
    return value;
  }
  async create(run: CrmImportExecution, originals: CrmImportStoredRow[], rows = originals, corrections = new Map<number, string>()) {
    const value = CrmImportExecutionSchema.parse(run);
    if (value.tenantId !== this.tenantId || value.ownerId !== this.ownerId || value.batchId !== this.batchId || value.revision !== 1
      || value.state !== "active" || value.stopReason || rows.length !== originals.length
      || rows.length !== Object.values(value.counts).reduce((n, c) => n + c, 0))
      throw new CrmError("state_conflict", "导入委托缺少原冻结行或当前主体");
    await this.tx.$executeRaw`INSERT INTO "crm_import_executions" ("tenant_id","batch_id",id,"preview_id","owner_id",revision,state,value)
      VALUES (${this.tenantId},${this.batchId},${value.id},${value.previewId},${this.ownerId},${value.revision},${value.state},CAST(${JSON.stringify(value)} AS JSONB))`;
    for (const [index, row] of rows.entries()) {
      const original = originals[index];
      if (original.rowNumber !== row.rowNumber) throw new CrmError("state_conflict", "修订不能改换原行位置");
      const fact = CrmImportExecutionRowSchema.parse({ rowNumber: row.rowNumber, operationId: original.operationId, fingerprint: original.fingerprint,
        correctionId: corrections.get(row.rowNumber), state: row.state, revision: 1, issues: row.issues, updatedAt: value.startedAt });
      if (!["pending", "rejected", "dependency_unmet"].includes(fact.state)) throw new CrmError("state_conflict", "原预览不是未执行的行事实");
      await this.tx.$executeRaw`INSERT INTO "crm_import_execution_rows" ("tenant_id","batch_id","execution_id","row_number",revision,state,"claim_id",value)
        VALUES (${this.tenantId},${this.batchId},${value.id},${fact.rowNumber},${fact.revision},${fact.state},NULL,CAST(${JSON.stringify(fact)} AS JSONB))`;
    }
  }
  async updateRun(previous: CrmImportExecution, value: CrmImportExecution) {
    const next = CrmImportExecutionSchema.parse(value);
    if (next.tenantId !== this.tenantId || next.ownerId !== this.ownerId || next.batchId !== this.batchId || next.id !== previous.id
      || next.previewId !== previous.previewId || next.version !== previous.version || next.contentHash !== previous.contentHash
      || next.mappingHash !== previous.mappingHash || next.submittedOperationId !== previous.submittedOperationId || next.startedAt !== previous.startedAt
      || next.bindingId !== previous.bindingId || ![previous.revision, previous.revision + 1].includes(next.revision)
      || next.bindingRevision !== previous.bindingRevision && (next.revision !== previous.revision + 1 || next.state !== "active"))
      throw new CrmError("state_conflict", "导入执行不能改换原输入、主体或执行版本");
    const changed = await this.tx.$executeRaw`UPDATE "crm_import_executions" SET revision=${next.revision},state=${next.state},value=CAST(${JSON.stringify(next)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND id=${next.id} AND "owner_id"=${this.ownerId} AND revision=${previous.revision}`;
    if (changed !== 1) throw new CrmError("revision_conflict", "导入执行控制已变化");
  }
  private decodeRow(row: { rowNumber: number | bigint; revision: number | bigint; state: string; claimId: string | null; value: unknown }) {
    const value = CrmImportExecutionRowSchema.parse(json(row.value));
    if (value.rowNumber !== Number(row.rowNumber) || value.revision !== Number(row.revision) || value.state !== row.state
      || (value.claimId ?? null) !== row.claimId || ["processing", "unknown"].includes(value.state) !== Boolean(value.claimId)
      || ["processing", "unknown"].includes(value.state) && !value.action || (value.state === "committed") !== Boolean(value.result)
      || value.notCommitted && !["cancelled", "rejected"].includes(value.state))
      throw new CrmError("state_conflict", "原导入行占用或结果不一致");
    return value;
  }
  async rows(executionId: string): Promise<CrmImportExecutionRow[]> {
    const rows = await this.tx.$queryRaw<Array<{ rowNumber: number | bigint; revision: number | bigint; state: string; claimId: string | null; value: unknown }>>`
      SELECT "row_number" AS "rowNumber",revision,state,"claim_id" AS "claimId",value FROM "crm_import_execution_rows"
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "execution_id"=${executionId} ORDER BY "row_number" FOR UPDATE`;
    if (!rows.length || rows.length > 500) throw new CrmError("state_conflict", "原导入执行缺完整行事实");
    return rows.map(row => this.decodeRow(row));
  }
  async row(executionId: string, number: number): Promise<CrmImportExecutionRow> {
    const rows = await this.tx.$queryRaw<Array<{ rowNumber: number | bigint; revision: number | bigint; state: string; claimId: string | null; value: unknown }>>`
      SELECT "row_number" AS "rowNumber",revision,state,"claim_id" AS "claimId",value FROM "crm_import_execution_rows"
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "execution_id"=${executionId} AND "row_number"=${number} FOR UPDATE`;
    if (!rows[0]) throw new CrmError("state_conflict", "原导入执行行不存在"); return this.decodeRow(rows[0]);
  }
  async updateRow(executionId: string, previous: CrmImportExecutionRow, value: CrmImportExecutionRow) {
    const next = CrmImportExecutionRowSchema.parse(value);
    if (next.rowNumber !== previous.rowNumber || next.operationId !== previous.operationId || next.fingerprint !== previous.fingerprint
      || next.correctionId !== previous.correctionId
      || next.revision !== previous.revision + 1 || next.revision > Number.MAX_SAFE_INTEGER)
      throw new CrmError("state_conflict", "原导入行不能更换操作号或内容指纹");
    const changed = await this.tx.$executeRaw`UPDATE "crm_import_execution_rows" SET revision=${next.revision},state=${next.state},"claim_id"=${next.claimId ?? null},value=CAST(${JSON.stringify(next)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "execution_id"=${executionId} AND "row_number"=${next.rowNumber}
        AND revision=${previous.revision} AND state=${previous.state} AND "claim_id" IS NOT DISTINCT FROM ${previous.claimId ?? null}`;
    if (changed !== 1) throw new CrmError("revision_conflict", "原导入行占用已变化");
  }
  async reviseRow(executionId: string, previous: CrmImportExecutionRow, correctionId: string, at: string) {
    if (!["rejected", "dependency_unmet"].includes(previous.state) || previous.claimId || previous.result
      || previous.action && previous.notCommitted !== "transaction_fenced") throw new CrmError("state_conflict", "只能修订已确定未提交的拒绝行");
    const claims = await this.tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_import_row_attempts"
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "execution_id"=${executionId}
        AND "row_number"=${previous.rowNumber} AND state='claimed' FOR UPDATE`;
    if (claims.length) throw new CrmError("state_conflict", "原行仍有未核定派发占用，不能换修订");
    const next = CrmImportExecutionRowSchema.parse({ ...previous, correctionId, revision: previous.revision + 1, state: "cancelled",
      issues: [], action: undefined, claimId: undefined, recoverAfter: undefined, result: undefined, notCommitted: "not_dispatched", updatedAt: at });
    // 这是唯一可改变修订指针的写口；保留根操作号，修改后持久停止，明确继续才会派发新意图。
    const changed = await this.tx.$executeRaw`UPDATE "crm_import_execution_rows" SET revision=${next.revision},state=${next.state},value=CAST(${JSON.stringify(next)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "execution_id"=${executionId} AND "row_number"=${previous.rowNumber}
        AND revision=${previous.revision} AND state=${previous.state} AND "claim_id" IS NULL`;
    if (changed !== 1) throw new CrmError("revision_conflict", "原拒绝行已经变化");
    return next;
  }
  async counts(executionId: string, expected: number): Promise<CrmImportCounts> {
    const rows = await this.tx.$queryRaw<Array<{ state: string; count: bigint | number }>>`
      SELECT state,COUNT(*)::int AS count FROM "crm_import_execution_rows"
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "execution_id"=${executionId} GROUP BY state`;
    const result: CrmImportCounts = { pending: 0, processing: 0, committed: 0, rejected: 0, dependency_unmet: 0, unknown: 0, cancelled: 0 };
    for (const row of rows) { if (!Object.hasOwn(result, row.state)) throw new CrmError("state_conflict", "原导入行存在未知状态");
      result[row.state as keyof CrmImportCounts] = Number(row.count); }
    const counts = CrmImportCountsSchema.parse(result);
    if (Object.values(counts).reduce((n, c) => n + c, 0) !== expected) throw new CrmError("state_conflict", "逐行结果与原预览总数不一致");
    return counts;
  }
  async control(executionId: string, operationId: string, revision: number, value: unknown) {
    await this.tx.$executeRaw`INSERT INTO "crm_import_execution_controls" ("tenant_id","batch_id","execution_id","operation_id",revision,value)
      VALUES (${this.tenantId},${this.batchId},${executionId},${operationId},${revision},CAST(${JSON.stringify(value)} AS JSONB))`;
  }
  async claim(executionId: string, row: CrmImportExecutionRow) {
    if (!row.claimId || !row.action || row.state !== "processing") throw new CrmError("state_conflict", "导入派发缺原行占用");
    await this.tx.$executeRaw`INSERT INTO "crm_import_row_attempts" ("tenant_id","batch_id","execution_id","row_number",id,state,value)
      VALUES (${this.tenantId},${this.batchId},${executionId},${row.rowNumber},${row.claimId},'claimed',CAST(${JSON.stringify({
        operationId: row.operationId, fingerprint: row.fingerprint, action: row.action, claimedAt: row.updatedAt, executor: "crm-import-worker" })} AS JSONB))`;
  }
  async resolveClaim(executionId: string, previous: CrmImportExecutionRow, state: "committed" | "not_committed", at: string) {
    if (!previous.claimId || !previous.action) throw new CrmError("state_conflict", "原导入占用不存在");
    const changed = await this.tx.$executeRaw`UPDATE "crm_import_row_attempts" SET state=${state},value="jsonb_set"("jsonb_set"(value, '{resolution}', "to_jsonb"(${state}), TRUE), '{resolvedAt}', "to_jsonb"(${at}), TRUE)
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "execution_id"=${executionId} AND "row_number"=${previous.rowNumber}
        AND id=${previous.claimId} AND state='claimed'`;
    if (changed !== 1) throw new CrmError("state_conflict", "原导入占用已被核定或缺失");
  }
}
