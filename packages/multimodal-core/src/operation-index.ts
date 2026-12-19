/** 所有领域共用的操作号索引；只定位原收据与办理人，不保存业务状态、重办动作或创建事务。
 * legacy结果仍在原表，新领域结果在独立收据表；索引、结果和审计必须在同一Native提交。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { EnterpriseSchema, Id, PlatformId, type Enterprise } from "./enterprise-contracts";
import { MultimodalError } from "./contracts";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import { multimodalSql as mmSql, multimodalSqlArguments as mmSqlArguments } from "./postgres-sql";


export const MultimodalOperationStorage = z.enum([
  "legacy", "sms_delivery", "knowledge_binding", "statement_dispute", "exceptions", "claim_accounting", "transport_event_draft",
  "carrier_connection_scope", "invoice_request_split", "direct_cost_basis", "refund_followup", "procurement_receivable",
  "additional_charge_basis", "refund_change_approval", "quote_negotiation", "revenue_stage_approval", "plan_eta",
  "portal_application", "customer_link", "customer_verification", "staff_request", "enterprise_organization",
  "service_evaluation", "cost_period_approval", "container_usage", "delivered_unpacking",
  "optimization", "carrier_policy", "carrier_policy_intervention"
]);
export type MultimodalOperationStorage = z.infer<typeof MultimodalOperationStorage>;
const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
const IndexSchema = z.object({ operationTenantId: PlatformId, operationId: Id, actorId: PlatformId,
  fingerprint: Fingerprint, enterpriseId: Id.nullable(), result: EnterpriseSchema.nullable(),
  storageKind: MultimodalOperationStorage }).strict();
export type MultimodalOperationIndex = z.infer<typeof IndexSchema>;
export interface MultimodalOperationIndexInput {
  operationId: string; actorId: string; fingerprint: string;
  enterpriseId: string | null; enterprise: Enterprise | null;
}
export interface MultimodalOperationIndexRow {
  operationTenantId: string; operationId: string; actorId: string; fingerprint: string;
  enterpriseId: string | null; result: unknown; storageKind: string;
}

function assertNative(tx: AutomationTransaction, tenantId: string, operationId: string): void {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "操作号索引只能参加原Native事务");
  PlatformId.parse(tenantId); Id.parse(operationId);
}
function canonicalIndex(value: unknown): MultimodalOperationIndex {
  const index = IndexSchema.parse(value);
  if (index.enterpriseId === null ? index.result !== null
    : !index.result || index.result.id !== index.enterpriseId || index.result.tenantId !== index.operationTenantId)
    throw new MultimodalError("state_conflict", "操作号索引缺少一致的真实企业快照");
  return index;
}

/** 根LEFT JOIN与独立领域查询共用同一元数据解码；只取明确索引列，不接受额外字段成为授权。 */
export function decodeMultimodalOperationIndex(tenantId: string, operationId: string,
  row: MultimodalOperationIndexRow): MultimodalOperationIndex {
  PlatformId.parse(tenantId); Id.parse(operationId);
  const index = canonicalIndex({ operationTenantId: row.operationTenantId, operationId: row.operationId,
    actorId: row.actorId, fingerprint: row.fingerprint, enterpriseId: row.enterpriseId,
    result: typeof row.result === "string" ? JSON.parse(row.result) : row.result, storageKind: row.storageKind });
  if (index.operationTenantId !== tenantId || index.operationId !== operationId)
    throw new MultimodalError("denied", "操作号索引与原租户及查询号不一致");
  return index;
}

/** 读取全域唯一号；缺索引只表示没有该键，不能推断外部动作未执行。 */
export async function findMultimodalOperationIndex(tx: AutomationTransaction, tenantId: string,
  operationId: string): Promise<MultimodalOperationIndex | undefined> {
  assertNative(tx, tenantId, operationId);
  const rows = await tx.$queryRaw<MultimodalOperationIndexRow[]>(...mmSqlArguments(mmSql`
    SELECT tenant_id AS "operationTenantId",operation_id AS "operationId",actor_id AS "actorId",
      request_sha256 AS fingerprint,enterprise_id AS "enterpriseId",enterprise_snapshot AS result,storage_kind AS "storageKind"
    FROM "multimodal_operation_index" WHERE tenant_id=${tenantId} AND operation_id=${operationId}`));
  if (rows.length > 1) throw new MultimodalError("state_conflict", "全域操作号索引重复");
  if (!rows.length) return;
  return decodeMultimodalOperationIndex(tenantId, operationId, rows[0]);
}

/** 原保存围栏与当前权限由调用方持有；唯一键冲突不覆盖、不吞错、不换号。 */
export async function saveMultimodalOperationIndex(tx: AutomationTransaction, tenantId: string,
  storageKind: MultimodalOperationStorage, input: MultimodalOperationIndexInput): Promise<void> {
  assertNative(tx, tenantId, input.operationId);
  const index = canonicalIndex({ operationTenantId: tenantId, storageKind, operationId: input.operationId,
    actorId: input.actorId, fingerprint: input.fingerprint, enterpriseId: input.enterpriseId, result: input.enterprise });
  try {
    const changed = await tx.$executeRaw(...mmSqlArguments(mmSql`INSERT INTO "multimodal_operation_index"
      (tenant_id,operation_id,storage_kind,actor_id,request_sha256,enterprise_id,enterprise_snapshot)
      VALUES (${tenantId},${index.operationId},${index.storageKind},${index.actorId},${index.fingerprint},
        ${index.enterpriseId},CAST(${index.result ? JSON.stringify(index.result) : null} AS JSONB))`));
    if (changed !== 1) throw new MultimodalError("state_conflict", "操作号索引未完整保存");
  } catch (error) {
    const value = error as { code?: unknown; meta?: { code?: unknown } } | null;
    if (value?.code === "P2002" || (value?.code === "P2010" && String(value.meta?.code) === "23505"))
      throw new MultimodalError("operation_conflict", "原操作号已用于其他办理，请核对原结果");
    throw error;
  }
}

/** legacy查询读不到旧行时仍须认出新领域占号；缺旧行的legacy索引是损坏，不降为absent。 */
export async function hasIndependentMultimodalOperation(tx: AutomationTransaction, tenantId: string,
  operationId: string): Promise<boolean> {
  const index = await findMultimodalOperationIndex(tx, tenantId, operationId);
  if (index?.storageKind === "legacy")
    throw new MultimodalError("state_conflict", "原操作索引存在但历史收据缺失");
  return Boolean(index);
}

/** 旧表读取保留其原解码器；全域索引只核真实原身份、范围、指纹及不可变企业快照。 */
export async function assertLegacyMultimodalOperation(tx: AutomationTransaction, tenantId: string,
  operationId: string, original: { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown }): Promise<void> {
  const index = await findMultimodalOperationIndex(tx, tenantId, operationId);
  const result = typeof original.result === "string" ? JSON.parse(original.result) : original.result;
  if (!index || index.storageKind !== "legacy" || index.actorId !== original.actorId || index.fingerprint !== original.fingerprint
    || index.enterpriseId !== original.enterpriseId || requestFingerprint(index.result) !== requestFingerprint(result))
    throw new MultimodalError("state_conflict", "历史收据与全域操作号索引不一致");
}
