/** 附加费独立原收据与全域索引同Native；不写旧宽表，领域注册及正式迁移由中心完成。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { ADDITIONAL_CHARGE_STORAGE, AdditionalChargeRecord, AdditionalChargeReceipt, type StoredAdditionalChargeReceipt } from "./contracts";
import { assertAdditionalReceipt } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";


const Body = AdditionalChargeReceipt.extend({ value: AdditionalChargeRecord }).strict();
export interface AdditionalChargeReceiptRow extends MultimodalOperationIndexRow {
  additionalChargeTenantId: string | null; additionalChargeOperationId: string | null; additionalChargeEnterpriseId: string | null;
  additionalChargeBasisId: string | null; additionalChargeRecordId: string | null; additionalChargeVersion: number | bigint | null;
  additionalChargeRecordedAt: Date | null; additionalChargeSchemaVersion: number | bigint | null; additionalChargeResult: unknown;
}
export function decodeIndependentAdditionalChargeReceipt(tenantId: string, operationId: string, row: AdditionalChargeReceiptRow): StoredAdditionalChargeReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.additionalChargeOperationId === null) {
    if ([row.additionalChargeTenantId, row.additionalChargeEnterpriseId, row.additionalChargeBasisId, row.additionalChargeRecordId,
      row.additionalChargeVersion, row.additionalChargeRecordedAt, row.additionalChargeSchemaVersion, row.additionalChargeResult].some(value => value !== null)
      || row.storageKind === ADDITIONAL_CHARGE_STORAGE) settlementConflict("附加费原索引存在但独立收据缺失或关联不一致");
    return;
  }
  if (row.storageKind !== ADDITIONAL_CHARGE_STORAGE) settlementConflict("附加费原收据与全域原号所属领域不一致");
  const body = Body.parse(typeof row.additionalChargeResult === "string" ? JSON.parse(row.additionalChargeResult) : row.additionalChargeResult);
  const receipt = assertAdditionalReceipt({ ...body, tenantId, actorId: index.actorId, audience: "operator", fingerprint: index.fingerprint, enterprise: index.result });
  const numberEquals = (value: number | bigint | null, expected: number) => value !== null && Number.isSafeInteger(Number(value)) && Number(value) === expected;
  if (row.additionalChargeTenantId !== tenantId || row.additionalChargeOperationId !== operationId || body.operationId !== operationId
    || row.additionalChargeEnterpriseId !== body.enterpriseId || index.enterpriseId !== body.enterpriseId
    || row.additionalChargeBasisId !== receipt.value.basisId || row.additionalChargeRecordId !== receipt.value.id
    || !numberEquals(row.additionalChargeVersion, receipt.value.version) || !numberEquals(row.additionalChargeSchemaVersion, 1)
    || !(row.additionalChargeRecordedAt instanceof Date) || !Number.isFinite(row.additionalChargeRecordedAt.getTime())
    || row.additionalChargeRecordedAt.toISOString() !== receipt.value.confirmedAt)
    settlementConflict("附加费独立收据索引、版本或历史正文不一致");
  return receipt;
}
export type AdditionalChargeAudit = (receipt: StoredAdditionalChargeReceipt) => Promise<void>;
export function createAdditionalChargeOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, audit: AdditionalChargeAudit) {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "附加费原收据只能参加原Native事务");
  return {
    async operation(operationId: string) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<AdditionalChargeReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId", original.operation_id AS "operationId",
        original.actor_id AS "actorId", original.request_sha256 AS fingerprint, original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result, original.storage_kind AS "storageKind",
        receipt.tenant_id AS "additionalChargeTenantId", receipt.operation_id AS "additionalChargeOperationId",
        receipt.enterprise_id AS "additionalChargeEnterpriseId", receipt.basis_id AS "additionalChargeBasisId",
        receipt.record_id AS "additionalChargeRecordId", receipt.version AS "additionalChargeVersion",
        receipt.recorded_at AS "additionalChargeRecordedAt", receipt.schema_version AS "additionalChargeSchemaVersion", receipt.result_json AS "additionalChargeResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_additional_charge_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) settlementConflict("附加费原操作号重复");
      if (!rows.length) return { status: "absent" as const };
      const receipt = decodeIndependentAdditionalChargeReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
    },
    async saveReceipt(input: StoredAdditionalChargeReceipt) {
      const value = assertAdditionalReceipt(input);
      if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "原事务无附加费核准写入权");
      const storage = MultimodalOperationStorage.safeParse(ADDITIONAL_CHARGE_STORAGE);
      if (!storage.success) return settlementConflict("中心尚未注册附加费独立收据及正式迁移");
      await saveMultimodalOperationIndex(tx, tenantId, storage.data, { operationId: value.operationId, actorId: value.actorId,
        fingerprint: value.fingerprint, enterpriseId: value.enterpriseId, enterprise: value.enterprise });
      const body = Body.parse({ operationId: value.operationId, enterpriseId: value.enterpriseId, value: value.value });
      const count = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_additional_charge_receipts"
        (tenant_id,enterprise_id,operation_id,basis_id,record_id,version,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${value.enterpriseId},${value.operationId},${value.value.basisId},${value.value.id},${value.value.version},${1},
          ${new Date(value.value.confirmedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) settlementConflict("附加费独立原收据未完整保存");
      await audit(value);
    }
  };
}
