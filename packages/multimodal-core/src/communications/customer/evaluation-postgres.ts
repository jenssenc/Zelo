/** 原 Native 内的不可变评价、独立收据与统一操作号。保存失败交原事务回滚，不创建连接或事务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { EnterpriseSchema, PlatformId, type Enterprise } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalInstantSql as sql } from "../../postgres-sql";
import { decodeMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex,
  type MultimodalOperationIndexRow } from "../../operation-index";
import { CustomerEvaluation, CustomerEvaluationHistoryQuery, CustomerEvaluationReceipt, SubmitCustomerEvaluation } from "./evaluation-contracts";
import type { CustomerEvaluationRepository, StoredCustomerEvaluationReceipt } from "./evaluation-ports";

export const CUSTOMER_EVALUATION_STORAGE = "service_evaluation";
export interface CustomerEvaluationPersistenceSources {
  enterprise(native: MultimodalSqlTransaction, tenantId: string, id: string): Promise<Enterprise | undefined>;
  audit(native: MultimodalSqlTransaction, receipt: StoredCustomerEvaluationReceipt): Promise<void>;
}
interface EvaluationRow {
  tenantId: string; id: string; operationId: string; enterpriseId: string; customerId: string; userId: string;
  sourceKind: string; orderId: string; orderRevision: number | bigint; deliveryId: string; deliveryRevision: number | bigint;
  deliveredAt: Date; recordedAt: Date; schemaVersion: number | bigint; body: unknown;
}
export interface CustomerEvaluationReceiptRow extends MultimodalOperationIndexRow {
  evaluationTenantId: string | null; evaluationOperationId: string | null; evaluationEnterpriseId: string | null;
  evaluationId: string | null; evaluationUserId: string | null; evaluationCustomerId: string | null;
  evaluationAudience: string | null; evaluationAction: string | null; evaluationSchemaVersion: number | bigint | null;
  evaluationRecordedAt: Date | null; evaluationResult: unknown;
}
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const json = (input: unknown): unknown => typeof input === "string" ? JSON.parse(input) : input;
const numberIs = (input: number | bigint | null, expected: number) => input !== null && Number.isSafeInteger(Number(input)) && Number(input) === expected;
const dateIs = (input: Date | null, expected: string) => input instanceof Date && Number.isFinite(input.getTime()) && input.toISOString() === expected;
function canonical(input: StoredCustomerEvaluationReceipt): StoredCustomerEvaluationReceipt {
  const { actorId, fingerprint, ...raw } = input, receipt = CustomerEvaluationReceipt.parse(raw);
  PlatformId.parse(actorId);
  if (!/^[a-f0-9]{64}$/u.test(fingerprint) || actorId !== receipt.userId || receipt.evaluationId !== receipt.operationId)
    return conflict("评价原主体、指纹或同号定位不一致");
  return { ...receipt, actorId, fingerprint };
}
function decodeValue(tenantId: string, row: EvaluationRow): CustomerEvaluation {
  const value = CustomerEvaluation.parse(json(row.body));
  if (row.tenantId !== tenantId || value.tenantId !== tenantId || row.id !== value.id || value.id !== value.operationId
    || row.operationId !== value.operationId || row.enterpriseId !== value.enterpriseId || row.customerId !== value.customerId || row.userId !== value.userId
    || row.sourceKind !== value.source.kind || row.orderId !== value.source.orderId || row.deliveryId !== value.source.deliveryId
    || !numberIs(row.orderRevision, value.source.orderRevision) || !numberIs(row.deliveryRevision, value.source.deliveryRevision)
    || !numberIs(row.schemaVersion, 1) || !dateIs(row.deliveredAt, value.deliveredAt) || !dateIs(row.recordedAt, value.recordedAt))
    return conflict("评价正文与原存储定位不一致");
  return value;
}
export function decodeIndependentCustomerEvaluationReceipt(tenantId: string, operationId: string,
  row: CustomerEvaluationReceiptRow): StoredCustomerEvaluationReceipt | undefined {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.evaluationOperationId === null) {
    if ([row.evaluationTenantId, row.evaluationEnterpriseId, row.evaluationId, row.evaluationUserId, row.evaluationCustomerId,
      row.evaluationAudience, row.evaluationAction, row.evaluationSchemaVersion, row.evaluationRecordedAt, row.evaluationResult].some(value => value !== null)
      || row.storageKind === CUSTOMER_EVALUATION_STORAGE) return conflict("评价原号已登记但独立收据缺失或关联不完整");
    return;
  }
  if (row.storageKind !== CUSTOMER_EVALUATION_STORAGE) return conflict("评价收据与原操作号领域不一致");
  const receipt = CustomerEvaluationReceipt.parse(json(row.evaluationResult));
  if (row.evaluationTenantId !== tenantId || row.evaluationOperationId !== operationId || receipt.tenantId !== tenantId || receipt.operationId !== operationId
    || row.evaluationEnterpriseId !== receipt.enterpriseId || index.enterpriseId !== receipt.enterpriseId || row.evaluationId !== receipt.evaluationId
    || row.evaluationUserId !== receipt.userId || index.actorId !== receipt.userId || row.evaluationCustomerId !== receipt.customerId
    || row.evaluationAudience !== "client" || row.evaluationAction !== receipt.action || !numberIs(row.evaluationSchemaVersion, 1)
    || !dateIs(row.evaluationRecordedAt, receipt.recordedAt)) return conflict("评价独立收据、主体及原号不一致");
  return canonical({ ...receipt, actorId: index.actorId, fingerprint: index.fingerprint });
}
/** 原审计仅取收据中的定位和版本，不带评分说明或客户联系方式。 */
export function customerEvaluationAuditProjection(input: StoredCustomerEvaluationReceipt) {
  const receipt = canonical(input);
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    fingerprint: receipt.fingerprint, targetType: "multimodal-service-evaluation", targetId: receipt.evaluationId,
    revision: 1, state: "recorded" };
}

export function createPostgresCustomerEvaluationRepository(native: MultimodalSqlTransaction, tenantId: string, writable: boolean,
  original: CustomerEvaluationPersistenceSources): CustomerEvaluationRepository {
  if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
    throw new MultimodalError("denied", "评价只能参加原 Native 事务");
  PlatformId.parse(tenantId);
  if (!original || typeof original.enterprise !== "function" || typeof original.audit !== "function")
    return conflict("原评价企业或审计参加者尚未装配");
  const get = async (id: string) => {
    CustomerEvaluation.shape.id.parse(id);
    const rows = await native.$queryRaw<EvaluationRow[]>(sql`SELECT tenant_id AS "tenantId",id,operation_id AS "operationId",
      enterprise_id AS "enterpriseId",customer_id AS "customerId",user_id AS "userId",source_kind AS "sourceKind",
      order_id AS "orderId",order_revision AS "orderRevision",delivery_id AS "deliveryId",delivery_revision AS "deliveryRevision",
      delivered_at AS "deliveredAt",recorded_at AS "recordedAt",schema_version AS "schemaVersion",body_json AS body
      FROM "multimodal_customer_evaluations" WHERE tenant_id=${tenantId} AND id=${id}`);
    if (rows.length > 1) return conflict("原评价定位重复");
    return rows.length ? decodeValue(tenantId, rows[0]) : undefined;
  };
  return {
    get,
    async page(userId, input) {
      PlatformId.parse(userId); const query = CustomerEvaluationHistoryQuery.parse(input);
      const counts = await native.$queryRaw<Array<{ total: number | bigint }>>(sql`SELECT COUNT(*) AS total FROM "multimodal_customer_evaluations"
        WHERE tenant_id=${tenantId} AND user_id=${userId} AND source_kind=${query.kind} AND order_id=${query.orderId} AND delivery_id=${query.deliveryId}`);
      if (counts.length !== 1 || !Number.isSafeInteger(Number(counts[0].total)) || Number(counts[0].total) < 0)
        return conflict("评价历史总数不一致");
      const rows = await native.$queryRaw<EvaluationRow[]>(sql`SELECT tenant_id AS "tenantId",id,operation_id AS "operationId",
        enterprise_id AS "enterpriseId",customer_id AS "customerId",user_id AS "userId",source_kind AS "sourceKind",
        order_id AS "orderId",order_revision AS "orderRevision",delivery_id AS "deliveryId",delivery_revision AS "deliveryRevision",
        delivered_at AS "deliveredAt",recorded_at AS "recordedAt",schema_version AS "schemaVersion",body_json AS body
        FROM "multimodal_customer_evaluations" WHERE tenant_id=${tenantId} AND user_id=${userId} AND source_kind=${query.kind}
          AND order_id=${query.orderId} AND delivery_id=${query.deliveryId} ORDER BY recorded_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}`);
      if (rows.length > query.limit) return conflict("评价历史返回超出原页范围");
      const values = rows.map(row => decodeValue(tenantId, row));
      if (values.some(value => value.userId !== userId || value.source.kind !== query.kind || value.source.orderId !== query.orderId
        || value.source.deliveryId !== query.deliveryId)) return conflict("评价历史与当前本人交付定位不一致");
      return { rows: values, total: Number(counts[0].total) };
    },
    async operation(operationId) {
      CustomerEvaluationReceipt.shape.operationId.parse(operationId);
      const rows = await native.$queryRaw<CustomerEvaluationReceiptRow[]>(sql`SELECT operation.tenant_id AS "operationTenantId",
        operation.operation_id AS "operationId",operation.actor_id AS "actorId",operation.request_sha256 AS fingerprint,
        operation.enterprise_id AS "enterpriseId",operation.enterprise_snapshot AS result,operation.storage_kind AS "storageKind",
        receipt.tenant_id AS "evaluationTenantId",receipt.operation_id AS "evaluationOperationId",receipt.enterprise_id AS "evaluationEnterpriseId",
        receipt.evaluation_id AS "evaluationId",receipt.user_id AS "evaluationUserId",receipt.customer_id AS "evaluationCustomerId",
        receipt.audience AS "evaluationAudience",receipt.action AS "evaluationAction",receipt.schema_version AS "evaluationSchemaVersion",
        receipt.recorded_at AS "evaluationRecordedAt",receipt.result_json AS "evaluationResult" FROM "multimodal_operation_index" operation
        LEFT JOIN "multimodal_customer_evaluation_receipts" receipt ON receipt.tenant_id=operation.tenant_id AND receipt.operation_id=operation.operation_id
        WHERE operation.tenant_id=${tenantId} AND operation.operation_id=${operationId}`);
      if (rows.length > 1) return conflict("原评价操作号重复");
      if (!rows.length) return { status: "absent" };
      const receipt = decodeIndependentCustomerEvaluationReceipt(tenantId, operationId, rows[0]);
      return receipt ? { status: "recorded", receipt } : { status: "other" };
    },
    async save(input) {
      const value = CustomerEvaluation.parse(input);
      if (writable !== true || value.tenantId !== tenantId) throw new MultimodalError("denied", "当前原事务不可保存评价");
      if (value.id !== value.operationId || Object.values(value.scores).every(score => score === null)) return conflict("原评价定位或适用评分无效");
      const count = await native.$executeRaw(sql`INSERT INTO "multimodal_customer_evaluations"
        (tenant_id,id,operation_id,enterprise_id,customer_id,user_id,source_kind,order_id,order_revision,delivery_id,delivery_revision,
          delivered_at,recorded_at,schema_version,body_json) VALUES (${tenantId},${value.id},${value.operationId},${value.enterpriseId},${value.customerId},
          ${value.userId},${value.source.kind},${value.source.orderId},${value.source.orderRevision},${value.source.deliveryId},${value.source.deliveryRevision},
          ${new Date(value.deliveredAt)},${new Date(value.recordedAt)},${1},CAST(${JSON.stringify(value)} AS JSONB))`);
      if (count !== 1) return conflict("评价正文未完整保存");
    },
    async saveReceipt(input) {
      const receipt = canonical(input);
      if (writable !== true || receipt.tenantId !== tenantId) throw new MultimodalError("denied", "当前原事务不可保存评价收据");
      const storage = MultimodalOperationStorage.safeParse(CUSTOMER_EVALUATION_STORAGE);
      if (!storage.success) return conflict("中心尚未登记评价原号与正式数据版本");
      const value = await get(receipt.evaluationId);
      if (!value || value.operationId !== receipt.operationId || value.enterpriseId !== receipt.enterpriseId || value.customerId !== receipt.customerId
        || value.userId !== receipt.userId || value.recordedAt !== receipt.recordedAt || requestFingerprint(value.source) !== requestFingerprint(receipt.source))
        return conflict("原评价收据缺少一致正文");
      const fingerprint = requestFingerprint({ tenantId, userId: receipt.userId, audience: "client", action: receipt.action,
        command: SubmitCustomerEvaluation.parse({ operationId: value.operationId, source: value.source, scores: value.scores, explanation: value.explanation }) });
      if (fingerprint !== receipt.fingerprint) return conflict("原评价收据指纹与保存内容不一致");
      const found = await original.enterprise(native, tenantId, receipt.enterpriseId);
      if (!found) throw new MultimodalError("not_found", "原评价企业不存在或不可读");
      const enterprise = EnterpriseSchema.parse(found);
      if (enterprise.id !== receipt.enterpriseId || enterprise.tenantId !== tenantId) throw new MultimodalError("denied", "原评价企业与当前租户不一致");
      await saveMultimodalOperationIndex(native, tenantId, storage.data, { operationId: receipt.operationId, actorId: receipt.actorId,
        fingerprint: receipt.fingerprint, enterpriseId: receipt.enterpriseId, enterprise });
      const { actorId: _actor, fingerprint: _fingerprint, ...body } = receipt;
      const count = await native.$executeRaw(sql`INSERT INTO "multimodal_customer_evaluation_receipts"
        (tenant_id,operation_id,enterprise_id,evaluation_id,user_id,customer_id,audience,action,schema_version,recorded_at,result_json)
        VALUES (${tenantId},${receipt.operationId},${receipt.enterpriseId},${receipt.evaluationId},${receipt.userId},${receipt.customerId},
          ${"client"},${receipt.action},${1},${new Date(receipt.recordedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
      if (count !== 1) return conflict("原评价独立收据未完整保存");
      await original.audit(native, receipt);
    }
  };
}
