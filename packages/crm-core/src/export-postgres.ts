/** 本人导出任务、原领域观察和原请求账。普通状态写入不得更换查询、来源、内容摘要或原文件。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CRM_EXPORT_MAX_AGE_MS, CrmExportReceiptSchema, CrmStoredExportJobSchema, type CrmExportReceipt, type CrmStoredExportJob } from "./export-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type Row = { id: string; ownerId: string; revision: number | bigint; state: string; expiresAt: Date; value: unknown };
export class PostgresCrmExportRepository<Tx extends CoreHostSqlTransaction> {
  constructor(readonly tx: Tx, readonly tenantId: string, readonly userId: string) {}
  private decode(row: Row) {
    const job = CrmStoredExportJobSchema.parse(json(row.value));
    if (job.id !== row.id || job.tenantId !== this.tenantId || job.ownerId !== this.userId || job.ownerId !== row.ownerId
      || job.revision !== Number(row.revision) || job.state !== row.state || job.recordType !== job.snapshot.selection.recordType
      || job.snapshot.rowCount !== job.snapshot.references.length || new Set(job.snapshot.references.map(reference => reference.id)).size !== job.snapshot.rowCount
      || job.state === "prepared" && (job.claimId || job.dispatch || job.file) || (job.state === "ready") !== Boolean(job.file)
      || ["generating", "unknown", "ready"].includes(job.state) && !job.claimId || job.state === "cancelled" && job.dispatch
      || job.dispatch && !job.claimId || job.file && (!job.dispatch || job.file.fileAssetId !== job.dispatch.fileAssetId
        || job.file.sessionId !== job.dispatch.sessionId || job.file.contentHash !== job.snapshot.contentHash || job.file.sizeBytes !== job.snapshot.sizeBytes)
      || job.snapshot.observedAt !== job.createdAt || Date.parse(job.expiresAt) - Date.parse(job.createdAt) !== CRM_EXPORT_MAX_AGE_MS
      || !(row.expiresAt instanceof Date) || row.expiresAt.getTime() !== Date.parse(job.expiresAt)
      || Date.parse(job.updatedAt) < Date.parse(job.createdAt)
      || job.dispatch && (Date.parse(job.dispatch.at) < Date.parse(job.createdAt) || Date.parse(job.dispatch.at) > Date.parse(job.updatedAt)))
      throw new CrmError("state_conflict", "导出任务、来源观察或原文件索引不一致");
    return job;
  }
  async job(id: string) {
    const [row] = await this.tx.$queryRaw<Row[]>`SELECT id,"owner_id" AS "ownerId",revision,state,"expires_at" AS "expiresAt",value FROM "crm_export_jobs"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} AND "owner_id"=${this.userId} FOR UPDATE`;
    if (!row) throw new CrmError("not_found", "导出任务不存在或不在本人范围"); return this.decode(row);
  }
  async list(after: string | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,"owner_id" AS "ownerId",revision,state,"expires_at" AS "expiresAt",value FROM "crm_export_jobs"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.userId} ${after ? sql`AND id>${after}` : empty}
      ORDER BY id LIMIT ${limit + 1}`);
    return { rows: rows.slice(0, limit).map(row => this.decode(row)), next: rows.length > limit ? rows[limit - 1].id : undefined };
  }
  async create(value: CrmStoredExportJob) {
    const job = this.decode({ id: value.id, ownerId: value.ownerId, state: value.state, revision: value.revision, expiresAt: new Date(value.expiresAt), value });
    if (job.state !== "prepared" || job.revision !== 1) throw new CrmError("state_conflict", "新导出须从原查询准备开始");
    await this.tx.$executeRaw`INSERT INTO "crm_export_jobs" ("tenant_id",id,"owner_id",revision,state,"expires_at",value)
      VALUES (${this.tenantId},${job.id},${this.userId},${job.revision},${job.state},(CAST(${new Date(job.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(job)} AS JSONB))`;
  }
  async update(previous: CrmStoredExportJob, value: CrmStoredExportJob) {
    const job = this.decode({ id: value.id, ownerId: value.ownerId, state: value.state, revision: value.revision, expiresAt: new Date(value.expiresAt), value });
    if (job.id !== previous.id || job.createdAt !== previous.createdAt || job.expiresAt !== previous.expiresAt || job.revision !== previous.revision + 1
      || requestFingerprint(job.snapshot) !== requestFingerprint(previous.snapshot) || previous.file && requestFingerprint(job.file) !== requestFingerprint(previous.file)
      || previous.dispatch && (requestFingerprint(job.dispatch) !== requestFingerprint(previous.dispatch) || job.claimId !== previous.claimId))
      throw new CrmError("state_conflict", "导出不能更换原查询、来源、有效期或文件");
    const changed = await this.tx.$executeRaw`UPDATE "crm_export_jobs" SET revision=${job.revision},state=${job.state},value=CAST(${JSON.stringify(job)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND id=${job.id} AND "owner_id"=${this.userId} AND revision=${previous.revision} AND state=${previous.state}`;
    if (changed !== 1) throw new CrmError("revision_conflict", "导出原控制状态已变化");
  }
  async original(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ jobId: string; actorId: string; fingerprint: string; value: unknown }>>`
      SELECT "job_id" AS "jobId","actor_id" AS "actorId",fingerprint,value FROM "crm_export_operations" WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${id}`;
    if (!row) return; const receipt = CrmExportReceiptSchema.parse(json(row.value));
    if (receipt.operationId !== id || receipt.jobId !== row.jobId) throw new CrmError("state_conflict", "导出原请求账不一致"); return { ...row, receipt };
  }
  async record(receipt: CrmExportReceipt, fingerprint: string) {
    const value = CrmExportReceiptSchema.parse(receipt);
    await this.tx.$executeRaw`INSERT INTO "crm_export_operations" ("tenant_id","operation_id","job_id","actor_id",fingerprint,value)
      VALUES (${this.tenantId},${value.operationId},${value.jobId},${this.userId},${fingerprint},CAST(${JSON.stringify(value)} AS JSONB))`;
  }
}
