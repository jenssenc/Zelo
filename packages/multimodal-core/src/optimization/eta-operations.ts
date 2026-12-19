/** ETA独立收据按原全域操作号解码；缺结果或错误领域均不能降为未办理。 */
import { MultimodalError } from "../contracts";
import { decodeMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../operation-index";
import { PlanEtaReceipt } from "./eta-contracts";
import type { StoredPlanEtaReceipt } from "./eta-ports";
export const PLAN_ETA_STORAGE = "plan_eta" as const;
export interface PlanEtaReceiptRow extends MultimodalOperationIndexRow {
  planEtaTenantId: string | null; planEtaOperationId: string | null; planEtaEnterpriseId: string | null;
  planEtaRecordId: string | null; planEtaRevision: number | bigint | null;
  planEtaSchemaVersion: number | bigint | null; planEtaResult: unknown;
}
function conflict(): never { throw new MultimodalError("state_conflict", "ETA原收据与全域操作索引不一致"); }
export function decodeIndependentPlanEtaReceipt(tenantId: string, operationId: string, row: PlanEtaReceiptRow): StoredPlanEtaReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.planEtaOperationId === null) {
    if (index.storageKind === PLAN_ETA_STORAGE || [row.planEtaTenantId, row.planEtaEnterpriseId, row.planEtaRecordId,
      row.planEtaRevision, row.planEtaSchemaVersion, row.planEtaResult].some(value => value !== null)) conflict();
    return;
  }
  const receipt = PlanEtaReceipt.parse(typeof row.planEtaResult === "string" ? JSON.parse(row.planEtaResult) : row.planEtaResult);
  if (index.storageKind !== PLAN_ETA_STORAGE || receipt.tenantId !== tenantId || receipt.operationId !== operationId
    || row.planEtaTenantId !== tenantId || row.planEtaOperationId !== operationId || row.planEtaEnterpriseId !== receipt.enterpriseId
    || index.enterpriseId !== receipt.enterpriseId || !index.result || row.planEtaRecordId !== receipt.etaId
    || Number(row.planEtaRevision) !== receipt.revision || Number(row.planEtaSchemaVersion) !== 1) conflict();
  return { ...receipt, actorId: index.actorId, fingerprint: index.fingerprint };
}
