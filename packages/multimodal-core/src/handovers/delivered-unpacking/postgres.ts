/** 授权原件只允许关闭一次。原开箱继续使用原箱货收据；本人授权/撤回另存同Native的操作号。 */
import { empty } from "@prisma/client/runtime/library";
import { MultimodalError } from "../../contracts";
import { Id, PlatformId } from "../../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalInstantSql as sql } from "../../postgres-sql";
import type { MultimodalOperationIndex, MultimodalOperationIndexInput } from "../../operation-index";
import { DeliveredUnpackingReceipt, DeliveredUnpackingRecord } from "./contracts";
import { matchesUnpackingReceipt, type DeliveredUnpackingRepository, type StoredUnpackingReceipt } from "./ports";

export const DELIVERED_UNPACKING_STORAGE = "delivered_unpacking";
type Index = Omit<MultimodalOperationIndex, "storageKind"> & { storageKind: string };
export interface DeliveredUnpackingPostgresSources {
  index: { find(tx: MultimodalSqlTransaction, tenantId: string, operationId: string): Promise<Index | undefined>;
    save(tx: MultimodalSqlTransaction, tenantId: string, kind: typeof DELIVERED_UNPACKING_STORAGE, input: MultimodalOperationIndexInput): Promise<void> };
  audit(receipt: StoredUnpackingReceipt): Promise<void>;
}
type Row = { id: string; state: string; revision: number | bigint; orderId: string; deliveryId: string; boxId: string; workerEnterpriseId: string; body: unknown };
const columns = sql`id,state,revision,order_id AS "orderId",delivery_id AS "deliveryId",box_id AS "boxId",worker_id AS "workerEnterpriseId",body`;
const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } } | null;
  return value?.code === "P2002" || value?.code === "P2010" && String(value.meta?.code) === "23505"; };

export class PostgresDeliveredUnpackingRepository implements DeliveredUnpackingRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly sources: DeliveredUnpackingPostgresSources) {
    PlatformId.parse(tenantId);
    if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
      throw new MultimodalError("denied", "开箱只能参加原Native事务");
  }
  private write(tenantId: string) {
    if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能保存开箱授权");
  }
  private decode(row: Row) {
    const value = DeliveredUnpackingRecord.parse(json(row.body));
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision) || value.orderId !== row.orderId
      || value.delivery.id !== row.deliveryId || value.box.id !== row.boxId || value.workerEnterpriseId !== row.workerEnterpriseId
      || (value.outcome?.kind ?? "authorized") !== row.state || value.revision !== (value.outcome ? 2 : 1)) return conflict("原开箱授权JSON及索引不一致");
    return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_delivered_unpacking" WHERE tenant_id=${this.tenantId} AND id=${Id.parse(id)}`);
    if (rows.length > 1) return conflict("原开箱授权存在重复记录");
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async list(deliveryId: string, workerId?: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_delivered_unpacking"
      WHERE tenant_id=${this.tenantId} AND delivery_id=${Id.parse(deliveryId)} ${workerId ? sql`AND worker_id=${Id.parse(workerId)}` : empty}
      ORDER BY authorized_at DESC,id DESC`);
    return rows.map(row => this.decode(row));
  }
  async save(input: DeliveredUnpackingRecord, expectedRevision: number) {
    const row = DeliveredUnpackingRecord.parse(input); this.write(row.tenantId);
    if (row.revision !== expectedRevision + 1 || row.revision !== (row.outcome ? 2 : 1)) return conflict("开箱授权只能保存原授权和一次终态");
    const body = JSON.stringify(row), state = row.outcome?.kind ?? "authorized";
    try {
      const count = expectedRevision === 0 ? await this.tx.$executeRaw(sql`INSERT INTO "multimodal_delivered_unpacking"
        (tenant_id,id,order_id,delivery_id,box_id,worker_id,live_box_id,authorized_at,state,revision,body) VALUES
        (${this.tenantId},${row.id},${row.orderId},${row.delivery.id},${row.box.id},${row.workerEnterpriseId},${row.box.id},${new Date(row.authorization.recordedAt)},${state},${row.revision},CAST(${body} AS JSONB))`)
        : await this.tx.$executeRaw(sql`UPDATE "multimodal_delivered_unpacking" SET state=${state},live_box_id=NULL,revision=${row.revision},body=CAST(${body} AS JSONB)
          WHERE tenant_id=${this.tenantId} AND id=${row.id} AND order_id=${row.orderId} AND delivery_id=${row.delivery.id} AND box_id=${row.box.id}
            AND worker_id=${row.workerEnterpriseId} AND revision=${expectedRevision} AND state='authorized'`);
      if (count !== 1) throw new MultimodalError("revision_conflict", "原开箱授权已变化");
    } catch (error) {
      if (duplicate(error)) throw new MultimodalError("revision_conflict", "本箱已有未关闭的原开箱授权");
      throw error;
    }
  }
  async operation(operationId: string) {
    Id.parse(operationId);
    const index = await this.sources.index.find(this.tx, this.tenantId, operationId);
    if (!index) return { status: "absent" } as const;
    if (index.storageKind !== DELIVERED_UNPACKING_STORAGE) return { status: "other" } as const;
    const rows = await this.tx.$queryRaw<Array<{ authorizationId: string; revision: number | bigint; schemaVersion: number; result: unknown }>>(sql`
      SELECT authorization_id AS "authorizationId",revision,schema_version AS "schemaVersion",result_json AS result FROM "multimodal_delivered_unpacking_receipts"
      WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (rows.length !== 1 || Number(rows[0].schemaVersion) !== 1 || index.operationId !== operationId || index.operationTenantId !== this.tenantId
      || index.enterpriseId !== null || index.result !== null) return conflict("原本人开箱授权收据及索引不完整");
    const receipt = DeliveredUnpackingReceipt.parse(json(rows[0].result));
    if (receipt.tenantId !== this.tenantId || receipt.operationId !== operationId || receipt.record.id !== rows[0].authorizationId
      || receipt.record.version !== Number(rows[0].revision)) return conflict("原开箱授权收据编号不符");
    return { status: "recorded", receipt: { ...receipt, actorId: index.actorId, fingerprint: index.fingerprint } } as const;
  }
  async saveReceipt(input: StoredUnpackingReceipt) {
    this.write(input.tenantId);
    const { actorId, fingerprint, ...plain } = input, receipt = DeliveredUnpackingReceipt.parse(plain), row = await this.get(receipt.record.id);
    if (!row || !matchesUnpackingReceipt(row, receipt, actorId)) return conflict("原收据缺少本次授权或撤回事实");
    await this.sources.index.save(this.tx, this.tenantId, DELIVERED_UNPACKING_STORAGE, { actorId, fingerprint, operationId: receipt.operationId, enterpriseId: null, enterprise: null });
    const count = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_delivered_unpacking_receipts"
      (tenant_id,operation_id,authorization_id,revision,schema_version,result_json) VALUES
      (${this.tenantId},${receipt.operationId},${receipt.record.id},${receipt.record.version},${1},CAST(${JSON.stringify(receipt)} AS JSONB))`);
    if (count !== 1) return conflict("本次独立开箱授权收据未完整保存");
    await this.sources.audit(input);
  }
}
