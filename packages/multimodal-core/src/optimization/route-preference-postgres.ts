/** 企业排序配置保持当前索引和不可变历史；原审计与操作号仍在同一事务提交。 */
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import type { OptimizationOperationRow } from "./postgres";
import { RoutePreference, RoutePreferenceReceipt } from "./route-preference-contracts";
import type { RoutePreferenceRepository, StoredRoutePreferenceReceipt } from "./route-preference-ports";
interface Row { enterpriseId: string; revision: number | bigint; body: unknown }
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && String(value.meta?.code) === "23505"; };
export const isRoutePreferenceReceipt = (value: unknown) => Boolean(value && typeof value === "object" && "routePreferenceId" in value);
export function decodeRoutePreferenceReceipt(tenantId: string, operationId: string, row: OptimizationOperationRow): StoredRoutePreferenceReceipt | undefined {
  if (!isRoutePreferenceReceipt(row.optimizationResult)) return undefined;
  const receipt = RoutePreferenceReceipt.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || receipt.routePreferenceId !== receipt.enterpriseId
    || enterprise.id !== receipt.enterpriseId || enterprise.tenantId !== tenantId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原排序配置收据与操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresRoutePreferenceRepository implements RoutePreferenceRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(value: StoredRoutePreferenceReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能保存企业排序配置"); }
  private decode(row: Row) {
    const value = RoutePreference.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== row.enterpriseId || value.id !== row.enterpriseId || value.revision !== Number(row.revision)) throw new Error("排序配置与企业版本索引不符"); return value;
  }
  private async read(enterpriseId: string, revision?: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT v.enterprise_id AS "enterpriseId",v.revision,v.body FROM "multimodal_route_preferences" r
      JOIN "multimodal_route_preference_versions" v ON v.tenant_id=r.tenant_id AND v.enterprise_id=r.enterprise_id
      WHERE r.tenant_id=${this.tenantId} AND r.enterprise_id=${enterpriseId} AND ${revision ? sql`v.revision=${revision}` : sql`v.revision=r.revision`}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  get(enterpriseId: string) { return this.read(enterpriseId); }
  version(enterpriseId: string, revision: number) { if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("原排序配置版本无效"); return this.read(enterpriseId, revision); }
  async save(input: RoutePreference, expectedRevision: number) {
    const value = RoutePreference.parse(input); this.write(value.tenantId); this.decode({ enterpriseId: value.enterpriseId, revision: value.revision, body: value });
    if (value.revision !== expectedRevision + 1) throw new Error("排序配置修订须连续递增");
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_route_preferences" (tenant_id,enterprise_id,revision) VALUES (${this.tenantId},${value.enterpriseId},${value.revision})`);
      else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_route_preferences" SET revision=${value.revision} WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND revision=${expectedRevision}`) !== 1)
        throw new MultimodalError("revision_conflict", "企业排序配置已变化");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_route_preference_versions" (tenant_id,enterprise_id,revision,body) VALUES (${this.tenantId},${value.enterpriseId},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "原企业排序版本已存在"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<OptimizationOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,optimization_result AS "optimizationResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return { status: await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? "other" : "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeRoutePreferenceReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredRoutePreferenceReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId), config = await this.version(value.enterpriseId, value.revision);
    if (!enterprise) throw new Error("原优化收据缺少真实企业快照");
    decodeRoutePreferenceReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, optimizationResult: receipt });
    if (!config || config.id !== value.routePreferenceId) throw new Error("排序配置收据缺少本次准确版本");
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,optimization_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已占用"); throw error; }
    await this.original.audit(value);
  }
}
