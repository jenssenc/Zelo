/** 线路观察与审计加入原SQL事务，唯一操作仍落optimization_result；历史观察不可覆盖。 */
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { empty } from "@prisma/client/runtime/library";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import { RouteSearchObservation, RouteSearchReceipt, type RouteSearchQuery } from "./route-contracts";
import type { RouteSearchRepository, StoredRouteSearchReceipt } from "./route-ports";
import type { OptimizationOperationRow } from "./postgres";
interface Row { id: string; enterpriseId: string; orderId: string; body: unknown }
const columns = sql`r.id,r.enterprise_id AS "enterpriseId",r.order_id AS "orderId",r.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && String(value.meta?.code) === "23505"; };
export const isRouteSearchReceipt = (value: unknown) => Boolean(value && typeof value === "object" && "routeSearchId" in value);
export function decodeRouteSearchReceipt(tenantId: string, operationId: string, row: OptimizationOperationRow): StoredRouteSearchReceipt | undefined {
  if (!isRouteSearchReceipt(row.optimizationResult)) return undefined;
  const receipt = RouteSearchReceipt.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.id !== receipt.enterpriseId
    || enterprise.tenantId !== tenantId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("线路观察收据与原操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresRouteSearchRepository implements RouteSearchRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(value: StoredRouteSearchReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能保存线路观察"); }
  private decode(row: Row) {
    const value = RouteSearchObservation.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.preview.enterpriseId !== row.enterpriseId
      || value.preview.tenantId !== this.tenantId || value.preview.orderId !== row.orderId) throw new Error("原线路观察与索引不符"); return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_route_search_observations" r WHERE r.tenant_id=${this.tenantId} AND r.id=${id}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async page(enterpriseId: string, query: RouteSearchQuery) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},r.created_at AS "createdAt"
      FROM "multimodal_route_search_observations" r WHERE r.tenant_id=${this.tenantId} AND r.enterprise_id=${enterpriseId}
      ${query.orderId ? sql`AND r.order_id=${query.orderId}` : empty}) SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "createdAt" DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."createdAt" DESC,page.id DESC`);
    if (!rows.length) throw new Error("线路观察分页缺少总数"); return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  async save(input: RouteSearchObservation) {
    const value = RouteSearchObservation.parse(input); this.write(value.tenantId);
    this.decode({ id: value.id, enterpriseId: value.enterpriseId, orderId: value.preview.orderId, body: value });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_route_search_observations" (tenant_id,id,enterprise_id,order_id,created_at,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.preview.orderId},${new Date(value.createdAt)},CAST(${JSON.stringify(value)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "原线路观察已存在，不能覆盖"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<OptimizationOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,optimization_result AS "optimizationResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return { status: await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? "other" : "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeRouteSearchReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredRouteSearchReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId), observation = await this.get(value.routeSearchId);
    if (!enterprise) throw new Error("原优化收据缺少真实企业快照");
    decodeRouteSearchReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, optimizationResult: receipt });
    if (!observation || observation.enterpriseId !== value.enterpriseId) throw new Error("线路收据缺少本次原保存结果");
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已经占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,optimization_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已经占用"); throw error; }
    await this.original.audit(value);
  }
}
