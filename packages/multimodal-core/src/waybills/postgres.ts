/** 四类运单、趟次与资源占用使用同一租户原事务；全域操作号索引与原收据共同防跨模块重做。 */
import { createHash } from "node:crypto";
import { empty, join, type Sql } from "@prisma/client/runtime/library";
import { isMultimodalUniqueViolation as duplicate } from "../postgres-errors";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, Id, MultimodalError, type Enterprise } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { WaybillRecordSchema, WaybillReceiptSchema, type WaybillRecord, type WaybillRecordKind, type WaybillRecordOf } from "./contracts";
import type { StoredWaybillReceipt, WaybillPageQuery, WaybillsRepository } from "./ports";
import type { BookingQuery } from "./booking-contracts";

type Indexed = { id: string; kind: WaybillRecordKind; enterpriseId: string; operatorEnterpriseId: string; revision: number | bigint; body: unknown;
  orderId: string | null; planId: string | null; commissionId: string | null; projectId: string | null; executionBasis: string | null };
export interface WaybillOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; waybillResult: unknown }
const basisColumns = sql`c.order_id AS "orderId",c.plan_id AS "planId",c.commission_id AS "commissionId",c.project_id AS "projectId",c.execution_basis AS "executionBasis"`;
const columns = sql`c.id,c.kind,c.enterprise_id AS "enterpriseId",c.operator_enterprise_id AS "operatorEnterpriseId",c.revision,v.body,${basisColumns}`;
export function decodeWaybillReceipt(tenantId: string, operationId: string, row: WaybillOperationRow): StoredWaybillReceipt | undefined {
  if (row.waybillResult === null) return undefined;
  const receipt = WaybillReceiptSchema.parse(row.waybillResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原运单收据与索引或企业结果不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresWaybillsRepository implements WaybillsRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredWaybillReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不可修改运输执行"); }
  private decode(row: Indexed) {
    const record = WaybillRecordSchema.parse(row.body), value = record.value, operator = "operatorEnterpriseId" in value ? value.operatorEnterpriseId : value.enterpriseId;
    if (record.kind === "booking" && (record.value.railwayRequest ? record.value.requestedSchedule !== null : record.value.requestedSchedule === null))
      throw new Error("原订舱的班期／大宗请车来源不符");
    if (record.kind !== row.kind || value.id !== row.id || value.revision !== Number(row.revision) || value.tenantId !== this.tenantId
      || value.enterpriseId !== row.enterpriseId || operator !== row.operatorEnterpriseId) throw new Error("运单对象与原版本索引不符");
    if (record.kind === "waybill" ? record.value.orderId !== row.orderId || record.value.planId !== row.planId || record.value.commissionId !== row.commissionId
      || (record.value.reverseExecution?.projectId ?? record.value.projectExecution?.projectId ?? null) !== row.projectId
      || (record.value.reverseExecution ? "reverse" : record.value.projectExecution?.basis.kind ?? null) !== row.executionBasis
      : [row.orderId,row.planId,row.commissionId,row.projectId,row.executionBasis].some(value => value !== null)) throw new Error("运单准确执行依据与原索引不符"); return record;
  }
  async get<Kind extends WaybillRecordKind>(kind: Kind, id: string): Promise<WaybillRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_waybill_records" c JOIN "multimodal_waybill_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind}`);
    return rows[0] ? this.decode(rows[0]).value as WaybillRecordOf<Kind> : undefined;
  }
  async version<Kind extends WaybillRecordKind>(kind: Kind, id: string, revision: number): Promise<WaybillRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT c.id,c.kind,c.enterprise_id AS "enterpriseId",c.operator_enterprise_id AS "operatorEnterpriseId",v.revision,v.body,${basisColumns}
      FROM "multimodal_waybill_records" c JOIN "multimodal_waybill_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind
      WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]).value as WaybillRecordOf<Kind> : undefined;
  }
  async page(enterpriseId: string, query: WaybillPageQuery) {
    const search = query.search?.replace(/[\\%_]/g, character => `\\${character}`);
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},c.updated_at AS "updatedAt"
      FROM "multimodal_waybill_records" c JOIN "multimodal_waybill_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind=${query.kind} AND c.state<>'deleted'
        AND (c.operator_enterprise_id=${enterpriseId} OR c.kind='waybill' AND c.enterprise_id=${enterpriseId} AND c.state<>'draft')
        ${query.recordId ? sql`AND c."id" = ${query.recordId}` : empty}
        ${query.projectId ? sql`AND c."project_id" = ${query.projectId}` : empty}
        ${query.numberContains ? sql`AND strpos(c."live_number", ${query.numberContains}) > 0` : empty}
        ${query.region ? sql`AND (v."body" #>> '{value,sender,region}' = ${query.region}
          OR v."body" #>> '{value,receiver,region}' = ${query.region})` : empty}
         ${query.bookingType ? sql`AND c.kind='booking' AND ((v.body #> '{value,railwayRequest}') IS NOT NULL)=${query.bookingType === "railway_bulk"}` : empty}
        ${query.orderId ? sql`AND c.order_id=${query.orderId}` : empty} ${query.tripId ? sql`AND c.trip_id=${query.tripId}` : empty}
        ${query.commissionId ? sql`AND c.commission_id=${query.commissionId}` : empty} ${query.mode ? sql`AND c.mode=${query.mode}` : empty}
        ${query.state ? sql`AND c.state=${query.state}` : empty} ${query.from ? sql`AND c.updated_at>=${new Date(query.from)}` : empty} ${query.until ? sql`AND c.updated_at<${new Date(query.until)}` : empty}
        ${search ? sql`AND (c.live_number LIKE ${`%${search}%`} OR c.order_number LIKE ${`%${search}%`} OR c.document_number LIKE ${`%${search}%`}
          OR c.kind='booking' AND (COALESCE((v.body #>> '{value,requestedSchedule,code}'), jsonb_typeof((v.body #> '{value,requestedSchedule,code}'))) LIKE ${`%${search}%`} OR COALESCE((v.body #>> '{value,contactName}'), jsonb_typeof((v.body #> '{value,contactName}'))) LIKE ${`%${search}%`})
          OR c.kind='waybill' AND EXISTS (SELECT 1 FROM "multimodal_waybill_records" d JOIN "multimodal_waybill_versions" dv
            ON dv.tenant_id=d.tenant_id AND dv.id=d.id AND dv.revision=d.revision WHERE d.tenant_id=c.tenant_id AND d.kind='document'
            AND d.document_number LIKE ${`%${search}%`} AND ((dv.body #> '{value,allocations}') @> jsonb_build_array(jsonb_build_object('waybillId', c.id)))))` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("运输分页缺少总数观察"); return { rows: rows.filter(value => value.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  private async related<Kind extends WaybillRecordKind>(kind: Kind, filter: Sql): Promise<WaybillRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_waybill_records" c JOIN "multimodal_waybill_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.kind=${kind} AND ${filter} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as WaybillRecordOf<Kind>);
  }
  waybills(filter: { orderId?: string; tripId?: string; commissionId?: string; planId?: string; projectId?: string }) {
    if (!Object.values(filter).some(Boolean)) throw new Error("运单内部查询须指定原业务范围");
    return this.related("waybill", sql`1=1 ${filter.orderId ? sql`AND c.order_id=${filter.orderId}` : empty} ${filter.tripId ? sql`AND c.trip_id=${filter.tripId}` : empty}
      ${filter.commissionId ? sql`AND c.commission_id=${filter.commissionId}` : empty} ${filter.planId ? sql`AND c.plan_id=${filter.planId}` : empty}
      ${filter.projectId ? sql`AND c.project_id=${filter.projectId}` : empty}`);
  }
  capacities(filter: { targetIds?: readonly string[]; tripId?: string; waybillId?: string; bookingId?: string }) {
    if (filter.targetIds?.length === 0) return Promise.resolve([]);
    if (!filter.targetIds?.length && !filter.tripId && !filter.waybillId && !filter.bookingId) throw new Error("容量观察须指定原资源或任务");
    const waybillId = filter.waybillId ? Id.parse(filter.waybillId) : undefined;
    return this.related("capacity", sql`1=1 ${filter.targetIds?.length ? sql`AND c.target_id IN (${join([...filter.targetIds])})` : empty}
      ${filter.tripId ? sql`AND c.trip_id=${filter.tripId}` : empty} ${waybillId ? sql`AND (c.waybill_id=${waybillId}
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v.body #> '{value,boxShares}', '[]'::jsonb)) AS share
          WHERE (share #> '{waybillIds}') @> jsonb_build_array(CAST(${waybillId} AS TEXT))))` : empty} ${filter.bookingId ? sql`AND c.booking_id=${filter.bookingId}` : empty}`);
  }
  async tripReceipts(enterpriseId: string, tripIds: readonly string[]) {
    if (!tripIds.length) return [];
    const rows = await this.tx.$queryRaw<Array<WaybillOperationRow & { operationId: string }>>(sql`
      SELECT "operation_id" AS "operationId", "actor_id" AS "actorId", "fingerprint", "enterprise_id" AS "enterpriseId",
        "result", "waybill_result" AS "waybillResult"
      FROM "multimodal_operations"
      WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${enterpriseId}
        AND "waybill_result"->>'action' IN ('depart_trip', 'finish_trip')
        AND "waybill_result" #>> '{records,0,id}' IN (${join([...tripIds])})`);
    return rows.map(row => {
      const receipt = decodeWaybillReceipt(this.tenantId, row.operationId, row);
      if (!receipt || receipt.enterpriseId !== enterpriseId || receipt.records[0].kind !== "trip" || !tripIds.includes(receipt.records[0].id))
        throw new Error("原发运或结束收据与本页趟次不符");
      return receipt;
    });
  }
  async bookings(userId: string, query: BookingQuery) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},c.updated_at AS "updatedAt"
      FROM "multimodal_waybill_records" c JOIN "multimodal_waybill_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind='booking' AND c.requester_user_id=${userId} ${query.state ? sql`AND c.state=${query.state}` : empty}
        ${query.bookingType ? sql`AND ((v.body #> '{value,railwayRequest}') IS NOT NULL)=${query.bookingType === "railway_bulk"}` : empty}
        ${query.orderId ? sql`AND (COALESCE((v.body #>> '{value,railwayRequest,source,orderId}'), jsonb_typeof((v.body #> '{value,railwayRequest,source,orderId}')))=${query.orderId}
          OR COALESCE((v.body #>> '{value,contractSource,orderId}'), jsonb_typeof((v.body #> '{value,contractSource,orderId}')))=${query.orderId})` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("本人预订查询缺少原总数观察");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => { const record = this.decode(row); if (record.kind !== "booking" || record.value.requesterUserId !== userId) throw new Error("预订本人索引不符"); return record.value; }) };
  }
  documents(filter: { waybillId?: string; parentDocumentId?: string }) {
    if (!filter.waybillId && !filter.parentDocumentId) throw new Error("原单查询须指定已授权运单或主单范围");
    return this.related("document", sql`1=1 ${filter.waybillId ? sql`AND ((v.body #> '{value,allocations}') @> CAST(${JSON.stringify([{ waybillId: filter.waybillId }])} AS JSONB))` : empty}
      ${filter.parentDocumentId ? sql`AND COALESCE((v.body #>> '{value,parentDocumentId}'), jsonb_typeof((v.body #> '{value,parentDocumentId}')))=${filter.parentDocumentId}` : empty}`);
  }
  async lockResources(ids: readonly string[]) {
    this.write(); const ordered = [...new Set(ids)].sort(); if (!ordered.length) return;
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_transport_records" WHERE tenant_id=${this.tenantId} AND id IN (${join(ordered)}) ORDER BY id FOR UPDATE`);
    if (rows.length !== ordered.length) throw new MultimodalError("not_found", "原占用资源缺失");
  }
  async save(record: WaybillRecord, expectedRevision: number) {
    WaybillRecordSchema.parse(record); const { value, kind } = record; this.write(value.tenantId);
    if (record.kind === "booking" && (record.value.railwayRequest ? record.value.requestedSchedule !== null : record.value.requestedSchedule === null))
      throw new Error("原订舱不能以空班期冒充大宗请车来源");
    if (value.revision !== expectedRevision + 1 || kind === "document" && expectedRevision !== 0) throw new Error("修订必须连续，正式外部原单登记不可覆盖");
    const operator = "operatorEnterpriseId" in value ? value.operatorEnterpriseId : value.enterpriseId;
    const orderId = kind === "waybill" ? record.value.orderId : null, orderNumber = kind === "waybill" ? record.value.orderNumber : null;
    const planId = kind === "waybill" ? record.value.planId : null, commissionId = kind === "waybill" ? record.value.commissionId : null;
    const projectId = kind === "waybill" ? record.value.reverseExecution?.projectId ?? record.value.projectExecution?.projectId ?? null : null,
      executionBasis = kind === "waybill" ? record.value.reverseExecution ? "reverse" : record.value.projectExecution?.basis.kind ?? null : null;
    const tripId = "tripId" in value ? value.tripId : null, waybillId = kind === "capacity" ? record.value.waybillId : null, targetId = kind === "capacity" ? record.value.target.id : null;
    const bookingId = kind === "capacity" ? record.value.bookingId : null, requesterUserId = kind === "booking" ? record.value.requesterUserId : null;
    const mode = kind === "trip" ? record.value.assignment.mode : kind === "booking" ? record.value.railwayRequest ? "rail"
      : (record.value.offer?.schedule ?? record.value.requestedSchedule)?.mode ?? null : "mode" in value ? value.mode : null;
    const liveNumber = (kind === "trip" || kind === "waybill") && "number" in value && value.state !== "deleted" ? value.number : null;
    const documentNumber = kind === "document" ? record.value.number : null;
    const documentIdentity = kind === "document" ? createHash("sha256").update(JSON.stringify([record.value.mode,record.value.documentType,record.value.issuer.normalize("NFKC").trim(),record.value.number.normalize("NFKC").trim()])).digest("hex") : null;
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_waybill_records"
        (tenant_id,id,kind,enterprise_id,operator_enterprise_id,state,revision,updated_at,order_id,order_number,plan_id,commission_id,trip_id,waybill_id,booking_id,requester_user_id,target_id,mode,live_number,document_number,document_identity,project_id,execution_basis)
        VALUES (${this.tenantId},${value.id},${kind},${value.enterpriseId},${operator},${value.state},${value.revision},${new Date(value.updatedAt)},${orderId},${orderNumber},${planId},${commissionId},${tripId},${waybillId},${bookingId},${requesterUserId},${targetId},${mode},${liveNumber},${documentNumber},${documentIdentity},${projectId},${executionBasis})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_waybill_records" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},trip_id=${tripId},waybill_id=${waybillId},booking_id=${bookingId},live_number=${liveNumber},mode=${mode}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind} AND enterprise_id=${value.enterpriseId} AND operator_enterprise_id=${operator} AND revision=${expectedRevision}
          AND order_id IS NOT DISTINCT FROM ${orderId} AND plan_id IS NOT DISTINCT FROM ${planId} AND commission_id IS NOT DISTINCT FROM ${commissionId} AND project_id IS NOT DISTINCT FROM ${projectId} AND execution_basis IS NOT DISTINCT FROM ${executionBasis}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "运输执行或占用对象已变化");
      }
    } catch (error) { if (duplicate(error)) throw new MultimodalError("state_conflict", "本企业已有该运单／趟次编号或原承运单据，请核对原记录"); throw error; }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_waybill_versions" (tenant_id,id,revision,kind,body) VALUES (${this.tenantId},${value.id},${value.revision},${kind},CAST(${JSON.stringify(record)} AS JSONB))`);
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<WaybillOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,waybill_result AS "waybillResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeWaybillReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredWaybillReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId);
    decodeWaybillReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, waybillResult: receipt });
    for (const reference of value.records) {
      const saved = await this.get(reference.kind, reference.id), owner = saved && ("operatorEnterpriseId" in saved ? saved.operatorEnterpriseId : saved.enterpriseId);
      if (!saved || owner !== value.enterpriseId || saved.revision !== reference.revision || saved.state !== reference.state) throw new Error("原收据缺少本次同事务保存的运输结果");
    }
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    try {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,waybill_result)
        VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用"); throw error; }
    await this.original.audit(value);
  }
}
