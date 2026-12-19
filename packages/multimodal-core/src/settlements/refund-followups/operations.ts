/** 统一操作号与独立退款后继收据同Native；中心注册storageKind后方可写入，不落旧宽表。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { REFUND_FOLLOWUP_STORAGE, RefundFollowupReceipt, RefundFollowupRecord, type StoredRefundFollowupReceipt } from "./contracts";
import { assertRefundFollowupReceipt } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";

const Body = RefundFollowupReceipt.extend({ value: RefundFollowupRecord }).strict();
export interface RefundFollowupReceiptRow extends MultimodalOperationIndexRow {
  followupTenantId: string | null; followupOperationId: string | null; followupEnterpriseId: string | null;
  followupRecordId: string | null; followupOriginalId: string | null; followupSuccessorId: string | null;
  followupRecordedAt: Date | null; followupSchemaVersion: number | bigint | null; followupResult: unknown;
}
export function decodeIndependentRefundFollowupReceipt(tenantId: string, operationId: string, row: RefundFollowupReceiptRow): StoredRefundFollowupReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.followupOperationId === null) {
    if ([row.followupTenantId, row.followupEnterpriseId, row.followupRecordId, row.followupOriginalId, row.followupSuccessorId,
      row.followupRecordedAt, row.followupSchemaVersion, row.followupResult].some(value => value !== null) || row.storageKind === REFUND_FOLLOWUP_STORAGE)
      settlementConflict("退款后继索引存在但独立收据缺失或关联不一致");
    return;
  }
  if (row.storageKind !== REFUND_FOLLOWUP_STORAGE) settlementConflict("退款后继收据与全域原号领域不一致");
  const body = Body.parse(typeof row.followupResult === "string" ? JSON.parse(row.followupResult) : row.followupResult);
  const receipt = assertRefundFollowupReceipt({ ...body, tenantId, actorId: index.actorId, audience: "operator", fingerprint: index.fingerprint, enterprise: index.result });
  if (row.followupTenantId !== tenantId || row.followupOperationId !== operationId || body.operationId !== operationId
    || row.followupEnterpriseId !== body.enterpriseId || index.enterpriseId !== body.enterpriseId || row.followupRecordId !== body.value.id
    || row.followupOriginalId !== body.value.original.id || row.followupSuccessorId !== body.value.successor.id || Number(row.followupSchemaVersion) !== 1
    || !(row.followupRecordedAt instanceof Date) || !Number.isFinite(row.followupRecordedAt.getTime()) || row.followupRecordedAt.toISOString() !== body.value.confirmedAt)
    settlementConflict("退款后继独立收据索引与原结果不一致");
  return receipt;
}
export type RefundFollowupAudit = (receipt: StoredRefundFollowupReceipt) => Promise<void>;
export function createRefundFollowupOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, audit: RefundFollowupAudit) {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "退款后继只能参加原Native事务");
  return {
    async operation(operationId: string) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<RefundFollowupReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId", original.operation_id AS "operationId",
        original.actor_id AS "actorId", original.request_sha256 AS fingerprint, original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result, original.storage_kind AS "storageKind",
        receipt.tenant_id AS "followupTenantId", receipt.operation_id AS "followupOperationId", receipt.enterprise_id AS "followupEnterpriseId",
        receipt.record_id AS "followupRecordId", receipt.original_refund_id AS "followupOriginalId", receipt.successor_refund_id AS "followupSuccessorId",
        receipt.recorded_at AS "followupRecordedAt", receipt.schema_version AS "followupSchemaVersion", receipt.result_json AS "followupResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_refund_followup_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) settlementConflict("退款后继原操作号重复");
      if (!rows.length) return { status: "absent" as const };
      const receipt = decodeIndependentRefundFollowupReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
    },
    async saveReceipt(input: StoredRefundFollowupReceipt) {
      const value = assertRefundFollowupReceipt(input);
      if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不可保存退款后继收据");
      const storage = MultimodalOperationStorage.safeParse(REFUND_FOLLOWUP_STORAGE);
      if (!storage.success) return settlementConflict("中心尚未注册退款后继独立收据与正式迁移");
      await saveMultimodalOperationIndex(tx, tenantId, storage.data, { operationId: value.operationId, actorId: value.actorId,
        fingerprint: value.fingerprint, enterpriseId: value.enterpriseId, enterprise: value.enterprise });
      const body = Body.parse({ operationId: value.operationId, enterpriseId: value.enterpriseId, value: value.value });
      const count = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_refund_followup_receipts"
        (tenant_id,enterprise_id,operation_id,record_id,original_refund_id,successor_refund_id,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${value.enterpriseId},${value.operationId},${value.value.id},${value.value.original.id},${value.value.successor.id},${1},
          ${new Date(value.value.confirmedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) settlementConflict("退款后继独立收据未完整保存");
      await audit(value);
    }
  };
}
