/** 预测原版本与预警处置使用原SQL事务；不保存第二份计划、资源账或操作收据。 */
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { empty } from "@prisma/client/runtime/library";
import { MultimodalError } from "../contracts";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import { CapacityForecastSchema, CapacityForecastReceipt, type CapacityForecast, type CapacityForecastQuery, type ForecastScope } from "./forecast-contracts";
import type { CapacityForecastRepository, StoredCapacityForecastReceipt } from "./forecast-ports";
import type { OptimizationOperationRow } from "./postgres";
import { optimizationHash } from "./observe";
import { forecastScopeKey } from "./forecast-scope";
interface Row { id: string; enterpriseId: string; revision: number | bigint; scopeKey: string; body: unknown }
const scopeKey = forecastScopeKey;
const columns = sql`f.id,f.enterprise_id AS "enterpriseId",f.scope_key AS "scopeKey",v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && String(value.meta?.code) === "23505"; };
export const isCapacityForecastReceipt = (value: unknown) => Boolean(value && typeof value === "object" && !Array.isArray(value) && "forecastId" in value);
export function decodeCapacityForecastReceipt(tenantId: string, operationId: string, row: OptimizationOperationRow): StoredCapacityForecastReceipt | undefined {
  if (!isCapacityForecastReceipt(row.optimizationResult)) return undefined;
  const receipt = CapacityForecastReceipt.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId || enterprise.id !== receipt.enterpriseId
    || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原预测收据与企业和操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresCapacityForecastRepository implements CapacityForecastRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(value: StoredCapacityForecastReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能修改预测或预警"); }
  private decode(row: Row): CapacityForecast {
    const value = CapacityForecastSchema.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.revision !== Number(row.revision)
      || value.preview.tenantId !== this.tenantId || value.preview.enterpriseId !== value.enterpriseId || scopeKey(value.preview.scope) !== row.scopeKey) throw new Error("原预测索引、范围及版本不符");
    return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_capacity_forecasts" f JOIN "multimodal_capacity_forecast_versions" v
      ON v.tenant_id=f.tenant_id AND v.id=f.id AND v.revision=f.revision WHERE f.tenant_id=${this.tenantId} AND f.id=${id}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_capacity_forecasts" f JOIN "multimodal_capacity_forecast_versions" v
      ON v.tenant_id=f.tenant_id AND v.id=f.id WHERE f.tenant_id=${this.tenantId} AND f.id=${id} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async page(enterpriseId: string, query: CapacityForecastQuery) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},f.updated_at AS "updatedAt"
      FROM "multimodal_capacity_forecasts" f JOIN "multimodal_capacity_forecast_versions" v ON v.tenant_id=f.tenant_id AND v.id=f.id AND v.revision=f.revision
      WHERE f.tenant_id=${this.tenantId} AND f.enterprise_id=${enterpriseId}
        ${query.state ? sql`AND COALESCE(v.body #>> '{state}', jsonb_typeof(v.body #> '{state}'))=${query.state}` : empty}) SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC,page.id DESC`);
    if (!rows.length) throw new Error("预测分页缺少原总数"); return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  async history(enterpriseId: string, scope: ForecastScope) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_capacity_forecasts" f JOIN "multimodal_capacity_forecast_versions" v
      ON v.tenant_id=f.tenant_id AND v.id=f.id AND v.revision=1 WHERE f.tenant_id=${this.tenantId} AND f.enterprise_id=${enterpriseId}
      AND f.scope_key=${scopeKey(scope)} AND f.window_until<=${new Date(scope.window.from)} ORDER BY f.window_until DESC,f.id DESC LIMIT 101`);
    // 只为误差回看最近100份真实历史预测；不影响四期需求计算，也不将其称为全量报告。
    return rows.slice(0, 100).map(row => this.decode(row));
  }
  async save(input: CapacityForecast, expectedRevision: number) {
    const value = CapacityForecastSchema.parse(input); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("原预测修订不连续");
    if (expectedRevision) {
      const previous = await this.get(value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原预测版本已变化");
      if (previous.state === "resolved" || optimizationHash({ ...previous, revision: value.revision, state: value.state, updatedAt: value.updatedAt, updatedBy: value.updatedBy,
        handling: value.handling, resolution: value.resolution, closure: value.closure }) !== optimizationHash(value)) throw new Error("原预测依据或终态不可覆盖");
      if (optimizationHash(previous.handling) !== optimizationHash(value.handling.slice(0, previous.handling.length)) || value.handling.length > previous.handling.length + 1) throw new Error("处置记录只能追加本次原办理");
    } else if (value.state !== "open" || value.handling.length || value.resolution || value.closure) throw new Error("新预测须从原观察开始");
    if (value.resolution && value.closure || value.state === "resolved" && !value.resolution && !value.closure
      || value.state !== "resolved" && (value.resolution || value.closure)) throw new Error("原预警解除须具有唯一对应依据");
    if (value.closure && (value.closure.outcome.forecastId !== value.id || value.closure.outcome.forecastRevision !== expectedRevision
      || value.closure.outcome.status !== "ready" || Date.parse(value.closure.at) < Date.parse(value.preview.scope.window.until))) throw new Error("原履约结案缺少准确预测修订或已完事实");
    if (value.resolution) {
      const replacement = await this.version(value.resolution.forecastId, value.resolution.revision);
      if (!replacement || replacement.enterpriseId !== value.enterpriseId || replacement.preview.basisHash !== value.resolution.basisHash
        || forecastScopeKey(replacement.preview.scope, true) !== forecastScopeKey(value.preview.scope, true)) throw new Error("预警解除必须关联同企业同窗口的准确观察");
    }
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_capacity_forecasts" (tenant_id,id,enterprise_id,scope_key,window_from,window_until,revision,updated_at)
        VALUES (${this.tenantId},${value.id},${value.enterpriseId},${scopeKey(value.preview.scope)},${new Date(value.preview.scope.window.from)},${new Date(value.preview.scope.window.until)},${value.revision},${new Date(value.updatedAt)})`);
      else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_capacity_forecasts" SET revision=${value.revision},updated_at=${new Date(value.updatedAt)}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id=${value.enterpriseId} AND revision=${expectedRevision}`) !== 1) throw new MultimodalError("revision_conflict", "原预测版本已变化");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_capacity_forecast_versions" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "原预测版本已存在"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<OptimizationOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,optimization_result AS "optimizationResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return { status: await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? "other" : "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeCapacityForecastReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredCapacityForecastReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId), forecast = await this.get(value.forecastId);
    if (!enterprise) throw new Error("原优化收据缺少真实企业快照");
    decodeCapacityForecastReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, optimizationResult: receipt });
    if (!forecast || forecast.enterpriseId !== value.enterpriseId || forecast.revision !== value.revision || forecast.state !== value.state) throw new Error("原预测办理缺少当前保存结果");
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作已用于其他办理");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,optimization_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已占用"); throw error; }
    await this.original.audit(value);
  }
}
