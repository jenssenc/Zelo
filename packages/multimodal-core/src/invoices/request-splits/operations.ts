/** 全域操作号与不可变分票收据同Native；只写独立表，不增旧宽表列或伪造legacy申请收据。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { InvoiceId } from "../contracts";
import { invoiceConflict } from "../ledger";
import { INVOICE_REQUEST_SPLIT_STORAGE, InvoiceRequestSplitReceipt, type StoredInvoiceRequestSplitReceipt } from "./contracts";
import { assertStoredInvoiceRequestSplit, publicInvoiceRequestSplit } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";


export interface InvoiceRequestSplitReceiptRow extends MultimodalOperationIndexRow {
  splitTenantId: string | null; splitEnterpriseId: string | null; splitOperationId: string | null;
  splitParentRequestId: string | null; splitParentRevision: number | bigint | null;
  splitSchemaVersion: number | bigint | null; splitRecordedAt: Date | null; splitResult: unknown;
}
export function decodeIndependentInvoiceRequestSplitReceipt(tenantId: string, operationId: string,
  row: InvoiceRequestSplitReceiptRow): StoredInvoiceRequestSplitReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.splitOperationId === null) {
    if (row.storageKind === INVOICE_REQUEST_SPLIT_STORAGE || [row.splitTenantId, row.splitEnterpriseId, row.splitParentRequestId,
      row.splitParentRevision, row.splitSchemaVersion, row.splitRecordedAt, row.splitResult].some(value => value !== null))
      return invoiceConflict("分票原索引存在但独立收据缺失或关联不一致");
    return;
  }
  if (row.storageKind !== INVOICE_REQUEST_SPLIT_STORAGE) return invoiceConflict("分票收据不属于该全域原操作号");
  const body = InvoiceRequestSplitReceipt.parse(typeof row.splitResult === "string" ? JSON.parse(row.splitResult) : row.splitResult),
    receipt = assertStoredInvoiceRequestSplit({ ...body, tenantId, actorId: index.actorId, audience: "operator", fingerprint: index.fingerprint, enterprise: index.result });
  const equals = (value: number | bigint | null, expected: number) => value !== null && Number.isSafeInteger(Number(value)) && Number(value) === expected;
  if (row.splitTenantId !== tenantId || row.splitEnterpriseId !== receipt.enterpriseId || index.enterpriseId !== receipt.enterpriseId
    || row.splitOperationId !== operationId || body.operationId !== operationId || row.splitParentRequestId !== receipt.parentRequestId
    || !equals(row.splitParentRevision, receipt.original.revision) || !equals(row.splitSchemaVersion, 1)
    || !(row.splitRecordedAt instanceof Date) || !Number.isFinite(row.splitRecordedAt.getTime()) || row.splitRecordedAt.toISOString() !== receipt.recordedAt)
    return invoiceConflict("分票独立收据的原号、企业、修订或历史正文不一致");
  return receipt;
}
export type InvoiceRequestSplitAudit = (receipt: StoredInvoiceRequestSplitReceipt) => Promise<void>;
export function createInvoiceRequestSplitOperations(native: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  audit: InvoiceRequestSplitAudit) {
  if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
    throw new MultimodalError("denied", "分票原收据只能参加已持有的原Native");
  return {
    async operation(operationId: string) {
      InvoiceId.parse(operationId);
      const rows = await native.$queryRaw<InvoiceRequestSplitReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId",
        original.operation_id AS "operationId",original.actor_id AS "actorId",original.request_sha256 AS fingerprint,
        original.enterprise_id AS "enterpriseId",original.enterprise_snapshot AS result,original.storage_kind AS "storageKind",
        receipt.tenant_id AS "splitTenantId",receipt.enterprise_id AS "splitEnterpriseId",receipt.operation_id AS "splitOperationId",
        receipt.parent_request_id AS "splitParentRequestId",receipt.parent_revision AS "splitParentRevision",
        receipt.schema_version AS "splitSchemaVersion",receipt.recorded_at AS "splitRecordedAt",receipt.result_json AS "splitResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_invoice_split_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) return invoiceConflict("分票原操作号重复");
      if (!rows.length) return { status: "absent" as const };
      const receipt = decodeIndependentInvoiceRequestSplitReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
    },
    async saveReceipt(input: StoredInvoiceRequestSplitReceipt) {
      const receipt = assertStoredInvoiceRequestSplit(input);
      if (!writable || receipt.tenantId !== tenantId) throw new MultimodalError("denied", "当前原事务没有分票收据写权");
      const storage = MultimodalOperationStorage.safeParse(INVOICE_REQUEST_SPLIT_STORAGE);
      if (!storage.success) return invoiceConflict("中心尚未注册分票独立操作号及正式迁移");
      await saveMultimodalOperationIndex(native, tenantId, storage.data, { operationId: receipt.operationId, actorId: receipt.actorId,
        fingerprint: receipt.fingerprint, enterpriseId: receipt.enterpriseId, enterprise: receipt.enterprise });
      const count = await native.$executeRaw(mmSql`INSERT INTO "multimodal_invoice_split_receipts"
        (tenant_id,enterprise_id,operation_id,parent_request_id,parent_revision,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${receipt.enterpriseId},${receipt.operationId},${receipt.parentRequestId},${receipt.original.revision},${1},
          ${new Date(receipt.recordedAt)},CAST(${JSON.stringify(publicInvoiceRequestSplit(receipt))} AS JSONB))`);
      if (count !== 1) return invoiceConflict("分票独立收据未完整保存");
      for (const [index, child] of receipt.children.entries()) {
        const linked = await native.$executeRaw(mmSql`INSERT INTO "multimodal_invoice_split_links"
          (tenant_id,enterprise_id,parent_request_id,child_request_id,operation_id,ordinal)
          VALUES (${tenantId},${receipt.enterpriseId},${receipt.parentRequestId},${child.id},${receipt.operationId},${index + 1})`);
        if (linked !== 1) return invoiceConflict("分票子申请关系未完整保存");
      }
      await audit(receipt);
    }
  };
}
