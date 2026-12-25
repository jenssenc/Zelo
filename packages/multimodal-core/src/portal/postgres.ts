/** 原PostgreSQL事务内的版本仓储；公开过滤先于计数分页，原操作只写multimodal_operations.portal_result。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import type { MultimodalSqlTransaction } from "../postgres";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import { TransportRecordSchema, type TransportQuery } from "../transport-resources/contracts";
import { PORTAL_PUBLIC_ARRAY_LIMIT, PortalReceipt, PortalRecord, type PortalPageQuery, type PortalRecordOf } from "./contracts";
import type { PortalReader, PortalRepository, PortalScope, StoredPortalReceipt } from "./ports";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
type Row = { id: string; tenantId: string; kind: string; revision: number | bigint; ownerId: string; enterpriseId: string | null; state: string; categoryId: string | null; contentKind: string | null; body: unknown };
type OperationRow = { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; portalResult: unknown };
const columns = sql`v.id,v.tenant_id AS "tenantId",v.kind,v.revision,v.owner_id AS "ownerId",v.enterprise_id AS "enterpriseId",v.state,v.category_id AS "categoryId",v.content_kind AS "contentKind",v.body`;
// 列表和评论的原发布版本都以当前有效的客户关系判定受众。
function visibleAudience(body: ReturnType<typeof sql>, reader: PortalReader) {
  const kind = sql`${body} #>> '{audience,kind}'`;
  if (!reader.client) return sql`${kind}='public'`;
  const general = sql`${kind} IN ('public','clients')`;
  if (!reader.customerIds.length) return general;
  return sql`(${general} OR (${kind}='customers' AND EXISTS (
    SELECT 1 FROM jsonb_to_recordset(CAST(${JSON.stringify(reader.customerIds)} AS JSONB)) AS member("enterpriseId" text, "customerId" text)
    WHERE member."enterpriseId"=${body} #>> '{audience,enterpriseId}'
      AND (${body} #> '{audience,customerIds}') @> to_jsonb(member."customerId"))))`;
}
export function decodePortalReceipt(tenantId: string, operationId: string, row: OperationRow): StoredPortalReceipt | undefined {
  if (row.portalResult === null) return undefined;
  const value = PortalReceipt.parse(row.portalResult);
  if (value.tenantId !== tenantId || value.operationId !== operationId || value.enterpriseId !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("官网收据索引与结果不符");
  if (value.enterpriseId) { const enterprise = EnterpriseSchema.parse(row.result); if (enterprise.id !== value.enterpriseId || enterprise.tenantId !== tenantId) throw new Error("官网企业原收据归属不符"); }
  else if (row.result !== null) throw new Error("公共官网收据不应带企业授权快照");
  return { ...value, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresPortalRepository implements PortalRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredPortalReceipt): Promise<void> }) {}
  async customerCandidates(userId: string) {
    const rows = await this.tx.$queryRaw<Array<{ enterpriseId: string; customerId: string }>>(sql`SELECT m.enterprise_id AS "enterpriseId",m.party_id AS "customerId" FROM "multimodal_customer_members" m
      JOIN "multimodal_parties" p ON p.tenant_id=m.tenant_id AND p.enterprise_id=m.enterprise_id AND p.id=m.party_id
      WHERE m.tenant_id=${this.tenantId} AND m.user_id=${userId} AND (m.body #> '{active}') = 'true'::jsonb AND p.kind='customer' AND p.state='active'
      ORDER BY m.enterprise_id,m.party_id LIMIT 501`);
    if (rows.length > 500) throw new MultimodalError("state_conflict", "官网客户关系超出当前有界查询范围");
    return rows;
  }
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能维护官网资料"); }
  async lockServiceContent(id: string) {
    this.write();
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`
      SELECT "content"."id" FROM "multimodal_portal_records" AS "content"
      JOIN "multimodal_portal_versions" AS "version" ON "version"."tenant_id"="content"."tenant_id"
        AND "version"."id"="content"."id" AND "version"."revision"="content"."published_revision"
      JOIN "multimodal_portal_records" AS "category" ON "category"."tenant_id"="content"."tenant_id"
        AND "category"."id"="version"."category_id" AND "category"."kind"='category'
      JOIN "multimodal_enterprises" AS "enterprise" ON "enterprise"."tenant_id"="content"."tenant_id"
        AND "enterprise"."id"="version"."enterprise_id"
      WHERE "content"."tenant_id"=${this.tenantId} AND "content"."id"=${id}
        AND "content"."kind"='content' AND "version"."content_kind"='service'
      FOR SHARE OF "content", "category", "enterprise"`);
    if (rows.length !== 1) throw new MultimodalError("not_found", "原服务目录或提供企业当前不可用");
  }
  private decode(row: Row) {
    const value = PortalRecord.parse(row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || row.tenantId !== this.tenantId || value.kind !== row.kind || value.revision !== Number(row.revision)) throw new Error("官网索引与原版本不一致");
    const ownerId = value.kind === "cooperation" ? value.requesterUserId : value.kind === "comment" ? value.authorId : value.kind === "report" ? value.reporterId : value.kind === "preference" ? value.userId : value.createdBy;
    if (ownerId !== row.ownerId || ("state" in value ? value.state : "active") !== row.state || (value.kind === "content" ? value.enterpriseId : null) !== row.enterpriseId
      || (value.kind === "content" ? value.categoryId : null) !== row.categoryId || (value.kind === "content" ? value.data.kind : null) !== row.contentKind) throw new Error("官网授权及分类索引与原对象不符");
    return value;
  }
  async get<K extends PortalRecord["kind"]>(kind: K, id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind}`);
    return rows[0] ? this.decode(rows[0]) as PortalRecordOf<K> : undefined;
  }
  async version<K extends PortalRecord["kind"]>(kind: K, id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_portal_versions" v WHERE v.tenant_id=${this.tenantId} AND v.id=${id} AND v.revision=${revision} AND v.kind=${kind}`);
    return rows[0] ? this.decode(rows[0]) as PortalRecordOf<K> : undefined;
  }
  async page(kind: PortalRecord["kind"], query: PortalPageQuery, scope: PortalScope) {
    const isPublic = scope.kind === "public" && kind === "content";
    let predicate = empty, interest = sql`0`, reads = sql`0`;
    if (scope.kind === "self") predicate = sql`AND v.owner_id=${scope.userId}`;
    if (scope.kind === "admin" && scope.enterpriseId) predicate = sql`AND v.enterprise_id=${scope.enterpriseId}`;
    if (scope.kind === "public") {
      if (kind === "category") predicate = sql`AND (v.body #> '{active}') = 'true'::jsonb`;
      else if (kind !== "content") throw new MultimodalError("denied", "公开列表不支持该对象");
      else {
        const audience = visibleAudience(sql`v.body`, scope);
        predicate = sql`AND ${audience} AND v.state='published' AND v.publish_at<=${new Date(scope.at)}
          AND ${query.archive ? sql`c.availability IN ('live','archived') AND (v.body #> '{archiveReadable}') = 'true'::jsonb` : sql`c.availability='live' AND (v.expires_at IS NULL OR v.expires_at>${new Date(scope.at)})`}
          AND EXISTS (SELECT 1 FROM "multimodal_portal_records" cc JOIN "multimodal_portal_versions" cv ON cv.tenant_id=cc.tenant_id AND cv.id=cc.id AND cv.revision=cc.revision
            WHERE cc.tenant_id=c.tenant_id AND cc.id=v.category_id AND cc.kind='category' AND (cv.body #> '{active}') = 'true'::jsonb AND ((cv.body #> '{contentKinds}') @> CAST(to_jsonb(CAST(v.content_kind AS TEXT)) AS JSONB)))
          AND (v.enterprise_id IS NULL OR EXISTS (SELECT 1 FROM "multimodal_enterprises" e WHERE e.tenant_id=v.tenant_id AND e.id=v.enterprise_id AND e.state='active'))`;
        let interested = sql`FALSE`; for (const id of scope.interests) interested = sql`(${interested} OR v.category_id=${id})`;
        interest = sql`CASE WHEN ${interested} THEN 1 ELSE 0 END`;
        reads = sql`(SELECT COUNT(DISTINCT r.reader_key)::int FROM "multimodal_portal_reads" r WHERE r.tenant_id=v.tenant_id AND r.content_id=v.id AND r.read_at>=${new Date(scope.windowFrom)} AND r.read_at<${new Date(scope.at)})`;
      }
    }
    const order = kind === "category" ? sql`"categoryOrder" ASC,id ASC` : !isPublic ? sql`"updatedAt" DESC NULLS LAST,id ASC`
      : query.sort === "popular" ? sql`"readCount" DESC,"publishAt" DESC,id ASC` : query.sort === "interest" ? sql`"interestScore" DESC,priority DESC,"publishAt" DESC,id ASC`
      : query.sort === "latest" ? sql`"publishAt" DESC,id ASC` : sql`priority DESC,"publishAt" DESC,id ASC`;
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint; readCount: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns},v.updated_at AS "updatedAt",v.publish_at AS "publishAt",v.priority,${interest} AS "interestScore",${reads} AS "readCount",
        CAST(COALESCE((v.body #>> '{order}'), jsonb_typeof((v.body #> '{order}'))) AS BIGINT) AS "categoryOrder"
        FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=${isPublic && scope.kind === "public" ? sql`(SELECT MAX(pv.revision) FROM "multimodal_portal_versions" pv WHERE pv.tenant_id=c.tenant_id AND pv.id=c.id AND pv.state='published' AND pv.revision<=c.published_revision AND pv.revision>=c.publication_floor_revision AND pv.publish_at<=${new Date(scope.at)})` : sql`c.revision`}
        WHERE c.tenant_id=${this.tenantId} AND c.kind=${kind} AND c.state<>'deleted' ${predicate}
        ${query.state && scope.kind !== "public" ? sql`AND v.state=${query.state}` : empty}
        ${!query.search ? empty
          : scope.kind === "admin" && kind === "comment" ? sql`AND strpos(COALESCE((v.body #>> '{body}'), jsonb_typeof((v.body #> '{body}'))), ${query.search})>0`
          : scope.kind === "admin" && kind === "report" ? sql`AND strpos(COALESCE((v.body #>> '{reason}'), jsonb_typeof((v.body #> '{reason}'))), ${query.search})>0`
          : sql`AND (strpos(v.title, ${query.search})>0 OR strpos(COALESCE((v.body #>> '{summary}'), jsonb_typeof((v.body #> '{summary}'))), ${query.search})>0)`}
        ${query.categoryId ? sql`AND v.category_id=${query.categoryId}` : empty} ${query.contentKind ? sql`AND v.content_kind=${query.contentKind}` : empty}
        ${query.cooperationType ? sql`AND v.content_kind='opportunity' AND COALESCE((v.body #>> '{data,cooperationType}'), jsonb_typeof((v.body #> '{data,cooperationType}')))=${query.cooperationType}` : empty}
        ${query.serviceType ? sql`AND v.content_kind='service' AND COALESCE((v.body #>> '{data,serviceType}'), jsonb_typeof((v.body #> '{data,serviceType}')))=${query.serviceType}` : empty}
        ${query.enterpriseId && scope.kind === "public" ? sql`AND v.enterprise_id=${query.enterpriseId}` : empty}
        ${query.from ? sql`AND v.publish_at>=${new Date(query.from)}` : empty} ${query.until ? sql`AND v.publish_at<=${new Date(query.until)}` : empty}
        ${query.year ? sql`AND EXTRACT(YEAR FROM v.publish_at)=${query.year}` : empty} ${query.month ? sql`AND EXTRACT(MONTH FROM v.publish_at)=${query.month}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY ${order} LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY ${order}`);
    if (!rows.length) throw new Error("官网分页缺少总数观察");
    return { rows: rows.filter(r => r.id).map(r => this.decode(r)), total: Number(rows[0].total), reads: Object.fromEntries(rows.filter(r => r.id).map(r => [r.id, Number(r.readCount)])) };
  }
  async history(kind: PortalRecord["kind"], id: string, offset: number, limit: number) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns} FROM "multimodal_portal_versions" v WHERE v.tenant_id=${this.tenantId} AND v.kind=${kind} AND v.id=${id})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN (SELECT * FROM visible ORDER BY revision DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.revision DESC`);
    if (!rows.length) throw new Error("官网版本分页缺少总数观察"); return { rows: rows.filter(r => r.id).map(r => this.decode(r)), total: Number(rows[0].total) };
  }
  async save(input: PortalRecord, expectedRevision: number) {
    const value = PortalRecord.parse(input); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("官网版本追加不连续");
    const content = value.kind === "content" ? value : null, enterpriseId = content?.enterpriseId ?? null;
    const ownerId = value.kind === "cooperation" ? value.requesterUserId : value.kind === "comment" ? value.authorId : value.kind === "report" ? value.reporterId : value.kind === "preference" ? value.userId : value.createdBy;
    const state = "state" in value ? value.state : "active", title = content?.title ?? (value.kind === "category" ? value.name : value.kind === "cooperation" ? value.companyName : "");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_portal_records" (tenant_id,id,kind,revision,state,published_revision,publication_floor_revision,availability,preference_user)
      VALUES (${this.tenantId},${value.id},${value.kind},${value.revision},${state},${content?.publishedRevision ?? null},${content?.publicationFloorRevision ?? 0},${content?.availability ?? null},${value.kind === "preference" ? value.userId : null})`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_portal_records" SET revision=${value.revision},state=${state},published_revision=${content?.publishedRevision ?? null},publication_floor_revision=${content?.publicationFloorRevision ?? 0},availability=${content?.availability ?? null}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${value.kind} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "官网版本已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_portal_versions" (tenant_id,id,revision,kind,owner_id,enterprise_id,state,title,category_id,content_kind,publish_at,expires_at,priority,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.revision},${value.kind},${ownerId},${enterpriseId},${state},${title},${content?.categoryId ?? null},${content?.data.kind ?? null},
        ${content ? new Date(content.state === "published" ? content.publishedAt! : content.publishAt) : null},${content?.expiresAt ? new Date(content.expiresAt) : null},${content?.priority ?? 0},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  async preference(userId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind='preference' AND c.preference_user=${userId}`);
    return rows[0] ? this.decode(rows[0]) as PortalRecordOf<"preference"> : undefined;
  }
  async effectiveContent(id: string, at: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.state='published' AND v.revision<=c.published_revision AND v.revision>=c.publication_floor_revision
      WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind='content' AND c.availability IN ('live','archived') AND v.publish_at<=${new Date(at)} ORDER BY v.revision DESC LIMIT 1`);
    return rows[0] ? this.decode(rows[0]) as PortalRecordOf<"content"> : undefined;
  }
  async categoryUsed(id: string, at: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT c.id FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id
      AND (v.revision=c.revision OR v.state='published' AND v.revision>=c.publication_floor_revision AND v.revision<=c.published_revision AND (v.publish_at>${new Date(at)} OR v.revision=(SELECT MAX(pv.revision) FROM "multimodal_portal_versions" pv WHERE pv.tenant_id=c.tenant_id AND pv.id=c.id
        AND pv.state='published' AND pv.revision>=c.publication_floor_revision AND pv.revision<=c.published_revision AND pv.publish_at<=${new Date(at)})))
      WHERE c.tenant_id=${this.tenantId} AND c.kind='content' AND v.category_id=${id} AND (c.state IN ('draft','in_review','approved','rejected') OR c.availability IN ('live','archived')) LIMIT 1`);
    return rows.length > 0;
  }
  async contentUsed(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT c.id FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND (COALESCE((v.body #>> '{contentId}'), jsonb_typeof((v.body #> '{contentId}')))=${id} OR COALESCE((v.body #>> '{opportunity,id}'), jsonb_typeof((v.body #> '{opportunity,id}')))=${id}) LIMIT 1`); return rows.length > 0;
  }
  async currentDownload(os: "android" | "ios", exceptId: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT c.id FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.published_revision
      WHERE c.tenant_id=${this.tenantId} AND c.id<>${exceptId} AND c.availability='live' AND v.content_kind='download' AND COALESCE((v.body #>> '{data,operatingSystem}'), jsonb_typeof((v.body #> '{data,operatingSystem}')))=${os} LIMIT 1`); return rows.length > 0;
  }
  async comments(contentId: string, reader: PortalReader, userId?: string, target?: Pick<PortalRecordOf<"comment">, "id" | "parentId">) {
    // 受限稿转为公开稿时，原客户讨论仍属于原受众。撤回前的讨论也不能随重新发布恢复。
    const visibility = userId && reader.client ? sql`(v.state='approved' OR v.owner_id=${userId})` : sql`v.state='approved'`;
    const audience = visibleAudience(sql`origin.body`, reader);
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_portal_records" c JOIN "multimodal_portal_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind='comment' AND v.body ->> 'contentId'=${contentId}
        AND ${visibility} ${target ? sql`AND v.id IN (${target.id}, ${target.parentId})` : empty}
        AND EXISTS (SELECT 1 FROM "multimodal_portal_versions" origin
          JOIN "multimodal_portal_records" article ON article.tenant_id=origin.tenant_id AND article.id=origin.id
          WHERE origin.tenant_id=v.tenant_id AND origin.id=${contentId} AND origin.kind='content' AND origin.state='published'
            AND origin.revision=CAST(v.body ->> 'contentRevision' AS BIGINT)
            AND origin.revision BETWEEN article.publication_floor_revision AND article.published_revision AND ${audience})
      ORDER BY v.updated_at ASC,v.id ASC ${reader.client ? empty : sql`LIMIT ${PORTAL_PUBLIC_ARRAY_LIMIT + 1}`}`);
    if (!reader.client && rows.length > PORTAL_PUBLIC_ARRAY_LIMIT) throw new Error("公开评论超出传输范围");
    return rows.map(row => this.decode(row) as PortalRecordOf<"comment">);
  }
  async recordRead(contentId: string, readerKey: string, at: string) {
    this.write();
    // 每日唯一行防重复计数，保留该日最近一次阅读，跨滚动窗口边界的再次阅读仍能计入。
    const rows = await this.tx.$queryRaw<Array<{ present: number }>>(sql`SELECT 1 AS present FROM "multimodal_portal_reads" WHERE tenant_id=${this.tenantId} AND content_id=${contentId} AND reader_key=${readerKey} AND read_day=${at.slice(0, 10)}`);
    if (rows.length) {
      await this.tx.$executeRaw(sql`UPDATE "multimodal_portal_reads" SET read_at=GREATEST(read_at,${new Date(at)}) WHERE tenant_id=${this.tenantId} AND content_id=${contentId} AND reader_key=${readerKey} AND read_day=${at.slice(0, 10)}`);
      return false;
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_portal_reads" (tenant_id,content_id,reader_key,read_day,read_at) VALUES (${this.tenantId},${contentId},${readerKey},${at.slice(0, 10)},${new Date(at)})`); return true;
  }
  async schedules(query: TransportQuery) {
    const order = query.sort === "title_asc" ? sql`title ASC,id ASC` : sql`"startsAt" ASC,id ASC`;
    const rows = await this.tx.$queryRaw<Array<{ id: string; body: unknown; total: number | bigint }>>(sql`WITH visible AS (
      SELECT v.id,v.body,v.title,v.starts_at AS "startsAt" FROM "multimodal_transport_records" c JOIN "multimodal_transport_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.published_version
      JOIN "multimodal_enterprises" e ON e.tenant_id=v.tenant_id AND e.id=v.enterprise_id AND e.state='active'
      WHERE c.tenant_id=${this.tenantId} AND c.kind='schedule' AND c.state<>'deleted' AND v.state='published' AND COALESCE((v.body #>> '{data,visibility}'), jsonb_typeof((v.body #> '{data,visibility}')))='public'
        ${query.enterpriseId ? sql`AND v.enterprise_id=${query.enterpriseId}` : empty} ${query.mode ? sql`AND (v.modes @> CAST(CAST(${JSON.stringify(query.mode)} AS JSONB) AS JSONB))` : empty}
        ${query.search ? sql`AND (strpos(v.title, ${query.search})>0 OR strpos(COALESCE((v.body #>> '{data,code}'), jsonb_typeof((v.body #> '{data,code}'))), ${query.search})>0)` : empty} ${query.fromNodeId ? sql`AND v.from_node_id=${query.fromNodeId}` : empty} ${query.toNodeId ? sql`AND v.to_node_id=${query.toNodeId}` : empty}
        ${query.fromTime ? sql`AND v.starts_at>=${new Date(query.fromTime)}` : empty} ${query.toTime ? sql`AND v.starts_at<=${new Date(query.toTime)}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN (SELECT * FROM visible ORDER BY ${order} LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY ${order}`);
    if (!rows.length) throw new Error("公开班期缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.filter(r => r.id).map(row => { const value = TransportRecordSchema.parse(row.body); if (value.tenantId !== this.tenantId || value.id !== row.id) throw new Error("班期公开索引不符"); return value; }) };
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<OperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,portal_result AS "portalResult" FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) {
      if (await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId)) return { status: "other" } as const;
      return { status: "absent" } as const;
    }
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodePortalReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredPortalReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value; PortalReceipt.parse(receipt);
    const enterprise = value.enterpriseId ? await this.original.enterprise(value.enterpriseId) : null;
    decodePortalReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, portalResult: receipt });
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已存在");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId,
      actorId, fingerprint, enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,portal_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { const known = error as { code?: string; meta?: { code?: string } }; if (known.code === "P2002" || known.code === "P2010" && known.meta?.code === "23505") throw new MultimodalError("operation_conflict", "原操作号已用于其他请求"); throw error; }
    await this.original.audit(value);
  }
}
