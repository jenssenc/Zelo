/** 客服草稿的版本与原操作同事务保存，复用communications_result及原审计，不另建操作账。 */
import { MultimodalError } from "./contracts";
import type { MultimodalSqlTransaction } from "./mysql";
import type { StoredOperationReceipt } from "./service";
import type { Enterprise } from "./enterprise-contracts";
import type { CommunicationOperationRow } from "./communications/mysql";
import { decodeSupportReplyDraftReceipt, MysqlSupportReplyDraftRepository } from "./communications/support-drafts/mysql";

export function createSupportDraftRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, original: {
  enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredOperationReceipt): Promise<void>;
}) {
  const operation = async (operationId: string) => {
    const rows = await tx.$queryRaw<CommunicationOperationRow[]>`SELECT actor_id AS actorId,fingerprint,enterprise_id AS enterpriseId,result,communications_result AS communicationResult
      FROM multimodal_operations WHERE tenant_id=${tenantId} AND operation_id=${operationId}`;
    if (!rows[0]) return { status: "absent" as const };
    const receipt = decodeSupportReplyDraftReceipt(tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
  };
  return new MysqlSupportReplyDraftRepository(tx, tenantId, writable, { operation, async saveReceipt(value) {
    if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不能保存客服草稿结果");
    const { actorId, fingerprint, ...receipt } = value, enterprise = value.enterpriseId ? await original.enterprise(value.enterpriseId) : null;
    if (!decodeSupportReplyDraftReceipt(tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, communicationResult: receipt }))
      throw new Error("客服草稿原结果类型不符");
    if ((await operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "操作号已用于其他办理");
    await tx.$executeRaw`INSERT INTO multimodal_operations (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,communications_result)
      VALUES (${tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},${enterprise ? JSON.stringify(enterprise) : null},${JSON.stringify(receipt)})`;
    await original.audit(value);
  } });
}
