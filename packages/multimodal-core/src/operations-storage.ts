/** 运营治理草稿参加原reporting_result和原审计；正式提交仍只写communications_result。 */
import { MultimodalError } from "./contracts";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "./operation-index";
import type { MultimodalSqlTransaction } from "./postgres";
import type { StoredOperationReceipt } from "./service";
import { PostgresOperationsCaseRepository } from "./reporting/operations-cases/postgres";
import { decodeOperationsCaseDraftReceipt } from "./reporting/operations-cases/receipts";
import type { StoredOperationsCaseDraftReceipt } from "./reporting/operations-cases/ports";
import { multimodalSql as mmSql } from "./postgres-sql";

type Row = { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; reportingResult: unknown };
export function decodeOperationsCaseReceipt(tenantId: string, operationId: string, row: Row): StoredOperationsCaseDraftReceipt | undefined {
  if (!row.reportingResult || (row.reportingResult as { kind?: string }).kind !== "operations_case_draft") return;
  const receipt = decodeOperationsCaseDraftReceipt({ operationId, enterprise: row.result, reporting: row.reportingResult });
  if (receipt.enterprise.tenantId !== tenantId || receipt.enterprise.id !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint))
    throw new Error("运营治理草稿原结果与索引不一致");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export function createOperationsCaseRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, audit: (value: StoredOperationReceipt) => Promise<void>) {
  const operation = async (operationId: string) => {
    const rows = await tx.$queryRaw<Row[]>(mmSql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,reporting_result AS "reportingResult"
      FROM "multimodal_operations" WHERE tenant_id=${tenantId} AND operation_id=${operationId}`);
    if (rows.length > 1) throw new MultimodalError("state_conflict", "运营治理原操作索引重复");
    if (!rows[0]) return { status: await hasIndependentMultimodalOperation(tx, tenantId, operationId) ? "other" as const : "absent" as const };
    await assertLegacyMultimodalOperation(tx, tenantId, operationId, rows[0]);
    const receipt = decodeOperationsCaseReceipt(tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
  };
  return new PostgresOperationsCaseRepository(tx, tenantId, writable, { operation, async saveReceipt(value) {
    if (!writable || value.enterprise.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不可保存运营治理原结果");
    const { actorId, fingerprint, ...receipt } = value;
    if (!decodeOperationsCaseReceipt(tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterprise.id, result: value.enterprise, reportingResult: value.reporting }))
      throw new Error("运营治理原结果类型不符");
    if ((await operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
    await saveMultimodalOperationIndex(tx, tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterprise.id, enterprise: value.enterprise });
    await tx.$executeRaw(mmSql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,reporting_result)
      VALUES (${tenantId},${receipt.operationId},${actorId},${fingerprint},${receipt.enterprise.id},CAST(${JSON.stringify(receipt.enterprise)} AS JSONB),CAST(${JSON.stringify(receipt.reporting)} AS JSONB))`);
    await audit(value);
  } });
}
