/** 安全版本与引用在原事务保存；原收据保留原表，全域操作号索引与结果和审计同次提交。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { randomUUID } from "node:crypto";
import { EnterpriseSchema, MultimodalError, type Enterprise } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import type { TransportReference } from "../transport-resources/contracts";
import { SafetyRecordSchema, SafetyReceiptSchema, safetyTarget, type SafetyQuery, type SafetyRecord } from "./contracts";
import type { ResourceSafetyRepository, SafetyReference, StoredSafetyReceipt } from "./ports";
type Indexed = { id: string; enterpriseId: string | null; kind: string; revision: number | bigint; body: unknown };
export interface SafetyOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; resourceSafetyResult: unknown }
const columns = sql`v.id,v.enterprise_id AS "enterpriseId",v.kind,v.revision,v.body`;
export function decodeSafetyReceipt(tenantId: string, operationId: string, row: SafetyOperationRow): StoredSafetyReceipt | undefined {
  if (row.resourceSafetyResult === null) return undefined;
  const receipt = SafetyReceiptSchema.parse(row.resourceSafetyResult);
  if (receipt.operationId !== operationId || receipt.safety.tenantId !== tenantId || receipt.safety.enterpriseId !== row.enterpriseId
    || receipt.safety.data.kind !== receipt.safety.kind || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("安全原收据与索引不符");
  if (row.enterpriseId === null) { if (row.result !== null) throw new Error("公共安全原收据不能冒用企业"); }
  else {
    const owner = EnterpriseSchema.parse(row.result);
    if (owner.tenantId !== tenantId || owner.id !== row.enterpriseId) throw new Error("安全原收据缺少真实企业归属");
  }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresResourceSafetyRepository implements ResourceSafetyRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredSafetyReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能维护该安全范围"); }
  private decode(row: Indexed) {
    const value = SafetyRecordSchema.parse(row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== row.enterpriseId || value.id !== row.id || value.kind !== row.kind
      || value.data.kind !== row.kind || value.revision !== Number(row.revision)) throw new Error("安全版本索引与原对象不符");
    return value;
  }
  async page(query: SafetyQuery) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns},v.updated_at AS "updatedAt" FROM "multimodal_safety_records" c
        JOIN "multimodal_safety_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
        WHERE c.tenant_id=${this.tenantId} AND c.enterprise_id IS NOT DISTINCT FROM ${query.enterpriseId ?? null} AND c.kind=${query.kind} AND c.state<>'deleted'
          ${query.state ? sql`AND c.state=${query.state}` : empty} ${query.targetId ? sql`AND c.target_id=${query.targetId}` : empty}
          ${query.search ? sql`AND strpos(v.title, ${query.search})>0` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("安全分页缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row)) };
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_safety_records" c
      JOIN "multimodal_safety_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id}`);
    return rows[0] && this.decode(rows[0]);
  }
  async version(ref: TransportReference) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_safety_versions" v WHERE v.tenant_id=${this.tenantId} AND v.id=${ref.id} AND v.revision=${ref.version}`);
    return rows[0] && this.decode(rows[0]);
  }
  async history(id: string, offset: number, limit: number) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns} FROM "multimodal_safety_versions" v WHERE v.tenant_id=${this.tenantId} AND v.id=${id})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY revision DESC LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.revision DESC`);
    if (!rows.length) throw new Error("安全历史缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row)) };
  }
  async save(value: SafetyRecord, expectedRevision: number, references: SafetyReference[]) {
    this.write(value.tenantId); SafetyRecordSchema.parse(value);
    if (value.revision !== expectedRevision + 1 || value.data.kind !== value.kind) throw new Error("安全修订不连续或类型不符");
    const target = safetyTarget(value.data), equipment = value.data.kind === "equipment" ? value.data : null;
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_safety_records"
      (tenant_id,id,enterprise_id,kind,state,revision,active_version,target_id,registry,identifier,live_identifier)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.kind},${value.state},${value.revision},${value.activeVersion},
        ${target?.reference.id ?? null},${equipment?.registry ?? null},${equipment?.identifier ?? null},${value.state === "deleted" ? null : equipment?.identifier ?? null})`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_safety_records" SET state=${value.state},revision=${value.revision},active_version=${value.activeVersion},
        live_identifier=${value.state === "deleted" ? null : equipment?.identifier ?? null}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id IS NOT DISTINCT FROM ${value.enterpriseId} AND kind=${value.kind} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "安全资料版本已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_safety_versions" (tenant_id,id,revision,enterprise_id,kind,title,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.revision},${value.enterpriseId},${value.kind},${value.title},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    for (const reference of references) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_safety_references"
      (tenant_id,id,source_id,source_revision,transport_id,transport_revision,safety_id,safety_revision)
      VALUES (${this.tenantId},${randomUUID()},${value.id},${value.revision},${reference.kind === "transport" ? reference.reference.id : null},
        ${reference.kind === "transport" ? reference.reference.version : null},${reference.kind === "safety" ? reference.reference.id : null},
        ${reference.kind === "safety" ? reference.reference.version : null})`);
  }
  async referenced(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ present: number | bigint }>>(sql`SELECT EXISTS(SELECT 1 FROM "multimodal_safety_references" WHERE tenant_id=${this.tenantId} AND safety_id=${id}) AS present`);
    return rows.length !== 1 || Number(rows[0].present) !== 0;
  }
  async equipmentIdentity(registry: string, identifier: string, exceptId?: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_safety_records" WHERE tenant_id=${this.tenantId}
      AND registry=${registry} AND identifier=${identifier} AND state<>'deleted' ${exceptId ? sql`AND id<>${exceptId}` : empty} LIMIT 1`);
    return rows.length > 0;
  }
  async targetRecords(targetId: string, enterpriseId: string | null) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_safety_records" c
      JOIN "multimodal_safety_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=COALESCE(c.active_version,c.revision)
      WHERE c.tenant_id=${this.tenantId} AND c.enterprise_id IS NOT DISTINCT FROM ${enterpriseId} AND c.target_id=${targetId} AND c.state<>'deleted' ORDER BY c.id LIMIT 1001`);
    return { rows: rows.slice(0, 1000).map(row => this.decode(row)), coverageComplete: rows.length <= 1000 };
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<SafetyOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,resource_safety_result AS "resourceSafetyResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeSafetyReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredSafetyReceipt) {
    this.write(value.safety.tenantId); const { actorId, fingerprint, ...receipt } = value;
    const enterprise = receipt.safety.enterpriseId ? await this.original.enterprise(receipt.safety.enterpriseId) : null;
    decodeSafetyReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.safety.enterpriseId, result: enterprise, resourceSafetyResult: receipt });
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "操作号已被其他办理占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: receipt.operationId, actorId, fingerprint,
      enterpriseId: receipt.safety.enterpriseId, enterprise: enterprise ?? null });
    try {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,resource_safety_result)
        VALUES (${this.tenantId},${receipt.operationId},${actorId},${fingerprint},${receipt.safety.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    } catch (error) {
      const known = error as { code?: string; meta?: { code?: string } };
      if (known.code === "P2002" || known.code === "P2010" && known.meta?.code === "23505") throw new MultimodalError("operation_conflict", "操作号已被其他办理占用");
      throw error;
    }
    await this.original.audit(value);
  }
}
