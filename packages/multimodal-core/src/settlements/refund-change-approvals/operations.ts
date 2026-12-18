/** 原退款核准的独立收据与全域唯一号；业务记录、收据和审计在同一 Native 提交。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { moneyCents, settlementConflict } from "../ledger";
import { RefundChangeApprovalReceipt, StoredRefundChangeApprovalReceipt } from "./contracts";
import { PostgresRefundChangeApprovalRecords } from "./postgres";
import type { RefundChangeApprovalOperations, RefundChangeApprovalRecords } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


export const REFUND_CHANGE_APPROVAL_STORAGE = "refund_change_approval" as const;
export interface RefundChangeApprovalReceiptRow extends MultimodalOperationIndexRow {
  refundApprovalTenantId: string | null; refundApprovalOperationId: string | null; refundApprovalEnterpriseId: string | null;
  refundApprovalRecordId: string | null; refundApprovalMovementId: string | null; refundApprovalRecordedAt: Date | null;
  refundApprovalSchemaVersion: number | bigint | null; refundApprovalResult: unknown;
}
function canonicalReceipt(input: StoredRefundChangeApprovalReceipt) {
  const receipt = StoredRefundChangeApprovalReceipt.parse(input), value = receipt.value;
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.approvedBy || receipt.enterprise.id !== receipt.enterpriseId || receipt.enterprise.tenantId !== receipt.tenantId
    || moneyCents(value.maximumAmount) <= 0n) settlementConflict("退款核准收据与原主体、范围或金额不一致");
  return receipt;
}
export function decodeIndependentRefundChangeApprovalReceipt(tenantId: string, operationId: string,
  row: RefundChangeApprovalReceiptRow): StoredRefundChangeApprovalReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.refundApprovalOperationId === null) {
    if ([row.refundApprovalTenantId, row.refundApprovalEnterpriseId, row.refundApprovalRecordId, row.refundApprovalMovementId,
      row.refundApprovalRecordedAt, row.refundApprovalSchemaVersion, row.refundApprovalResult].some(value => value !== null)
      || row.storageKind === REFUND_CHANGE_APPROVAL_STORAGE) settlementConflict("退款核准原号存在但独立收据缺失");
    return;
  }
  if (row.storageKind !== REFUND_CHANGE_APPROVAL_STORAGE) settlementConflict("退款核准收据与全域原号领域不符");
  const body = RefundChangeApprovalReceipt.parse(typeof row.refundApprovalResult === "string" ? JSON.parse(row.refundApprovalResult) : row.refundApprovalResult);
  const receipt = canonicalReceipt({ ...body, actorId: index.actorId, fingerprint: index.fingerprint, enterprise: index.result! });
  if (body.tenantId !== tenantId || body.operationId !== operationId || row.refundApprovalTenantId !== tenantId
    || row.refundApprovalOperationId !== operationId || row.refundApprovalEnterpriseId !== body.enterpriseId || index.enterpriseId !== body.enterpriseId
    || row.refundApprovalRecordId !== body.value.id || row.refundApprovalMovementId !== body.value.movementId || Number(row.refundApprovalSchemaVersion) !== 1
    || !(row.refundApprovalRecordedAt instanceof Date) || !Number.isFinite(row.refundApprovalRecordedAt.getTime())
    || row.refundApprovalRecordedAt.toISOString() !== body.value.approvedAt) settlementConflict("退款核准独立收据索引与正文不一致");
  return receipt;
}
export interface RefundChangeApprovalRepository { records: RefundChangeApprovalRecords; operations: RefundChangeApprovalOperations }
export function createRefundChangeApprovalRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  audit: (receipt: StoredRefundChangeApprovalReceipt) => Promise<void>): RefundChangeApprovalRepository {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "退款核准只能参加原Native事务");
  return { records: new PostgresRefundChangeApprovalRecords(tx, tenantId, writable), operations: {
    async operation(operationId) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<RefundChangeApprovalReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId", original.operation_id AS "operationId",
        original.actor_id AS "actorId", original.request_sha256 AS fingerprint, original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result, original.storage_kind AS "storageKind",
        receipt.tenant_id AS "refundApprovalTenantId", receipt.operation_id AS "refundApprovalOperationId", receipt.enterprise_id AS "refundApprovalEnterpriseId",
        receipt.record_id AS "refundApprovalRecordId", receipt.movement_id AS "refundApprovalMovementId",
        receipt.recorded_at AS "refundApprovalRecordedAt", receipt.schema_version AS "refundApprovalSchemaVersion", receipt.result_json AS "refundApprovalResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_refund_change_approval_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) settlementConflict("退款核准原操作号重复");
      if (!rows.length) return { status: "absent" };
      const receipt = decodeIndependentRefundChangeApprovalReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded", receipt } : { status: "other" };
    }, async saveReceipt(input) {
      const receipt = canonicalReceipt(input), value = receipt.value;
      if (!writable || receipt.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不可保存退款核准收据");
      await saveMultimodalOperationIndex(tx, tenantId, REFUND_CHANGE_APPROVAL_STORAGE, { operationId: receipt.operationId, actorId: receipt.actorId,
        fingerprint: receipt.fingerprint, enterpriseId: receipt.enterpriseId, enterprise: receipt.enterprise });
      const body = RefundChangeApprovalReceipt.parse({ operationId: receipt.operationId, tenantId, enterpriseId: receipt.enterpriseId, value });
      const count = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_refund_change_approval_receipts"
        (tenant_id,enterprise_id,operation_id,record_id,movement_id,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${receipt.enterpriseId},${receipt.operationId},${value.id},${value.movementId},${1},${new Date(value.approvedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) settlementConflict("退款核准独立收据未完整保存");
      await audit(receipt);
    }
  } };
}
