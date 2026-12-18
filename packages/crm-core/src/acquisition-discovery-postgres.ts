/** 同一计划锁内保存查询额度、不可变围栏及原页；后台领取仅定位原委托，不授执行权。 */
import { sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmDiscoveryRunSchema, CrmDiscoveryQuerySchema, type CrmDiscoveryRun, type CrmDiscoveryQuery } from "./acquisition-discovery-contracts";
import { PostgresCrmAcquisition } from "./acquisition-postgres";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type RunRow = { id: string; planId: string; ownerId: string; revision: number | bigint; state: string;
  activePlanId: string | null; nextAt: Date | null; pendingQueryId: string | null; createdAt: Date;
  leaseToken: string | null; leaseUntil: Date | null; value: unknown };
type QueryRow = { id: string; runId: string; planId: string; ownerId: string; sequence: number; cycle: number; revision: number | bigint;
  cursorHash: string; requestHash: string; state: string; issuedAt: Date; value: unknown };
const runColumns = sql`id,"plan_id" AS "planId","owner_id" AS "ownerId",revision,state,"active_plan_id" AS "activePlanId","next_at" AS "nextAt",
  "pending_query_id" AS "pendingQueryId","created_at" AS "createdAt","lease_token" AS "leaseToken","lease_until" AS "leaseUntil",value`;
const active = (value: CrmDiscoveryRun) => ["running", "paused", "requires_review"].includes(value.state) || value.pendingQueryId !== null;
export type CrmDiscoveryClaim = { tenantId: string; id: string; ownerId: string; planId: string; token: string };
export class PostgresCrmAcquisitionDiscovery<Tx extends CoreHostSqlTransaction> {
  constructor(private readonly tx: Tx, private readonly tenantId: string) {}
  private runValue(row: RunRow) {
    const value = CrmDiscoveryRunSchema.parse(json(row.value));
    if (value.id !== row.id || value.planId !== row.planId || value.ownerId !== row.ownerId || value.revision !== Number(row.revision)
      || value.state !== row.state || value.pendingQueryId !== row.pendingQueryId || value.createdAt !== row.createdAt.toISOString()
      || value.nextAt !== (row.nextAt?.toISOString() ?? null) || row.activePlanId !== (active(value) ? value.planId : null)
      || value.createdAt > value.updatedAt || value.queriesReserved === 0 && value.pendingQueryId)
      throw new CrmError("state_conflict", "原发现委托与排期不一致");
    return { value, leaseToken: row.leaseToken, leaseUntil: row.leaseUntil };
  }
  async read(id: string, ownerId?: string) {
    const rows = await this.tx.$queryRaw<RunRow[]>(sql`SELECT ${runColumns} FROM "crm_acquisition_discoveries"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} ${ownerId ? sql`AND "owner_id"=${ownerId}` : sql``} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "发现委托不唯一");
    return rows[0] && this.runValue(rows[0]);
  }
  async latest(planId: string, ownerId: string) {
    const rows = await this.tx.$queryRaw<RunRow[]>(sql`SELECT ${runColumns} FROM "crm_acquisition_discoveries"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND "owner_id"=${ownerId} ORDER BY "created_at" DESC,id DESC LIMIT 1 FOR UPDATE`);
    return rows[0] && this.runValue(rows[0]).value;
  }
  async blockers(planId: string) {
    const rows = await this.tx.$queryRaw<Array<{ total: number | bigint; unresolved: number | bigint }>>`
      SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE "pending_query_id" IS NOT NULL)::int AS unresolved FROM "crm_acquisition_discoveries"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND "active_plan_id" IS NOT NULL`;
    if (rows.length !== 1 || !Number.isSafeInteger(Number(rows[0].total)) || !Number.isSafeInteger(Number(rows[0].unresolved)))
      throw new CrmError("state_conflict", "原发现停止范围不可核定");
    return { active: Number(rows[0].total), unresolved: Number(rows[0].unresolved) };
  }
  async cumulative(planId: string) {
    const rows = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_acquisition_discovery_queries"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId}`;
    const count = Number(rows[0]?.total);
    if (rows.length !== 1 || !Number.isSafeInteger(count) || count < 0 || count > 100) throw new CrmError("state_conflict", "原计划查询额度不可核定");
    return count;
  }
  async insert(value: CrmDiscoveryRun) {
    if (value.revision !== 1 || value.queriesReserved !== 0 || value.pendingQueryId) throw new CrmError("state_conflict", "不能制造已派发的发现委托");
    const count = await this.tx.$executeRaw`INSERT INTO "crm_acquisition_discoveries"
      ("tenant_id",id,"plan_id","owner_id",revision,state,"active_plan_id","next_at","pending_query_id","lease_token","lease_until","created_at",value)
      VALUES (${this.tenantId},${value.id},${value.planId},${value.ownerId},${value.revision},${value.state},${value.planId},
        (CAST(${value.nextAt ? new Date(value.nextAt) : null} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),NULL,NULL,NULL,(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (count !== 1) throw new CrmError("state_conflict", "原发现委托未保存");
  }
  async update(previous: CrmDiscoveryRun, value: CrmDiscoveryRun, releaseLease = false) {
    const immutable = (run: CrmDiscoveryRun) => [run.id,run.planId,run.ownerId,run.publishedVersion,run.publicationHash,run.delegationHash,
      run.source,run.fields,run.intervalMinutes,run.pageSize,run.queryLimit,run.createdAt];
    if (value.revision !== previous.revision + 1 || requestFingerprint(immutable(previous)) !== requestFingerprint(immutable(value))
      || value.queriesReserved < previous.queriesReserved || value.cycle < previous.cycle || value.updatedAt < previous.updatedAt)
      throw new CrmError("state_conflict", "原发现来源、委托或累计额度不可改写");
    const count = await this.tx.$executeRaw(sql`UPDATE "crm_acquisition_discoveries" SET revision=${value.revision},state=${value.state},
      "active_plan_id"=${active(value) ? value.planId : null},"next_at"=(CAST(${value.nextAt ? new Date(value.nextAt) : null} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),"pending_query_id"=${value.pendingQueryId},
      value=CAST(${JSON.stringify(value)} AS JSONB) ${releaseLease ? sql`,"lease_token"=NULL,"lease_until"=NULL` : sql``}
      WHERE "tenant_id"=${this.tenantId} AND id=${previous.id} AND "owner_id"=${previous.ownerId} AND revision=${previous.revision}`);
    if (count !== 1) throw new CrmError("revision_conflict", "原发现排期已变化");
  }
  async query(id: string) {
    const rows = await this.tx.$queryRaw<QueryRow[]>`SELECT id,"run_id" AS "runId","plan_id" AS "planId","owner_id" AS "ownerId",sequence,cycle,revision,
      "cursor_hash" AS "cursorHash","request_hash" AS "requestHash",state,"issued_at" AS "issuedAt",value FROM "crm_acquisition_discovery_queries"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} FOR UPDATE`;
    if (rows.length > 1) throw new CrmError("state_conflict", "原发现查询不唯一");
    if (!rows[0]) return;
    const row = rows[0], value = CrmDiscoveryQuerySchema.parse(json(row.value));
    if (value.id !== row.id || value.runId !== row.runId || value.planId !== row.planId || value.ownerId !== row.ownerId
      || value.sequence !== Number(row.sequence) || value.cycle !== Number(row.cycle) || value.revision !== Number(row.revision)
      || value.state !== row.state || value.request.queryId !== value.id || value.request.planId !== value.planId
      || value.request.issuedAt !== row.issuedAt.toISOString() || value.requestHash !== row.requestHash
      || value.requestHash !== requestFingerprint(value.request) || row.cursorHash !== requestFingerprint(value.request.cursor)
      || value.updatedAt < value.request.issuedAt || value.page && (value.page.queryId !== value.id || value.page.queryHash !== value.requestHash)
      || value.state === "issued" && value.page || value.state === "unknown" && value.page?.status !== "unknown"
      || ["received", "applied"].includes(value.state) && value.page?.status !== "received"
      || value.state === "not_started" && value.page?.status !== "not_started"
      || value.state !== "applied" && value.receipts.length
      || value.state === "applied" && value.page?.status === "received" && value.receipts.length !== value.page.items.length)
      throw new CrmError("state_conflict", "原查询围栏、页结果或接纳收据不一致");
    if(value.state==="applied"&&value.page?.status==="received"){
      const acquisition=new PostgresCrmAcquisition(this.tx,this.tenantId,async()=>{throw Error("Discovery query reader cannot write operations");});
      for(let index=0;index<value.receipts.length;index++){
        const original=await acquisition.originalReport(value.request.source.serviceId,`discovery:${value.id}:${index}`);
        if(!original||original.source.ownerUserId!==value.ownerId||original.input.planId!==value.planId
          ||original.input.externalId!==value.page.items[index].externalId||requestFingerprint(original.receipt)!==requestFingerprint(value.receipts[index]))
          throw new CrmError("state_conflict","原发现页缺少实际候选用例收据");
      }
    }
    return value;
  }
  async cursorUsed(runId: string, cycle: number, cursor: string | null) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_acquisition_discovery_queries"
      WHERE "tenant_id"=${this.tenantId} AND "run_id"=${runId} AND cycle=${cycle} AND "cursor_hash"=${requestFingerprint(cursor)} LIMIT 1`;
    return rows.length !== 0;
  }
  async lastQuery(runId: string, sequence: number) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_acquisition_discovery_queries"
      WHERE "tenant_id"=${this.tenantId} AND "run_id"=${runId} AND sequence=${sequence} FOR UPDATE`;
    if (rows.length !== 1) throw new CrmError("state_conflict", "原发现委托缺少唯一末次查询");
    const query = await this.query(rows[0].id);
    if (!query || query.runId !== runId || query.sequence !== sequence) throw new CrmError("state_conflict", "原末次查询与发现委托不一致");
    return query;
  }
  async insertQuery(value: CrmDiscoveryQuery) {
    if (value.state !== "issued" || value.revision !== 1 || value.page || value.receipts.length || value.requestHash !== requestFingerprint(value.request))
      throw new CrmError("state_conflict", "发现查询须先保存唯一待核围栏");
    if (await this.tx.$executeRaw`INSERT INTO "crm_acquisition_discovery_queries"
      ("tenant_id",id,"run_id","plan_id","owner_id",sequence,cycle,revision,"cursor_hash","request_hash",state,"issued_at",value)
      VALUES (${this.tenantId},${value.id},${value.runId},${value.planId},${value.ownerId},${value.sequence},${value.cycle},${value.revision},
        ${requestFingerprint(value.request.cursor)},${value.requestHash},${value.state},(CAST(${new Date(value.request.issuedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原发现围栏未保存");
  }
  async updateQuery(previous: CrmDiscoveryQuery, value: CrmDiscoveryQuery) {
    const identity = (query: CrmDiscoveryQuery) => [query.id,query.runId,query.planId,query.ownerId,query.sequence,query.cycle,query.request,query.requestHash];
    if (value.revision !== previous.revision + 1 || requestFingerprint(identity(previous)) !== requestFingerprint(identity(value))
      || ["applied", "discarded", "not_started"].includes(previous.state)
      || previous.page?.status === "received" && requestFingerprint(previous.page) !== requestFingerprint(value.page))
      throw new CrmError("state_conflict", "原查询或已核页结果不可改写");
    if (await this.tx.$executeRaw`UPDATE "crm_acquisition_discovery_queries" SET revision=${value.revision},state=${value.state},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND id=${previous.id} AND revision=${previous.revision}` !== 1)
      throw new CrmError("revision_conflict", "原查询结果已变化");
  }
}
export async function claimCrmAcquisitionDiscovery<Tx extends CoreHostSqlTransaction>(tx: Tx, token: string): Promise<CrmDiscoveryClaim | undefined> {
  const rows = await tx.$queryRaw<Array<Omit<CrmDiscoveryClaim, "token">>>`SELECT "tenant_id" AS "tenantId",id,"owner_id" AS "ownerId","plan_id" AS "planId"
    FROM "crm_acquisition_discoveries" WHERE "next_at"<=(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AND ("lease_until" IS NULL OR "lease_until"<=(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))
    AND (state='running' OR "pending_query_id" IS NOT NULL) ORDER BY "next_at" NULLS LAST,"tenant_id",id LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if (!rows[0]) return;
  if (await tx.$executeRaw`UPDATE "crm_acquisition_discoveries" SET "lease_token"=${token},"lease_until"=((CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') + INTERVAL '60 seconds')
    WHERE "tenant_id"=${rows[0].tenantId} AND id=${rows[0].id}` !== 1) throw new CrmError("state_conflict", "原发现领取未保存");
  return { ...rows[0], token };
}
