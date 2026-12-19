/** 参数化PostgreSQL当前指针/CAS及不可变版本；仅写两张引用表，操作收据由原账参加者维护。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import type { MultimodalSqlTransaction } from "../postgres";
import { MultimodalError } from "../contracts";
import { KnowledgeBinding, type BindingQuery } from "./contracts";
import type { BindingRepository } from "./ports";

type Row = { id: string; tenantId: string; categoryId: string; contentId: string; documentId: string;
  projection: string; state: string; revision: number | bigint; body: unknown };
const fields = sql`id,tenant_id AS "tenantId",category_id AS "categoryId",content_id AS "contentId",document_id AS "documentId",projection,state,revision,body`;
export class PostgresKnowledgeBindingsRepository implements BindingRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode(row: Row) {
    const value = KnowledgeBinding.parse(row.body);
    if (row.tenantId !== this.tenantId || value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision)
      || value.source.categoryId !== row.categoryId || value.source.contentId !== row.contentId || value.document.documentId !== row.documentId
      || value.projection !== row.projection || value.state !== row.state) throw new Error("知识绑定索引与原记录不符");
    return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${fields} FROM "multimodal_knowledge_bindings" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    if (rows.length > 1) throw new Error("知识绑定重复");
    return rows[0] && this.decode(rows[0]);
  }
  private pageRows(rows: Array<Row & { total: number | bigint }>) {
    const total = Number(rows[0]?.total ?? 0);
    if (!Number.isSafeInteger(total) || total < 0) throw new Error("知识绑定计数无效");
    return { rows: rows.filter(row => row.id !== null).map(row => this.decode(row)), total };
  }
  async page(query: BindingQuery) {
    const predicate = sql`tenant_id=${this.tenantId} ${query.categoryId ? sql`AND category_id=${query.categoryId}` : empty}
      ${query.contentId ? sql`AND content_id=${query.contentId}` : empty} ${query.state ? sql`AND state=${query.state}` : empty}
      ${query.projection ? sql`AND projection=${query.projection}` : empty}`;
    return this.pageRows(await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`
      WITH selected AS (SELECT ${fields},updated_at FROM "multimodal_knowledge_bindings" WHERE ${predicate}),
      counted AS (SELECT COUNT(*)::int AS total FROM selected), paged AS (SELECT * FROM selected ORDER BY updated_at DESC,id LIMIT ${query.limit} OFFSET ${query.offset})
      SELECT paged.*,counted.total FROM counted LEFT JOIN paged ON TRUE ORDER BY paged.updated_at DESC,paged.id`));
  }
  async history(id: string, offset: number, limit: number) {
    return this.pageRows(await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`
      WITH selected AS (SELECT ${fields} FROM "multimodal_knowledge_binding_versions" WHERE tenant_id=${this.tenantId} AND id=${id}),
      counted AS (SELECT COUNT(*)::int AS total FROM selected), paged AS (SELECT * FROM selected ORDER BY revision DESC LIMIT ${limit} OFFSET ${offset})
      SELECT paged.*,counted.total FROM counted LEFT JOIN paged ON TRUE ORDER BY paged.revision DESC`));
  }
  async candidates(categoryId: string, projection: KnowledgeBinding["projection"]) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${fields} FROM "multimodal_knowledge_bindings"
      WHERE tenant_id=${this.tenantId} AND category_id=${categoryId} AND projection=${projection} AND state='active' ORDER BY id LIMIT 51`);
    if (rows.length > 50) throw new MultimodalError("state_conflict", "该分类知识来源超过单次上限，请缩小分类");
    return rows.map(row => this.decode(row));
  }
  async save(input: KnowledgeBinding, expectedRevision: number) {
    const value = KnowledgeBinding.parse(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能保存知识绑定");
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "知识绑定修订不连续");
    const body = JSON.stringify(value), { source, document } = value;
    if (expectedRevision === 0) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_knowledge_bindings"
      (tenant_id,id,category_id,content_id,document_id,projection,state,revision,updated_at,body)
      VALUES (${this.tenantId},${value.id},${source.categoryId},${source.contentId},${document.documentId},${value.projection},${value.state},${value.revision},${new Date(value.updatedAt)},CAST(${body} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_knowledge_bindings" SET category_id=${source.categoryId},document_id=${document.documentId},
        projection=${value.projection},state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${body} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND content_id=${source.contentId} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "知识绑定已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_knowledge_binding_versions"
      (tenant_id,id,category_id,content_id,document_id,projection,state,revision,body)
      VALUES (${this.tenantId},${value.id},${source.categoryId},${source.contentId},${document.documentId},${value.projection},${value.state},${value.revision},CAST(${body} AS JSONB))`);
  }
}
