/** 项目对象仍存原plan_records/versions；原plans_result与全域操作号索引同事务，不建立第二本货物账。 */
import { createHash } from "node:crypto";
import { join } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import type { PlansOperationRow } from "./postgres";
import { ProjectPlanRecordSchema, ProjectPlansReceiptSchema, type ProjectPlanRecord, type ProjectPlanRecordKind, type ProjectPlanRecordOf } from "./project-contracts";
import type { ProjectPlansRepository, StoredProjectPlansReceipt } from "./project-ports";
type Row = { id: string; kind: ProjectPlanRecordKind; projectId: string; revision: number | bigint; body: unknown };
const columns = sql`c.id,c.kind,c.project_id AS "projectId",v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && value.meta?.code === "1062"; };
export function isProjectPlansReceipt(value: unknown): boolean { return Boolean(value && typeof value === "object" && "projectId" in value); }
export function decodeProjectPlansReceipt(tenantId: string, operationId: string, row: PlansOperationRow): StoredProjectPlansReceipt | undefined {
  if (!isProjectPlansReceipt(row.plansResult)) return undefined;
  const receipt = ProjectPlansReceiptSchema.parse(row.plansResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.id !== receipt.enterpriseId
    || enterprise.tenantId !== tenantId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("项目原收据与办理企业或操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresProjectPlansRepository implements ProjectPlansRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit?: (receipt: StoredProjectPlansReceipt) => Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改项目货物"); }
  private decode(row: Row): ProjectPlanRecord {
    const record = ProjectPlanRecordSchema.parse(row.body), value = record.value;
    if (record.kind !== row.kind || value.id !== row.id || value.tenantId !== this.tenantId || value.projectId !== row.projectId || value.revision !== Number(row.revision)) throw new Error("项目货物版本与原索引不符");
    return record;
  }
  async get<Kind extends ProjectPlanRecordKind>(kind: Kind, id: string): Promise<ProjectPlanRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND c.project_id IS NOT NULL`);
    return rows[0] ? this.decode(rows[0]).value as ProjectPlanRecordOf<Kind> : undefined;
  }
  async version<Kind extends ProjectPlanRecordKind>(kind: Kind, id: string, revision: number): Promise<ProjectPlanRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND v.revision=${revision} AND c.project_id IS NOT NULL`);
    return rows[0] ? this.decode(rows[0]).value as ProjectPlanRecordOf<Kind> : undefined;
  }
  async records<Kind extends ProjectPlanRecordKind>(projectId: string, kind: Kind): Promise<ProjectPlanRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.project_id=${projectId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as ProjectPlanRecordOf<Kind>);
  }
  async lockPositions(ids: readonly string[]) {
    this.write(); const ordered = [...new Set(ids)].sort(); if (!ordered.length) return;
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_plan_records" WHERE tenant_id=${this.tenantId}
      AND kind='position' AND project_id IS NOT NULL AND id IN (${join(ordered)}) ORDER BY id FOR UPDATE`);
    if (rows.length !== ordered.length) throw new MultimodalError("not_found", "项目原货物位置不存在");
  }
  async save(record: ProjectPlanRecord, expectedRevision: number) {
    ProjectPlanRecordSchema.parse(record); const { kind, value } = record; this.write(value.tenantId);
    if (record.kind === "movement" && record.value.actorEnterpriseId === null
      && (record.value.source.kind !== "exception" || record.value.movementType !== "deliver"))
      throw new Error("无企业办理方的项目数量移动只允许原客户签收，不能伪造经营执行身份");
    if (value.revision !== expectedRevision + 1 || expectedRevision > 0 && ["batch", "movement"].includes(kind)) throw new Error("项目原批次和移动不可覆盖，修订须连续");
    const version = kind === "plan" ? record.value.version : null, active = kind === "plan" && value.state === "confirmed" ? value.projectId : null,
      draft = kind === "plan" && value.state === "draft" ? value.projectId : null;
    const sourceKey = kind === "movement" && record.value.movementType === "receive" && record.value.measurement
      ? createHash("sha256").update(JSON.stringify([value.projectId, record.value.to[0]?.lineId, record.value.measurement.source, record.value.measurement.externalReference])).digest("hex") : null;
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_records"
        (tenant_id,id,kind,enterprise_id,order_id,order_kind,project_id,state,revision,updated_at,plan_version,active_plan_project,draft_plan_project,receipt_source_key)
        VALUES (${this.tenantId},${value.id},${kind},NULL,NULL,NULL,${value.projectId},${value.state},${value.revision},${new Date(value.updatedAt)},${version},${active},${draft},${sourceKey})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_plan_records" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},
          active_plan_project=${active},draft_plan_project=${draft} WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind} AND project_id=${value.projectId} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "项目计划或货物原版本已变化");
      }
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_plan_versions" (tenant_id,id,revision,kind,body) VALUES (${this.tenantId},${value.id},${value.revision},${kind},CAST(${JSON.stringify(record)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("state_conflict", "项目已有该计划版本或同来源首接，请读取原结果"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<PlansOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,plans_result AS "plansResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeProjectPlansReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredProjectPlansReceipt) {
    this.write(value.tenantId);
    if (!this.original.audit) throw new MultimodalError("state_conflict", "原项目审计参加者未接，本次动作不能提交");
    const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId);
    decodeProjectPlansReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, plansResult: receipt });
    for (const reference of receipt.records) {
      const record = await this.get(reference.kind, reference.id);
      if (!record || record.projectId !== receipt.projectId || record.revision !== reference.revision || record.state !== reference.state) throw new Error("项目收据缺少本事务准确结果");
    }
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    try { await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,plans_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`); }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用"); throw error; }
    await this.original.audit(value);
  }
}
