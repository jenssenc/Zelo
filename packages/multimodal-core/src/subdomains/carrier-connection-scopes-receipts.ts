/** 根操作号查询只解码本域独立收据及其不可变批准版本；不授予企业读取权或推定当前配置可用。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { decodeMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../operation-index";
import { CARRIER_CONNECTION_SCOPE_STORAGE, CarrierConnectionScopeRecord, CarrierConnectionScopeReceipt } from "../integrations/carrier-webhook-management/connection-scopes/contracts";
import { assertCarrierConnectionScopeReceipt } from "../integrations/carrier-webhook-management/connection-scopes/storage";
import type { z } from "zod";

export interface CarrierConnectionScopeReceiptRow extends MultimodalOperationIndexRow {
  carrierScopeTenantId: string | null;
  carrierScopeOperationId: string | null;
  carrierScopeConnectionId: string | null;
  carrierScopeTargetVersion: number | bigint | null;
  carrierScopeRevision: number | bigint | null;
  carrierScopeBody: unknown;
  carrierScopeBodyHash: string | null;
  carrierScopeVersionTenantId: string | null;
  carrierScopeVersionConnectionId: string | null;
  carrierScopeVersionTargetVersion: number | bigint | null;
  carrierScopeVersionRevision: number | bigint | null;
  carrierScopeVersionServiceId: string | null;
  carrierScopeVersionOperationId: string | null;
  carrierScopeVersionState: string | null;
  carrierScopeVersionBody: unknown;
  carrierScopeVersionBodyHash: string | null;
}
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
function stored<T, Input>(schema: z.ZodType<T, z.ZodTypeDef, Input>, input: unknown, hash: string | null): T {
  let body: unknown;
  try { body = typeof input === "string" ? JSON.parse(input) : input; }
  catch { return conflict("企业范围原收据正文损坏"); }
  const value = schema.safeParse(body);
  if (!value.success || requestFingerprint(body) !== hash || requestFingerprint(value.data) !== hash)
    return conflict("企业范围原收据正文、合同及摘要不一致");
  return value.data;
}
const numberEquals = (actual: number | bigint | null, expected: number) => actual !== null
  && Number.isSafeInteger(Number(actual)) && Number(actual) === expected;

export function decodeCarrierConnectionScopeReceipt(tenantId: string, operationId: string,
  row: CarrierConnectionScopeReceiptRow): CarrierConnectionScopeReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.carrierScopeOperationId === null) {
    if (index.storageKind === CARRIER_CONNECTION_SCOPE_STORAGE || [row.carrierScopeTenantId, row.carrierScopeConnectionId,
      row.carrierScopeTargetVersion, row.carrierScopeRevision, row.carrierScopeBody, row.carrierScopeBodyHash,
      row.carrierScopeVersionTenantId, row.carrierScopeVersionConnectionId, row.carrierScopeVersionTargetVersion,
      row.carrierScopeVersionRevision, row.carrierScopeVersionServiceId, row.carrierScopeVersionOperationId,
      row.carrierScopeVersionState, row.carrierScopeVersionBody, row.carrierScopeVersionBodyHash].some(value => value !== null))
      return conflict("企业范围索引存在但独立收据缺失或关联不一致");
    return;
  }
  if (index.storageKind !== CARRIER_CONNECTION_SCOPE_STORAGE || index.enterpriseId !== null || index.result !== null)
    return conflict("企业范围收据与全域原操作所属领域不一致");
  const receipt = stored(CarrierConnectionScopeReceipt, row.carrierScopeBody, row.carrierScopeBodyHash);
  const version = stored(CarrierConnectionScopeRecord, row.carrierScopeVersionBody, row.carrierScopeVersionBodyHash);
  assertCarrierConnectionScopeReceipt(version, receipt);
  if (row.carrierScopeTenantId !== tenantId || row.carrierScopeOperationId !== operationId
    || receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.actorId !== index.actorId
    || receipt.fingerprint !== index.fingerprint || row.carrierScopeConnectionId !== receipt.connectionId
    || !numberEquals(row.carrierScopeTargetVersion, receipt.targetVersion) || !numberEquals(row.carrierScopeRevision, receipt.revision)
    || row.carrierScopeVersionTenantId !== tenantId || row.carrierScopeVersionConnectionId !== version.connectionId
    || !numberEquals(row.carrierScopeVersionTargetVersion, version.targetVersion) || !numberEquals(row.carrierScopeVersionRevision, version.revision)
    || row.carrierScopeVersionServiceId !== version.serviceId || row.carrierScopeVersionOperationId !== version.change.operationId
    || row.carrierScopeVersionState !== version.state)
    return conflict("企业范围独立收据、原批准版本及统一索引不一致");
  return receipt;
}
