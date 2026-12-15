/** 交接对象与不可变修订参加原SQL事务；所有操作仍仅占用multimodal_operations唯一主键。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../mysql";
import { HandoverRecordSchema, HandoversReceiptSchema, type HandoverRecord, type HandoverRecordKind, type HandoverRecordOf, type HandoversQuery } from "./contracts";
import type { HandoversRepository, StoredHandoversReceipt } from "./ports";
type Indexed = { id: string; kind: HandoverRecordKind; enterpriseId: string; operatorEnterpriseId: string; orderId: string | null; projectId: string | null;
  receiverOrderId: string | null; revision: number | bigint; body: unknown };
export interface HandoversOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; handoverResult: unknown }
const columns = sql`c.id,c.kind,c.enterprise_id AS enterpriseId,c.operator_enterprise_id AS operatorEnterpriseId,c.order_id AS orderId,c.project_id AS projectId,c.receiver_order_id AS receiverOrderId,v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && value.meta?.code === "1062"; };
export function decodeHandoversReceipt(tenantId: string, operationId: string, row: HandoversOperationRow): StoredHandoversReceipt | undefined {
  if (row.handoverResult === null) return undefined;
  const receipt = HandoversReceiptSchema.parse(row.handoverResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.operationId !== operationId || receipt.tenantId !== tenantId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原交接收据与企业或操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class MysqlHandoversRepository implements HandoversRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredHandoversReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能办理交接"); }
  private decode(row: Indexed) {
    const record = HandoverRecordSchema.parse(row.body), value = record.value;
    if (record.kind !== row.kind || value.id !== row.id || value.tenantId !== this.tenantId || value.revision !== Number(row.revision)
      || value.enterpriseId !== row.enterpriseId || value.operatorEnterpriseId !== row.operatorEnterpriseId || value.orderId !== row.orderId) throw new Error("交接原版本与当前身份索引不符");
    const transfer = "projectTransfer" in value ? value.projectTransfer : undefined;
    if ((transfer?.source.projectId ?? null) !== row.projectId || (transfer?.receiver.orderId ?? null) !== row.receiverOrderId
      || transfer && (transfer.source.projectId !== transfer.receiver.projectId || transfer.source.orderId !== value.orderId)) throw new Error("原项目交接来源与接收合同索引不符");
    return record;
  }
  async get<Kind extends HandoverRecordKind>(kind: Kind, id: string): Promise<HandoverRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM multimodal_handover_records c JOIN multimodal_handover_versions v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind}`);
    return rows[0] ? this.decode(rows[0]).value as HandoverRecordOf<Kind> : undefined;
  }
  async version<Kind extends HandoverRecordKind>(kind: Kind, id: string, revision: number): Promise<HandoverRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM multimodal_handover_records c JOIN multimodal_handover_versions v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]).value as HandoverRecordOf<Kind> : undefined;
  }
  async page(enterpriseId: string, query: HandoversQuery) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},c.updated_at AS updatedAt
      FROM multimodal_handover_records c JOIN multimodal_handover_versions v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind=${query.kind}
        AND (c.operator_enterprise_id=${enterpriseId} OR c.state<>'draft' AND (c.enterprise_id=${enterpriseId} OR c.receiver_enterprise_id=${enterpriseId}))
        ${query.orderId ? sql`AND (c.order_id=${query.orderId} OR c.receiver_order_id=${query.orderId})` : empty} ${query.waybillId ? sql`AND c.waybill_id=${query.waybillId}` : empty} ${query.stationId ? sql`AND c.station_id=${query.stationId}` : empty} ${query.state ? sql`AND c.state=${query.state}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY updatedAt DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.updatedAt DESC,page.id DESC`);
    if (!rows.length) throw new Error("交接分页缺少原总数观察"); return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(row)) };
  }
  async records<Kind extends HandoverRecordKind>(orderId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM multimodal_handover_records c JOIN multimodal_handover_versions v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.order_id=${orderId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<Kind>);
  }
  async projectRecords<Kind extends "handover" | "stay" | "task">(projectId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM multimodal_handover_records c JOIN multimodal_handover_versions v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.project_id=${projectId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<Kind>);
  }
  async stationRecords<Kind extends "stay" | "task">(stationId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM multimodal_handover_records c JOIN multimodal_handover_versions v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.station_id=${stationId} AND c.kind=${kind} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<Kind>);
  }
  async activeTasks() {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM multimodal_handover_records c JOIN multimodal_handover_versions v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.kind='task' AND c.state NOT IN ('draft','cancelled') ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as HandoverRecordOf<"task">);
  }
  async save(record: HandoverRecord, expectedRevision: number) {
    HandoverRecordSchema.parse(record); const { kind, value } = record; this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("交接修订必须连续");
    const receiver = kind === "handover" ? record.value.receiverEnterpriseId : null, waybillId = kind === "handover" || kind === "stay" ? record.value.waybillId : null,
      positionId = kind === "quality" ? record.value.positionId : null, stationId = kind === "stay" || kind === "task" ? record.value.stationId : null,
      stayId = kind === "handover" ? record.value.stationStayId : kind === "task" ? record.value.stayId : null;
    const transfer = "projectTransfer" in value ? value.projectTransfer : undefined, projectId = transfer?.source.projectId ?? null, receiverOrderId = transfer?.receiver.orderId ?? null;
    if (transfer && (transfer.source.projectId !== transfer.receiver.projectId || transfer.source.orderId !== value.orderId)) throw new Error("项目交接须沿真实同项目来源");
    if (!expectedRevision) await this.tx.$executeRaw`INSERT INTO multimodal_handover_records
      (tenant_id,id,kind,enterprise_id,operator_enterprise_id,receiver_enterprise_id,order_id,waybill_id,position_id,station_id,stay_id,state,revision,updated_at,project_id,receiver_order_id)
      VALUES (${this.tenantId},${value.id},${kind},${value.enterpriseId},${value.operatorEnterpriseId},${receiver},${value.orderId},${waybillId},${positionId},${stationId},${stayId},${value.state},${value.revision},${new Date(value.updatedAt)},${projectId},${receiverOrderId})`;
    else {
      const changed = await this.tx.$executeRaw`UPDATE multimodal_handover_records SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},receiver_enterprise_id=${receiver}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind} AND enterprise_id=${value.enterpriseId} AND operator_enterprise_id=${value.operatorEnterpriseId}
          AND order_id <=> ${value.orderId} AND revision=${expectedRevision} AND waybill_id <=> ${waybillId} AND position_id <=> ${positionId} AND station_id <=> ${stationId} AND stay_id <=> ${stayId}
          AND project_id <=> ${projectId} AND receiver_order_id <=> ${receiverOrderId}`;
      if (changed !== 1) throw new MultimodalError("revision_conflict", "原交接或检验对象已变化");
    }
    await this.tx.$executeRaw`INSERT INTO multimodal_handover_versions (tenant_id,id,kind,revision,body) VALUES (${this.tenantId},${value.id},${kind},${value.revision},${JSON.stringify(record)})`;
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<HandoversOperationRow[]>`SELECT actor_id AS actorId,fingerprint,enterprise_id AS enterpriseId,result,handover_result AS handoverResult
      FROM multimodal_operations WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`;
    if (!rows.length) return { status: "absent" } as const;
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
    try {
      await this.tx.$executeRaw`INSERT INTO multimodal_operations (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,handover_result)
        VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},${JSON.stringify(enterprise)},${JSON.stringify(receipt)})`;
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用"); throw error; }
    await this.original.audit(value);
  }
}
