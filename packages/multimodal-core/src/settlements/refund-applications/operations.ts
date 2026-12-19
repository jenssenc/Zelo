/** 原操作索引与独立申请收据的同Native接点；不另开事务、不改资金账或原operations结果列。 */
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { StoredOperationReceipt } from "../../service";
import { saveMultimodalOperationIndex } from "../../operation-index";
import { RefundApplicationReceipt } from "./contracts";
import type { RefundApplicationOperations, StoredRefundApplicationReceipt } from "./ports";
import { decodeRefundApplicationReceipt, refundApplicationAuditProjection } from "./receipts";
import { multimodalSql as mmSql } from "../../postgres-sql";


export interface RefundApplicationReceiptRow {
  actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown;
  applicationOperationId: string | null; applicationEnterpriseId: string | null; applicationId: string | null;
  applicationAction: string | null; applicationRevision: number | bigint | null; applicationSchemaVersion: number | bigint | null;
  applicationRecordedAt: Date | null; applicationResult: unknown;
}
export function isRefundApplicationOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredRefundApplicationReceipt {
  return "settlement" in receipt && receipt.settlement?.kind === "refund_application";
}
export function decodeIndependentRefundApplicationReceipt(tenantId: string, operationId: string, row: RefundApplicationReceiptRow): StoredRefundApplicationReceipt | undefined {
  if (row.applicationOperationId === null) {
    if ([row.applicationEnterpriseId, row.applicationId, row.applicationAction, row.applicationRevision,
      row.applicationSchemaVersion, row.applicationRecordedAt, row.applicationResult].some(value => value !== null))
      throw new Error("原申请收据的关联或空值不一致");
    return undefined;
  }
  const enterprise = EnterpriseSchema.parse(row.result);
  if (row.applicationOperationId !== operationId || row.enterpriseId !== enterprise.id || row.applicationEnterpriseId !== enterprise.id
    || enterprise.tenantId !== tenantId || Number(row.applicationSchemaVersion) !== 1 || !row.applicationRecordedAt)
    throw new Error("原申请收据的操作、企业或结构版本不符");
  const receipt = decodeRefundApplicationReceipt(row.applicationResult, tenantId, enterprise.id), value = receipt.settlement.value;
  if (receipt.operationId !== operationId || value.id !== row.applicationId || value.revision !== Number(row.applicationRevision)
    || receipt.settlement.action !== row.applicationAction || row.applicationRecordedAt.toISOString() !== new Date(value.updatedAt).toISOString())
    throw new Error("原申请收据正文与独立索引不一致");
  PlatformId.parse(row.actorId);
  const stored: StoredRefundApplicationReceipt = { ...receipt, enterprise, actorId: row.actorId, fingerprint: row.fingerprint };
  refundApplicationAuditProjection(stored); return stored;
}

export function createRefundApplicationOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean, original: {
  operation(id: string): Promise<StoredOperationReceipt | undefined>;
  audit(receipt: StoredOperationReceipt): Promise<void>;
}): RefundApplicationOperations {
  if (!tx || "$transaction" in tx) throw new MultimodalError("denied", "申请收据只能加入原Native事务");
  return {
    async operation(id) {
      // 原根回读已从全域索引核原身份和领域定位；这里不再次查询或另行解码其他领域。
      const receipt = await original.operation(id);
      if (!receipt) return { status: "absent" };
      return isRefundApplicationOperationReceipt(receipt) ? { status: "recorded", receipt } : { status: "other" };
    },
    async saveReceipt(stored) {
      if (!writable || stored.tenantId !== tenantId) throw new MultimodalError("denied", "当前事务不可保存申请原收据");
      const receipt = decodeRefundApplicationReceipt(RefundApplicationReceipt.parse({ operationId: stored.operationId,
        tenantId: stored.tenantId, enterpriseId: stored.enterpriseId, settlement: stored.settlement }), tenantId, stored.enterpriseId);
      const enterprise = EnterpriseSchema.parse(stored.enterprise), value = receipt.settlement.value;
      PlatformId.parse(stored.actorId); refundApplicationAuditProjection(stored);
      // 原索引保留唯一操作号和办理人；结果只进入独立表，任一步失败交原事务整体回滚。
      await saveMultimodalOperationIndex(tx, tenantId, "legacy", { operationId: stored.operationId, actorId: stored.actorId,
        fingerprint: stored.fingerprint, enterpriseId: stored.enterpriseId, enterprise });
      await tx.$executeRaw(mmSql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result)
        VALUES (${tenantId},${stored.operationId},${stored.actorId},${stored.fingerprint},${enterprise.id},CAST(${JSON.stringify(enterprise)} AS JSONB))`);
      await tx.$executeRaw(mmSql`INSERT INTO "multimodal_refund_application_receipts"
        (tenant_id,enterprise_id,operation_id,application_id,action,application_revision,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${enterprise.id},${stored.operationId},${value.id},${receipt.settlement.action},${value.revision},${1},${new Date(value.updatedAt)},CAST(${JSON.stringify(receipt)} AS JSONB))`);
      await original.audit(stored);
    }
  };
}
