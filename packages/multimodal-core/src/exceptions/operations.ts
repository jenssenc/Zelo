/** 异常独立收据与全域操作索引参加同一Native；原号读取只核历史，不重做业务或新建事务。 */
import { MultimodalError } from "../contracts";
import { EnterpriseSchema, Id, type Enterprise } from "../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { decodeMultimodalOperationIndex, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../operation-index";
import { ExceptionsReceiptSchema } from "./contracts";
import type { StoredExceptionsReceipt } from "./ports";
import { multimodalSql as mmSql } from "../postgres-sql";


export interface ExceptionReceiptMetadata {
  actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; exceptionResult: unknown;
}
/** 根查询使用本域别名，不能将其他LEFT JOIN的空列或结果误认成异常收据。 */
export interface ExceptionOperationRow extends MultimodalOperationIndexRow {
  exceptionTenantId: string | null; exceptionOperationId: string | null; exceptionEnterpriseId: string | null;
  exceptionOrderId: string | null; exceptionAction: string | null; exceptionSchemaVersion: number | bigint | null;
  exceptionResult: unknown;
}
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;

/** 业务结果与真实原企业的共同校验；操作定位还须通过独立表解码。 */
export function decodeExceptionReceipt(tenantId: string, operationId: string,
  row: ExceptionReceiptMetadata): StoredExceptionsReceipt | undefined {
  if (row.exceptionResult === null) return undefined;
  const receipt = ExceptionsReceiptSchema.parse(json(row.exceptionResult)), enterprise = EnterpriseSchema.parse(json(row.result));
  if ((receipt.action === "apply_change_contract") !== Boolean(receipt.contractAdjustment)) conflict("原合同调整收据的动作与结果回链不符");
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId
    || enterprise.tenantId !== tenantId || enterprise.id !== receipt.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint))
    conflict("原异常收据与租户、企业、操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}

export function decodeIndependentExceptionReceipt(tenantId: string, operationId: string,
  row: ExceptionOperationRow): StoredExceptionsReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.exceptionOperationId === null) {
    if ([row.exceptionTenantId, row.exceptionEnterpriseId, row.exceptionOrderId, row.exceptionAction,
      row.exceptionSchemaVersion, row.exceptionResult].some(value => value !== null)) conflict("原异常收据空值关联不一致");
    if (index.storageKind === "exceptions") conflict("异常原操作索引存在但独立收据缺失");
    return;
  }
  if (index.storageKind !== "exceptions") conflict("异常独立收据与原操作号领域不符");
  const receipt = decodeExceptionReceipt(tenantId, operationId, { actorId: index.actorId, fingerprint: index.fingerprint,
    enterpriseId: index.enterpriseId, result: index.result, exceptionResult: row.exceptionResult });
  if (!receipt || row.exceptionTenantId !== tenantId || row.exceptionOperationId !== operationId
    || row.exceptionEnterpriseId !== receipt.enterpriseId || row.exceptionOrderId !== receipt.orderId || row.exceptionAction !== receipt.action
    || (typeof row.exceptionSchemaVersion !== "number" && typeof row.exceptionSchemaVersion !== "bigint") || Number(row.exceptionSchemaVersion) !== 1)
    conflict("异常独立收据定位与原结果不一致");
  return receipt;
}

export async function readExceptionOperation(tx: MultimodalSqlTransaction, tenantId: string, operationId: string) {
  Id.parse(operationId);
  const rows = await tx.$queryRaw<ExceptionOperationRow[]>(mmSql`SELECT original.tenant_id AS "operationTenantId",original.operation_id AS "operationId",
    original.actor_id AS "actorId",original.request_sha256 AS fingerprint,original.enterprise_id AS "enterpriseId",
    original.enterprise_snapshot AS result,original.storage_kind AS "storageKind",
    receipt.tenant_id AS "exceptionTenantId",receipt.operation_id AS "exceptionOperationId",receipt.enterprise_id AS "exceptionEnterpriseId",
    receipt.order_id AS "exceptionOrderId",receipt.action AS "exceptionAction",receipt.schema_version AS "exceptionSchemaVersion",
    receipt.result_json AS "exceptionResult"
    FROM "multimodal_operation_index" original LEFT JOIN "multimodal_exception_receipts" receipt
      ON receipt.tenant_id=original.tenant_id AND receipt.operation_id=original.operation_id
    WHERE original.tenant_id=${tenantId} AND original.operation_id=${operationId}`);
  if (rows.length > 1) conflict("原异常操作号重复");
  if (!rows.length) return { status: "absent" } as const;
  const receipt = decodeIndependentExceptionReceipt(tenantId, operationId, rows[0]);
  return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
}

/** 调用方先持有writable围栏并核当前业务结果；索引、独立结果及随后审计必须共同回滚。 */
export async function saveIndependentExceptionReceipt(tx: MultimodalSqlTransaction, tenantId: string,
  value: StoredExceptionsReceipt, enterprise: Enterprise) {
  const { actorId, fingerprint, ...receipt } = value;
  decodeExceptionReceipt(tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId,
    result: enterprise, exceptionResult: receipt });
  await saveMultimodalOperationIndex(tx, tenantId, "exceptions", { operationId: value.operationId,
    actorId, fingerprint, enterpriseId: value.enterpriseId, enterprise });
  const saved = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_exception_receipts"
    (tenant_id,operation_id,enterprise_id,order_id,action,schema_version,result_json)
    VALUES (${tenantId},${value.operationId},${value.enterpriseId},${value.orderId},${value.action},${1},CAST(${JSON.stringify(receipt)} AS JSONB))`);
  if (saved !== 1) conflict("异常独立收据未完整保存");
}
