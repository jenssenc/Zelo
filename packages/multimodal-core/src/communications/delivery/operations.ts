/** 统一操作号索引、独立短信收据和审计共用同一Native；仅保存脱敏投影，不开事务或发送短信。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { EnterpriseSchema, PlatformId, type Enterprise } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { decodeMultimodalOperationIndex, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../../operation-index";
import { SmsReceipt } from "./contracts";
import type { SmsOperations, StoredSmsReceipt } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


/** 根原操作查询可按这些独立别名加入同一LEFT JOIN，不能复用其他领域的action/result别名。 */
export interface SmsReceiptRow extends MultimodalOperationIndexRow {
  smsTenantId: string | null; smsOperationId: string | null; smsEnterpriseId: string | null;
  smsActorId: string | null; smsFingerprint: string | null; smsTargetId: string | null;
  smsEventId: string | null; smsAction: string | null; smsAudience: string | null;
  smsDeliveryCount: number | bigint | null; smsDeliveriesHash: string | null;
  smsSchemaVersion: number | bigint | null; smsRecordedAt: Date | null; smsResult: unknown;
}
export interface SmsOperationsSources {
  /** 调用方沿传入的原Native查真实企业；返回快照只进入统一索引enterprise_snapshot。 */
  enterprise(tx: MultimodalSqlTransaction, tenantId: string, enterpriseId: string): Promise<Enterprise | undefined>;
  audit(tx: MultimodalSqlTransaction, receipt: StoredSmsReceipt): Promise<void>;
}
const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
function assertFingerprint(value: string): void {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new Error("短信原操作指纹无效");
}
function canonicalReceipt(input: StoredSmsReceipt): StoredSmsReceipt {
  const { actorId, fingerprint, ...body } = input, receipt = SmsReceipt.parse(body);
  PlatformId.parse(actorId); assertFingerprint(fingerprint);
  const { action, id, eventId, deliveries } = receipt.communications;
  // 原prepare返回整个有限批次，dispatch/query只引用一条原投递；重复行不能冒充完整批次。
  if (!deliveries.length || new Set(deliveries.map(row => row.id)).size !== deliveries.length
    || deliveries.some(row => !Number.isSafeInteger(row.revision) || row.revision > Number.MAX_SAFE_INTEGER - 1)
    || (action === "prepare" ? id !== eventId : deliveries.length !== 1 || id !== deliveries[0].id))
    throw new Error("短信原收据的动作、对象或完整投递行不一致");
  return { ...receipt, actorId, fingerprint };
}
const equalNumber = (value: number | bigint | null, expected: number) =>
  (typeof value === "number" || typeof value === "bigint") && Number.isSafeInteger(Number(value)) && Number(value) === expected;

export function decodeIndependentSmsReceipt(tenantId: string, operationId: string, row: SmsReceiptRow): StoredSmsReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.smsOperationId === null) {
    if ([row.smsTenantId, row.smsEnterpriseId, row.smsActorId, row.smsFingerprint, row.smsTargetId, row.smsEventId,
      row.smsAction, row.smsAudience, row.smsDeliveryCount, row.smsDeliveriesHash, row.smsSchemaVersion, row.smsRecordedAt, row.smsResult]
      .some(value => value !== null)) throw new Error("短信独立收据的关联或空值不一致");
    if (index.storageKind === "sms_delivery") throw new Error("短信原操作索引存在但独立收据缺失");
    return;
  }
  if (index.storageKind !== "legacy" && index.storageKind !== "sms_delivery") throw new Error("短信独立收据与原操作号定位不符");
  // 有本域关联时必须完整解码；错域或损坏JSON不能降为other/absent。
  const receipt = SmsReceipt.parse(json(row.smsResult));
  if (row.smsTenantId !== tenantId || row.smsOperationId !== operationId || receipt.tenantId !== tenantId || receipt.operationId !== operationId
    || row.enterpriseId !== receipt.enterpriseId || row.smsEnterpriseId !== receipt.enterpriseId
    || row.smsActorId !== row.actorId || row.smsFingerprint !== row.fingerprint
    || row.smsTargetId !== receipt.communications.id || row.smsEventId !== receipt.communications.eventId
    || row.smsAction !== receipt.communications.action || row.smsAudience !== receipt.communications.actorAudience
    || !equalNumber(row.smsSchemaVersion, 1) || !equalNumber(row.smsDeliveryCount, receipt.communications.deliveries.length)
    || row.smsDeliveriesHash !== requestFingerprint(receipt.communications.deliveries)
    || !(row.smsRecordedAt instanceof Date) || !Number.isFinite(row.smsRecordedAt.getTime()))
    throw new Error("短信独立收据索引与完整正文不一致");
  if (receipt.enterpriseId === null) {
    if (row.result !== null) throw new Error("公共短信不能伪造企业快照");
  } else {
    const enterprise = EnterpriseSchema.parse(json(row.result));
    if (enterprise.id !== receipt.enterpriseId || enterprise.tenantId !== tenantId) throw new Error("短信原操作企业快照不一致");
  }
  return canonicalReceipt({ ...receipt, actorId: row.actorId, fingerprint: row.fingerprint });
}

export function createSmsOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  original: SmsOperationsSources): SmsOperations {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "短信收据只能参加原Native事务");
  PlatformId.parse(tenantId);
  if (!original || typeof original.enterprise !== "function" || typeof original.audit !== "function")
    throw new MultimodalError("state_conflict", "原短信企业或审计参加者尚未装配");
  return {
    async operation(id) {
      SmsReceipt.shape.operationId.parse(id);
      const rows = await tx.$queryRaw<SmsReceiptRow[]>(mmSql`SELECT operation_row.tenant_id AS "operationTenantId",operation_row.operation_id AS "operationId",
        operation_row.actor_id AS "actorId",operation_row.request_sha256 AS fingerprint,operation_row.enterprise_id AS "enterpriseId",
        operation_row.enterprise_snapshot AS result,operation_row.storage_kind AS "storageKind",
        receipt_row.tenant_id AS "smsTenantId",receipt_row.operation_id AS "smsOperationId",receipt_row.enterprise_id AS "smsEnterpriseId",
        receipt_row.actor_id AS "smsActorId",receipt_row.fingerprint AS "smsFingerprint",receipt_row.target_id AS "smsTargetId",
        receipt_row.event_id AS "smsEventId",receipt_row.action AS "smsAction",receipt_row.audience AS "smsAudience",
        receipt_row.delivery_count AS "smsDeliveryCount",receipt_row.deliveries_sha256 AS "smsDeliveriesHash",
        receipt_row.schema_version AS "smsSchemaVersion",receipt_row.recorded_at AS "smsRecordedAt",receipt_row.result_json AS "smsResult"
        FROM "multimodal_operation_index" operation_row LEFT JOIN "multimodal_sms_delivery_receipts" receipt_row
          ON receipt_row.tenant_id=operation_row.tenant_id AND receipt_row.operation_id=operation_row.operation_id
        WHERE operation_row.tenant_id=${tenantId} AND operation_row.operation_id=${id}`);
      if (rows.length > 1) throw new Error("短信原操作索引重复");
      if (!rows.length) return { status: "absent" };
      const receipt = decodeIndependentSmsReceipt(tenantId, id, rows[0]);
      return receipt ? { status: "recorded", receipt } : { status: "other" };
    },
    async saveReceipt(input) {
      if (!writable || input.tenantId !== tenantId) throw new MultimodalError("denied", "当前原事务不可保存短信收据");
      const stored = canonicalReceipt(input), { actorId, fingerprint, ...receipt } = stored;
      let enterprise: Enterprise | null = null;
      if (receipt.enterpriseId !== null) {
        const found = await original.enterprise(tx, tenantId, receipt.enterpriseId);
        if (!found) throw new MultimodalError("not_found", "原短信企业不存在或不可见");
        enterprise = EnterpriseSchema.parse(found);
        if (enterprise.id !== receipt.enterpriseId || enterprise.tenantId !== tenantId)
          throw new MultimodalError("denied", "原短信企业不属于当前操作范围");
      }
      // 先占用原唯一号，再写独立投影及原审计；不捕获失败，全部由外层原事务回滚。
      await saveMultimodalOperationIndex(tx, tenantId, "sms_delivery", {
        operationId: receipt.operationId, actorId, fingerprint, enterpriseId: receipt.enterpriseId, enterprise
      });
      const saved = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_sms_delivery_receipts"
        (tenant_id,operation_id,enterprise_id,actor_id,fingerprint,target_id,event_id,action,audience,delivery_count,deliveries_sha256,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${receipt.operationId},${receipt.enterpriseId},${actorId},${fingerprint},${receipt.communications.id},${receipt.communications.eventId},
          ${receipt.communications.action},${receipt.communications.actorAudience},${receipt.communications.deliveries.length},
          ${requestFingerprint(receipt.communications.deliveries)},${1},${new Date()},CAST(${JSON.stringify(receipt)} AS JSONB))`);
      if (saved !== 1) throw new Error("短信独立收据未完整保存");
      await original.audit(tx, stored);
    }
  };
}
