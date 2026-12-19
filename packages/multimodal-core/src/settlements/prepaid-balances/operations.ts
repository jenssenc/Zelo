/** 原operations唯一号及独立预收收据同事务保存；原结果回读不重做结转或重算历史余额。 */
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../../operation-index";
import { PrepaidReceipt, PrepaidAction } from "./contracts";
import type { PrepaidOperations, StoredPrepaidReceipt } from "./ports";
import { assertPrepaidIntegrity, prepaidConflict } from "./integrity";
import { moneyCents } from "../ledger";
import { multimodalSql as mmSql } from "../../postgres-sql";


export interface PrepaidReceiptRow {
  actorId: string; fingerprint: string; enterpriseId: string | null; enterprise: unknown;
  receiptOperationId: string | null; receiptEnterpriseId: string | null; carryoverId: string | null;
  carryoverRevision: number | bigint | null; action: string | null; audience: string | null;
  schemaVersion: number | bigint | null; recordedAt: Date | null; receipt: unknown;
}
export function assertPrepaidReceipt(input: StoredPrepaidReceipt) {
  const receipt = PrepaidReceipt.parse({ operationId: input.operationId, tenantId: input.tenantId,
    enterpriseId: input.enterpriseId, prepaid: input.prepaid });
  const enterprise = EnterpriseSchema.parse(input.enterprise), record = assertPrepaidIntegrity(receipt.prepaid.record), balance = receipt.prepaid.balance;
  PlatformId.parse(input.actorId);
  if (!["operator", "client"].includes(input.audience) || enterprise.id !== receipt.enterpriseId || enterprise.tenantId !== receipt.tenantId
    || record.enterpriseId !== receipt.enterpriseId || record.tenantId !== receipt.tenantId || record.lastOperationId !== receipt.operationId
    || record.updatedBy !== input.actorId || (record.state === "carried") !== (balance !== null)
    || balance && (balance.carryoverId !== record.id || balance.movementId !== record.plan.movementId || balance.amount !== record.plan.amount
      || moneyCents(balance.amount) !== moneyCents(balance.allocatedAmount) + moneyCents(balance.refundedAmount) + moneyCents(balance.availableAmount)))
    prepaidConflict("原预收收据、办理人及历史用途余额不一致");
  return receipt;
}
export function decodeIndependentPrepaidReceipt(tenantId: string, operationId: string, row: PrepaidReceiptRow): StoredPrepaidReceipt | undefined {
  if (row.receiptOperationId === null) {
    if ([row.receiptEnterpriseId, row.carryoverId, row.carryoverRevision, row.action, row.audience, row.schemaVersion, row.recordedAt, row.receipt]
      .some(value => value !== null)) throw new Error("原预收收据关联或空值不一致");
    return;
  }
  const enterprise = EnterpriseSchema.parse(row.enterprise), receipt = PrepaidReceipt.parse(row.receipt);
  if (row.receiptOperationId !== operationId || receipt.operationId !== operationId || receipt.tenantId !== tenantId
    || row.enterpriseId !== enterprise.id || row.receiptEnterpriseId !== enterprise.id || enterprise.tenantId !== tenantId
    || row.carryoverId !== receipt.prepaid.record.id || Number(row.carryoverRevision) !== receipt.prepaid.record.revision
    || row.action !== receipt.prepaid.action || Number(row.schemaVersion) !== 1 || !row.recordedAt
    || row.recordedAt.toISOString() !== new Date(receipt.prepaid.record.updatedAt).toISOString()
    || row.audience !== "operator" && row.audience !== "client") throw new Error("原预收收据索引与完整正文不一致");
  const value: StoredPrepaidReceipt = { ...receipt, enterprise, actorId: row.actorId, audience: row.audience, fingerprint: row.fingerprint };
  assertPrepaidReceipt(value); return value;
}
export function createPrepaidOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  audit: (receipt: StoredPrepaidReceipt) => Promise<void>): PrepaidOperations {
  if (!tx || "$transaction" in tx) throw new MultimodalError("denied", "预收收据只能参加原Native事务");
  return {
    async operation(id) {
      const rows = await tx.$queryRaw<PrepaidReceiptRow[]>(mmSql`SELECT operation_row.actor_id AS "actorId",operation_row.fingerprint,
        operation_row.enterprise_id AS "enterpriseId",operation_row.result AS enterprise,
        receipt_row.operation_id AS "receiptOperationId",receipt_row.enterprise_id AS "receiptEnterpriseId",receipt_row.carryover_id AS "carryoverId",
        receipt_row.carryover_revision AS "carryoverRevision",receipt_row.action,receipt_row.audience,receipt_row.schema_version AS "schemaVersion",
        receipt_row.recorded_at AS "recordedAt",receipt_row.result_json AS receipt FROM "multimodal_operations" operation_row
        LEFT JOIN "multimodal_prepaid_receipts" receipt_row ON receipt_row.tenant_id=operation_row.tenant_id AND receipt_row.operation_id=operation_row.operation_id
        WHERE operation_row.tenant_id=${tenantId} AND operation_row.operation_id=${id}`);
      if (rows.length > 1) throw new Error("原预收操作索引重复");
      if (!rows.length) return { status: await hasIndependentMultimodalOperation(tx, tenantId, id) ? "other" : "absent" };
      await assertLegacyMultimodalOperation(tx, tenantId, id, { actorId: rows[0].actorId, fingerprint: rows[0].fingerprint,
        enterpriseId: rows[0].enterpriseId, result: rows[0].enterprise });
      const receipt = decodeIndependentPrepaidReceipt(tenantId, id, rows[0]); return receipt ? { status: "recorded", receipt } : { status: "other" };
    },
    async saveReceipt(stored) {
      if (!writable || stored.tenantId !== tenantId) throw new MultimodalError("denied", "当前原事务不可保存预收收据");
      const receipt = assertPrepaidReceipt(stored), enterprise = EnterpriseSchema.parse(stored.enterprise), record = receipt.prepaid.record;
      PrepaidAction.parse(receipt.prepaid.action);
      await saveMultimodalOperationIndex(tx, tenantId, "legacy", { operationId: stored.operationId, actorId: stored.actorId,
        fingerprint: stored.fingerprint, enterpriseId: stored.enterpriseId, enterprise });
      await tx.$executeRaw(mmSql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result)
        VALUES (${tenantId},${stored.operationId},${stored.actorId},${stored.fingerprint},${enterprise.id},CAST(${JSON.stringify(enterprise)} AS JSONB))`);
      await tx.$executeRaw(mmSql`INSERT INTO "multimodal_prepaid_receipts"
        (tenant_id,enterprise_id,operation_id,carryover_id,carryover_revision,action,audience,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${enterprise.id},${stored.operationId},${record.id},${record.revision},${receipt.prepaid.action},${stored.audience},${1},
          ${new Date(record.updatedAt)},CAST(${JSON.stringify(receipt)} AS JSONB))`);
      await audit(stored);
    }
  };
}
