/** 使用宿主原事务和原收据表；全域操作号索引同次保存，版本不可覆盖，权限和租户写锁由Core执行器承担。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, MultimodalError, type Enterprise } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { RESOURCE_MODES, TransportRecordSchema, TransportReceiptSchema, type TransportQuery, type TransportRecord, type TransportReference } from "./contracts";
import type { StoredTransportReceipt, TransportResourcesRepository, TransportReadView } from "./ports";

type Indexed = { id: string; enterpriseId: string | null; kind: string; state: string; revision: number | bigint; body: unknown };
export interface TransportOperationRow {
  actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; transportResult: unknown;
}
const columns = sql`v.id,v.enterprise_id AS "enterpriseId",v.kind,v.state,v.revision,v.body`;
const conflict = (message: string): never => { throw new MultimodalError("operation_conflict", message); };

export function decodeTransportReceipt(tenantId: string, operationId: string, row: TransportOperationRow): StoredTransportReceipt | undefined {
  if (row.transportResult === null) return undefined;
  const receipt = TransportReceiptSchema.parse(row.transportResult), record = receipt.record;
  if (receipt.operationId !== operationId || record.tenantId !== tenantId || record.enterpriseId !== row.enterpriseId
    || record.kind !== record.data.kind || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("运输原收据索引与对象不一致");
  if (record.enterpriseId === null) {
    if (row.result !== null || record.kind !== "node" && record.kind !== "reference_route") throw new Error("公共原收据不能冒用企业归属");
  } else {
    const enterprise = EnterpriseSchema.parse(row.result);
    if (enterprise.tenantId !== tenantId || enterprise.id !== record.enterpriseId || record.kind === "node" || record.kind === "reference_route")
      throw new Error("运输原收据缺少相符的真实企业");
  }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}

export class PostgresTransportResourcesRepository implements TransportResourcesRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredTransportReceipt): Promise<void> }) {}

  private write(tenantId = this.tenantId) {
    if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能维护该运输资源");
  }
  private decode(row: Indexed) {
    const record = TransportRecordSchema.parse(row.body);
    if (record.tenantId !== this.tenantId || record.id !== row.id || record.enterpriseId !== row.enterpriseId || record.kind !== row.kind
      || record.data.kind !== row.kind || record.state !== row.state || record.revision !== Number(row.revision)) throw new Error("运输资源索引与原版本不一致");
    return record;
  }

  async page(query: TransportQuery, view: TransportReadView) {
    const order = query.sort === "title_asc" ? sql`title ASC,id ASC` : query.sort === "departure_asc" ? sql`"startsAt" IS NULL,"startsAt" ASC,id ASC` : sql`"updatedAt" DESC NULLS LAST,id DESC`;
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns},v.title,v.starts_at AS "startsAt",v.updated_at AS "updatedAt" FROM "multimodal_transport_records" c
        JOIN "multimodal_transport_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id
          AND v.revision=${view === "published" ? sql`c.published_version` : sql`c.revision`}
        WHERE c.tenant_id=${this.tenantId} AND v.kind=${query.kind} AND c.state<>'deleted'
          ${query.enterpriseId ? sql`AND v.enterprise_id=${query.enterpriseId}` : query.kind === "node" || query.kind === "reference_route" ? sql`AND v.enterprise_id IS NULL` : empty}
          ${view === "published" ? sql`AND v.state='published'` : view === "review" ? sql`AND v.state IN ('in_review','published') AND (v.kind='service_route' OR (v.kind='schedule' AND COALESCE((v.body #>> '{data,visibility}'), jsonb_typeof((v.body #> '{data,visibility}')))='public'))` : empty}
          ${query.state ? sql`AND v.state=${query.state}` : empty}
          ${query.search ? sql`AND strpos(v.title, ${query.search})>0` : empty}
          ${query.mode ? sql`AND (v.modes @> CAST(CAST(${JSON.stringify(query.mode)} AS JSONB) AS JSONB))` : empty}
          ${query.region ? sql`AND strpos(v.region, ${query.region})>0` : empty}
          ${query.fromNodeId ? sql`AND v.from_node_id=${query.fromNodeId}` : empty}
          ${query.toNodeId ? sql`AND v.to_node_id=${query.toNodeId}` : empty}
          ${query.fromTime ? sql`AND v.ends_at>=${new Date(query.fromTime)}` : empty}
          ${query.toTime ? sql`AND v.starts_at<=${new Date(query.toTime)}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY ${order} LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY ${order}`);
    if (!rows.length) throw new Error("运输分页缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row)) };
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_transport_records" c
      JOIN "multimodal_transport_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.id=${id}`);
    return rows[0] && this.decode(rows[0]);
  }
  async version(ref: TransportReference) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_transport_versions" v
      WHERE v.tenant_id=${this.tenantId} AND v.id=${ref.id} AND v.revision=${ref.version}`);
    return rows[0] && this.decode(rows[0]);
  }
  async history(id: string, offset: number, limit: number) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns} FROM "multimodal_transport_versions" v WHERE v.tenant_id=${this.tenantId} AND v.id=${id})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY revision DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.revision DESC`);
    if (!rows.length) throw new Error("版本分页缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row)) };
  }
  async save(value: TransportRecord, expectedRevision: number, references: TransportReference[]) {
    this.write(value.tenantId); TransportRecordSchema.parse(value);
    if (value.revision !== expectedRevision + 1 || value.kind !== value.data.kind) throw new Error("运输版本追加不连续或类型不符");
    const data = value.data, resource = data.kind === "resource" ? data : null;
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_transport_records"
      (tenant_id,id,enterprise_id,kind,state,revision,published_version,resource_type,registry,identifier,live_identifier)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.kind},${value.state},${value.revision},${value.publishedVersion},
        ${resource?.resourceType ?? null},${resource?.registry ?? null},${resource?.identifier ?? null},${value.state === "deleted" ? null : resource?.identifier ?? null})`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_transport_records" SET state=${value.state},revision=${value.revision},published_version=${value.publishedVersion},
        live_identifier=${value.state === "deleted" ? null : resource?.identifier ?? null}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision} AND kind=${value.kind}
          AND enterprise_id IS NOT DISTINCT FROM ${value.enterpriseId}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "运输资源版本已变化");
    }
    const legs = data.kind === "reference_route" || data.kind === "service_route" ? data.legs : [];
    const modes = data.kind === "node" ? data.modes : data.kind === "schedule" ? [data.mode] : resource ? [RESOURCE_MODES[resource.resourceType]] : [...new Set(legs.map(leg => leg.mode))];
    const from = data.kind === "schedule" ? data.from.id : legs[0]?.from.id ?? null;
    const to = data.kind === "schedule" ? data.to.id : legs[legs.length - 1]?.to.id ?? null;
    const startsAt = data.kind === "schedule" ? data.departureAt : data.kind === "resource" ? data.availableFrom : data.kind === "service_route" ? data.validFrom : null;
    const endsAt = data.kind === "schedule" ? data.arrivalAt : data.kind === "resource" ? data.availableUntil : data.kind === "service_route" ? data.validUntil : null;
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_transport_versions"
      (tenant_id,id,revision,enterprise_id,kind,state,title,modes,region,from_node_id,to_node_id,starts_at,ends_at,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.revision},${value.enterpriseId},${value.kind},${value.state},${value.title},CAST(${JSON.stringify(modes)} AS JSONB),
        ${data.kind === "node" ? data.region : null},${from},${to},${startsAt ? new Date(startsAt) : null},${endsAt ? new Date(endsAt) : null},
        ${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    for (const reference of references) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_transport_references"
      (tenant_id,source_id,source_revision,target_id,target_revision) VALUES (${this.tenantId},${value.id},${value.revision},${reference.id},${reference.version})`);
  }
  async hasReferences(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ present: number | bigint }>>(sql`SELECT EXISTS(SELECT 1 FROM "multimodal_transport_references"
      WHERE tenant_id=${this.tenantId} AND target_id=${id}) AS present`);
    return rows.length !== 1 || Number(rows[0].present) !== 0;
  }
  async identityExists(resourceType: string, registry: string, identifier: string, exceptId?: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_transport_records" WHERE tenant_id=${this.tenantId}
      AND resource_type=${resourceType} AND registry=${registry} AND identifier=${identifier} AND state<>'deleted' ${exceptId ? sql`AND id<>${exceptId}` : empty} LIMIT 1`);
    return rows.length > 0;
  }
  async overlappingSupply(resourceId: string, from: string, until: string, exceptId?: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT c.id FROM "multimodal_transport_records" c
      JOIN "multimodal_transport_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.published_version
      JOIN "multimodal_transport_references" r ON r.tenant_id=v.tenant_id AND r.source_id=v.id AND r.source_revision=v.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind='schedule' AND r.target_id=${resourceId} AND v.state='published'
        AND COALESCE((v.body #>> '{data,movementState}'), jsonb_typeof((v.body #> '{data,movementState}')))<>'cancelled'
        AND v.starts_at<${new Date(until)} AND v.ends_at>${new Date(from)} ${exceptId ? sql`AND c.id<>${exceptId}` : empty} LIMIT 1`);
    return rows.length > 0;
  }
  async overlappingShare(provider: string, shareReference: string, from: string, until: string, exceptId?: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT c.id FROM "multimodal_transport_records" c
      JOIN "multimodal_transport_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.published_version
      WHERE c.tenant_id=${this.tenantId} AND c.kind='schedule' AND v.state='published'
        AND COALESCE((v.body #>> '{data,movementState}'), jsonb_typeof((v.body #> '{data,movementState}')))<>'cancelled'
        AND COALESCE((v.body #>> '{source,provider}'), jsonb_typeof((v.body #> '{source,provider}')))=${provider}
        AND COALESCE((v.body #>> '{data,shareReference}'), jsonb_typeof((v.body #> '{data,shareReference}')))=${shareReference}
        AND v.starts_at<${new Date(until)} AND v.ends_at>${new Date(from)} ${exceptId ? sql`AND c.id<>${exceptId}` : empty} LIMIT 1`);
    return rows.length > 0;
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<TransportOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,transport_result AS "transportResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeTransportReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveOperation(value: StoredTransportReceipt) {
    this.write(value.record.tenantId);
    const { actorId, fingerprint, ...receipt } = value;
    TransportReceiptSchema.parse(receipt);
    const enterprise = value.record.enterpriseId ? await this.original.enterprise(value.record.enterpriseId) : null;
    if (value.record.enterpriseId && (!enterprise || enterprise.tenantId !== this.tenantId || enterprise.id !== value.record.enterpriseId))
      throw new MultimodalError("denied", "运输原收据缺少真实企业关系");
    decodeTransportReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.record.enterpriseId, result: enterprise, transportResult: receipt });
    if ((await this.operation(value.operationId)).status !== "absent") conflict("原操作号已存在，不能覆盖或另记一次");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.record.enterpriseId, enterprise: enterprise ?? null });
    try {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,transport_result)
        VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.record.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    } catch (error) {
      const known = error as { code?: string; meta?: { code?: string } };
      if (known.code === "P2002" || known.code === "P2010" && known.meta?.code === "23505") conflict("原操作号已用于其他请求");
      throw error;
    }
    await this.original.audit(value);
  }
}
