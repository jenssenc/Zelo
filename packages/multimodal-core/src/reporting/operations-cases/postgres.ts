/** 草稿CAS和索引；提交后材料冻结，正式工单及操作账仍由原MM20/中心维护。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { OperationsCaseContent, OperationsCaseDraft, OperationsCaseQuery } from "./contracts";
import type { OperationsCaseOriginalOperations, OperationsCaseRepository, StoredOperationsCaseDraftReceipt } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";

export function operationsCaseContentHash(value: OperationsCaseDraft) {
  return requestFingerprint({ content: OperationsCaseContent.parse(Object.fromEntries(Object.keys(OperationsCaseContent.shape).map(key => [key, value[key as keyof OperationsCaseDraft]]))),
    sourceSnapshots: value.sourceSnapshots, responsibilityVersion: value.responsibilityVersion });
}
export function assertOperationsCaseDraft(value: OperationsCaseDraft) {
  if (value.enterpriseId !== value.responsibleEnterpriseId || value.contentHash !== operationsCaseContentHash(value) || (value.state === "submitted") !== Boolean(value.submission)
    || value.sources.length !== value.sourceSnapshots.length || value.sources.some((source, i) => {
      const row = value.sourceSnapshots[i]; return source.id !== row.id || source.enterpriseId !== row.enterpriseId || source.dataset !== row.dataset || source.revision !== row.revision || source.sourceVersion !== row.sourceVersion;
    })) throw new MultimodalError("state_conflict", "运营事项材料与原来源快照不一致");
  if (value.submission && (value.submission.submittedRevision + 1 !== value.revision || value.submission.originalReceipt.operationId !== value.submission.operationId
    || value.submission.originalReceipt.tenantId !== value.tenantId || value.submission.originalReceipt.communications.kind !== "support"
    || value.submission.originalReceipt.communications.action !== "create_assign" || value.submission.originalReceipt.communications.actorAudience !== "operator"
    || value.submission.originalReceipt.communications.targets.length)) throw new MultimodalError("state_conflict", "运营草稿与原创建待接手收据不符");
}
export class PostgresOperationsCaseRepository implements OperationsCaseRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean, private readonly original: OperationsCaseOriginalOperations) {}
  private decode(row: { id: string; revision: number | bigint; body: unknown }, enterpriseId: string) {
    const value = OperationsCaseDraft.parse(row.body); assertOperationsCaseDraft(value);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.id !== row.id || value.revision !== Number(row.revision)) throw new Error("运营草稿索引与正文不一致"); return value;
  }
  async get(enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; revision: number | bigint; body: unknown }>>(mmSql`SELECT id,revision,body FROM "multimodal_operations_case_drafts" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async page(input: unknown) {
    const q = OperationsCaseQuery.parse(input), rows = await this.tx.$queryRaw<Array<{ id: string; revision: number | bigint; body: unknown; total: number | bigint }>>(mmSql`
      WITH visible AS (SELECT id,revision,body,updated_at FROM "multimodal_operations_case_drafts" WHERE tenant_id=${this.tenantId} AND enterprise_id=${q.enterpriseId})
      SELECT counted.total,page.id,page.revision,page.body FROM (SELECT COUNT(*)::int AS total FROM visible) counted LEFT JOIN
      (SELECT * FROM visible ORDER BY updated_at DESC,id DESC LIMIT ${q.limit} OFFSET ${q.offset}) page ON TRUE ORDER BY page.updated_at DESC,page.id DESC`);
    const total = Number(rows[0]?.total ?? 0); if (!Number.isSafeInteger(total)) throw new Error("运营草稿计数超出精度"); return { rows: rows.filter(row => row.id).map(row => this.decode(row, q.enterpriseId)), total };
  }
  async save(value: OperationsCaseDraft, expected: number) {
    OperationsCaseDraft.parse(value); assertOperationsCaseDraft(value);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写运营草稿");
    if (value.revision !== expected + 1) throw new MultimodalError("revision_conflict", "运营草稿版本不连续");
    if (!expected) await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_operations_case_drafts" (tenant_id,enterprise_id,id,revision,state,created_at,updated_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.revision},${value.state},${new Date(value.createdAt)},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const previous = await this.get(value.enterpriseId, value.id);
      if (!previous || previous.state !== "draft" || previous.createdAt !== value.createdAt || previous.createdBy !== value.createdBy
        || value.state === "submitted" && previous.contentHash !== value.contentHash) throw new MultimodalError("state_conflict", "原运营材料已提交或来源被覆盖");
      const count = await this.tx.$executeRaw(mmSql`UPDATE "multimodal_operations_case_drafts" SET revision=${value.revision},state=${value.state},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expected}`);
      if (count !== 1) throw new MultimodalError("revision_conflict", "运营草稿已经变化");
    }
  }
  operation(id: string) { return this.original.operation(id); }
  saveReceipt(value: StoredOperationsCaseDraftReceipt) {
    if (!this.writable || value.enterprise.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写运营原收据");
    assertOperationsCaseDraft(value.reporting.value); return this.original.saveReceipt(value);
  }
}
