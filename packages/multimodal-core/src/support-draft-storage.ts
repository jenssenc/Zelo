/** 客服草稿的版本与原操作同事务保存，复用communications_result及原审计，不另建操作账。 */
import { MultimodalError } from "./contracts";
import type { MultimodalSqlTransaction } from "./postgres";
import type { StoredOperationReceipt } from "./service";
import type { Enterprise } from "./enterprise-contracts";
import type { CommunicationOperationRow } from "./communications/postgres";
import { decodeSupportReplyDraftReceipt, PostgresSupportReplyDraftRepository } from "./communications/support-drafts/postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "./operation-index";
import { multimodalSql as mmSql } from "./postgres-sql";


export function createSupportDraftRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, original: {
  enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredOperationReceipt): Promise<void>;
}) {
  const operation = async (operationId: string) => {
    const rows = await tx.$queryRaw<CommunicationOperationRow[]>(mmSql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,communications_result AS "communicationResult"
      FROM "multimodal_operations" WHERE tenant_id=${tenantId} AND operation_id=${operationId}`);
    if (!rows[0]) {
      if (await hasIndependentMultimodalOperation(tx, tenantId, operationId)) return { status: "other" as const };
      return { status: "absent" as const };
    }
    await assertLegacyMultimodalOperation(tx, tenantId, operationId, rows[0]);
    const receipt = decodeSupportReplyDraftReceipt(tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
  };
  return new PostgresSupportReplyDraftRepository(tx, tenantId, writable, { operation, async saveReceipt(value) {
    if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不能保存客服草稿结果");
    const { actorId, fingerprint, ...receipt } = value, enterprise = value.enterpriseId ? await original.enterprise(value.enterpriseId) : null;
    if (!decodeSupportReplyDraftReceipt(tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, communicationResult: receipt }))
      throw new Error("客服草稿原结果类型不符");
    if ((await operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "操作号已用于其他办理");
    await saveMultimodalOperationIndex(tx, tenantId, "legacy", { operationId: value.operationId,
      actorId, fingerprint, enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    await tx.$executeRaw(mmSql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,communications_result)
      VALUES (${tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    await original.audit(value);
  } });
}
