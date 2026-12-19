/** 协作只保存显式映射版本与原执行关联，不复制事件/作业/重试账。SQL使用原受控Native事务。 */
import { ConflictException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { coreObjectKey, type CoreObjectReference } from "@rental-os/core-contracts";
import { CollaborationMappingSchema, type CollaborationMapping } from "@rental-os/core-contracts/collaboration";
import { assertAutomationTransaction, parseAutomationJson, type AutomationTransaction } from "../automation/store";

// 每个候选仍执行双方当前授权，限制一页工作量以沿用原10秒事务预算；过滤后的空页保留游标。
export const COLLABORATION_MAPPING_PAGE_SIZE = 10;
// 历史先核当前关系，再逐版核两个历史引用，比来源列表多一侧观察，采用更小的扫描页。
export const COLLABORATION_HISTORY_PAGE_SIZE = 5;

export function collaborationObjectKey(reference: CoreObjectReference): string {
  return createHash("sha256").update(coreObjectKey(reference)).digest("hex");
}
export interface CollaborationMappingReceipt {
  operationId: string; actorId: string; fingerprint: string; mapping: CollaborationMapping;
}
export class PostgresCollaborationStore<Tx extends AutomationTransaction> {
  constructor(readonly transaction: Tx, readonly tenantId: string) { assertAutomationTransaction(transaction); }
  async mapping(id: string): Promise<CollaborationMapping | null> {
    const rows = await this.transaction.$queryRaw<Array<{ value: unknown }>>`
      SELECT "value" FROM collaboration_mappings WHERE "tenantId" = ${this.tenantId} AND "id" = ${id} FOR UPDATE`;
    return rows.length ? this.parse(rows[0].value) : null;
  }
  async bySource(input: { definitionId: string; definitionVersion: number; source: CoreObjectReference;
    activeOnly?: boolean; cursor?: string }): Promise<CollaborationMapping[]> {
    const key = collaborationObjectKey(input.source);
    const rows = await this.transaction.$queryRaw<Array<{ value: unknown }>>`
      SELECT "value" FROM collaboration_mappings WHERE "tenantId" = ${this.tenantId} AND "definitionId" = ${input.definitionId}
        AND "definitionVersion" = ${input.definitionVersion} AND "sourceKey" = ${key} AND "id" > ${input.cursor ?? ""}
        AND (${input.activeOnly === true} = FALSE OR "active" = TRUE) ORDER BY "id" LIMIT ${COLLABORATION_MAPPING_PAGE_SIZE + 1} FOR UPDATE`;
    return rows.map(row => this.parse(row.value));
  }
  async receipt(operationId: string): Promise<CollaborationMappingReceipt | null> {
    const rows = await this.transaction.$queryRaw<Array<{ actorId: string; fingerprint: string; value: unknown }>>`
      SELECT "actorId", "fingerprint", "value" FROM collaboration_mapping_versions
      WHERE "tenantId" = ${this.tenantId} AND "operationId" = ${operationId}`;
    return rows.length ? { operationId, actorId: rows[0].actorId, fingerprint: rows[0].fingerprint, mapping: this.parse(rows[0].value) } : null;
  }
  /** 反查只按完整目标定位；没有目标索引的旧表保持有界返回，不猜姓名或电话。 */
  async byTarget(input: { definitionId: string; definitionVersion: number; target: CoreObjectReference }): Promise<CollaborationMapping[]> {
    const target = input.target;
    const rows = await this.transaction.$queryRaw<Array<{ value: unknown }>>`
      SELECT "value" FROM collaboration_mappings WHERE "tenantId" = ${this.tenantId} AND "definitionId" = ${input.definitionId}
        AND "definitionVersion" = ${input.definitionVersion} AND "active" = TRUE
        AND ("value"->'target'->>'tenantId') = ${target.tenantId}
        AND ("value"->'target'->>'coreId') = ${target.coreId}
        AND ("value"->'target'->>'objectType') = ${target.objectType}
        AND ("value"->'target'->>'objectId') = ${target.objectId}
        AND (("value"->'target'->'container'->>'type') IS NOT DISTINCT FROM ${target.container?.type ?? null})
        AND (("value"->'target'->'container'->>'id') IS NOT DISTINCT FROM ${target.container?.id ?? null})
      ORDER BY "id" LIMIT ${COLLABORATION_MAPPING_PAGE_SIZE + 1} FOR UPDATE`;
    return rows.map(row => this.parse(row.value));
  }
  /** 不能按可见页判唯一；同来源的任意第二条有效映射都会拒绝自动采用。 */
  async uniqueActiveSource(input: { definitionId: string; definitionVersion: number; source: CoreObjectReference }): Promise<CollaborationMapping | null> {
    const key = collaborationObjectKey(input.source);
    const rows = await this.transaction.$queryRaw<Array<{ value: unknown }>>`
      SELECT "value" FROM collaboration_mappings WHERE "tenantId" = ${this.tenantId} AND "definitionId" = ${input.definitionId}
        AND "definitionVersion" = ${input.definitionVersion} AND "sourceKey" = ${key} AND "active" = TRUE ORDER BY "id" LIMIT 2 FOR UPDATE`;
    return rows.length === 1 ? this.parse(rows[0].value) : null;
  }
  async history(id: string, beforeRevision: number): Promise<CollaborationMapping[]> {
    const rows = await this.transaction.$queryRaw<Array<{ value: unknown }>>`
      SELECT "value" FROM collaboration_mapping_versions WHERE "tenantId" = ${this.tenantId} AND "mappingId" = ${id}
        AND "revision" < ${beforeRevision} ORDER BY "revision" DESC LIMIT ${COLLABORATION_HISTORY_PAGE_SIZE + 1}`;
    return rows.map(row => this.parse(row.value));
  }
  async save(value: CollaborationMapping, expectedRevision: number, receipt: Omit<CollaborationMappingReceipt, "mapping">): Promise<void> {
    const mapping = this.parse(value), json = JSON.stringify(mapping), sourceKey = collaborationObjectKey(mapping.source);
    if (mapping.revision !== expectedRevision + 1) throw new ConflictException("映射必须沿原修订推进");
    if (expectedRevision === 0) {
      await this.transaction.$executeRaw`INSERT INTO collaboration_mappings
        ("tenantId", "id", "definitionId", "definitionVersion", "sourceCoreId", "targetCoreId", "sourceKey", "revision", "active", "value", "updatedAt")
        VALUES (${this.tenantId}, ${mapping.id}, ${mapping.definitionId}, ${mapping.definitionVersion}, ${mapping.source.coreId},
          ${mapping.target.coreId}, ${sourceKey}, ${mapping.revision}, ${mapping.active}, CAST(${json} AS JSONB), ${new Date(mapping.updatedAt)})`;
    } else {
      const count = await this.transaction.$executeRaw`UPDATE collaboration_mappings SET "revision" = ${mapping.revision},
        "active" = ${mapping.active}, "value" = CAST(${json} AS JSONB), "updatedAt" = ${new Date(mapping.updatedAt)}
        WHERE "tenantId" = ${this.tenantId} AND "id" = ${mapping.id} AND "revision" = ${expectedRevision}`;
      if (count !== 1) throw new ConflictException("映射已经改变，请先读取原版本");
    }
    await this.transaction.$executeRaw`INSERT INTO collaboration_mapping_versions
      ("tenantId", "mappingId", "revision", "operationId", "actorId", "fingerprint", "value", "createdAt")
      VALUES (${this.tenantId}, ${mapping.id}, ${mapping.revision}, ${receipt.operationId}, ${receipt.actorId},
        ${receipt.fingerprint}, CAST(${json} AS JSONB), ${new Date(mapping.updatedAt)})`;
    await this.audit(receipt.actorId, "collaboration.mapping.save", mapping.id,
      { revision: mapping.revision, active: mapping.active, operationId: receipt.operationId });
  }
  audit(userId: string, action: string, id: string, detail: Record<string, string | number | boolean | null>) {
    const value = JSON.stringify({ targetType: "collaboration", targetId: id, ...detail });
    return this.transaction.$executeRaw`INSERT INTO "OperationLog" ("id", "tenantId", "userId", "action", "detail", "createdAt")
      VALUES (${randomUUID()}, ${this.tenantId}, ${userId}, ${action}, CAST(${value} AS JSONB), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
  }
  private parse(value: unknown): CollaborationMapping {
    const result = CollaborationMappingSchema.parse(parseAutomationJson(value));
    if (result.tenantId !== this.tenantId) throw new Error("collaboration_mapping_tenant_mismatch");
    return result;
  }
}
