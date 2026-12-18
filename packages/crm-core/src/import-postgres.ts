/** 批次、冻结源、预览行与原收据在同一当前授权事务内保存。旧预览保留，替换源不覆盖旧行意图。 */
import { sqltag as sql, empty } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmImportBatchSchema, CrmImportPreviewSchema, CrmImportSourceSchema, CrmImportStoredRowSchema, CrmImportReceiptSchema,
  type CrmImportBatch, type CrmImportPreview, type CrmImportSource, type CrmImportStoredRow, type CrmImportReceipt } from "./import-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export interface CrmStoredImportReceipt { actorId: string; fingerprint: string; receipt: CrmImportReceipt }
export class PostgresCrmImportRepository<Tx extends CoreHostSqlTransaction> {
  constructor(readonly tx: Tx, readonly tenantId: string, readonly userId: string) {}
  private decode(row: { id: string; ownerId: string; revision: number | bigint; state: string; value: unknown }): CrmImportBatch {
    const batch = CrmImportBatchSchema.parse(json(row.value));
    if (batch.tenantId !== this.tenantId || batch.id !== row.id || batch.ownerId !== row.ownerId || batch.ownerId !== this.userId
      || batch.revision !== Number(row.revision) || batch.state !== row.state || (batch.state === "draft") === Boolean(batch.preview)
      || ["draft", "validated"].includes(batch.state) === Boolean(batch.execution)
      || batch.execution && batch.execution.previewId !== batch.preview?.id
      || batch.preview && (batch.preview.fileAssetId !== batch.source?.fileAssetId || batch.preview.contentHash !== batch.source.contentHash))
      throw new CrmError("state_conflict", "导入批次与原索引或冻结源不一致");
    return batch;
  }
  async batch(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; ownerId: string; revision: number | bigint; state: string; value: unknown }>>`
      SELECT id,"owner_id" AS "ownerId",revision,state,value FROM "crm_import_batches"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} AND "owner_id"=${this.userId} FOR UPDATE`;
    if (!rows[0]) throw new CrmError("not_found", "导入批次不存在或不在本人范围"); return this.decode(rows[0]);
  }
  async list(after: string | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; ownerId: string; revision: number | bigint; state: string; value: unknown }>>(sql`
      SELECT id,"owner_id" AS "ownerId",revision,state,value FROM "crm_import_batches"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.userId} ${after ? sql`AND id>${after}` : empty} ORDER BY id LIMIT ${limit + 1}`);
    return { rows: rows.slice(0, limit).map(row => this.decode(row)), next: rows.length > limit ? rows[limit - 1].id : undefined };
  }
  async create(value: CrmImportBatch) {
    const batch = CrmImportBatchSchema.parse(value);
    if (batch.tenantId !== this.tenantId || batch.ownerId !== this.userId || batch.revision !== 1 || batch.state !== "draft" || batch.source || batch.preview)
      throw new CrmError("denied", "导入批次创建与当前主体不一致");
    await this.tx.$executeRaw`INSERT INTO "crm_import_batches" ("tenant_id",id,"owner_id",revision,state,"created_at","updated_at",value)
      VALUES (${this.tenantId},${batch.id},${this.userId},${batch.revision},${batch.state},(CAST(${new Date(batch.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(batch.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(batch)} AS JSONB))`;
  }
  async update(previous: CrmImportBatch, next: CrmImportBatch) {
    const batch = CrmImportBatchSchema.parse(next);
    if (batch.tenantId !== this.tenantId || batch.ownerId !== this.userId || batch.id !== previous.id || batch.createdAt !== previous.createdAt
      || batch.name !== previous.name || batch.revision !== previous.revision + 1 || batch.revision > Number.MAX_SAFE_INTEGER)
      throw new CrmError("revision_conflict", "导入批次必须沿原身份和修订更新");
    const count = await this.tx.$executeRaw`UPDATE "crm_import_batches" SET revision=${batch.revision},state=${batch.state},
      "updated_at"=(CAST(${new Date(batch.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(batch)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND id=${batch.id} AND "owner_id"=${this.userId} AND revision=${previous.revision}`;
    if (count !== 1) throw new CrmError("revision_conflict", "导入批次已变化，请读取原批次");
  }
  async source(batchId: string, fileId: string): Promise<CrmImportSource> {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown; hash: string }>>`
      SELECT value,"content_hash" AS hash FROM "crm_import_sources" WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${batchId} AND "file_asset_id"=${fileId} FOR UPDATE`;
    if (!rows[0]) throw new CrmError("not_found", "导入原文件未绑定当前批次");
    const source = CrmImportSourceSchema.parse(json(rows[0].value));
    if (source.fileAssetId !== fileId || source.contentHash !== rows[0].hash) throw new CrmError("state_conflict", "导入原文件的冻结依据不一致"); return source;
  }
  async addSource(batchId: string, source: CrmImportSource) {
    const value = CrmImportSourceSchema.parse(source);
    await this.tx.$executeRaw`INSERT INTO "crm_import_sources" ("tenant_id","batch_id","file_asset_id","content_hash",value)
      VALUES (${this.tenantId},${batchId},${value.fileAssetId},${value.contentHash},CAST(${JSON.stringify(value)} AS JSONB))`;
  }
  async preview(batchId: string, previewId: string): Promise<CrmImportPreview> {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown; fileId: string; hash: string; rowCount: number | bigint }>>`
      SELECT value,"file_asset_id" AS "fileId","content_hash" AS hash,"row_count" AS "rowCount" FROM "crm_import_previews"
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${batchId} AND id=${previewId}`;
    if (!rows[0]) throw new CrmError("not_found", "导入预览不存在");
    const value = CrmImportPreviewSchema.parse(json(rows[0].value));
    if (value.id !== previewId || value.fileAssetId !== rows[0].fileId || value.contentHash !== rows[0].hash || value.rowCount !== Number(rows[0].rowCount))
      throw new CrmError("state_conflict", "原导入预览依据不一致"); return value;
  }
  async savePreview(batchId: string, preview: CrmImportPreview, rows: CrmImportStoredRow[]) {
    const counts = Object.fromEntries(Object.keys(preview.counts).map(state => [state, rows.filter(row => row.state === state).length]));
    if (rows.length !== preview.rowCount || requestFingerprint(counts) !== requestFingerprint(preview.counts)
      || rows.some((row, index) => row.rowNumber !== index + 1 || !["pending", "rejected", "dependency_unmet"].includes(row.state)))
      throw new CrmError("state_conflict", "导入预览行数和状态汇总不一致");
    await this.tx.$executeRaw`INSERT INTO "crm_import_previews" ("tenant_id","batch_id",id,"file_asset_id","content_hash","row_count",value)
      VALUES (${this.tenantId},${batchId},${preview.id},${preview.fileAssetId},${preview.contentHash},${preview.rowCount},CAST(${JSON.stringify(preview)} AS JSONB))`;
    for (const row of rows) { const value = CrmImportStoredRowSchema.parse(row);
      if (value.state === "pending" && (!value.intent || value.issues.length)) throw new CrmError("state_conflict", "待处理预览行缺规范化意图或有拒绝原因");
      await this.tx.$executeRaw`INSERT INTO "crm_import_rows" ("tenant_id","batch_id","preview_id","row_number","row_key","operation_id",fingerprint,"record_type",state,value)
        VALUES (${this.tenantId},${batchId},${preview.id},${value.rowNumber},${value.rowKey ?? null},${value.operationId},${value.fingerprint},${value.recordType},${value.state},CAST(${JSON.stringify(value)} AS JSONB))`;
    }
  }
  async rows(batchId: string, previewId: string, after: number, limit: number) {
    const found = await this.tx.$queryRaw<Array<{ rowNumber: number | bigint; rowKey: string | null; operationId: string; fingerprint: string; recordType: string; state: string; value: unknown }>>`
      SELECT "row_number" AS "rowNumber","row_key" AS "rowKey","operation_id" AS "operationId",fingerprint,"record_type" AS "recordType",state,value FROM "crm_import_rows"
      WHERE "tenant_id"=${this.tenantId} AND "batch_id"=${batchId} AND "preview_id"=${previewId} AND "row_number">${after} ORDER BY "row_number" LIMIT ${limit + 1}`;
    const rows = found.slice(0, limit).map(row => { const value = CrmImportStoredRowSchema.parse(json(row.value));
      if (value.rowNumber !== Number(row.rowNumber) || (value.rowKey ?? null) !== row.rowKey || value.operationId !== row.operationId
        || value.fingerprint !== row.fingerprint || value.recordType !== row.recordType || value.state !== row.state)
        throw new CrmError("state_conflict", "导入行与原操作索引不一致"); return value; });
    return { rows, next: found.length > limit ? rows.at(-1)?.rowNumber : undefined };
  }
  async original(operationId: string): Promise<CrmStoredImportReceipt | undefined> {
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; value: unknown }>>`
      SELECT "actor_id" AS "actorId",fingerprint,value FROM "crm_import_operations" WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!rows[0]) return;
    const receipt = CrmImportReceiptSchema.parse(json(rows[0].value));
    if (receipt.operationId !== operationId) throw new CrmError("state_conflict", "导入原收据操作号不一致"); return { ...rows[0], receipt };
  }
  async record(value: CrmStoredImportReceipt) {
    const receipt = CrmImportReceiptSchema.parse(value.receipt);
    if (value.actorId !== this.userId) throw new CrmError("denied", "导入原收据不属于当前成员");
    await this.tx.$executeRaw`INSERT INTO "crm_import_operations" ("tenant_id","operation_id","batch_id","actor_id",fingerprint,value)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.batchId},${value.actorId},${value.fingerprint},CAST(${JSON.stringify(receipt)} AS JSONB))`;
  }
}
