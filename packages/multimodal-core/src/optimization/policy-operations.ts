/** 政策及接管独立收据沿统一操作号；只解码原结果，不新增意图、执行或权限账。 */
import { MultimodalError } from "../contracts";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, type MultimodalOperationIndexRow } from "../operation-index";
import { PolicyReceiptSchema } from "./policy-contracts";
import { PolicyInterventionReceipt } from "./policy-intervention-contracts";
import type { StoredPolicyReceipt, StoredPolicyInterventionReceipt } from "./policy-ports";

export const CARRIER_POLICY_STORAGE = "carrier_policy" as const;
export const CARRIER_POLICY_INTERVENTION_STORAGE = "carrier_policy_intervention" as const;
/** 旧草稿解码合同保留给明确的前进兼容；新仓储不查询或写入旧宽列。 */
export interface LegacyPolicyOperationRow {
  actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; optimizationResult: unknown;
}
export function carrierPolicyStorageKind(intervention = false) {
  const parsed = MultimodalOperationStorage.safeParse(intervention ? CARRIER_POLICY_INTERVENTION_STORAGE : CARRIER_POLICY_STORAGE);
  if (!parsed.success) throw new MultimodalError("state_conflict", "原政策独立操作号类型尚未登记");
  return parsed.data;
}
export interface CarrierPolicyReceiptRow extends MultimodalOperationIndexRow {
  policyResultTenantId: string | null; policyResultOperationId: string | null; policyResultEnterpriseId: string | null;
  policyResultId: string | null; policyResultRevision: number | bigint | null;
  policyResultSchemaVersion: number | bigint | null; policyResult: unknown;
}
export interface CarrierPolicyInterventionReceiptRow extends MultimodalOperationIndexRow {
  interventionResultTenantId: string | null; interventionResultOperationId: string | null; interventionResultEnterpriseId: string | null;
  interventionResultId: string | null; interventionResultRevision: number | bigint | null;
  interventionResultSchemaVersion: number | bigint | null; interventionResult: unknown;
}
const conflict = (): never => { throw new MultimodalError("state_conflict", "原政策收据与全域操作号或独立结果不一致"); };
export function decodeIndependentCarrierPolicyReceipt(tenantId: string, operationId: string, row: CarrierPolicyReceiptRow): StoredPolicyReceipt | undefined {
  const kind = carrierPolicyStorageKind(), index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.policyResultOperationId === null) {
    if (index.storageKind === kind || [row.policyResultTenantId, row.policyResultEnterpriseId, row.policyResultId,
      row.policyResultRevision, row.policyResultSchemaVersion, row.policyResult].some(value => value !== null)) return conflict();
    return;
  }
  const result = PolicyReceiptSchema.parse(typeof row.policyResult === "string" ? JSON.parse(row.policyResult) : row.policyResult);
  if (index.storageKind !== kind || result.tenantId !== tenantId || result.operationId !== operationId
    || row.policyResultTenantId !== tenantId || row.policyResultOperationId !== operationId || row.policyResultEnterpriseId !== result.enterpriseId
    || index.enterpriseId !== result.enterpriseId || !index.result || row.policyResultId !== result.policyId
    || Number(row.policyResultRevision) !== result.revision || Number(row.policyResultSchemaVersion) !== 1) return conflict();
  return { ...result, actorId: index.actorId, fingerprint: index.fingerprint };
}
export function decodeIndependentCarrierPolicyInterventionReceipt(tenantId: string, operationId: string,
  row: CarrierPolicyInterventionReceiptRow): StoredPolicyInterventionReceipt | undefined {
  const kind = carrierPolicyStorageKind(true), index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.interventionResultOperationId === null) {
    if (index.storageKind === kind || [row.interventionResultTenantId, row.interventionResultEnterpriseId, row.interventionResultId,
      row.interventionResultRevision, row.interventionResultSchemaVersion, row.interventionResult].some(value => value !== null)) return conflict();
    return;
  }
  const result = PolicyInterventionReceipt.parse(typeof row.interventionResult === "string" ? JSON.parse(row.interventionResult) : row.interventionResult);
  if (index.storageKind !== kind || result.tenantId !== tenantId || result.operationId !== operationId
    || row.interventionResultTenantId !== tenantId || row.interventionResultOperationId !== operationId || row.interventionResultEnterpriseId !== result.enterpriseId
    || index.enterpriseId !== result.enterpriseId || !index.result || row.interventionResultId !== result.interventionId
    || Number(row.interventionResultRevision) !== result.revision || Number(row.interventionResultSchemaVersion) !== 1) return conflict();
  return { ...result, actorId: index.actorId, fingerprint: index.fingerprint };
}
