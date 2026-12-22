/** 财务核准的独立原收据。原号、业务版本与审计在同一原事务中追加。 */
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalInstantSql as sql } from "../../postgres-sql";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { settlementConflict } from "../ledger";
import { CostPeriodReceipt, StoredCostPeriodReceipt } from "./contracts";
import { assertStoredCostPeriodApproval } from "./integrity";
import { PostgresCostPeriodRepository } from "./postgres";
import type { CostPeriodOperations } from "./ports";

export const COST_PERIOD_STORAGE = "cost_period_approval";
export interface CostPeriodReceiptRow extends MultimodalOperationIndexRow {
  costPeriodTenantId: string | null; costPeriodOperationId: string | null; costPeriodEnterpriseId: string | null;
  costPeriodRecordId: string | null; costPeriodChargeId: string | null; costPeriodRecordedAt: Date | null;
  costPeriodSchemaVersion: number | bigint | null; costPeriodResult: unknown;
}

function canonicalReceipt(input: StoredCostPeriodReceipt) {
  const receipt = StoredCostPeriodReceipt.parse(input), value = receipt.value;
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.approvedBy || receipt.enterprise.id !== receipt.enterpriseId || receipt.enterprise.tenantId !== receipt.tenantId)
    return settlementConflict("成本期间收据与原业务或办理主体不一致");
  assertStoredCostPeriodApproval(value);
  return receipt;
}

export function decodeIndependentCostPeriodReceipt(tenantId: string, operationId: string, row: CostPeriodReceiptRow): StoredCostPeriodReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.costPeriodOperationId === null) {
    if (row.storageKind === COST_PERIOD_STORAGE || [row.costPeriodTenantId, row.costPeriodEnterpriseId, row.costPeriodRecordId,
      row.costPeriodChargeId, row.costPeriodRecordedAt, row.costPeriodSchemaVersion, row.costPeriodResult].some(value => value !== null))
      return settlementConflict("成本期间原号缺准确独立收据");
    return;
  }
  if (row.storageKind !== COST_PERIOD_STORAGE || !index.result) return settlementConflict("成本期间收据领域或原企业快照不一致");
  const receipt = CostPeriodReceipt.parse(typeof row.costPeriodResult === "string" ? JSON.parse(row.costPeriodResult) : row.costPeriodResult);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || index.enterpriseId !== receipt.enterpriseId
    || row.costPeriodTenantId !== tenantId || row.costPeriodOperationId !== operationId || row.costPeriodEnterpriseId !== receipt.enterpriseId
    || row.costPeriodRecordId !== receipt.value.id || row.costPeriodChargeId !== receipt.value.chargeId
    || Number(row.costPeriodSchemaVersion) !== 1 || !(row.costPeriodRecordedAt instanceof Date)
    || row.costPeriodRecordedAt.toISOString() !== receipt.value.approvedAt) return settlementConflict("成本期间独立收据索引与正文不一致");
  return canonicalReceipt({ ...receipt, actorId: index.actorId, fingerprint: index.fingerprint, enterprise: index.result });
}

export function createCostPeriodRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  audit: (receipt: StoredCostPeriodReceipt) => Promise<void>) {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "成本期间核准只能参加原 Native 事务");
  const operations: CostPeriodOperations = {
    async operation(operationId) {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<CostPeriodReceiptRow[]>(sql`SELECT original.tenant_id AS "operationTenantId", original.operation_id AS "operationId",
        original.actor_id AS "actorId", original.request_sha256 AS fingerprint, original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result, original.storage_kind AS "storageKind",
        receipt.tenant_id AS "costPeriodTenantId", receipt.operation_id AS "costPeriodOperationId", receipt.enterprise_id AS "costPeriodEnterpriseId",
        receipt.record_id AS "costPeriodRecordId", receipt.charge_id AS "costPeriodChargeId", receipt.recorded_at AS "costPeriodRecordedAt",
        receipt.schema_version AS "costPeriodSchemaVersion", receipt.result_json AS "costPeriodResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_cost_period_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) return settlementConflict("成本期间原操作号重复");
      if (!rows.length) return { status: "absent" };
      const receipt = decodeIndependentCostPeriodReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded", receipt } : { status: "other" };
    },
    async saveReceipt(input) {
      const receipt = canonicalReceipt(input), { operationId, enterpriseId, value } = receipt;
      if (!writable || receipt.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不可保存成本期间收据");
      const storage = MultimodalOperationStorage.safeParse(COST_PERIOD_STORAGE);
      if (!storage.success) return settlementConflict("成本期间核准尚未登记全域原号领域");
      await saveMultimodalOperationIndex(tx, tenantId, storage.data, { operationId, enterpriseId,
        actorId: receipt.actorId, fingerprint: receipt.fingerprint, enterprise: receipt.enterprise });
      const body = CostPeriodReceipt.parse({ operationId, tenantId, enterpriseId, value });
      const count = await tx.$executeRaw(sql`INSERT INTO "multimodal_cost_period_receipts"
        (tenant_id,enterprise_id,operation_id,record_id,charge_id,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${enterpriseId},${operationId},${value.id},${value.chargeId},1,${new Date(value.approvedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) return settlementConflict("成本期间独立收据未完整保存");
      await audit(receipt);
    }
  };
  return { records: new PostgresCostPeriodRepository(tx, tenantId, writable), operations };
}
