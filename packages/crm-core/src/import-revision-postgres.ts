/** 只追加原行修订。最新修订按同一批次锁观察，普通执行状态写入不能改变修订指针。 */
import { createHash } from "node:crypto";
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmImportRowCorrectionSchema, type CrmImportStoredRow } from "./import-contracts";
import { CrmImportStoredRowRevisionSchema, type CrmImportStoredRowRevision } from "./import-revision-contracts";

export const crmImportRevisionOperation = (batchId: string, revisionId: string) => "imr_" + createHash("sha256")
  .update(JSON.stringify([batchId, revisionId])).digest("hex").slice(0, 32);
export function crmImportRevisionFingerprint(batchId: string, value: CrmImportStoredRowRevision) {
  return requestFingerprint({ batchId, previewId: value.previewId, id: value.id, parentId: value.parentId ?? null,
    rowNumber: value.rowNumber, rootOperationId: value.rootOperationId, rootFingerprint: value.rootFingerprint,
    rowKey: value.row.rowKey, intent: value.row.intent, dependencies: value.row.dependencies, dependencyInputs: value.dependencyInputs });
}
export function crmImportCorrectionSummary(value: CrmImportStoredRowRevision, visible: boolean) {
  return CrmImportRowCorrectionSchema.parse({ id: value.id, revision: value.revision, parentId: value.parentId,
    operationId: value.row.operationId, fingerprint: value.row.fingerprint, rowKey: value.row.rowKey, recordType: value.row.recordType,
    at: value.at, reason: visible ? value.reason : undefined });
}
function uniqueRows(rows: readonly CrmImportStoredRow[]) {
  const byKey = new Map<string, CrmImportStoredRow | null>();
  for (const row of rows) {
    if (row.rowKey) byKey.set(row.rowKey, byKey.has(row.rowKey) ? null : row);
  }
  return byKey;
}

/** 只在本次锁定的批次内复用。引用必须唯一，父行修订后由子行显式确认新操作号与指纹。 */
export function indexCrmImportDependencies(originals: readonly CrmImportStoredRow[], effective: readonly CrmImportStoredRow[]) {
  const frozen = uniqueRows(originals);
  const current = originals === effective ? frozen : uniqueRows(effective);
  return {
    parentNumber(key: string) { return current.get(key)?.rowNumber; },
    matches(row: CrmImportStoredRow, revision?: CrmImportStoredRowRevision) {
      if (revision && revision.dependencyInputs.length !== row.dependencies.length) return false;
      if (row.dependencies.length > 1 && new Set(row.dependencies).size !== row.dependencies.length) return false;
      return row.dependencies.every(key => {
        const parent = current.get(key);
        if (!parent) return false;
        const input = revision ? revision.dependencyInputs.find(value => value.rowNumber === parent.rowNumber) : frozen.get(key);
        return input?.rowNumber === parent.rowNumber && input.operationId === parent.operationId && input.fingerprint === parent.fingerprint;
      });
    }
  };
}
type Indexed = { id: string; rowNumber: number | bigint; revision: number | bigint; parentId: string | null;
  rootOperationId: string; domainOperationId: string; fingerprint: string; value: unknown; parentRevision: number | bigint | null; previousId: string | null };
export class PostgresCrmImportRevisionRepository<Tx extends CoreHostSqlTransaction> {
  constructor(readonly tx: Tx, readonly tenantId: string, readonly batchId: string, readonly ownerId: string) {}
  private decode(previewId: string, indexed: Indexed): CrmImportStoredRowRevision {
    const value = CrmImportStoredRowRevisionSchema.parse(typeof indexed.value === "string" ? JSON.parse(indexed.value) : indexed.value);
    if (value.id !== indexed.id || value.previewId !== previewId || value.rowNumber !== Number(indexed.rowNumber)
      || value.row.rowNumber !== value.rowNumber || value.revision !== Number(indexed.revision) || value.actorId !== this.ownerId
      || (value.parentId ?? null) !== indexed.parentId || value.rootOperationId !== indexed.rootOperationId
      || value.row.operationId !== indexed.domainOperationId || value.row.fingerprint !== indexed.fingerprint
      || value.row.operationId !== crmImportRevisionOperation(this.batchId, value.id) || value.row.fingerprint !== crmImportRevisionFingerprint(this.batchId, value)
      || !value.row.rowKey || value.row.recordType === "invalid" || value.row.state !== "pending" || !value.row.intent || value.row.issues.length
      || value.row.result || value.row.correction || value.row.redacted || (value.revision === 1) !== !value.parentId
      || value.parentId && (Number(indexed.parentRevision) !== value.revision - 1 || indexed.previousId !== value.parentId)
      || new Set(value.dependencyInputs.map(input => input.rowNumber)).size !== value.dependencyInputs.length)
      throw new CrmError("state_conflict", "原行修订、父修订或领域操作与索引不一致");
    return value;
  }
  async latest(previewId: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>`
      SELECT id,"rowNumber",revision,"parentId","rootOperationId","domainOperationId",fingerprint,value,"parentRevision","previousId" FROM (
        SELECT id,"row_number" AS "rowNumber",revision,"parent_id" AS "parentId","root_operation_id" AS "rootOperationId",
          "domain_operation_id" AS "domainOperationId",fingerprint,value,
          LAG(revision) OVER (PARTITION BY "row_number" ORDER BY revision) AS "parentRevision",
          LAG(id) OVER (PARTITION BY "row_number" ORDER BY revision) AS "previousId",
          ROW_NUMBER() OVER (PARTITION BY "row_number" ORDER BY revision DESC) AS "rankPosition"
        FROM "crm_import_row_revisions" WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "preview_id"=${previewId}
      ) revisions WHERE "rankPosition"=1 ORDER BY "rowNumber"`;
    if (rows.length > 500) throw new CrmError("state_conflict", "原行修订超出冻结批次范围");
    return new Map(rows.map(row => { const value = this.decode(previewId, row); return [value.rowNumber, value]; }));
  }
  async effective(previewId: string, originals: CrmImportStoredRow[]) {
    const revisions = await this.latest(previewId);
    for (const [number, value] of revisions) {
      const original = originals[number - 1];
      if (!original || original.rowNumber !== number || original.operationId !== value.rootOperationId || original.fingerprint !== value.rootFingerprint)
        throw new CrmError("state_conflict", "行修订不属于原冻结行");
    }
    return { revisions, rows: originals.map(row => revisions.get(row.rowNumber)?.row ?? row) };
  }
  async append(value: CrmImportStoredRowRevision) {
    const row = CrmImportStoredRowRevisionSchema.parse(value);
    if (row.actorId !== this.ownerId || row.row.operationId !== crmImportRevisionOperation(this.batchId, row.id)
      || row.row.fingerprint !== crmImportRevisionFingerprint(this.batchId, row)) throw new CrmError("state_conflict", "修订没有绑定当前原行和领域操作");
    await this.tx.$executeRaw`INSERT INTO "crm_import_row_revisions" ("tenant_id","batch_id","preview_id","row_number",id,revision,"parent_id",
      "root_operation_id","domain_operation_id",fingerprint,value) VALUES (${this.tenantId},${this.batchId},${row.previewId},${row.rowNumber},${row.id},${row.revision},
        ${row.parentId ?? null},${row.rootOperationId},${row.row.operationId},${row.row.fingerprint},CAST(${JSON.stringify(row)} AS JSONB))`;
  }
  async history(previewId: string, rowNumber: number, before: number | undefined, limit: number) {
    const found = await this.tx.$queryRaw<Indexed[]>(sql`
      SELECT id,"rowNumber",revision,"parentId","rootOperationId","domainOperationId",fingerprint,value,"parentRevision","previousId" FROM (
        SELECT id,"row_number" AS "rowNumber",revision,"parent_id" AS "parentId","root_operation_id" AS "rootOperationId",
          "domain_operation_id" AS "domainOperationId",fingerprint,value,
          LAG(revision) OVER (ORDER BY revision) AS "parentRevision",LAG(id) OVER (ORDER BY revision) AS "previousId"
        FROM "crm_import_row_revisions" WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${this.batchId} AND "preview_id"=${previewId} AND "row_number"=${rowNumber}
      ) revisions ${before ? sql`WHERE revision<${before}` : empty} ORDER BY revision DESC LIMIT ${limit + 1}`);
    const rows = found.slice(0, limit).map(row => this.decode(previewId, row));
    return { rows, next: found.length > limit ? rows.at(-1)?.revision : undefined };
  }
}
