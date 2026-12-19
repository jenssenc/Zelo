/** 原Native内版本、交换引用与统一操作号；旧结果保持原表，不启动事务、不执行DDL或外部发送。 */
import { z } from "zod";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../../operation-index";
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import type { MultimodalSqlTransaction } from "../../postgres";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { CarrierConnection, CarrierInbox, CarrierMapping, CarrierOutbox, CarrierReceipt, type CarrierPageQuery } from "./contracts";
import type { CarrierOriginalStorage, CarrierRepository, StoredCarrierReceipt } from "./ports";
import { fail } from "./rules";
const stored = z.object({ receipt: CarrierReceipt, actor: z.discriminatedUnion("kind", [z.object({ kind: z.literal("operator"), id: PlatformId }).strict(),
  z.object({ kind: z.literal("service"), id: PlatformId, credentialId: PlatformId.nullable() }).strict()]), fingerprint: z.string().regex(/^[a-f0-9]{64}$/), joinedOriginal: z.boolean() }).strict();
export type CarrierOperationRow = { actorId: string; fingerprint: string; enterpriseId: string; result: unknown; carrierResult: unknown };
export function decodeCarrierReceipt(tenantId: string, operationId: string, row: CarrierOperationRow): StoredCarrierReceipt | undefined {
  if (row.carrierResult == null) return undefined;
  const value = stored.parse(row.carrierResult), receipt = value.receipt, enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId || enterprise.id !== row.enterpriseId
    || value.actor.id !== row.actorId || receipt.digest !== value.fingerprint || !/^[a-f0-9]{64}$/.test(row.fingerprint) || !value.joinedOriginal && row.fingerprint !== value.fingerprint) throw new Error("承运商原收据索引不符");
  return { ...receipt, actor: value.actor, fingerprint: value.fingerprint };
}
type Row = { tenantId: string; id: string; enterpriseId: string; revision: number | bigint; state: string; body: unknown };
const cols = sql`v.tenant_id AS "tenantId",v.id,v.enterprise_id AS "enterpriseId",v.revision,v.state,v.body`;
export class PostgresCarrierRepository implements CarrierRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean, private readonly original: CarrierOriginalStorage) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) fail("denied", "当前事务不能写承运商资料"); }
  private connectionRow(row: Row) {
    const value = CarrierConnection.parse(row.body);
    if (value.tenantId !== this.tenantId || row.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.revision !== Number(row.revision) || value.state !== row.state) throw new Error("连接版本索引不符"); return value;
  }
  async connection(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${cols} FROM "multimodal_carrier_connections" c JOIN "multimodal_carrier_connection_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id}`);
    return rows[0] && this.connectionRow(rows[0]);
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${cols} FROM "multimodal_carrier_connection_versions" v WHERE v.tenant_id=${this.tenantId} AND v.id=${id} AND v.revision=${revision}`);
    return rows[0] && this.connectionRow(rows[0]);
  }
  async page(enterpriseId: string, query: CarrierPageQuery) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${cols} FROM "multimodal_carrier_connections" c JOIN "multimodal_carrier_connection_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.enterprise_id=${enterpriseId} ${query.state ? sql`AND c.state=${query.state}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN (SELECT * FROM visible ORDER BY id LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.id`);
    if (!rows.length) throw new Error("连接列表缺少总数"); return { rows: rows.filter(row => row.id).map(row => this.connectionRow(row)), total: Number(rows[0].total) };
  }
  async active() {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${cols} FROM "multimodal_carrier_connections" c JOIN "multimodal_carrier_connection_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.state='active' ORDER BY c.id LIMIT 1001`);
    if (rows.length > 1000) fail("state_conflict", "当前租户活动连接超过原有界事件处理范围"); return rows.map(row => this.connectionRow(row));
  }
  async governed(enterpriseId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${cols} FROM "multimodal_carrier_connections" c JOIN "multimodal_carrier_connection_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.governing_revision
      WHERE c.tenant_id=${this.tenantId} AND c.enterprise_id=${enterpriseId} ORDER BY c.id LIMIT 1001`);
    if (rows.length > 1000) fail("state_conflict", "企业主办连接超过有界核对范围"); return rows.map(row => this.connectionRow(row));
  }
  async saveConnection(input: CarrierConnection, expectedRevision: number) {
    const value = CarrierConnection.parse(input); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) fail("revision_conflict", "连接版本须连续追加");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_connections" (tenant_id,id,enterprise_id,revision,state,governing_revision) VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.revision},${value.state},${value.governingRevision})`);
    else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_carrier_connections" SET revision=${value.revision},state=${value.state},governing_revision=${value.governingRevision} WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id=${value.enterpriseId} AND revision=${expectedRevision}`) !== 1) fail("revision_conflict", "连接版本已变化");
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_connection_versions" (tenant_id,id,enterprise_id,revision,state,body) VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.revision},${value.state},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  private mappingRow(row: Row & { connectionId: string; mappingVersion: number | bigint; objectType: string; externalId: string; localId: string }) {
    const value = CarrierMapping.parse(row.body);
    if (value.tenantId !== this.tenantId || row.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.revision !== Number(row.revision) || value.state !== row.state
      || value.connectionId !== row.connectionId || value.mappingVersion !== Number(row.mappingVersion) || value.objectType !== row.objectType || value.externalId !== row.externalId || value.localId !== row.localId) throw new Error("原对象映射索引不符"); return value;
  }
  private async mappingRows(connectionId: string, predicate = empty, limit = 1) {
    const rows = await this.tx.$queryRaw<Parameters<PostgresCarrierRepository["mappingRow"]>[0][]>(sql`SELECT ${cols},v.connection_id AS "connectionId",v.mapping_version AS "mappingVersion",v.object_type AS "objectType",v.external_id AS "externalId",v.local_id AS "localId"
      FROM "multimodal_carrier_mappings" c JOIN "multimodal_carrier_mapping_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.connection_id=${connectionId} ${predicate} ORDER BY v.id LIMIT ${limit}`);
    return rows.map(row => this.mappingRow(row));
  }
  async mapping(connectionId: string, id: string) { return (await this.mappingRows(connectionId, sql`AND c.id=${id}`))[0]; }
  async external(connectionId: string, version: number, type: string, id: string) { return (await this.mappingRows(connectionId, sql`AND c.mapping_version=${version} AND c.object_type=${type} AND c.external_id=${id}`))[0]; }
  async local(connectionId: string, version: number, type: string, id: string) { return (await this.mappingRows(connectionId, sql`AND c.mapping_version=${version} AND c.object_type=${type} AND c.local_id=${id}`))[0]; }
  mappings(connectionId: string, limit: number) { return this.mappingRows(connectionId, empty, limit); }
  async saveMapping(input: CarrierMapping, expectedRevision: number) {
    const value = CarrierMapping.parse(input); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) fail("revision_conflict", "映射版本须连续追加");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_mappings" (tenant_id,id,enterprise_id,connection_id,mapping_version,object_type,external_id,local_id,revision)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.connectionId},${value.mappingVersion},${value.objectType},${value.externalId},${value.localId},${value.revision})`);
    else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_carrier_mappings" SET revision=${value.revision} WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id=${value.enterpriseId} AND connection_id=${value.connectionId}
      AND mapping_version=${value.mappingVersion} AND object_type=${value.objectType} AND external_id=${value.externalId} AND local_id=${value.localId} AND revision=${expectedRevision}`) !== 1) fail("revision_conflict", "映射身份或版本已变化");
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_mapping_versions" (tenant_id,id,enterprise_id,connection_id,mapping_version,object_type,external_id,local_id,revision,state,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.connectionId},${value.mappingVersion},${value.objectType},${value.externalId},${value.localId},${value.revision},${value.state},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  private inboxRow(row: { id: string; tenantId: string; enterpriseId: string; connectionId: string; operationId: string; externalRequestId: string; eventId: string | null; body: unknown }) {
    const value = CarrierInbox.parse(row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || row.tenantId !== this.tenantId || value.enterpriseId !== row.enterpriseId || value.connectionId !== row.connectionId
      || value.operationId !== row.operationId || value.externalRequestId !== row.externalRequestId || value.cause.eventId !== row.eventId) throw new Error("原收件索引不符"); return value;
  }
  private async inboxRows(connectionId: string, predicate = empty, limit = 50) {
    const rows = await this.tx.$queryRaw<Parameters<PostgresCarrierRepository["inboxRow"]>[0][]>(sql`SELECT tenant_id AS "tenantId",id,enterprise_id AS "enterpriseId",connection_id AS "connectionId",operation_id AS "operationId",external_request_id AS "externalRequestId",event_id AS "eventId",body
      FROM "multimodal_carrier_inbox" WHERE tenant_id=${this.tenantId} AND connection_id=${connectionId} ${predicate} ORDER BY received_at DESC,id LIMIT ${limit}`);
    return rows.map(row => this.inboxRow(row));
  }
  inboxKey(connectionId: string, operationId: string, externalRequestId: string, eventId?: string | null) {
    return this.inboxRows(connectionId, sql`AND (operation_id=${operationId} OR external_request_id=${externalRequestId} ${eventId ? sql`OR event_id=${eventId}` : empty})`, 3);
  }
  inbox(connectionId: string, limit: number) { return this.inboxRows(connectionId, empty, limit); }
  async creation(connectionId: string, mappingVersion: number, objectType: string, externalId: string) {
    return (await this.inboxRows(connectionId, sql`AND object_type=${objectType} AND external_id=${externalId} AND disposition='applied'
      AND (body #> '{mappingVersion}')=to_jsonb(CAST(${mappingVersion} AS BIGINT)) AND jsonb_typeof((body #> '{object,id}'))='null'`, 1))[0];
  }
  async appendInbox(input: CarrierInbox) {
    const value = CarrierInbox.parse(input); this.write(value.tenantId);
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_inbox" (tenant_id,id,enterprise_id,connection_id,operation_id,external_request_id,event_id,object_type,external_id,source_sequence,disposition,received_at,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.connectionId},${value.operationId},${value.externalRequestId},${value.cause.eventId},${value.object.type},${value.object.externalId},${value.cause.sequence},${value.disposition},${new Date(value.receivedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  async sequence(connectionId: string, objectType: string, externalId: string) {
    const rows = await this.tx.$queryRaw<Array<{ sequence: number | bigint | null }>>(sql`SELECT MAX(source_sequence) AS sequence FROM "multimodal_carrier_inbox" WHERE tenant_id=${this.tenantId} AND connection_id=${connectionId} AND object_type=${objectType} AND external_id=${externalId} AND disposition='applied'`);
    return rows[0]?.sequence == null ? null : Number(rows[0].sequence);
  }
  private async outboxRows(connectionId: string, predicate = empty, limit = 50) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; eventId: string; executionId: string | null; body: unknown }>>(sql`SELECT id,event_id AS "eventId",execution_id AS "executionId",body FROM "multimodal_carrier_outbox" WHERE tenant_id=${this.tenantId} AND connection_id=${connectionId} ${predicate} ORDER BY created_at DESC,id LIMIT ${limit}`);
    return rows.map(row => { const value = CarrierOutbox.parse(row.body); if (value.tenantId !== this.tenantId || value.connectionId !== connectionId || value.id !== row.id || value.eventId !== row.eventId || value.executionId !== row.executionId) throw new Error("原发件引用不符"); return value; });
  }
  outbox(connectionId: string, limit: number) { return this.outboxRows(connectionId, empty, limit); }
  async outboxEvent(connectionId: string, eventId: string) { return (await this.outboxRows(connectionId, sql`AND event_id=${eventId}`, 1))[0]; }
  async appendOutbox(input: CarrierOutbox) {
    const value = CarrierOutbox.parse(input); this.write(value.tenantId);
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_outbox" (tenant_id,id,enterprise_id,connection_id,event_id,execution_id,created_at,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.connectionId},${value.eventId},${value.executionId},${new Date(value.createdAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  async hasActivity(connectionId: string) {
    const rows = await this.tx.$queryRaw<Array<{ present: number }>>(sql`SELECT 1 AS present FROM "multimodal_carrier_inbox" WHERE tenant_id=${this.tenantId} AND connection_id=${connectionId}
      UNION ALL SELECT 1 AS present FROM "multimodal_carrier_outbox" WHERE tenant_id=${this.tenantId} AND connection_id=${connectionId} LIMIT 1`); return rows.length > 0;
  }
  async retainEvent(eventId: string) { return (await this.tx.$queryRaw<unknown[]>(sql`SELECT id FROM "multimodal_carrier_outbox" WHERE tenant_id=${this.tenantId} AND event_id=${eventId} LIMIT 1`)).length > 0; }
  async retainExecution(executionId: string) { return (await this.tx.$queryRaw<unknown[]>(sql`SELECT id FROM "multimodal_carrier_outbox" WHERE tenant_id=${this.tenantId} AND execution_id=${executionId} LIMIT 1`)).length > 0; }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<CarrierOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,carrier_result AS "carrierResult" FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (rows.length > 1) fail("state_conflict", "承运商原操作索引重复");
    if (!rows.length) return { status: await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? "other" as const : "absent" as const };
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeCarrierReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredCarrierReceipt, joinOriginal = false) {
    this.write(value.tenantId); const { actor, fingerprint, ...receipt } = value, body = stored.parse({ actor, fingerprint, receipt, joinedOriginal: joinOriginal });
    if (receipt.digest !== fingerprint) throw new Error("承运商摘要不符");
    if (joinOriginal) {
      await this.original.assertDomainReceipt(value.operationId, value.enterpriseId, actor);
      // 原领域已写同一operation行；不覆盖其请求摘要、业务结果或审计主体。
      if (await this.tx.$executeRaw(sql`UPDATE "multimodal_operations" SET carrier_result=CAST(${JSON.stringify(body)} AS JSONB) WHERE tenant_id=${this.tenantId} AND operation_id=${value.operationId}
        AND enterprise_id=${value.enterpriseId} AND actor_id=${actor.id} AND carrier_result IS NULL`) !== 1) fail("operation_conflict", "原领域收据不可追加交换投影");
    } else {
      const enterprise = await this.original.enterprise(value.enterpriseId); if (!enterprise || enterprise.tenantId !== this.tenantId) fail("not_found", "原企业不存在");
      if ((await this.operation(value.operationId)).status !== "absent") fail("operation_conflict", "原操作号已存在");
      await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId,
        actorId: actor.id, fingerprint, enterpriseId: value.enterpriseId, enterprise: EnterpriseSchema.parse(enterprise) });
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,carrier_result)
        VALUES (${this.tenantId},${value.operationId},${actor.id},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(body)} AS JSONB))`);
    }
    await this.original.audit(value);
  }
}
