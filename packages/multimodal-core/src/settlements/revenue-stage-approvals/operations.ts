/** 阶段核准独立收据与全域唯一原号；索引、业务依据、结果和审计共同参加原 Native。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { MultimodalOperationStorage, decodeMultimodalOperationIndex, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { RevenueStageApprovalReceipt, StoredRevenueStageApprovalReceipt, hasValidRevenueStageRevision } from "./contracts";
import { PostgresRevenueStageApprovalRecords } from "./postgres";
import type { RevenueStageApprovalOperations, RevenueStageApprovalRecords } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


export const REVENUE_STAGE_APPROVAL_STORAGE = "revenue_stage_approval" as const;
export interface RevenueStageApprovalReceiptRow extends MultimodalOperationIndexRow {
  stageApprovalTenantId: string | null; stageApprovalOperationId: string | null; stageApprovalEnterpriseId: string | null;
  stageApprovalRecordId: string | null; stageApprovalChargeId: string | null; stageApprovalRecordedAt: Date | null;
  stageApprovalSchemaVersion: number | bigint | null; stageApprovalResult: unknown;
}
function canonicalReceipt(input: StoredRevenueStageApprovalReceipt) {
  const receipt = StoredRevenueStageApprovalReceipt.parse(input), value = receipt.value;
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.approvedBy || receipt.enterprise.id !== receipt.enterpriseId || receipt.enterprise.tenantId !== receipt.tenantId
    || value.performanceId !== value.source.id || !hasValidRevenueStageRevision(value))
    return settlementConflict("阶段核准收据与原主体、节点或金额不一致");
  return receipt;
}
export function decodeIndependentRevenueStageApprovalReceipt(tenantId: string, operationId: string,
  row: RevenueStageApprovalReceiptRow): StoredRevenueStageApprovalReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.stageApprovalOperationId === null) {
    if ([row.stageApprovalTenantId, row.stageApprovalEnterpriseId, row.stageApprovalRecordId, row.stageApprovalChargeId,
      row.stageApprovalRecordedAt, row.stageApprovalSchemaVersion, row.stageApprovalResult].some(value => value !== null)
      || row.storageKind === REVENUE_STAGE_APPROVAL_STORAGE) return settlementConflict("阶段核准原号存在但独立收据缺失");
    return;
  }
  if (row.storageKind !== REVENUE_STAGE_APPROVAL_STORAGE) return settlementConflict("阶段核准收据与全域原号领域不符");
  const body = RevenueStageApprovalReceipt.parse(typeof row.stageApprovalResult === "string" ? JSON.parse(row.stageApprovalResult) : row.stageApprovalResult);
  if (!index.result) return settlementConflict("阶段核准原号缺少真实企业快照");
  const receipt = canonicalReceipt({ ...body, actorId: index.actorId, fingerprint: index.fingerprint, enterprise: index.result });
  if (body.tenantId !== tenantId || body.operationId !== operationId || row.stageApprovalTenantId !== tenantId
    || row.stageApprovalOperationId !== operationId || row.stageApprovalEnterpriseId !== body.enterpriseId || index.enterpriseId !== body.enterpriseId
    || row.stageApprovalRecordId !== body.value.id || row.stageApprovalChargeId !== body.value.chargeId
    || Number(row.stageApprovalSchemaVersion) !== (body.value.revision === 1 ? 1 : 2)
    || !(row.stageApprovalRecordedAt instanceof Date) || row.stageApprovalRecordedAt.toISOString() !== body.value.approvedAt)
    return settlementConflict("阶段核准独立收据索引与正文不一致");
  return receipt;
}
export interface RevenueStageApprovalRepository { records: RevenueStageApprovalRecords; operations: RevenueStageApprovalOperations }
export function createRevenueStageApprovalRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  audit: (receipt: StoredRevenueStageApprovalReceipt) => Promise<void>): RevenueStageApprovalRepository {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "阶段核准只能参加原 Native 事务");
  return { records: new PostgresRevenueStageApprovalRecords(tx, tenantId, writable), operations: {
    async operation(operationId) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<RevenueStageApprovalReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId", original.operation_id AS "operationId",
        original.actor_id AS "actorId", original.request_sha256 AS fingerprint, original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result, original.storage_kind AS "storageKind",
        receipt.tenant_id AS "stageApprovalTenantId", receipt.operation_id AS "stageApprovalOperationId", receipt.enterprise_id AS "stageApprovalEnterpriseId",
        receipt.record_id AS "stageApprovalRecordId", receipt.charge_id AS "stageApprovalChargeId", receipt.recorded_at AS "stageApprovalRecordedAt",
        receipt.schema_version AS "stageApprovalSchemaVersion", receipt.result_json AS "stageApprovalResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_revenue_stage_approval_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) return settlementConflict("阶段核准原操作号重复");
      if (!rows.length) return { status: "absent" };
      const receipt = decodeIndependentRevenueStageApprovalReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded", receipt } : { status: "other" };
    }, async saveReceipt(input) {
      const receipt = canonicalReceipt(input), value = receipt.value;
      if (!writable || receipt.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不可保存阶段核准收据");
      const storage = MultimodalOperationStorage.safeParse(REVENUE_STAGE_APPROVAL_STORAGE);
      if (!storage.success) return settlementConflict("阶段核准尚未登记全域原号领域");
      await saveMultimodalOperationIndex(tx, tenantId, storage.data, { operationId: receipt.operationId, actorId: receipt.actorId,
        fingerprint: receipt.fingerprint, enterpriseId: receipt.enterpriseId, enterprise: receipt.enterprise });
      const body = RevenueStageApprovalReceipt.parse({ operationId: receipt.operationId, tenantId, enterpriseId: receipt.enterpriseId, value });
      const count = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_revenue_stage_approval_receipts"
        (tenant_id,enterprise_id,operation_id,record_id,charge_id,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${receipt.enterpriseId},${receipt.operationId},${value.id},${value.chargeId},${value.revision === 1 ? 1 : 2},${new Date(value.approvedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) return settlementConflict("阶段核准独立收据未完整保存");
      await audit(receipt);
    }
  } };
}
