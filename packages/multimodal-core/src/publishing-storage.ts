/** 发布草稿参加唯一操作账；原收据、审计及同步handoff必须共同提交，不能另建消息事务。 */
import { MultimodalError } from "./contracts";
import type { MultimodalSqlTransaction } from "./postgres";
import type { StoredOperationReceipt } from "./service";
import type { Enterprise } from "./enterprise-contracts";
import { decodePublishingReceipt, PostgresPublishingRepository } from "./communications/publishing/postgres";
import type { PublishingEvent } from "./communications/publishing/contracts";
import type { CommunicationOperationRow } from "./communications/postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "./operation-index";
import { multimodalSql as mmSql } from "./postgres-sql";


export function createPublishingRepository(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, original: {
  enterprise(id: string): Promise<Enterprise | undefined>;
  audit(receipt: StoredOperationReceipt): Promise<void>;
  append?(event: PublishingEvent): Promise<void>;
}) {
  const operation = async (operationId: string) => {
    const rows = await tx.$queryRaw<CommunicationOperationRow[]>(mmSql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,communications_result AS "communicationResult"
      FROM "multimodal_operations" WHERE tenant_id=${tenantId} AND operation_id=${operationId}`);
    if (!rows[0]) {
      if (await hasIndependentMultimodalOperation(tx, tenantId, operationId)) return { status: "other" as const };
      return { status: "absent" as const };
    }
    await assertLegacyMultimodalOperation(tx, tenantId, operationId, rows[0]);
    const receipt = decodePublishingReceipt(tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
  };
  return new PostgresPublishingRepository(tx, tenantId, writable, {
    operation,
    async saveReceipt(value) {
      if (!writable || value.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不能保存通知结果");
      const { actorId, fingerprint, ...receipt } = value, enterprise = value.enterpriseId ? await original.enterprise(value.enterpriseId) : null;
      if (!decodePublishingReceipt(tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, communicationResult: receipt }))
        throw new Error("通知原结果类型不符");
      if ((await operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作已用于其他办理");
      await saveMultimodalOperationIndex(tx, tenantId, "legacy", { operationId: value.operationId,
        actorId, fingerprint, enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
      await tx.$executeRaw(mmSql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,communications_result)
        VALUES (${tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
      await original.audit(value);
    },
    async append(event) {
      if (!writable || event.tenantId !== tenantId || !original.append) throw new MultimodalError("state_conflict", "原通知同步交接未装配");
      await original.append(event);
    }
  });
}
