/** 全域原号、委托应收依据独立收据及审计同Native；新storageKind由中心注册，不写旧operations宽表。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { PROCUREMENT_RECEIVABLE_STORAGE, ProcurementReceivableRecord, ProcurementReceivableReceipt, type StoredProcurementReceivableReceipt } from "./contracts";
import { assertProcurementReceivableReceipt } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";


const Body = ProcurementReceivableReceipt.extend({ value: ProcurementReceivableRecord }).strict();
export interface ProcurementReceivableReceiptRow extends MultimodalOperationIndexRow {
  procurementReceivableTenantId: string | null; procurementReceivableOperationId: string | null; procurementReceivableEnterpriseId: string | null;
  procurementReceivableMappingId: string | null; procurementReceivableRecordId: string | null; procurementReceivableVersion: number | bigint | null;
  procurementReceivableRecordedAt: Date | null; procurementReceivableSchemaVersion: number | bigint | null; procurementReceivableResult: unknown;
}
export function decodeIndependentProcurementReceivableReceipt(tenantId: string, operationId: string,
  row: ProcurementReceivableReceiptRow): StoredProcurementReceivableReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.procurementReceivableOperationId === null) {
    if ([row.procurementReceivableTenantId, row.procurementReceivableEnterpriseId, row.procurementReceivableMappingId, row.procurementReceivableRecordId,
      row.procurementReceivableVersion, row.procurementReceivableRecordedAt, row.procurementReceivableSchemaVersion, row.procurementReceivableResult].some(value => value !== null)
      || row.storageKind === PROCUREMENT_RECEIVABLE_STORAGE) settlementConflict("委托应收依据原索引存在但独立收据缺失或关联不一致");
    return;
  }
  if (row.storageKind !== PROCUREMENT_RECEIVABLE_STORAGE) settlementConflict("委托应收财务收据与全域原号所属领域不一致");
  const body = Body.parse(typeof row.procurementReceivableResult === "string" ? JSON.parse(row.procurementReceivableResult) : row.procurementReceivableResult);
  const receipt = assertProcurementReceivableReceipt({ ...body, tenantId, actorId: index.actorId, audience: "operator", fingerprint: index.fingerprint, enterprise: index.result });
  const numberEquals = (value: number | bigint | null, expected: number) => value !== null && Number.isSafeInteger(Number(value)) && Number(value) === expected;
  if (row.procurementReceivableTenantId !== tenantId || row.procurementReceivableOperationId !== operationId || body.operationId !== operationId
    || row.procurementReceivableEnterpriseId !== body.enterpriseId || index.enterpriseId !== body.enterpriseId
    || row.procurementReceivableMappingId !== receipt.value.mappingId || row.procurementReceivableRecordId !== receipt.value.id
    || !numberEquals(row.procurementReceivableVersion, receipt.value.version) || !numberEquals(row.procurementReceivableSchemaVersion, 1)
    || !(row.procurementReceivableRecordedAt instanceof Date) || !Number.isFinite(row.procurementReceivableRecordedAt.getTime())
    || row.procurementReceivableRecordedAt.toISOString() !== receipt.value.confirmedAt)
    settlementConflict("委托应收财务独立收据索引、版本或历史正文不一致");
  return receipt;
}
export type ProcurementReceivableAudit = (receipt: StoredProcurementReceivableReceipt) => Promise<void>;
export function createProcurementReceivableOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, audit: ProcurementReceivableAudit) {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "委托应收财务收据只能参加原Native事务");
  return {
    async operation(operationId: string) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<ProcurementReceivableReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId", original.operation_id AS "operationId",
        original.actor_id AS "actorId", original.request_sha256 AS fingerprint, original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result, original.storage_kind AS "storageKind",
        receipt.tenant_id AS "procurementReceivableTenantId", receipt.operation_id AS "procurementReceivableOperationId",
        receipt.enterprise_id AS "procurementReceivableEnterpriseId", receipt.mapping_id AS "procurementReceivableMappingId",
        receipt.record_id AS "procurementReceivableRecordId", receipt.version AS "procurementReceivableVersion",
        receipt.recorded_at AS "procurementReceivableRecordedAt", receipt.schema_version AS "procurementReceivableSchemaVersion", receipt.result_json AS "procurementReceivableResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_procurement_receivable_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) settlementConflict("委托应收原操作号重复");
      if (!rows.length) return { status: "absent" as const };
      const receipt = decodeIndependentProcurementReceivableReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
    },
    async saveReceipt(input: StoredProcurementReceivableReceipt) {
      const value = assertProcurementReceivableReceipt(input);
      if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "原事务没有委托应收财务依据写入权");
      const storage = MultimodalOperationStorage.safeParse(PROCUREMENT_RECEIVABLE_STORAGE);
      if (!storage.success) return settlementConflict("中心尚未注册委托应收财务独立收据及正式迁移");
      await saveMultimodalOperationIndex(tx, tenantId, storage.data, { operationId: value.operationId, actorId: value.actorId,
        fingerprint: value.fingerprint, enterpriseId: value.enterpriseId, enterprise: value.enterprise });
      const body = Body.parse({ operationId: value.operationId, enterpriseId: value.enterpriseId, value: value.value });
      const count = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_procurement_receivable_receipts"
        (tenant_id,enterprise_id,operation_id,mapping_id,record_id,version,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${value.enterpriseId},${value.operationId},${value.value.mappingId},${value.value.id},${value.value.version},${1},
          ${new Date(value.value.confirmedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) settlementConflict("委托应收财务独立收据未完整保存");
      await audit(value);
    }
  };
}
