/** 交接对象与不可变修订参加原SQL事务；全域操作号索引、原收据和审计同次提交。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { HandoverRecordSchema, HandoversReceiptSchema, type HandoverRecord, type HandoverRecordKind, type HandoverRecordOf, type HandoversQuery } from "./contracts";
import type { HandoversRepository, StoredHandoversReceipt } from "./ports";
type Indexed = { id: string; kind: HandoverRecordKind; enterpriseId: string; operatorEnterpriseId: string; orderId: string | null; projectId: string | null;
  receiverOrderId: string | null; stayId: string | null; directWaybillId: string | null; directWaybillRevision: number | bigint | null;
  revision: number | bigint; body: unknown };
export interface HandoversOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; handoverResult: unknown }
const columns = sql`c.id,c.kind,c.enterprise_id AS "enterpriseId",c.operator_enterprise_id AS "operatorEnterpriseId",c.order_id AS "orderId",c.project_id AS "projectId",c.receiver_order_id AS "receiverOrderId",
  c.stay_id AS "stayId",c.direct_waybill_id AS "directWaybillId",c.direct_waybill_revision AS "directWaybillRevision",v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && value.meta?.code === "1062"; };
function directIndex(record: HandoverRecord) {
  if (record.kind !== "handover") return null;
  const value = record.value, direct = value.directTarget;
  if ((value.stationStayId === null) !== Boolean(direct) || Boolean(value.directResult) !== Boolean(direct && value.state === "confirmed") || direct
    && (Boolean(value.projectTransfer) === Boolean(value.wholeBoxTransfer) || value.wholeBoxTransfer?.sharedArrival || value.reverseTransfer || value.receiverPartyId
      || direct.waybillId === value.waybillId || value.wholeBoxTransfer && value.state === "confirmed" && value.wholeBoxTransfer.boxes.some(box => !box.received)))
    throw new Error("交接必须具有唯一场站存储、项目过驳或普通合同整箱直转依据");
  return direct ?? null;
}
export function decodeHandoversReceipt(tenantId: string, operationId: string, row: HandoversOperationRow): StoredHandoversReceipt | undefined {
  if (row.handoverResult === null) return undefined;
  const receipt = HandoversReceiptSchema.parse(row.handoverResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.operationId !== operationId || receipt.tenantId !== tenantId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原交接收据与企业或操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresHandoversRepository implements HandoversRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredHandoversReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能办理交接"); }
  private decode(row: Indexed) {
    const record = HandoverRecordSchema.parse(row.body), value = record.value;
    if (record.kind !== row.kind || value.id !== row.id || value.tenantId !== this.tenantId || value.revision !== Number(row.revision)
      || value.enterpriseId !== row.enterpriseId || value.operatorEnterpriseId !== row.operatorEnterpriseId || value.orderId !== row.orderId) throw new Error("交接原版本与当前身份索引不符");
    const direct = directIndex(record), stayId = record.kind === "handover" ? record.value.stationStayId : record.kind === "task" ? record.value.stayId : null;
    if (stayId !== row.stayId || (direct?.waybillId ?? null) !== row.directWaybillId
      || (direct?.revision ?? null) !== (row.directWaybillRevision === null ? null : Number(row.directWaybillRevision)))
      throw new Error("原交接存储或下段准确版本与索引不符");
    const project = "projectTransfer" in value ? value.projectTransfer : undefined, reverse = "reverseTransfer" in value ? value.reverseTransfer : undefined, transfer = reverse ?? project;
    if (record.kind === "pickup_handover") {
      if (record.value.receiverExecution.orderId !== value.orderId || record.value.receiverExecution.projectId !== row.projectId
        || (row.projectId ? value.orderId : null) !== row.receiverOrderId) throw new Error("原接回节点交接项目及合同索引不符");
      return record;
    }
    if (project && reverse || reverse && reverse.source.orderId !== reverse.receiver.orderId) throw new Error("逆向交接不能混入正向引用或其他合同");
    if ((transfer?.source.projectId ?? null) !== row.projectId || (transfer?.source.projectId ? transfer.receiver.orderId : null) !== row.receiverOrderId
      || transfer && (transfer.source.projectId !== transfer.receiver.projectId || transfer.source.orderId !== value.orderId)) throw new Error("原项目交接来源与接收合同索引不符");
    return record;
  }
  async get<Kind extends HandoverRecordKind>(kind: Kind, id: string): Promise<HandoverRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind}`);
    return rows[0] ? this.decode(rows[0]).value as HandoverRecordOf<Kind> : undefined;
  }
  async version<Kind extends HandoverRecordKind>(kind: Kind, id: string, revision: number): Promise<HandoverRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]).value as HandoverRecordOf<Kind> : undefined;
  }
  async page(enterpriseId: string, query: HandoversQuery) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},c.updated_at AS "updatedAt"
      FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind=${query.kind}
        AND (c.operator_enterprise_id=${enterpriseId} OR c.state<>'draft' AND (c.enterprise_id=${enterpriseId} OR c.receiver_enterprise_id=${enterpriseId}))
        ${query.receiverCommissionId ? sql`AND (
          (c.kind IN ('handover','stay') AND COALESCE((v.body #>> '{value,receiverCommissionId}'), jsonb_typeof((v.body #> '{value,receiverCommissionId}')))=${query.receiverCommissionId}
            AND (c.kind='handover' AND c.receiver_enterprise_id=${enterpriseId} OR c.kind='stay' AND c.operator_enterprise_id=${enterpriseId}))
          OR (c.kind='pickup_handover' AND c.receiver_enterprise_id=${enterpriseId} AND (
            COALESCE((v.body #>> '{value,receiverExecution,kind}'), jsonb_typeof((v.body #> '{value,receiverExecution,kind}')))='reverse'
              AND COALESCE((v.body #>> '{value,receiverExecution,commission,id}'), jsonb_typeof((v.body #> '{value,receiverExecution,commission,id}')))=${query.receiverCommissionId}
            OR COALESCE((v.body #>> '{value,receiverExecution,basis,kind}'), jsonb_typeof((v.body #> '{value,receiverExecution,basis,kind}')))='commission'
              AND COALESCE((v.body #>> '{value,receiverExecution,basis,id}'), jsonb_typeof((v.body #> '{value,receiverExecution,basis,id}')))=${query.receiverCommissionId})))` : empty}
        ${query.orderId ? sql`AND (c.order_id=${query.orderId} OR c.receiver_order_id=${query.orderId})` : empty} ${query.waybillId ? sql`AND c.waybill_id=${query.waybillId}` : empty} ${query.stationId ? sql`AND c.station_id=${query.stationId}` : empty} ${query.stayId ? sql`AND c.stay_id=${query.stayId}` : empty} ${query.state ? sql`AND c.state=${query.state}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("交接分页缺少原总数观察"); return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row)) };
  }
  async records<Kind extends HandoverRecordKind>(orderId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.order_id=${orderId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<Kind>);
  }
  async projectRecords<Kind extends "handover" | "stay" | "task">(projectId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.project_id=${projectId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<Kind>);
  }
  async stationRecords<Kind extends "stay" | "task">(stationId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.station_id=${stationId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<Kind>);
  }
  async activeTasks() {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.kind='task' AND c.state NOT IN ('draft','cancelled') ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<"task">);
  }
  async save(record: HandoverRecord, expectedRevision: number) {
    HandoverRecordSchema.parse(record); const { kind, value } = record; this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("交接修订必须连续");
    const receiver = kind === "handover" || kind === "pickup_handover" ? record.value.receiverEnterpriseId : null, waybillId = kind === "handover" || kind === "stay" ? record.value.waybillId : null,
      positionId = kind === "quality" ? record.value.positionId : null, stationId = kind === "stay" || kind === "task" ? record.value.stationId : null,
      stayId = kind === "handover" ? record.value.stationStayId : kind === "task" ? record.value.stayId : null;
    const direct = directIndex(record), directWaybillId = direct?.waybillId ?? null, directWaybillRevision = direct?.revision ?? null;
    const project = "projectTransfer" in value ? value.projectTransfer : undefined, reverse = "reverseTransfer" in value ? value.reverseTransfer : undefined, transfer = reverse ?? project,
      projectId = record.kind === "pickup_handover" ? record.value.receiverExecution.projectId : transfer?.source.projectId ?? null,
      receiverOrderId = projectId ? record.kind === "pickup_handover" ? value.orderId : transfer!.receiver.orderId : null;
    if (record.kind === "pickup_handover" && record.value.receiverExecution.orderId !== value.orderId) throw new Error("节点交接不得改写原合同索引");
    if (project && reverse || reverse && reverse.source.orderId !== reverse.receiver.orderId) throw new Error("逆向交接不能混入正向引用或其他合同");
    if (transfer && (transfer.source.projectId !== transfer.receiver.projectId || transfer.source.orderId !== value.orderId)) throw new Error("项目交接须沿真实同项目来源");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_handover_records"
      (tenant_id,id,kind,enterprise_id,operator_enterprise_id,receiver_enterprise_id,order_id,waybill_id,position_id,station_id,stay_id,state,revision,updated_at,project_id,receiver_order_id,direct_waybill_id,direct_waybill_revision)
      VALUES (${this.tenantId},${value.id},${kind},${value.enterpriseId},${value.operatorEnterpriseId},${receiver},${value.orderId},${waybillId},${positionId},${stationId},${stayId},${value.state},${value.revision},${new Date(value.updatedAt)},${projectId},${receiverOrderId},${directWaybillId},${directWaybillRevision})`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_handover_records" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},receiver_enterprise_id=${receiver}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind} AND enterprise_id=${value.enterpriseId} AND operator_enterprise_id=${value.operatorEnterpriseId}
          AND order_id IS NOT DISTINCT FROM ${value.orderId} AND revision=${expectedRevision} AND waybill_id IS NOT DISTINCT FROM ${waybillId} AND position_id IS NOT DISTINCT FROM ${positionId} AND station_id IS NOT DISTINCT FROM ${stationId} AND stay_id IS NOT DISTINCT FROM ${stayId}
          AND project_id IS NOT DISTINCT FROM ${projectId} AND receiver_order_id IS NOT DISTINCT FROM ${receiverOrderId} AND direct_waybill_id IS NOT DISTINCT FROM ${directWaybillId}
          AND direct_waybill_revision IS NOT DISTINCT FROM ${directWaybillRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "原交接或检验对象已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_handover_versions" (tenant_id,id,kind,revision,body) VALUES (${this.tenantId},${value.id},${kind},${value.revision},CAST(${JSON.stringify(record)} AS JSONB))`);
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<HandoversOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,handover_result AS "handoverResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeHandoversReceipt(this.tenantId, operationId, rows[0]); return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredHandoversReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId);
    decodeHandoversReceipt(this.tenantId, receipt.operationId, { actorId, fingerprint, enterpriseId: receipt.enterpriseId, result: enterprise, handoverResult: receipt });
    for (const reference of receipt.records) {
      const saved = await this.get(reference.kind, reference.id);
      if (!saved || saved.revision !== reference.revision || saved.state !== reference.state || saved.orderId !== receipt.orderId
        || ![saved.enterpriseId, saved.operatorEnterpriseId, "receiverEnterpriseId" in saved ? saved.receiverEnterpriseId : null].includes(receipt.enterpriseId)) throw new Error("原收据缺少相符的本次交接结果");
    }
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    try {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,handover_result)
        VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用"); throw error; }
    await this.original.audit(value);
  }
}
