/** 全域原号、理赔依据独立收据及审计同Native；新storageKind由中心注册，不写旧operations宽表。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { CLAIM_ACCOUNTING_STORAGE, ClaimAccountingRecord, ClaimAccountingReceipt, type StoredClaimAccountingReceipt } from "./contracts";
import { assertClaimAccountingReceipt } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";


const Body = ClaimAccountingReceipt.extend({ value: ClaimAccountingRecord }).strict();
export interface ClaimAccountingReceiptRow extends MultimodalOperationIndexRow {
  claimAccountingTenantId: string | null; claimAccountingOperationId: string | null; claimAccountingEnterpriseId: string | null;
  claimAccountingClaimId: string | null; claimAccountingRecordId: string | null; claimAccountingVersion: number | bigint | null;
  claimAccountingRecordedAt: Date | null; claimAccountingSchemaVersion: number | bigint | null; claimAccountingResult: unknown;
}
export function decodeIndependentClaimAccountingReceipt(tenantId: string, operationId: string,
  row: ClaimAccountingReceiptRow): StoredClaimAccountingReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.claimAccountingOperationId === null) {
    if ([row.claimAccountingTenantId, row.claimAccountingEnterpriseId, row.claimAccountingClaimId, row.claimAccountingRecordId,
      row.claimAccountingVersion, row.claimAccountingRecordedAt, row.claimAccountingSchemaVersion, row.claimAccountingResult].some(value => value !== null)
      || row.storageKind === CLAIM_ACCOUNTING_STORAGE) settlementConflict("理赔依据原索引存在但独立收据缺失或关联不一致");
    return;
  }
  if (row.storageKind !== CLAIM_ACCOUNTING_STORAGE) settlementConflict("理赔财务收据与全域原号所属领域不一致");
  const body = Body.parse(typeof row.claimAccountingResult === "string" ? JSON.parse(row.claimAccountingResult) : row.claimAccountingResult);
  const receipt = assertClaimAccountingReceipt({ ...body, tenantId, actorId: index.actorId, audience: "operator", fingerprint: index.fingerprint, enterprise: index.result });
  const numberEquals = (value: number | bigint | null, expected: number) => value !== null && Number.isSafeInteger(Number(value)) && Number(value) === expected;
  if (row.claimAccountingTenantId !== tenantId || row.claimAccountingOperationId !== operationId || body.operationId !== operationId
    || row.claimAccountingEnterpriseId !== body.enterpriseId || index.enterpriseId !== body.enterpriseId
    || row.claimAccountingClaimId !== receipt.value.claimId || row.claimAccountingRecordId !== receipt.value.id
    || !numberEquals(row.claimAccountingVersion, receipt.value.version) || !numberEquals(row.claimAccountingSchemaVersion, 1)
    || !(row.claimAccountingRecordedAt instanceof Date) || !Number.isFinite(row.claimAccountingRecordedAt.getTime())
    || row.claimAccountingRecordedAt.toISOString() !== receipt.value.confirmedAt)
    settlementConflict("理赔财务独立收据索引、版本或历史正文不一致");
  return receipt;
}
export type ClaimAccountingAudit = (receipt: StoredClaimAccountingReceipt) => Promise<void>;
export function createClaimAccountingOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, audit: ClaimAccountingAudit) {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "理赔财务收据只能参加原Native事务");
  return {
    async operation(operationId: string) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<ClaimAccountingReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId", original.operation_id AS "operationId",
        original.actor_id AS "actorId", original.request_sha256 AS fingerprint, original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result, original.storage_kind AS "storageKind",
        receipt.tenant_id AS "claimAccountingTenantId", receipt.operation_id AS "claimAccountingOperationId",
        receipt.enterprise_id AS "claimAccountingEnterpriseId", receipt.claim_id AS "claimAccountingClaimId",
        receipt.record_id AS "claimAccountingRecordId", receipt.version AS "claimAccountingVersion",
        receipt.recorded_at AS "claimAccountingRecordedAt", receipt.schema_version AS "claimAccountingSchemaVersion", receipt.result_json AS "claimAccountingResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_claim_accounting_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) settlementConflict("理赔原操作号重复");
      if (!rows.length) return { status: "absent" as const };
      const receipt = decodeIndependentClaimAccountingReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
    },
    async saveReceipt(input: StoredClaimAccountingReceipt) {
      const value = assertClaimAccountingReceipt(input);
      if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "原事务没有理赔财务依据写入权");
      const storage = MultimodalOperationStorage.safeParse(CLAIM_ACCOUNTING_STORAGE);
      if (!storage.success) return settlementConflict("中心尚未注册理赔财务独立收据及正式迁移");
      await saveMultimodalOperationIndex(tx, tenantId, storage.data, { operationId: value.operationId, actorId: value.actorId,
        fingerprint: value.fingerprint, enterpriseId: value.enterpriseId, enterprise: value.enterprise });
      const body = Body.parse({ operationId: value.operationId, enterpriseId: value.enterpriseId, value: value.value });
      const count = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_claim_accounting_receipts"
        (tenant_id,enterprise_id,operation_id,claim_id,record_id,version,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${value.enterpriseId},${value.operationId},${value.value.claimId},${value.value.id},${value.value.version},${1},
          ${new Date(value.value.confirmedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) settlementConflict("理赔财务独立收据未完整保存");
      await audit(value);
    }
  };
}
