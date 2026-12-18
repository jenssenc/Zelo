/** 商户核验参加唯一操作账和原审计；保存企业快照，跨领域操作号不能复用。 */
import { MultimodalError } from "./contracts";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "./operation-index";
import type { MultimodalSqlTransaction } from "./postgres";
import type { Enterprise } from "./enterprise-contracts";
import type { StoredOperationReceipt } from "./service";
import { decodeMerchantVerificationReceipt, PostgresMerchantVerificationRepository } from "./integrations/merchant-verification/postgres";
import { multimodalSql as mmSql } from "./postgres-sql";

type Row = Parameters<typeof decodeMerchantVerificationReceipt>[2];
export function createMerchantVerificationRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(value: StoredOperationReceipt): Promise<void> }) {
  const operation = async (operationId: string) => {
    const rows = await tx.$queryRaw<Row[]>(mmSql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,
      merchant_verification_result AS "merchantVerificationResult" FROM "multimodal_operations"
      WHERE tenant_id=${tenantId} AND operation_id=${operationId}`);
    if (rows.length > 1) throw new MultimodalError("state_conflict", "商户核验原操作索引重复");
    if (!rows[0]) return { status: await hasIndependentMultimodalOperation(tx, tenantId, operationId) ? "other" as const : "absent" as const };
    await assertLegacyMultimodalOperation(tx, tenantId, operationId, rows[0]);
    const receipt = decodeMerchantVerificationReceipt(tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
  };
  return new PostgresMerchantVerificationRepository(tx, tenantId, writable, { operation, async saveReceipt(value) {
    if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不能写入商户核验原收据");
    const enterprise = await original.enterprise(value.enterpriseId);
    if (!enterprise || enterprise.tenantId !== tenantId) throw new MultimodalError("not_found", "原企业不存在");
    decodeMerchantVerificationReceipt(tenantId, value.operationId, { actorId: value.actorId, fingerprint: value.fingerprint,
      enterpriseId: enterprise.id, result: enterprise, merchantVerificationResult: value });
    if ((await operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
    await saveMultimodalOperationIndex(tx, tenantId, "legacy", { operationId: value.operationId, actorId: value.actorId,
      fingerprint: value.fingerprint, enterpriseId: enterprise.id, enterprise });
    await tx.$executeRaw(mmSql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,merchant_verification_result)
      VALUES (${tenantId},${value.operationId},${value.actorId},${value.fingerprint},${enterprise.id},CAST(${JSON.stringify(enterprise)} AS JSONB),CAST(${JSON.stringify(value)} AS JSONB))`);
    await original.audit(value);
  } });
}
