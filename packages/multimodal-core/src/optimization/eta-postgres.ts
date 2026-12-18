/** ETA不可变观察、独立收据、全域唯一操作号和原审计共同参加同一个Native事务。 */
import { saveMultimodalOperationIndex } from "../operation-index";
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, Id, PlatformId, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { PlanEtaObservation, PlanEtaQuery, PlanEtaReceipt } from "./eta-contracts";
import type { PlanEtaRepository, StoredPlanEtaReceipt } from "./eta-ports";
import { decodeIndependentPlanEtaReceipt, PLAN_ETA_STORAGE, type PlanEtaReceiptRow } from "./eta-operations";
interface Row { id: string; enterpriseId: string; orderId: string; createdAt: Date; body: unknown }
const columns = sql`e.id,e.enterprise_id AS "enterpriseId",e.order_id AS "orderId",e.created_at AS "createdAt",e.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && String(value.meta?.code) === "23505"; };
/** 保留原优化活动稿的纯解码接点；正式根仅使用独立ETA收据，不查询或写入旧宽表。 */
export const isPlanEtaReceipt = (value: unknown) => Boolean(value && typeof value === "object" && "etaId" in value);
export function decodePlanEtaReceipt(tenantId: string, operationId: string, row: { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; optimizationResult: unknown }): StoredPlanEtaReceipt | undefined {
  if (!isPlanEtaReceipt(row.optimizationResult)) return undefined;
  const receipt = PlanEtaReceipt.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.id !== receipt.enterpriseId
    || enterprise.tenantId !== tenantId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("ETA原收据与操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresPlanEtaRepository implements PlanEtaRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(value: StoredPlanEtaReceipt): Promise<void> }) {
    PlatformId.parse(tenantId);
    if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
      throw new MultimodalError("denied", "ETA只能参加原Native事务");
  }
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能保存ETA"); }
  private decode(row: Row) {
    const value = PlanEtaObservation.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.preview.enterpriseId !== row.enterpriseId
      || value.preview.tenantId !== this.tenantId || value.preview.orderId !== row.orderId || !(row.createdAt instanceof Date)
      || row.createdAt.toISOString() !== value.createdAt) throw new MultimodalError("state_conflict", "原ETA观察与索引不符");
    return value;
  }
  async get(id: string) {
    Id.parse(id);
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_plan_eta_observations" e WHERE e.tenant_id=${this.tenantId} AND e.id=${id}`);
    if (rows.length > 1) throw new MultimodalError("state_conflict", "原ETA观察编号重复");
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async page(enterpriseId: string, input: PlanEtaQuery) {
    Id.parse(enterpriseId); const query = PlanEtaQuery.parse(input);
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns}
      FROM "multimodal_plan_eta_observations" e WHERE e.tenant_id=${this.tenantId} AND e.enterprise_id=${enterpriseId}
      ${query.orderId ? sql`AND e.order_id=${query.orderId}` : empty}) SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "createdAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."createdAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length || !Number.isSafeInteger(Number(rows[0].total)) || Number(rows[0].total) < 0) throw new MultimodalError("state_conflict", "ETA分页缺少原总数");
    return { rows: rows.filter(value => value.id).map(value => this.decode(value)), total: Number(rows[0].total) };
  }
  async save(input: PlanEtaObservation) {
    const value = PlanEtaObservation.parse(input); this.write(value.tenantId);
    this.decode({ id: value.id, enterpriseId: value.enterpriseId, orderId: value.preview.orderId, createdAt: new Date(value.createdAt), body: value });
    try {
      const count = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_eta_observations" (tenant_id,id,enterprise_id,order_id,created_at,body)
        VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.preview.orderId},${new Date(value.createdAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
      if (count !== 1) throw new MultimodalError("state_conflict", "ETA观察未完整保存");
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "ETA观察已存在，不能覆盖"); throw error; }
  }
  async operation(operationId: string) {
    Id.parse(operationId);
    const rows = await this.tx.$queryRaw<PlanEtaReceiptRow[]>(sql`SELECT original.tenant_id AS "operationTenantId",original.operation_id AS "operationId",
      original.actor_id AS "actorId",original.request_sha256 AS fingerprint,original.enterprise_id AS "enterpriseId",
      original.enterprise_snapshot AS result,original.storage_kind AS "storageKind",
      receipt.tenant_id AS "planEtaTenantId",receipt.operation_id AS "planEtaOperationId",receipt.enterprise_id AS "planEtaEnterpriseId",
      receipt.eta_id AS "planEtaRecordId",receipt.revision AS "planEtaRevision",receipt.schema_version AS "planEtaSchemaVersion",receipt.result_json AS "planEtaResult"
      FROM "multimodal_operation_index" original LEFT JOIN "multimodal_plan_eta_receipts" receipt
        ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
      WHERE original.tenant_id=${this.tenantId} AND original.operation_id=${operationId}`);
    if (rows.length > 1) throw new MultimodalError("state_conflict", "原ETA操作号重复");
    if (!rows.length) return { status: "absent" } as const;
    const receipt = decodeIndependentPlanEtaReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredPlanEtaReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...input } = value, receipt = PlanEtaReceipt.parse(input);
    const enterprise = await this.original.enterprise(receipt.enterpriseId), observation = await this.get(receipt.etaId);
    if (!enterprise || !observation || observation.enterpriseId !== receipt.enterpriseId || observation.revision !== receipt.revision || observation.createdBy !== actorId)
      throw new MultimodalError("state_conflict", "原ETA收据缺少本次保存结果及真实主体");
    // 全域唯一索引承担原子占号；冲突必须回滚观察，不能转成另一个操作号。
    await saveMultimodalOperationIndex(this.tx, this.tenantId, PLAN_ETA_STORAGE, { operationId: receipt.operationId, actorId, fingerprint,
      enterpriseId: receipt.enterpriseId, enterprise });
    const count = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_eta_receipts" (tenant_id,enterprise_id,operation_id,eta_id,revision,schema_version,result_json)
      VALUES (${this.tenantId},${receipt.enterpriseId},${receipt.operationId},${receipt.etaId},${receipt.revision},${1},CAST(${JSON.stringify(receipt)} AS JSONB))`);
    if (count !== 1) throw new MultimodalError("state_conflict", "ETA独立收据未完整保存");
    await this.original.audit({ ...receipt, actorId, fingerprint });
  }
}
