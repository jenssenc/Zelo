/** 原全域操作号、独立成本依据收据与审计同Native；不写旧operations宽表或新执行器。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { DIRECT_COST_BASIS_STORAGE, DirectCostBasisReceipt, DirectCostBasisRecord, type StoredDirectCostBasisReceipt } from "./contracts";
import { assertDirectCostBasisReceipt } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";


const Body = DirectCostBasisReceipt.extend({ value: DirectCostBasisRecord }).strict();
export interface DirectCostBasisReceiptRow extends MultimodalOperationIndexRow {
  costBasisTenantId: string | null; costBasisOperationId: string | null; costBasisEnterpriseId: string | null;
  costBasisId: string | null; costBasisRecordId: string | null; costBasisVersion: number | bigint | null;
  costBasisSchemaVersion: number | bigint | null; costBasisRecordedAt: Date | null; costBasisResult: unknown;
}
export function decodeIndependentDirectCostBasisReceipt(tenantId: string, operationId: string,
  row: DirectCostBasisReceiptRow): StoredDirectCostBasisReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.costBasisOperationId === null) {
    if ([row.costBasisTenantId, row.costBasisEnterpriseId, row.costBasisId, row.costBasisRecordId, row.costBasisVersion,
      row.costBasisSchemaVersion, row.costBasisRecordedAt, row.costBasisResult].some(value => value !== null)
      || row.storageKind === DIRECT_COST_BASIS_STORAGE) settlementConflict("成本依据原索引存在但独立收据缺失");
    return;
  }
  if (row.storageKind !== DIRECT_COST_BASIS_STORAGE) settlementConflict("成本依据收据与全域原号所属领域不一致");
  const body = Body.parse(typeof row.costBasisResult === "string" ? JSON.parse(row.costBasisResult) : row.costBasisResult);
  const receipt = assertDirectCostBasisReceipt({ ...body, tenantId, actorId: index.actorId, audience: "operator",
    fingerprint: index.fingerprint, enterprise: index.result });
  const numberEquals = (value: number | bigint | null, expected: number) => value !== null && Number.isSafeInteger(Number(value)) && Number(value) === expected;
  if (row.costBasisTenantId !== tenantId || row.costBasisOperationId !== operationId || body.operationId !== operationId
    || row.costBasisEnterpriseId !== body.enterpriseId || index.enterpriseId !== body.enterpriseId
    || row.costBasisId !== receipt.value.basisId || row.costBasisRecordId !== receipt.value.id
    || !numberEquals(row.costBasisVersion, receipt.value.version) || !numberEquals(row.costBasisSchemaVersion, 1)
    || !(row.costBasisRecordedAt instanceof Date) || !Number.isFinite(row.costBasisRecordedAt.getTime())
    || row.costBasisRecordedAt.toISOString() !== receipt.value.confirmedAt) settlementConflict("成本依据独立收据索引、版本或原文不一致");
  return receipt;
}
export type DirectCostBasisAudit = (receipt: StoredDirectCostBasisReceipt) => Promise<void>;
export function createDirectCostBasisOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, audit: DirectCostBasisAudit) {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "成本依据只能参加原Native事务");
  return {
    async operation(operationId: string) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<DirectCostBasisReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId",original.operation_id AS "operationId",
        original.actor_id AS "actorId",original.request_sha256 AS fingerprint,original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result,original.storage_kind AS "storageKind",
        receipt.tenant_id AS "costBasisTenantId",receipt.operation_id AS "costBasisOperationId",receipt.enterprise_id AS "costBasisEnterpriseId",
        receipt.basis_id AS "costBasisId",receipt.record_id AS "costBasisRecordId",receipt.version AS "costBasisVersion",
        receipt.schema_version AS "costBasisSchemaVersion",receipt.recorded_at AS "costBasisRecordedAt",receipt.result_json AS "costBasisResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_direct_cost_basis_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) settlementConflict("成本依据原操作号重复");
      if (!rows.length) return { status: "absent" as const };
      const receipt = decodeIndependentDirectCostBasisReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
    },
    async saveReceipt(input: StoredDirectCostBasisReceipt) {
      const receipt = assertDirectCostBasisReceipt(input);
      if (!writable || receipt.tenantId !== tenantId) throw new MultimodalError("denied", "原事务没有成本依据写入权");
      const storage = MultimodalOperationStorage.safeParse(DIRECT_COST_BASIS_STORAGE);
      if (!storage.success) return settlementConflict("中心尚未注册成本依据独立收据及正式迁移");
      await saveMultimodalOperationIndex(tx, tenantId, storage.data, { operationId: receipt.operationId, actorId: receipt.actorId,
        fingerprint: receipt.fingerprint, enterpriseId: receipt.enterpriseId, enterprise: receipt.enterprise });
      const body = Body.parse({ operationId: receipt.operationId, enterpriseId: receipt.enterpriseId, value: receipt.value });
      const count = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_direct_cost_basis_receipts"
        (tenant_id,enterprise_id,operation_id,basis_id,record_id,version,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${receipt.enterpriseId},${receipt.operationId},${receipt.value.basisId},${receipt.value.id},${receipt.value.version},${1},
          ${new Date(receipt.value.confirmedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) settlementConflict("成本依据独立原收据未完整保存");
      await audit(receipt);
    }
  };
}
