/** 箱货当前索引和不可变版本沿原SQL事务；全域操作号索引与原收据同次保存，不另建业务操作账。 */
import { empty, join } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { EnterpriseSchema, type Enterprise } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../../operation-index";
import type { TrackingTarget } from "../container-contracts";
import { ContainerRecordSchema, ContainerReceiptSchema, type ContainerQuery, type ContainerRecord, type ContainerRecordKind, type ContainerRecordOf } from "./contracts";
import type { ContainersRepository, StoredContainerReceipt } from "./ports";

export interface ContainerOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; containerResult: unknown }
type Indexed = { id: string; kind: ContainerRecordKind; enterpriseId: string; operatorEnterpriseId: string; receiverEnterpriseId: string | null;
  orderId: string | null; containerId: string | null; targetKind: string | null; targetId: string | null; registry: string | null; identifier: string | null;
  providerKey: string | null; originalEventId: string | null; revision: number | bigint; body: unknown };
const columns = sql`c.id,c.kind,c.enterprise_id AS "enterpriseId",c.operator_enterprise_id AS "operatorEnterpriseId",c.receiver_enterprise_id AS "receiverEnterpriseId",
  c.order_id AS "orderId",c.container_id AS "containerId",c.target_kind AS "targetKind",c.target_id AS "targetId",c.registry,c.identifier,
  c.provider_key AS "providerKey",c.original_event_id AS "originalEventId",v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && value.meta?.code === "1062"; };
export const trackingProviderKey = (provider: string) => provider.normalize("NFKC").trim().toLowerCase();
function identities(record: ContainerRecord) {
  return { enterpriseId: record.value.enterpriseId, operatorEnterpriseId: "operatorEnterpriseId" in record.value ? record.value.operatorEnterpriseId : record.value.enterpriseId,
    receiverEnterpriseId: record.kind === "grant" ? record.value.receiverEnterpriseId : null, orderId: record.kind === "binding" ? record.value.orderId : null,
    containerId: "containerId" in record.value ? record.value.containerId : record.kind === "tracking" && record.value.target.kind === "container" ? record.value.target.id : null,
    targetKind: record.kind === "tracking" ? record.value.target.kind : null, targetId: record.kind === "tracking" ? record.value.target.id : null,
    registry: record.kind === "container" ? record.value.registry : null, identifier: record.kind === "container" ? record.value.identifier : null,
    providerKey: record.kind === "tracking" ? trackingProviderKey(record.value.provider) : null, originalEventId: record.kind === "tracking" ? record.value.originalEventId : null };
}
export function decodeContainerReceipt(tenantId: string, operationId: string, row: ContainerOperationRow): StoredContainerReceipt | undefined {
  if (row.containerResult === null) return undefined;
  const receipt = ContainerReceiptSchema.parse(row.containerResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.operationId !== operationId || receipt.tenantId !== tenantId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("箱货原收据与企业和操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresContainersRepository implements ContainersRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredContainerReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能办理箱货"); }
  private decode(row: Indexed): ContainerRecord {
    const record = ContainerRecordSchema.parse(row.body), index = identities(record);
    if (record.kind !== row.kind || record.value.id !== row.id || record.value.tenantId !== this.tenantId || record.value.revision !== Number(row.revision)
      || Object.entries(index).some(([key, value]) => row[key as keyof Indexed] !== value)) throw new Error("原箱货版本与身份索引不符"); return record;
  }
  private async records<Kind extends ContainerRecordKind>(kind: Kind, filter: ReturnType<typeof sql>): Promise<ContainerRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_container_records" c JOIN "multimodal_container_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.kind=${kind} ${filter} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as ContainerRecordOf<Kind>);
  }
  async get<Kind extends ContainerRecordKind>(kind: Kind, id: string): Promise<ContainerRecordOf<Kind> | undefined> { return (await this.records(kind, sql`AND c.id=${id}`))[0]; }
  async version<Kind extends ContainerRecordKind>(kind: Kind, id: string, revision: number): Promise<ContainerRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_container_records" c JOIN "multimodal_container_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]).value as ContainerRecordOf<Kind> : undefined;
  }
  async page(enterpriseId: string, query: ContainerQuery) {
    // 只检索本行可显示的业务字段，禁止从其他企业的箱档案反查授权、封志或轨迹。
    const fields = {
      container: ["identifier", "registry", "ownerLegalName", "containerType"],
      grant: ["receiverEnterpriseId", "id"],
      binding: ["identifier", "containerType", "sealAtPacking", "sealAtUnpacking"],
      seal: ["previousSeal", "seal"],
      tracking: ["provider", "originalEventId"]
    };
    const search = query.search ? join(fields[query.kind].map(name => {
      const field = sql`jsonb_path_query_first(v.body, CAST(${"$.value." + name} AS JSONPATH))`;
      return sql`(jsonb_typeof(CAST(${field} AS JSONB))='string' AND strpos(LOWER(COALESCE((${field} #>> '{}'), jsonb_typeof(CAST(${field} AS JSONB)))), LOWER(${query.search}))>0)`;
    }), " OR ") : empty;
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},c.updated_at AS "updatedAt"
      FROM "multimodal_container_records" c JOIN "multimodal_container_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind=${query.kind} AND (c.enterprise_id=${enterpriseId} OR c.operator_enterprise_id=${enterpriseId} OR c.receiver_enterprise_id=${enterpriseId} OR c.unpacking_enterprise_id=${enterpriseId})
      ${query.search ? sql`AND (${search})` : empty}
      ${query.state ? sql`AND c.state=${query.state}` : empty}
      ${query.targetKind ? sql`AND c.target_kind=${query.targetKind}` : empty}
      ${query.targetId ? sql`AND c.target_id=${query.targetId}` : empty}
      ${query.quality ? sql`AND COALESCE((v.body #>> '{value,quality}'), jsonb_typeof((v.body #> '{value,quality}')))=${query.quality}` : empty}
      ${query.occurredFrom ? sql`AND CAST(REPLACE(REPLACE(COALESCE((v.body #>> '{value,occurredAt}'), jsonb_typeof((v.body #> '{value,occurredAt}'))),'T',' '),'Z','') AS TIMESTAMP(6)) >= CAST(REPLACE(REPLACE(${query.occurredFrom},'T',' '),'Z','') AS TIMESTAMP(6))` : empty}
      ${query.occurredUntil ? sql`AND CAST(REPLACE(REPLACE(COALESCE((v.body #>> '{value,occurredAt}'), jsonb_typeof((v.body #> '{value,occurredAt}'))),'T',' '),'Z','') AS TIMESTAMP(6)) < CAST(REPLACE(REPLACE(${query.occurredUntil},'T',' '),'Z','') AS TIMESTAMP(6))` : empty}
      ${query.containerId ? sql`AND (c.container_id=${query.containerId} OR c.kind='container' AND c.id=${query.containerId})` : empty}
      ${query.orderId ? sql`AND c.order_id=${query.orderId}` : empty}) SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("箱货分页缺少原总数观察"); return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row)) };
  }
  async available(enterpriseId: string, at: string, offset: number, limit: number) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},c.updated_at AS "updatedAt"
      FROM "multimodal_container_records" c JOIN "multimodal_container_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind='container' AND c.state='active' AND c.window_from<=${new Date(at)} AND c.window_until>=${new Date(at)}
      AND (c.enterprise_id=${enterpriseId} OR EXISTS (SELECT 1 FROM "multimodal_container_records" g WHERE g.tenant_id=c.tenant_id AND g.kind='grant' AND g.container_id=c.id
        AND g.receiver_enterprise_id=${enterpriseId} AND g.state='accepted' AND g.container_revision=c.revision AND g.window_from<=${new Date(at)} AND g.window_until>=${new Date(at)})))
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("可用箱分页缺少原总数观察"); return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row).value as ContainerRecordOf<"container">) };
  }
  async identity(registry: string, identifier: string, exceptId?: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_container_records" WHERE tenant_id=${this.tenantId} AND kind='container'
      AND registry=${registry} AND identifier=${identifier} ${exceptId ? sql`AND id<>${exceptId}` : empty} LIMIT 1`); return rows.length > 0;
  }
  grants(containerId: string) { return this.records("grant", sql`AND c.container_id=${containerId}`); }
  bindings(filter: { containerId?: string; orderId?: string }) {
    if (!filter.containerId && !filter.orderId) throw new Error("箱货关系查询须有原箱或订单范围");
    return this.records("binding", sql`${filter.containerId ? sql`AND c.container_id=${filter.containerId}` : empty} ${filter.orderId ? sql`AND c.order_id=${filter.orderId}` : empty}`);
  }
  seals(containerId: string) { return this.records("seal", sql`AND c.container_id=${containerId}`); }
  points(target: TrackingTarget) { return this.records("tracking", sql`AND c.target_kind=${target.kind} AND c.target_id=${target.id}`); }
  async pointIdentity(target: TrackingTarget, provider: string, originalEventId: string) {
    return (await this.records("tracking", sql`AND c.target_kind=${target.kind} AND c.target_id=${target.id} AND c.provider_key=${trackingProviderKey(provider)} AND c.original_event_id=${originalEventId}`))[0];
  }
  async save(record: ContainerRecord, expectedRevision: number) {
    ContainerRecordSchema.parse(record); const { kind, value } = record, index = identities(record); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("箱货版本必须连续");
    const state = "state" in value ? value.state : "recorded", from = kind === "container" ? record.value.availableFrom : kind === "grant" ? record.value.from : null,
      until = kind === "container" ? record.value.availableUntil : kind === "grant" ? record.value.until : null,
      containerRevision = "containerRevision" in value ? value.containerRevision : null,
      resourceId = kind === "tracking" && record.value.target.kind === "resource" ? record.value.target.id : null,
      tripId = kind === "tracking" && record.value.target.kind === "trip" ? record.value.target.id : null, unpackingEnterpriseId = kind === "binding" ? record.value.unpackingEnterpriseId : null;
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_container_records"
        (tenant_id,id,kind,enterprise_id,operator_enterprise_id,receiver_enterprise_id,unpacking_enterprise_id,order_id,container_id,container_revision,target_kind,target_id,resource_id,trip_id,registry,identifier,
          provider_key,original_event_id,window_from,window_until,state,revision,updated_at)
        VALUES (${this.tenantId},${value.id},${kind},${index.enterpriseId},${index.operatorEnterpriseId},${index.receiverEnterpriseId},${unpackingEnterpriseId},${index.orderId},${index.containerId},${containerRevision},
          ${index.targetKind},${index.targetId},${resourceId},${tripId},${index.registry},${index.identifier},${index.providerKey},${index.originalEventId},${from ? new Date(from) : null},${until ? new Date(until) : null},${state},${value.revision},${new Date(value.updatedAt)})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_container_records" SET state=${state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},
          window_from=${from ? new Date(from) : null},window_until=${until ? new Date(until) : null},unpacking_enterprise_id=${unpackingEnterpriseId}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind} AND enterprise_id=${index.enterpriseId} AND operator_enterprise_id=${index.operatorEnterpriseId}
            AND receiver_enterprise_id IS NOT DISTINCT FROM ${index.receiverEnterpriseId} AND order_id IS NOT DISTINCT FROM ${index.orderId} AND container_id IS NOT DISTINCT FROM ${index.containerId} AND container_revision IS NOT DISTINCT FROM ${containerRevision}
            AND target_kind IS NOT DISTINCT FROM ${index.targetKind} AND target_id IS NOT DISTINCT FROM ${index.targetId} AND registry IS NOT DISTINCT FROM ${index.registry} AND identifier IS NOT DISTINCT FROM ${index.identifier}
            AND provider_key IS NOT DISTINCT FROM ${index.providerKey} AND original_event_id IS NOT DISTINCT FROM ${index.originalEventId} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "原箱货对象版本或身份已变化");
      }
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_container_versions" (tenant_id,id,kind,revision,body) VALUES (${this.tenantId},${value.id},${kind},${value.revision},CAST(${JSON.stringify(record)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "原箱身份、定位事件或对象版本已经登记"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<ContainerOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,container_result AS "containerResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeContainerReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredContainerReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId);
    decodeContainerReceipt(this.tenantId, receipt.operationId, { actorId, fingerprint, enterpriseId: receipt.enterpriseId, result: enterprise, containerResult: receipt });
    for (const reference of receipt.records) {
      const saved = await this.get(reference.kind, reference.id);
      if (!saved || saved.revision !== reference.revision || ![saved.enterpriseId, "operatorEnterpriseId" in saved ? saved.operatorEnterpriseId : null,
        "receiverEnterpriseId" in saved ? saved.receiverEnterpriseId : null, "unpackingEnterpriseId" in saved ? saved.unpackingEnterpriseId : null].includes(receipt.enterpriseId)) throw new Error("原收据缺少相符的本次箱货结果");
    }
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,container_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用"); throw error; }
    await this.original.audit(value);
  }
}
