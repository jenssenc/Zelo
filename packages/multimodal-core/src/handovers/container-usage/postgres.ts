/** 用箱版本、全域操作号、独立收据和原审计共同参加宿主Native。旧multimodal_operations不增列。 */
import { empty } from "@prisma/client/runtime/library";
import { MultimodalError } from "../../contracts";
import { EnterpriseSchema, Id, PlatformId, type Enterprise } from "../../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalInstantSql as sql } from "../../postgres-sql";
import type { MultimodalOperationIndex, MultimodalOperationIndexInput } from "../../operation-index";
import { ContainerUsageQuery, ContainerUsageReceipt, ContainerUsageSchema, type ContainerUsage } from "./contracts";
import { matchesContainerUsageReceipt, type ContainerUsageRepository, type StoredContainerUsageReceipt } from "./ports";

export const CONTAINER_USAGE_STORAGE = "container_usage";
type Index = Omit<MultimodalOperationIndex, "storageKind"> & { storageKind: string };
type Row = { id: string; revision: bigint | number; containerId: string; manager: string; responsible: string; destination: string; issuedAt: Date; body: unknown };
type ReceiptRow = { enterpriseId: string; usageId: string; revision: bigint | number; schemaVersion: number; result: unknown };
export interface ContainerUsagePostgresSources {
  index: { find(tx: MultimodalSqlTransaction, tenantId: string, operationId: string): Promise<Index | undefined>;
    save(tx: MultimodalSqlTransaction, tenantId: string, kind: typeof CONTAINER_USAGE_STORAGE, input: MultimodalOperationIndexInput): Promise<void> };
  enterprise(id: string): Promise<Enterprise | undefined>;
  audit(value: StoredContainerUsageReceipt): Promise<void>;
}
const columns = sql`r.id,v.revision,r.container_id AS "containerId",r.manager_id AS manager,r.responsible_id AS responsible,r.destination_id AS destination,r.issued_at AS "issuedAt",v.body`;
const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } } | null;
  return value?.code === "P2002" || value?.code === "P2010" && String(value.meta?.code) === "23505"; };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };

export class PostgresContainerUsageRepository implements ContainerUsageRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly sources: ContainerUsagePostgresSources) {
    PlatformId.parse(tenantId);
    if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
      throw new MultimodalError("denied", "用箱只能参加原Native事务");
  }
  private write(tenantId: string) {
    if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能保存用箱记录");
  }
  private decode(row: Row) {
    const value = ContainerUsageSchema.parse(json(row.body));
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision) || value.container.id !== row.containerId
      || value.managerEnterpriseId !== row.manager || value.responsibleEnterpriseId !== row.responsible || value.destination.enterpriseId !== row.destination
      || !(row.issuedAt instanceof Date) || row.issuedAt.getTime() !== Date.parse(value.issue.occurredAt))
      return conflict("原用箱版本与当前定位不符");
    return value;
  }
  private async single(rows: Promise<Row[]>) {
    const found = await rows;
    if (found.length > 1) return conflict("原用箱定位存在重复记录");
    return found[0] ? this.decode(found[0]) : undefined;
  }
  get(id: string) {
    return this.single(this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_container_usage" r JOIN "multimodal_container_usage_versions" v
      ON v.tenant_id=r.tenant_id AND v.id=r.id AND v.revision=r.revision WHERE r.tenant_id=${this.tenantId} AND r.id=${Id.parse(id)}`));
  }
  version(id: string, revision: number) {
    return this.single(this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_container_usage" r JOIN "multimodal_container_usage_versions" v
      ON v.tenant_id=r.tenant_id AND v.id=r.id WHERE r.tenant_id=${this.tenantId} AND r.id=${Id.parse(id)} AND v.revision=${revision}`));
  }
  async active(containerId: string) {
    const row = await this.single(this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_container_usage" r JOIN "multimodal_container_usage_versions" v
      ON v.tenant_id=r.tenant_id AND v.id=r.id AND v.revision=r.revision WHERE r.tenant_id=${this.tenantId} AND r.active_container_id=${Id.parse(containerId)}`));
    if (row && (row.container.id !== containerId || row.state === "returned")) return conflict("原箱的未完用箱定位不符");
    return row;
  }
  covering(containerId: string, packedAt: string) {
    const at = new Date(packedAt);
    if (!Number.isFinite(at.getTime())) return conflict("原装箱时间不可核对");
    return this.single(this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "multimodal_container_usage" r JOIN "multimodal_container_usage_versions" v
      ON v.tenant_id=r.tenant_id AND v.id=r.id AND v.revision=r.revision
      WHERE r.tenant_id=${this.tenantId} AND r.container_id=${Id.parse(containerId)} AND r.issued_at<=${at}
        AND (r.returned_at IS NULL OR r.returned_at>${at}) ORDER BY r.issued_at DESC,r.id LIMIT 2`));
  }
  async lastReturnAt(containerId: string) {
    const rows = await this.tx.$queryRaw<Array<{ lastReturnAt: Date | null }>>(sql`SELECT MAX(returned_at) AS "lastReturnAt"
      FROM "multimodal_container_usage" WHERE tenant_id=${this.tenantId} AND container_id=${Id.parse(containerId)} AND state='returned'`);
    if (rows.length !== 1 || rows[0].lastReturnAt !== null && !(rows[0].lastReturnAt instanceof Date)) return conflict("原箱归还时间不可核实");
    return rows[0].lastReturnAt?.toISOString() ?? null;
  }
  async page(enterpriseId: string, input: Parameters<ContainerUsageRepository["page"]>[1]) {
    Id.parse(enterpriseId); const query = ContainerUsageQuery.parse(input);
    const rows = await this.tx.$queryRaw<Array<Row & { total: bigint | number }>>(sql`WITH visible AS (SELECT ${columns},r.updated_at AS "updatedAt"
      FROM "multimodal_container_usage" r JOIN "multimodal_container_usage_versions" v ON v.tenant_id=r.tenant_id AND v.id=r.id AND v.revision=r.revision
      WHERE r.tenant_id=${this.tenantId} AND (r.manager_id=${enterpriseId} OR r.responsible_id=${enterpriseId} OR r.destination_id=${enterpriseId})
      ${query.containerId ? sql`AND r.container_id=${query.containerId}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC,page.id DESC`);
    const total = Number(rows[0]?.total);
    if (!Number.isSafeInteger(total) || total < 0) return conflict("用箱分页缺少准确总数");
    return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total };
  }
  async save(input: ContainerUsage, expectedRevision: number) {
    const row = ContainerUsageSchema.parse(input); this.write(row.tenantId);
    if (row.revision !== expectedRevision + 1 || (expectedRevision === 0) !== (row.state === "in_use")) return conflict("用箱修订与事件状态不符");
    if (row.state === "returned" && row.decision?.decision !== "receive") return conflict("已归还记录须有场站实际接收事实");
    const active = row.state === "returned" ? null : row.container.id, updated = new Date(row.updatedAt),
      returned = row.state === "returned" && row.decision ? new Date(row.decision.occurredAt) : null;
    try {
      const changed = expectedRevision === 0
        ? await this.tx.$executeRaw(sql`INSERT INTO "multimodal_container_usage"
          (tenant_id,id,container_id,manager_id,responsible_id,destination_id,active_container_id,state,revision,issued_at,updated_at)
          VALUES (${this.tenantId},${row.id},${row.container.id},${row.managerEnterpriseId},${row.responsibleEnterpriseId},${row.destination.enterpriseId},${active},${row.state},${row.revision},${new Date(row.issue.occurredAt)},${updated})`)
        : await this.tx.$executeRaw(sql`UPDATE "multimodal_container_usage" SET active_container_id=${active},state=${row.state},revision=${row.revision},updated_at=${updated},returned_at=${returned}
          WHERE tenant_id=${this.tenantId} AND id=${row.id} AND container_id=${row.container.id} AND manager_id=${row.managerEnterpriseId}
          AND responsible_id=${row.responsibleEnterpriseId} AND destination_id=${row.destination.enterpriseId} AND revision=${expectedRevision} AND state<>'returned'`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "原用箱记录已变化，请重新读取");
      const written = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_container_usage_versions" (tenant_id,id,revision,body)
        VALUES (${this.tenantId},${row.id},${row.revision},CAST(${JSON.stringify(row)} AS JSONB))`);
      if (written !== 1) return conflict("用箱原版本未完整保存");
    } catch (error) {
      if (duplicate(error)) throw new MultimodalError("revision_conflict", "本箱还有未完用箱周期，或原版本已变化");
      throw error;
    }
  }
  async operation(operationId: string) {
    Id.parse(operationId);
    const index = await this.sources.index.find(this.tx, this.tenantId, operationId);
    if (!index) return { status: "absent" } as const;
    if (index.storageKind !== CONTAINER_USAGE_STORAGE) return { status: "other" } as const;
    const rows = await this.tx.$queryRaw<ReceiptRow[]>(sql`SELECT enterprise_id AS "enterpriseId",usage_id AS "usageId",revision,schema_version AS "schemaVersion",result_json AS result
      FROM "multimodal_container_usage_receipts" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    const row = rows[0];
    if (rows.length !== 1 || Number(row.schemaVersion) !== 1 || index.operationTenantId !== this.tenantId || index.operationId !== operationId
      || index.enterpriseId !== row.enterpriseId || index.result?.id !== row.enterpriseId || index.result.tenantId !== this.tenantId)
      return conflict("用箱原收据及操作索引不完整");
    const receipt = ContainerUsageReceipt.parse(json(row.result));
    if (receipt.tenantId !== this.tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId
      || receipt.record.id !== row.usageId || receipt.record.version !== Number(row.revision)) return conflict("用箱原收据与索引不符");
    return { status: "recorded", receipt: { ...receipt, actorId: index.actorId, fingerprint: index.fingerprint } } as const;
  }
  async saveReceipt(value: StoredContainerUsageReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...plain } = value, receipt = ContainerUsageReceipt.parse(plain);
    const row = await this.get(receipt.record.id), enterprise = EnterpriseSchema.safeParse(await this.sources.enterprise(receipt.enterpriseId));
    if (!row || !matchesContainerUsageReceipt(row, receipt, actorId) || !enterprise.success
      || enterprise.data.id !== receipt.enterpriseId || enterprise.data.tenantId !== this.tenantId)
      return conflict("用箱原收据缺少本次真实事件或企业快照");
    await this.sources.index.save(this.tx, this.tenantId, CONTAINER_USAGE_STORAGE, { operationId: receipt.operationId, actorId, fingerprint,
      enterpriseId: receipt.enterpriseId, enterprise: enterprise.data });
    const count = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_container_usage_receipts"
      (tenant_id,operation_id,enterprise_id,usage_id,revision,schema_version,result_json)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.enterpriseId},${receipt.record.id},${receipt.record.version},${1},CAST(${JSON.stringify(receipt)} AS JSONB))`);
    if (count !== 1) return conflict("用箱独立收据未完整保存");
    await this.sources.audit(value);
  }
}
