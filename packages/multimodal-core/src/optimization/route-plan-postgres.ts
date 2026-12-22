/** 计划关联及采用版本加入原事务；唯一计划索引阻止多份观察重复计数，收据沿原operations。 */
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import type { OptimizationOperationRow } from "./postgres";
import { RoutePlanLink, RoutePlanReceipt } from "./route-plan-contracts";
import type { RoutePlanRepository, StoredRoutePlanReceipt } from "./route-plan-ports";
import { optimizationHash } from "./observe";
import { decodePlansReceipt, type PlansOperationRow } from "../transport-plans/postgres";
import { decodeProjectPlansReceipt } from "../transport-plans/project-postgres";
interface Row { id: string; enterpriseId: string; routeSearchId: string; planKind: string; planId: string; revision: number | bigint; body: unknown }
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && String(value.meta?.code) === "23505"; };
export const isRoutePlanReceipt = (value: unknown) => Boolean(value && typeof value === "object" && "routePlanId" in value);
export function decodeRoutePlanReceipt(tenantId: string, operationId: string, row: OptimizationOperationRow): StoredRoutePlanReceipt | undefined {
  if (!isRoutePlanReceipt(row.optimizationResult)) return undefined;
  const receipt = RoutePlanReceipt.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.id !== receipt.enterpriseId
    || enterprise.tenantId !== tenantId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原计划采用收据与操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresRoutePlanRepository implements RoutePlanRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(value: StoredRoutePlanReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能保存线路计划关联"); }
  private decode(row: Row) {
    const value = RoutePlanLink.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.routeSearchId !== row.routeSearchId
      || value.planKind !== row.planKind || value.planId !== row.planId || value.revision !== Number(row.revision)
      || (value.state === "adopted") !== Boolean(value.result) || (value.planKind === "project") !== Boolean(value.projectId)) throw new Error("原计划关联索引与版本不符");
    return value;
  }
  private async read(where: ReturnType<typeof sql>) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT r.id,r.enterprise_id AS "enterpriseId",r.route_search_id AS "routeSearchId",r.plan_kind AS "planKind",r.plan_id AS "planId",v.revision,v.body
      FROM "multimodal_route_plan_links" r JOIN "multimodal_route_plan_versions" v ON v.tenant_id=r.tenant_id AND v.id=r.id
      WHERE r.tenant_id=${this.tenantId} AND ${where} ORDER BY r.created_at DESC,r.id DESC LIMIT 10001`);
    if (rows.length > 10000) throw new MultimodalError("state_conflict", "原观察的计划关联超过完整读取上限"); return rows.map(row => this.decode(row));
  }
  async get(id: string) { return (await this.read(sql`r.id=${id} AND v.revision=r.revision`))[0]; }
  async version(id: string, revision: number) { return (await this.read(sql`r.id=${id} AND v.revision=${revision}`))[0]; }
  forSearch(enterpriseId: string, routeSearchId: string) { return this.read(sql`r.enterprise_id=${enterpriseId} AND r.route_search_id=${routeSearchId} AND v.revision=r.revision`); }
  async findDraftOperation(enterpriseId: string, actorId: string, kind: "contract" | "project", planId: string) {
    const rows = await this.tx.$queryRaw<Array<PlansOperationRow & { operationId: string }>>(sql`SELECT operation_id AS "operationId",actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,plans_result AS "plansResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND actor_id=${actorId}
      AND COALESCE(plans_result #>> '{action}', jsonb_typeof(plans_result #> '{action}'))=${kind === "project" ? "save_project_plan" : "save_plan"}
      AND COALESCE(plans_result #>> '{records,0,id}', jsonb_typeof(plans_result #> '{records,0,id}'))=${planId}
      AND (plans_result #> '{records,0,revision}')=to_jsonb(1) LIMIT 2`);
    if (rows.length > 1) throw new Error("原草稿存在重复保存收据");
    if (!rows[0]) return undefined;
    const row = rows[0], receipt = (kind === "project" ? decodeProjectPlansReceipt : decodePlansReceipt)(this.tenantId, row.operationId, row);
    if (!receipt || receipt.actorId !== actorId || receipt.enterpriseId !== enterpriseId || receipt.records[0]?.kind !== "plan" || receipt.records[0]?.state !== "draft") throw new Error("原草稿收据来源不符");
    return receipt.operationId;
  }
  async save(input: RoutePlanLink, expectedRevision: number) {
    const value = RoutePlanLink.parse(input); this.write(value.tenantId);
    this.decode({ id: value.id, enterpriseId: value.enterpriseId, routeSearchId: value.routeSearchId, planKind: value.planKind, planId: value.planId, revision: value.revision, body: value });
    if (value.revision !== expectedRevision + 1 || !expectedRevision && (value.state !== "prepared" || value.result)) throw new Error("原计划关联初始状态或修订不符");
    if (expectedRevision) {
      const previous = await this.get(value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原计划关联已变化");
      if (previous.state !== "prepared" || value.state !== "adopted" || !value.result
        || optimizationHash({ ...previous, revision: value.revision, state: value.state, result: value.result }) !== optimizationHash(value)) throw new Error("采用不能改写原候选或草稿来源");
    }
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_route_plan_links" (tenant_id,id,enterprise_id,route_search_id,plan_kind,plan_id,revision,created_at)
        VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.routeSearchId},${value.planKind},${value.planId},${value.revision},${new Date(value.selectedAt)})`);
      else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_route_plan_links" SET revision=${value.revision} WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision}`) !== 1)
        throw new MultimodalError("revision_conflict", "原计划采用修订已变化");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_route_plan_versions" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "该计划已有原候选关联或采用记录，不能重复计数"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<OptimizationOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,optimization_result AS "optimizationResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return { status: await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? "other" : "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeRoutePlanReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredRoutePlanReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId), link = await this.version(value.routePlanId, value.revision);
    if (!enterprise) throw new Error("原优化收据缺少真实企业快照");
    decodeRoutePlanReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, optimizationResult: receipt });
    if (!link || link.enterpriseId !== value.enterpriseId || link.state !== value.state) throw new Error("采用收据缺少本次准确关联结果");
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,optimization_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已占用"); throw error; }
    await this.original.audit(value);
  }
}
