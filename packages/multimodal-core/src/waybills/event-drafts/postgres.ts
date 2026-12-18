/** 原Native保存草稿索引、不可变版本及独立收据；统一操作号和审计同次提交，不追加旧operations结果列。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { EnterpriseSchema, type Enterprise } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../../operation-index";
import { TransportEventDraft, TransportEventDraftReceipt, type TransportEventDraftQuery } from "./contracts";
import type { TransportEventDraftRepository, StoredTransportEventDraftReceipt } from "./ports";
import { assertTransportEventDraft, assertTransportEventDraftTransition } from "./rules";
interface Row { id: string; enterpriseId: string; authorId: string; tripId: string; waybillId: string; revision: number | bigint; body: unknown }
export interface TransportEventDraftOperationRow extends MultimodalOperationIndexRow {
  eventDraftTenantId: string | null; eventDraftOperationId: string | null; eventDraftEnterpriseId: string | null;
  eventDraftId: string | null; eventDraftRevision: number | bigint | null; eventDraftAction: string | null;
  eventDraftSchemaVersion: number | bigint | null; transportEventDraftResult: unknown;
}
const columns = sql`d.id,d.enterprise_id AS "enterpriseId",d.author_id AS "authorId",d.trip_id AS "tripId",d.waybill_id AS "waybillId",v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && value.meta?.code === "1062"; };
/** 中心未登记新领域时拒绝，不借legacy或其他领域标签占号。 */
export function transportEventDraftOperationStorage() {
  const kind = MultimodalOperationStorage.safeParse("transport_event_draft");
  if (!kind.success) throw new MultimodalError("state_conflict", "中心尚未登记物流材料独立操作号，本次未提交");
  return kind.data;
}
export function decodeTransportEventDraftReceipt(tenantId: string, operationId: string, row: TransportEventDraftOperationRow): StoredTransportEventDraftReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row), storage = transportEventDraftOperationStorage();
  if (row.eventDraftOperationId === null) {
    if ([row.eventDraftTenantId, row.eventDraftEnterpriseId, row.eventDraftId, row.eventDraftRevision, row.eventDraftAction,
      row.eventDraftSchemaVersion, row.transportEventDraftResult].some(value => value !== null) || index.storageKind === storage)
      throw new MultimodalError("state_conflict", "原物流材料索引或独立收据缺失");
    return;
  }
  const receipt = TransportEventDraftReceipt.parse(typeof row.transportEventDraftResult === "string" ? JSON.parse(row.transportEventDraftResult) : row.transportEventDraftResult), reference = receipt.records[0];
  if (index.storageKind !== storage || receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== index.enterpriseId
    || receipt.requesterUserId !== index.actorId || row.eventDraftTenantId !== tenantId || row.eventDraftOperationId !== operationId
    || row.eventDraftEnterpriseId !== receipt.enterpriseId || row.eventDraftId !== reference.id || Number(row.eventDraftRevision) !== reference.revision
    || row.eventDraftAction !== receipt.action || Number(row.eventDraftSchemaVersion) !== 1)
    throw new MultimodalError("state_conflict", "物流材料独立收据与原操作号、作者或准确版本不符");
  return { ...receipt, actorId: index.actorId, fingerprint: index.fingerprint };
}
export class PostgresTransportEventDraftRepository implements TransportEventDraftRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredTransportEventDraftReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "原事务不能保存物流草稿"); }
  private decode(row: Row) {
    const value = assertTransportEventDraft(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.createdBy !== row.authorId
      || value.source.selectedWaybillId !== row.waybillId || value.source.trip.id !== row.tripId || value.revision !== Number(row.revision)
      || value.source.tenantId !== value.tenantId || value.source.enterpriseId !== value.enterpriseId) throw new Error("物流草稿与原索引不符"); return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_transport_event_drafts" d JOIN "multimodal_transport_event_draft_versions" v
      ON v.tenant_id=d.tenant_id AND v.id=d.id AND v.revision=d.revision WHERE d.tenant_id=${this.tenantId} AND d.id=${id}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_transport_event_drafts" d JOIN "multimodal_transport_event_draft_versions" v
      ON v.tenant_id=d.tenant_id AND v.id=d.id WHERE d.tenant_id=${this.tenantId} AND d.id=${id} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async page(enterpriseId: string, authorId: string, query: TransportEventDraftQuery) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},d.updated_at AS "updatedAt"
      FROM "multimodal_transport_event_drafts" d JOIN "multimodal_transport_event_draft_versions" v ON v.tenant_id=d.tenant_id AND v.id=d.id AND v.revision=d.revision
      WHERE d.tenant_id=${this.tenantId} AND d.enterprise_id=${enterpriseId} AND d.author_id=${authorId}
      ${query.state ? sql`AND d.state=${query.state}` : empty} ${query.waybillId ? sql`AND d.waybill_id=${query.waybillId}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("物流草稿分页缺少原总数"); return { rows: rows.filter(value => value.id).map(value => this.decode(value)), total: Number(rows[0].total) };
  }
  async save(input: TransportEventDraft, expectedRevision: number) {
    const value = assertTransportEventDraft(input); this.write(value.tenantId);
    const previous = await this.get(value.id);
    if ((previous?.revision ?? 0) !== expectedRevision) throw new MultimodalError("revision_conflict", "原物流材料已变化");
    assertTransportEventDraftTransition(previous, value, expectedRevision);
    this.decode({ id: value.id, enterpriseId: value.enterpriseId, authorId: value.createdBy, tripId: value.source.trip.id,
      waybillId: value.source.selectedWaybillId, revision: value.revision, body: value });
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "物流草稿版本不连续");
    try {
      if (expectedRevision === 0) {
        if (await this.tx.$executeRaw(sql`INSERT INTO "multimodal_transport_event_drafts"
          (tenant_id,id,enterprise_id,author_id,trip_id,waybill_id,revision,state,updated_at)
          VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.createdBy},${value.source.trip.id},${value.source.selectedWaybillId},${value.revision},${value.state},${new Date(value.updatedAt)})`) !== 1)
          throw new MultimodalError("state_conflict", "物流材料索引未完整保存");
      }
      else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_transport_event_drafts" SET revision=${value.revision},state=${value.state},updated_at=${new Date(value.updatedAt)}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision} AND enterprise_id=${value.enterpriseId}
          AND author_id=${value.createdBy} AND trip_id=${value.source.trip.id} AND waybill_id=${value.source.selectedWaybillId} AND state='draft'`) !== 1)
        throw new MultimodalError("revision_conflict", "原物流草稿已变化");
      if (await this.tx.$executeRaw(sql`INSERT INTO "multimodal_transport_event_draft_versions" (tenant_id,id,revision,body)
        VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`) !== 1)
        throw new MultimodalError("state_conflict", "物流材料历史未完整保存");
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "原物流草稿版本已存在"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<TransportEventDraftOperationRow[]>(sql`SELECT original.tenant_id AS "operationTenantId",original.operation_id AS "operationId",
      original.actor_id AS "actorId",original.request_sha256 AS fingerprint,original.enterprise_id AS "enterpriseId",
      original.enterprise_snapshot AS result,original.storage_kind AS "storageKind",
      receipt.tenant_id AS "eventDraftTenantId",receipt.operation_id AS "eventDraftOperationId",receipt.enterprise_id AS "eventDraftEnterpriseId",
      receipt.draft_id AS "eventDraftId",receipt.revision AS "eventDraftRevision",receipt.action AS "eventDraftAction",
      receipt.schema_version AS "eventDraftSchemaVersion",receipt.result_json AS "transportEventDraftResult"
      FROM "multimodal_operation_index" original LEFT JOIN "multimodal_transport_event_draft_receipts" receipt
        ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
      WHERE original.tenant_id=${this.tenantId} AND original.operation_id=${operationId}`);
    if (rows.length > 1) throw new MultimodalError("state_conflict", "原物流材料操作号重复");
    if (!rows.length) return { status: "absent" } as const;
    const receipt = decodeTransportEventDraftReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredTransportEventDraftReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...raw } = value, receipt = TransportEventDraftReceipt.parse(raw),
      enterprise = EnterpriseSchema.parse(await this.original.enterprise(value.enterpriseId)), reference = receipt.records[0],
      draft = await this.version(reference.id, reference.revision);
    if (enterprise.id !== value.enterpriseId || enterprise.tenantId !== value.tenantId || !draft || draft.state !== reference.state
      || draft.enterpriseId !== value.enterpriseId || draft.createdBy !== actorId || receipt.requesterUserId !== actorId
      || receipt.action === "save" && draft.state !== "draft" || receipt.action === "withdraw" && draft.state !== "withdrawn")
      throw new MultimodalError("state_conflict", "物流材料收据缺少准确作者、企业或历史结果");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, transportEventDraftOperationStorage(),
      { operationId: value.operationId, actorId, fingerprint, enterpriseId: value.enterpriseId, enterprise });
    try { if (await this.tx.$executeRaw(sql`INSERT INTO "multimodal_transport_event_draft_receipts"
      (tenant_id,enterprise_id,operation_id,draft_id,revision,action,schema_version,result_json)
      VALUES (${this.tenantId},${value.enterpriseId},${value.operationId},${reference.id},${reference.revision},${receipt.action},${1},CAST(${JSON.stringify(receipt)} AS JSONB))`) !== 1)
      throw new MultimodalError("state_conflict", "物流材料独立收据未完整保存"); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已占用"); throw error; }
    await this.original.audit(value);
  }
}
export function transportEventDraftAuditProjection(receipt: TransportEventDraftReceipt) {
  const reference = receipt.records[0]; return { objectId: reference.id, revision: reference.revision, state: reference.state,
    enterpriseId: receipt.enterpriseId, action: receipt.action, operationId: receipt.operationId };
}
