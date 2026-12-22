/** 方案当前索引与不可变版本参加原SQL事务；收据只写原操作表，绝不以新表绕过原操作冲突。 */
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { empty } from "@prisma/client/runtime/library";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import { DispatchRunSchema, OptimizationReceiptSchema, type DispatchRun, type OptimizationQuery } from "./contracts";
import type { OptimizationRepository, StoredOptimizationReceipt } from "./ports";

export interface OptimizationOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; optimizationResult: unknown }
interface Indexed { id: string; enterpriseId: string; waybillId: string; revision: number | bigint; body: unknown }
const columns = sql`r.id,r.enterprise_id AS "enterpriseId",r.waybill_id AS "waybillId",v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && String(value.meta?.code) === "23505"; };
export function decodeOptimizationReceipt(tenantId: string, operationId: string, row: OptimizationOperationRow): StoredOptimizationReceipt | undefined {
  if (row.optimizationResult === null) return undefined;
  if (row.optimizationResult && typeof row.optimizationResult === "object" && ("policyId" in row.optimizationResult || "interventionId" in row.optimizationResult || "forecastId" in row.optimizationResult || "etaId" in row.optimizationResult || "routeSearchId" in row.optimizationResult || "routePlanId" in row.optimizationResult || "routePreferenceId" in row.optimizationResult)) return undefined;
  const receipt = OptimizationReceiptSchema.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== receipt.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原优化收据与租户、企业和操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresOptimizationRepository implements OptimizationRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredOptimizationReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能修改优化方案"); }
  private decode(row: Indexed) {
    const value = DispatchRunSchema.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.revision !== Number(row.revision)
      || value.preview.tenantId !== this.tenantId || value.preview.enterpriseId !== row.enterpriseId || value.preview.waybillId !== row.waybillId)
      throw new Error("优化方案与原业务索引不符"); return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_optimization_runs" r JOIN "multimodal_optimization_versions" v
      ON v.tenant_id=r.tenant_id AND v.id=r.id AND v.revision=r.revision WHERE r.tenant_id=${this.tenantId} AND r.id=${id}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_optimization_runs" r JOIN "multimodal_optimization_versions" v
      ON v.tenant_id=r.tenant_id AND v.id=r.id WHERE r.tenant_id=${this.tenantId} AND r.id=${id} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async page(enterpriseId: string, query: OptimizationQuery) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},r.updated_at AS "updatedAt"
      FROM "multimodal_optimization_runs" r JOIN "multimodal_optimization_versions" v ON v.tenant_id=r.tenant_id AND v.id=r.id AND v.revision=r.revision
      WHERE r.tenant_id=${this.tenantId} AND r.enterprise_id=${enterpriseId}
      ${query.waybillId ? sql`AND r.waybill_id=${query.waybillId}` : empty} ${query.state ? sql`AND r.state=${query.state}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC,page.id DESC`);
    if (!rows.length) throw new Error("原优化分页没有返回总数观察"); return { rows: rows.filter(value => value.id).map(value => this.decode(value)), total: Number(rows[0].total) };
  }
  async save(value: DispatchRun, expectedRevision: number) {
    DispatchRunSchema.parse(value); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1 || value.preview.tenantId !== value.tenantId || value.preview.enterpriseId !== value.enterpriseId) throw new Error("优化方案版本或主体不符");
    if ((value.state === "prepared" && [value.selectedTripId, value.selectedAt, value.selectedBy].some(item => item !== null))
      || (["selected", "adopted"].includes(value.state) && [value.selectedTripId, value.selectedAt, value.selectedBy].some(item => item === null))
      || (value.state === "adopted" ? !value.result || value.execution !== "original_recorded" : value.result !== null || value.execution !== "not_submitted")) throw new Error("优化选择或原结果状态不完整");
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_optimization_runs" (tenant_id,id,enterprise_id,waybill_id,state,revision,assignment_operation_id,updated_at)
        VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.preview.waybillId},${value.state},${value.revision},${value.result?.operationId ?? null},${new Date(value.updatedAt)})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_optimization_runs" SET state=${value.state},revision=${value.revision},assignment_operation_id=${value.result?.operationId ?? null},updated_at=${new Date(value.updatedAt)}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id=${value.enterpriseId} AND waybill_id=${value.preview.waybillId} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "原优化方案版本已经变化");
      }
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_optimization_versions" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "优化方案修订已存在"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<OptimizationOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,optimization_result AS "optimizationResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return { status: await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? "other" : "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeOptimizationReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredOptimizationReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(receipt.enterpriseId), run = await this.get(receipt.runId);
    if (!enterprise) throw new Error("原优化收据缺少真实企业快照");
    decodeOptimizationReceipt(this.tenantId, receipt.operationId, { actorId, fingerprint, enterpriseId: receipt.enterpriseId, result: enterprise, optimizationResult: receipt });
    if (!run || run.enterpriseId !== receipt.enterpriseId || run.revision !== receipt.revision || run.state !== receipt.state || run.preview.waybillId !== receipt.waybillId)
      throw new Error("原优化收据缺少本次相符业务结果");
    if ((await this.operation(receipt.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已被占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,optimization_result)
      VALUES (${this.tenantId},${receipt.operationId},${actorId},${fingerprint},${receipt.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理"); throw error; }
    await this.original.audit(value);
  }
}
