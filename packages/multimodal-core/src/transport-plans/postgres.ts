/** 计划和货物位置使用原SQL事务、连续修订与不可变历史；原收据和全域操作号索引同次保存。 */
import { createHash } from "node:crypto";
import { empty, join } from "@prisma/client/runtime/library";
import { isMultimodalUniqueViolation as duplicate } from "../postgres-errors";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, MultimodalError, type Enterprise } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { PlanRecordSchema, PlansReceiptSchema, type PlanRecord, type PlanRecordKind, type PlanRecordOf, type PlansQuery } from "./contracts";
import type { StoredPlansReceipt, TransportPlansRepository } from "./ports";
import { isProjectPlansReceipt, PostgresProjectPlansRepository } from "./project-postgres";
import type { StoredProjectPlansReceipt } from "./project-ports";

type Indexed = { id: string; kind: PlanRecordKind; enterpriseId: string; orderId: string; supplierEnterpriseId: string | null; revision: number | bigint; body: unknown;
  reversePickupId?: string | null; reversePlanVersion?: number | bigint | null };
export interface PlansOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; plansResult: unknown }
const columns = sql`c.id,c.kind,c.enterprise_id AS "enterpriseId",c.order_id AS "orderId",c.supplier_enterprise_id AS "supplierEnterpriseId",c.revision,v.body`;
const reverseColumns = (kind: PlanRecordKind) => kind === "reverse_plan" ? sql`,c.reverse_pickup_id AS "reversePickupId",c.reverse_plan_version AS "reversePlanVersion"` : empty;
export function decodePlansReceipt(tenantId: string, operationId: string, row: PlansOperationRow): StoredPlansReceipt | undefined {
  if (row.plansResult === null || isProjectPlansReceipt(row.plansResult)) return undefined;
  const receipt = PlansReceiptSchema.parse(row.plansResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== receipt.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("运输计划收据与原企业结果或操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresTransportPlansRepository implements TransportPlansRepository {
  readonly projects: PostgresProjectPlansRepository;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredPlansReceipt): Promise<void>; projectAudit?: (receipt: StoredProjectPlansReceipt) => Promise<void> }) {
    this.projects = new PostgresProjectPlansRepository(tx, tenantId, writable, { enterprise: original.enterprise, audit: original.projectAudit });
  }
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能修改该运输对象"); }
  private decode(row: Indexed): PlanRecord {
    const record = PlanRecordSchema.parse(row.body), value = record.value;
    if (record.kind !== row.kind || value.id !== row.id || value.revision !== Number(row.revision) || value.tenantId !== this.tenantId || value.enterpriseId !== row.enterpriseId
      || value.orderId !== row.orderId || (record.kind === "commission" ? record.value.supplierEnterpriseId : null) !== row.supplierEnterpriseId) throw new Error("运输对象与原版本索引不符");
    if (record.kind === "reverse_plan" && (row.reversePickupId !== record.value.source.pickupId || Number(row.reversePlanVersion) !== record.value.version))
      throw new Error("逆向计划与原接回来源或独立版本索引不符");
    return record;
  }
  async get<Kind extends PlanRecordKind>(kind: Kind, id: string): Promise<PlanRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns}${reverseColumns(kind)} FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND c.project_id IS NULL`);
    return rows[0] ? this.decode(rows[0]).value as PlanRecordOf<Kind> : undefined;
  }
  async version<Kind extends PlanRecordKind>(kind: Kind, id: string, revision: number): Promise<PlanRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Array<Omit<Indexed, "supplierEnterpriseId">>>(sql`SELECT c.id,c.kind,c.enterprise_id AS "enterpriseId",c.order_id AS "orderId",v.revision,v."body"${reverseColumns(kind)}
      FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind
      WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND v.revision=${revision} AND c.project_id IS NULL`);
    if (!rows[0]) return undefined;
    const record = PlanRecordSchema.parse(rows[0].body);
    return this.decode({ ...rows[0], supplierEnterpriseId: record.kind === "commission" ? record.value.supplierEnterpriseId : null }).value as PlanRecordOf<Kind>;
  }
  async records<Kind extends PlanRecordKind>(orderId: string, kind: Kind): Promise<PlanRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns}${reverseColumns(kind)} FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.order_id=${orderId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as PlanRecordOf<Kind>);
  }
  async page(enterpriseId: string, query: PlansQuery, side: "owner" | "supplier", executionOnly = false) {
    const scope = side === "owner" ? sql`c.enterprise_id=${enterpriseId}` : sql`c.kind='commission' AND c.supplier_enterprise_id=${enterpriseId} AND c.issued_at IS NOT NULL`;
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns}${reverseColumns(query.kind)},c.updated_at AS "updatedAt"
      FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind=${query.kind} AND ${scope} ${query.orderId ? sql`AND c.order_id=${query.orderId}` : empty}
        ${query.state ? sql`AND c.state=${query.state}` : empty}
        ${executionOnly ? sql`AND c.kind='commission' AND (v.body #> '{value,reverseExecution}') IS NULL AND COALESCE(c.supplier_enterprise_id,c.enterprise_id)=${enterpriseId}` : empty}) SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("运输分页缺少总数观察");
    return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  /** 单合同按原所属企业，项目货位按当时保管企业。两个来源在同一张原账上排序和分页。 */
  async operationsPositions(enterpriseId: string, query: { recordId: string | null; offset: number; limit: number }) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { projectId: string | null; total: number | bigint }>>(sql`
      WITH visible AS (
        SELECT ${columns}, c."project_id" AS "projectId", c."updated_at" AS "updatedAt"
        FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v
          ON v."tenant_id" = c."tenant_id" AND v."id" = c."id" AND v."revision" = c."revision"
        WHERE c."tenant_id" = ${this.tenantId} AND c."kind" = 'position'
          AND ((c."project_id" IS NULL AND c."enterprise_id" = ${enterpriseId})
            OR (c."project_id" IS NOT NULL AND v."body" #>> '{value,custodianEnterpriseId}' = ${enterpriseId}))
          ${query.recordId ? sql`AND c."id" = ${query.recordId}` : empty}
      )
      SELECT page.*, totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
        (SELECT * FROM visible ORDER BY "updatedAt" DESC, "id" DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page."updatedAt" DESC, page."id" DESC`);
    if (!rows.length) throw new Error("运营货位分页缺少原总数");
    const positions = rows.filter(row => row.id).map(row => {
      if (!row.projectId) {
        const record = this.decode(row);
        if (record.kind !== "position" || record.value.enterpriseId !== enterpriseId) throw new Error("原合同货位不属于当前企业");
        return record.value;
      }
      if (row.kind !== "position") throw new Error("运营货位分页类型不符");
      const record = this.projects.decode({ ...row, kind: row.kind, projectId: row.projectId });
      if (record.kind !== "position" || record.value.custodianEnterpriseId !== enterpriseId) throw new Error("项目货位与原保管企业不符");
      return record.value;
    });
    return { rows: positions, total: Number(rows[0].total) };
  }
  async lockPositions(ids: readonly string[]) {
    this.write(); const ordered = [...new Set(ids)].sort(); if (!ordered.length) return;
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_plan_records" WHERE tenant_id=${this.tenantId}
      AND kind='position' AND id IN (${join(ordered)}) ORDER BY id FOR UPDATE`);
    if (rows.length !== ordered.length) throw new MultimodalError("not_found", "原货物位置不存在");
  }
  async save(record: PlanRecord, expectedRevision: number) {
    PlanRecordSchema.parse(record); const { kind, value } = record; this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1 || expectedRevision > 0 && ["batch", "movement"].includes(kind)) throw new Error("原批次和移动事实不可覆盖，其他对象修订必须连续");
    if (record.kind === "reverse_plan") return this.saveReverse(record, expectedRevision);
    const supplier = kind === "commission" ? record.value.supplierEnterpriseId : null, issuedAt = kind === "commission" && record.value.issuedAt ? new Date(record.value.issuedAt) : null;
    const planVersion = kind === "plan" ? record.value.version : null, activeOrder = kind === "plan" && record.value.state === "confirmed" ? value.orderId : null,
      draftOrder = kind === "plan" && record.value.state === "draft" ? value.orderId : null, successor = kind === "commission" ? record.value.baseCommissionId : null;
    const sourceKey = kind === "movement" && record.value.movementType === "receive" && record.value.measurement
      ? createHash("sha256").update(JSON.stringify([value.orderId, record.value.to[0]?.lineId, record.value.measurement.source, record.value.measurement.externalReference])).digest("hex") : null;
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_records"
        (tenant_id,id,kind,enterprise_id,order_id,order_kind,supplier_enterprise_id,state,revision,updated_at,issued_at,plan_version,active_plan_order,draft_plan_order,commission_predecessor,receipt_source_key)
        VALUES (${this.tenantId},${value.id},${kind},${value.enterpriseId},${value.orderId},'order',${supplier},${value.state},${value.revision},${new Date(value.updatedAt)},${issuedAt},${planVersion},${activeOrder},${draftOrder},${successor},${sourceKey})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_plan_records" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},
          supplier_enterprise_id=${supplier},issued_at=${issuedAt},active_plan_order=${activeOrder},draft_plan_order=${draftOrder}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind} AND enterprise_id=${value.enterpriseId} AND order_id=${value.orderId} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "运输计划、货物或委托版本已变化");
      }
    } catch (error) { if (duplicate(error)) throw new MultimodalError("state_conflict", "已有原计划版本、后继委托或同来源首接记录，请读取原结果"); throw error; }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_versions" (tenant_id,id,revision,kind,body)
      VALUES (${this.tenantId},${value.id},${value.revision},${kind},CAST(${JSON.stringify(record)} AS JSONB))`);
  }
  private async saveReverse(record: Extract<PlanRecord, { kind: "reverse_plan" }>, expectedRevision: number) {
    const value = record.value, pickup = value.source.pickupId,
      active = value.state === "confirmed" ? pickup : null, draft = value.state === "draft" ? pickup : null;
    if (value.source.tenantId !== value.tenantId || value.source.enterpriseId !== value.enterpriseId || value.source.orderId !== value.orderId)
      throw new Error("逆向计划不能更换原接回合同或主体");
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_records"
        (tenant_id,id,kind,enterprise_id,order_id,order_kind,state,revision,updated_at,reverse_pickup_id,reverse_pickup_kind,reverse_plan_version,active_reverse_pickup,draft_reverse_pickup)
        VALUES (${this.tenantId},${value.id},'reverse_plan',${value.enterpriseId},${value.orderId},'order',${value.state},${value.revision},${new Date(value.updatedAt)},
          ${pickup},'disposition',${value.version},${active},${draft})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_plan_records" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},
          active_reverse_pickup=${active},draft_reverse_pickup=${draft}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind='reverse_plan' AND enterprise_id=${value.enterpriseId} AND order_id=${value.orderId}
            AND project_id IS NULL AND reverse_pickup_id=${pickup} AND reverse_plan_version=${value.version} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "原逆向计划版本或接回来源已变化");
      }
    } catch (error) { if (duplicate(error)) throw new MultimodalError("state_conflict", "同次接回已有当前逆向计划或版本，请读取原结果"); throw error; }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_versions" (tenant_id,id,revision,kind,body)
      VALUES (${this.tenantId},${value.id},${value.revision},'reverse_plan',CAST(${JSON.stringify(record)} AS JSONB))`);
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<PlansOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,plans_result AS "plansResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodePlansReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredPlansReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId);
    decodePlansReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, plansResult: receipt });
    for (const reference of receipt.records) {
      const record = await this.get(reference.kind, reference.id);
      if (!record || record.orderId !== receipt.orderId || record.revision !== reference.revision || record.state !== reference.state
        || record.enterpriseId !== receipt.enterpriseId && !(reference.kind === "commission" && "supplierEnterpriseId" in record && record.supplierEnterpriseId === receipt.enterpriseId && record.issuedAt)) throw new Error("运输收据缺少本次原事务的真实结果或双边关系");
    }
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    try {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,plans_result)
        VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用"); throw error; }
    await this.original.audit(value);
  }
}
