/** 使用原执行器给定的 Native 保存草稿版本；原操作与审计委托中心，不创建连接、事务或消息结果表。 */
import { EnterpriseSchema, MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { CommunicationOperationRow } from "../postgres";
import { SupportReplyDraft, SupportReplyDraftReceipt } from "./contracts";
import type { StoredSupportReplyDraftReceipt, SupportReplyDraftOperations, SupportReplyDraftRepository } from "./ports";
import { assertSupportReplyDraftIntegrity } from "./rules";
import { multimodalSql as mmSql } from "../../postgres-sql";

type Row = { id: string; caseId: string; enterpriseId: string | null; revision: number | bigint; state: string; body: unknown };
export function decodeSupportReplyDraftReceipt(tenantId: string, operationId: string, row: CommunicationOperationRow): StoredSupportReplyDraftReceipt | undefined {
  if (row.communicationResult === null) return;
  const parsed = SupportReplyDraftReceipt.safeParse(row.communicationResult); if (!parsed.success) return;
  const receipt = parsed.data;
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId
    || !row.actorId || !/^[0-9a-f]{64}$/.test(row.fingerprint)) throw new Error("客服草稿原操作与索引不符");
  if (receipt.enterpriseId === null) { if (row.result !== null) throw new Error("公共客服草稿不能伪造企业快照"); }
  else { const enterprise = EnterpriseSchema.parse(row.result); if (enterprise.tenantId !== tenantId || enterprise.id !== receipt.enterpriseId) throw new Error("客服草稿原收据企业不符"); }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresSupportReplyDraftRepository implements SupportReplyDraftRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: SupportReplyDraftOperations) {}
  private decode(row: Row) {
    const value = SupportReplyDraft.parse(row.body); assertSupportReplyDraftIntegrity(value);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.caseId !== row.caseId || value.enterpriseId !== row.enterpriseId
      || value.revision !== Number(row.revision) || value.state !== row.state) throw new Error("客服答复草稿正文与索引不符");
    return value;
  }
  async draft(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,case_id AS "caseId",enterprise_id AS "enterpriseId",revision,state,body
      FROM "multimodal_support_reply_drafts" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    return rows[0] && this.decode(rows[0]);
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,case_id AS "caseId",enterprise_id AS "enterpriseId",revision,state,body
      FROM "multimodal_support_reply_draft_versions" WHERE tenant_id=${this.tenantId} AND id=${id} AND revision=${revision}`);
    return rows[0] && this.decode(rows[0]);
  }
  async candidates(caseId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(mmSql`SELECT id,case_id AS "caseId",enterprise_id AS "enterpriseId",revision,state,body
      FROM "multimodal_support_reply_drafts" WHERE tenant_id=${this.tenantId} AND case_id=${caseId} ORDER BY updated_at DESC,id DESC LIMIT 1001`);
    if (rows.length > 1000) throw new MultimodalError("state_conflict", "该工单草稿超出当前可核范围，请由原客服核查归档范围");
    return rows.map(row => this.decode(row));
  }
  async save(input: SupportReplyDraft, expectedRevision: number) {
    const value = SupportReplyDraft.parse(input); assertSupportReplyDraftIntegrity(value);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改客服答复草稿");
    if (value.revision !== expectedRevision + 1) throw new Error("客服答复草稿修订不连续");
    if (expectedRevision === 0) await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_support_reply_drafts"
      (tenant_id,id,case_id,enterprise_id,revision,state,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.caseId},${value.enterpriseId},${value.revision},${value.state},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const count = await this.tx.$executeRaw(mmSql`UPDATE "multimodal_support_reply_drafts" SET revision=${value.revision},state=${value.state},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND case_id=${value.caseId} AND enterprise_id IS NOT DISTINCT FROM ${value.enterpriseId} AND revision=${expectedRevision} AND state='draft'`);
      if (count !== 1) throw new MultimodalError("revision_conflict", "客服答复草稿已变化，请核对当前版本");
    }
    await this.tx.$executeRaw(mmSql`INSERT INTO "multimodal_support_reply_draft_versions" (tenant_id,id,case_id,enterprise_id,revision,state,body)
      VALUES (${this.tenantId},${value.id},${value.caseId},${value.enterpriseId},${value.revision},${value.state},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  operation(id: string) { return this.original.operation(id); }
  saveReceipt(receipt: StoredSupportReplyDraftReceipt) {
    if (!this.writable || receipt.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能登记客服草稿原操作");
    return this.original.saveReceipt(receipt);
  }
}
