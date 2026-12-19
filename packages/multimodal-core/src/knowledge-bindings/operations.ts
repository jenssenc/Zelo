/** 统一操作号索引、独立知识绑定收据及审计共用同一Native；只保存原脱敏结果，不开事务或接C06。 */
import { EnterpriseSchema, PlatformId, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { decodeMultimodalOperationIndex, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../operation-index";
import { BindingReceipt } from "./contracts";
import type { BindingOperations, StoredBindingReceipt } from "./ports";
import { multimodalSql as mmSql } from "../postgres-sql";


/** 根原号查询沿knowledgeBinding独立别名加入同一LEFT JOIN，不复用其他领域的结果或动作列。 */
export interface KnowledgeBindingReceiptRow extends MultimodalOperationIndexRow {
  knowledgeBindingTenantId: string | null; knowledgeBindingOperationId: string | null;
  knowledgeBindingEnterpriseId: string | null; knowledgeBindingActorId: string | null; knowledgeBindingFingerprint: string | null;
  knowledgeBindingId: string | null; knowledgeBindingRevision: number | bigint | null;
  knowledgeBindingAction: string | null; knowledgeBindingState: string | null; knowledgeBindingAudience: string | null;
  knowledgeBindingSchemaVersion: number | bigint | null; knowledgeBindingRecordedAt: Date | null; knowledgeBindingResult: unknown;
}
export interface KnowledgeBindingOperationsSources {
  /** 必须在传入的原Native查真实企业；快照只进入统一索引enterprise_snapshot。 */
  enterprise(tx: MultimodalSqlTransaction, tenantId: string, enterpriseId: string): Promise<Enterprise | undefined>;
  audit(tx: MultimodalSqlTransaction, receipt: StoredBindingReceipt): Promise<void>;
}
/** 原审计只消费绑定定位、真实修订与原号，不带知识正文或来源材料。 */
export function knowledgeBindingAuditProjection(input: StoredBindingReceipt) {
  const receipt = canonicalReceipt(input);
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    fingerprint: receipt.fingerprint, targetType: "multimodal-knowledge-binding", targetId: receipt.id,
    revision: receipt.revision, state: receipt.state };
}
const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
function assertFingerprint(value: string): void {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new Error("知识绑定原操作指纹无效");
}
function canonicalReceipt(input: StoredBindingReceipt): StoredBindingReceipt {
  const { actorId, fingerprint, ...body } = input, receipt = BindingReceipt.parse(body);
  PlatformId.parse(actorId); assertFingerprint(fingerprint);
  // 原服务保存必回草稿，启用及撤回各产生对应状态；收据不能替换真实修订或混入另一动作结果。
  const states = { save: "draft", activate: "active", withdraw: "withdrawn" } as const;
  if (!Number.isSafeInteger(receipt.revision) || receipt.state !== states[receipt.action])
    throw new Error("知识绑定原收据修订、动作或状态不一致");
  return { ...receipt, actorId, fingerprint };
}
const equalNumber = (value: number | bigint | null, expected: number) =>
  (typeof value === "number" || typeof value === "bigint") && Number.isSafeInteger(Number(value)) && Number(value) === expected;

export function decodeIndependentKnowledgeBindingReceipt(tenantId: string, operationId: string,
  row: KnowledgeBindingReceiptRow): StoredBindingReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.knowledgeBindingOperationId === null) {
    if ([row.knowledgeBindingTenantId, row.knowledgeBindingEnterpriseId, row.knowledgeBindingActorId, row.knowledgeBindingFingerprint,
      row.knowledgeBindingId, row.knowledgeBindingRevision, row.knowledgeBindingAction, row.knowledgeBindingState, row.knowledgeBindingAudience,
      row.knowledgeBindingSchemaVersion, row.knowledgeBindingRecordedAt, row.knowledgeBindingResult].some(value => value !== null))
      throw new Error("知识绑定独立收据的关联或空值不一致");
    if (index.storageKind === "knowledge_binding") throw new Error("知识绑定原操作索引存在但独立收据缺失");
    return;
  }
  if (index.storageKind !== "legacy" && index.storageKind !== "knowledge_binding") throw new Error("知识绑定独立收据与原操作号定位不符");
  // 有本域关联必须完整解码，错域、局部空值或损坏JSON不能降为other/absent。
  const receipt = BindingReceipt.parse(json(row.knowledgeBindingResult));
  if (row.knowledgeBindingTenantId !== tenantId || row.knowledgeBindingOperationId !== operationId
    || receipt.tenantId !== tenantId || receipt.operationId !== operationId
    || row.enterpriseId !== receipt.enterpriseId || row.knowledgeBindingEnterpriseId !== receipt.enterpriseId
    || row.knowledgeBindingActorId !== row.actorId || row.knowledgeBindingFingerprint !== row.fingerprint
    || row.knowledgeBindingId !== receipt.id || !equalNumber(row.knowledgeBindingRevision, receipt.revision)
    || row.knowledgeBindingAction !== receipt.action || row.knowledgeBindingState !== receipt.state
    || row.knowledgeBindingAudience !== receipt.actorAudience || !equalNumber(row.knowledgeBindingSchemaVersion, 1)
    || !(row.knowledgeBindingRecordedAt instanceof Date) || !Number.isFinite(row.knowledgeBindingRecordedAt.getTime()))
    throw new Error("知识绑定独立收据索引与完整正文不一致");
  if (receipt.enterpriseId === null) {
    if (row.result !== null) throw new Error("公共知识绑定不能伪造企业快照");
  } else {
    const enterprise = EnterpriseSchema.parse(json(row.result));
    if (enterprise.id !== receipt.enterpriseId || enterprise.tenantId !== tenantId) throw new Error("知识绑定原操作企业快照不一致");
  }
  return canonicalReceipt({ ...receipt, actorId: row.actorId, fingerprint: row.fingerprint });
}

export function createKnowledgeBindingOperations(tx: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  original: KnowledgeBindingOperationsSources): BindingOperations {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
    throw new MultimodalError("denied", "知识绑定收据只能参加原Native事务");
  PlatformId.parse(tenantId);
  if (!original || typeof original.enterprise !== "function" || typeof original.audit !== "function")
    throw new MultimodalError("state_conflict", "原知识绑定企业或审计参加者尚未装配");
  return {
    async operation(id) {
      BindingReceipt.shape.operationId.parse(id);
      const rows = await tx.$queryRaw<KnowledgeBindingReceiptRow[]>(mmSql`SELECT operation_row.tenant_id AS "operationTenantId",operation_row.operation_id AS "operationId",
        operation_row.actor_id AS "actorId",operation_row.request_sha256 AS fingerprint,operation_row.enterprise_id AS "enterpriseId",
        operation_row.enterprise_snapshot AS result,operation_row.storage_kind AS "storageKind",
        receipt_row.tenant_id AS "knowledgeBindingTenantId",receipt_row.operation_id AS "knowledgeBindingOperationId",
        receipt_row.enterprise_id AS "knowledgeBindingEnterpriseId",receipt_row.actor_id AS "knowledgeBindingActorId",
        receipt_row.fingerprint AS "knowledgeBindingFingerprint",receipt_row.binding_id AS "knowledgeBindingId",
        receipt_row.binding_revision AS "knowledgeBindingRevision",receipt_row.action AS "knowledgeBindingAction",
        receipt_row.state AS "knowledgeBindingState",receipt_row.audience AS "knowledgeBindingAudience",
        receipt_row.schema_version AS "knowledgeBindingSchemaVersion",receipt_row.recorded_at AS "knowledgeBindingRecordedAt",
        receipt_row.result_json AS "knowledgeBindingResult" FROM "multimodal_operation_index" operation_row
        LEFT JOIN "multimodal_knowledge_binding_receipts" receipt_row
          ON receipt_row.tenant_id=operation_row.tenant_id AND receipt_row.operation_id=operation_row.operation_id
        WHERE operation_row.tenant_id=${tenantId} AND operation_row.operation_id=${id}`);
      if (rows.length > 1) throw new Error("知识绑定原操作索引重复");
      if (!rows.length) return { status: "absent" };
      const receipt = decodeIndependentKnowledgeBindingReceipt(tenantId, id, rows[0]);
      return receipt ? { status: "recorded", receipt } : { status: "other" };
    },
    async saveReceipt(input) {
      if (!writable) throw new MultimodalError("denied", "当前原事务不可保存知识绑定收据");
      const stored = canonicalReceipt(input), { actorId, fingerprint, ...receipt } = stored;
      if (receipt.tenantId !== tenantId) throw new MultimodalError("denied", "知识绑定收据不属于当前租户");
      let enterprise: Enterprise | null = null;
      if (receipt.enterpriseId !== null) {
        const found = await original.enterprise(tx, tenantId, receipt.enterpriseId);
        if (!found) throw new MultimodalError("not_found", "原知识绑定企业不存在或不可见");
        enterprise = EnterpriseSchema.parse(found);
        if (enterprise.id !== receipt.enterpriseId || enterprise.tenantId !== tenantId)
          throw new MultimodalError("denied", "原知识绑定企业不属于当前操作范围");
      }
      // 原唯一号、独立结果、审计按此顺序写；失败直接交外层事务，公共NULL不补旧域结果或企业。
      await saveMultimodalOperationIndex(tx, tenantId, "knowledge_binding", {
        operationId: receipt.operationId, actorId, fingerprint, enterpriseId: receipt.enterpriseId, enterprise
      });
      const saved = await tx.$executeRaw(mmSql`INSERT INTO "multimodal_knowledge_binding_receipts"
        (tenant_id,operation_id,enterprise_id,actor_id,fingerprint,binding_id,binding_revision,action,state,audience,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${receipt.operationId},${receipt.enterpriseId},${actorId},${fingerprint},${receipt.id},${receipt.revision},
          ${receipt.action},${receipt.state},${receipt.actorAudience},${1},${new Date()},CAST(${JSON.stringify(receipt)} AS JSONB))`);
      if (saved !== 1) throw new Error("知识绑定独立收据未完整保存");
      await original.audit(tx, stored);
    }
  };
}
