/** 全域唯一操作号与独立逐行对账收据同Native保存；不写旧operations宽表，不另开事务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../../operation-index";
import { SettlementId } from "../contracts";
import { StatementDisputeReceipt, StoredStatementDisputeReceipt, type StatementDisputeRecord } from "./contracts";
import { assertStatementDisputeReceipt, disputeConflict } from "./integrity";
import { multimodalSql as mmSql } from "../../postgres-sql";


/** 根原号查询使用本域独立别名，避免与其他LEFT JOIN的收据列混合。 */
export interface StatementDisputeReceiptRow extends MultimodalOperationIndexRow {
  statementDisputeTenantId: string | null; statementDisputeOperationId: string | null; statementDisputeEnterpriseId: string | null;
  statementDisputeStatementId: string | null; statementDisputeRevision: number | bigint | null;
  statementDisputeAction: string | null; statementDisputeAudience: string | null;
  statementDisputeRecordedAt: Date | null; statementDisputeSchemaVersion: number | bigint | null; statementDisputeResult: unknown;
}
const equalNumber = (value: number | bigint | null, expected: number) =>
  (typeof value === "number" || typeof value === "bigint") && Number.isSafeInteger(Number(value)) && Number(value) === expected;
export function decodeIndependentStatementDisputeReceipt(tenantId: string, operationId: string,
  row: StatementDisputeReceiptRow): StoredStatementDisputeReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.statementDisputeOperationId === null) {
    if ([row.statementDisputeTenantId, row.statementDisputeEnterpriseId, row.statementDisputeStatementId, row.statementDisputeRevision,
      row.statementDisputeAction, row.statementDisputeAudience, row.statementDisputeRecordedAt, row.statementDisputeSchemaVersion,
      row.statementDisputeResult].some(value => value !== null)) disputeConflict("原逐行对账收据空值关联不一致");
    if (index.storageKind === "statement_dispute") disputeConflict("逐行对账原操作索引存在但独立收据缺失");
    return;
  }
  if (index.storageKind !== "statement_dispute") disputeConflict("逐行对账独立收据与原操作号定位不符");
  const value = StatementDisputeReceipt.parse(typeof row.statementDisputeResult === "string"
    ? JSON.parse(row.statementDisputeResult) : row.statementDisputeResult);
  const receipt = StoredStatementDisputeReceipt.parse({ ...value, actorId: index.actorId, audience: row.statementDisputeAudience,
    fingerprint: index.fingerprint, enterprise: index.result });
  assertStatementDisputeReceipt(receipt);
  if (row.statementDisputeTenantId !== tenantId || row.statementDisputeOperationId !== operationId
    || value.operationId !== operationId || value.tenantId !== tenantId || index.enterpriseId !== value.enterpriseId
    || row.statementDisputeEnterpriseId !== value.enterpriseId || row.statementDisputeStatementId !== value.record.id
    || !equalNumber(row.statementDisputeRevision, value.record.revision) || row.statementDisputeAction !== value.action
    || !equalNumber(row.statementDisputeSchemaVersion, 1) || !(row.statementDisputeRecordedAt instanceof Date)
    || !Number.isFinite(row.statementDisputeRecordedAt.getTime()) || row.statementDisputeRecordedAt.toISOString() !== value.record.updatedAt)
    disputeConflict("原逐行对账收据索引与历史正文不一致");
  return receipt;
}
export type StatementDisputeAudit = (receipt: StoredStatementDisputeReceipt) => Promise<void>;
export function statementDisputeAuditProjection(input: StoredStatementDisputeReceipt) {
  const receipt = StoredStatementDisputeReceipt.parse(input), record = assertStatementDisputeReceipt(receipt);
  return { targetType: "multimodal-statement-dispute", targetId: record.id, revision: record.revision, state: record.state, action: receipt.action };
}
export function createStatementDisputeOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, audit: StatementDisputeAudit) {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "逐行对账收据只能参加原Native事务");
  PlatformId.parse(tenantId);
  return {
    async operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredStatementDisputeReceipt }> {
      SettlementId.parse(operationId);
      const rows = await tx.$queryRaw<StatementDisputeReceiptRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId",original.operation_id AS "operationId",
        original.actor_id AS "actorId",original.request_sha256 AS fingerprint,original.enterprise_id AS "enterpriseId",
        original.enterprise_snapshot AS result,original.storage_kind AS "storageKind",
        receipt.tenant_id AS "statementDisputeTenantId",receipt.operation_id AS "statementDisputeOperationId",
        receipt.enterprise_id AS "statementDisputeEnterpriseId",receipt.statement_id AS "statementDisputeStatementId",
        receipt.revision AS "statementDisputeRevision",receipt.action AS "statementDisputeAction",receipt.audience AS "statementDisputeAudience",
        receipt.recorded_at AS "statementDisputeRecordedAt",receipt.schema_version AS "statementDisputeSchemaVersion",receipt.result_json AS "statementDisputeResult"
        FROM "multimodal_operation_index" original LEFT JOIN "multimodal_statement_review_receipts" receipt
          ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
        WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
      if (rows.length > 1) disputeConflict("原逐行对账操作号重复");
      if (!rows.length) return { status: "absent" };
      const receipt = decodeIndependentStatementDisputeReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded", receipt } : { status: "other" };
    },
    async saveReceipt(input: StoredStatementDisputeReceipt) {
      const stored = StoredStatementDisputeReceipt.parse(input), record: StatementDisputeRecord = assertStatementDisputeReceipt(stored);
      if (!writable || stored.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不可保存逐行对账收据");
      const enterprise = EnterpriseSchema.parse(stored.enterprise), receipt = StatementDisputeReceipt.parse({ operationId: stored.operationId,
        tenantId, enterpriseId: enterprise.id, action: stored.action, record });
      if (requestFingerprint(record) !== requestFingerprint(receipt.record)) disputeConflict("原逐行对账收据内容不一致");
      await saveMultimodalOperationIndex(tx, tenantId, "statement_dispute", { operationId: stored.operationId, actorId: stored.actorId,
        fingerprint: stored.fingerprint, enterpriseId: stored.enterpriseId, enterprise });
      const saved = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_statement_review_receipts"
        (tenant_id,enterprise_id,operation_id,statement_id,revision,action,audience,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${stored.enterpriseId},${stored.operationId},${record.id},${record.revision},${stored.action},${stored.audience},${1},
          ${new Date(record.updatedAt)},CAST(${JSON.stringify(receipt)} AS JSONB))`);
      if (saved !== 1) disputeConflict("逐行对账独立收据未完整保存");
      await audit(stored);
    }
  };
}
