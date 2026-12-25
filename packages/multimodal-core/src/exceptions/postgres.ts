/** 当前业务、不可变历史及独立异常收据共用原Native；全域操作号冲突不重放，保存和审计共同提交。 */
import { empty } from "@prisma/client/runtime/library";
import { isMultimodalUniqueViolation as duplicate } from "../postgres-errors";
import { multimodalSql as sql } from "../postgres-sql";
import { createHash } from "node:crypto";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { decodeExceptionReceipt, readExceptionOperation, saveIndependentExceptionReceipt } from "./operations";
export { decodeExceptionReceipt, decodeIndependentExceptionReceipt, type ExceptionOperationRow } from "./operations";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { ExceptionRecordSchema, ExceptionsReceiptSchema, type ExceptionRecord, type ExceptionRecordKind, type ExceptionRecordOf, type OperatorExceptionsQuery } from "./contracts";
import type { ExceptionsRepository, IncidentPageQuery, StoredExceptionsReceipt } from "./ports";
import { OrderDocumentSchema } from "../orders/contracts";
import { effectiveOrderAllocations, remainingDeliveryObligations } from "../orders/contract-obligations";
import { PlanRecordSchema, PlansReceiptSchema } from "../transport-plans/contracts";
import { assertChangeCommissionCancellationReceipt, assertChangeCommissionCancellationReference, assertChangeCommissionCancellationVersions } from "./change-commission-results";

type Indexed = { id: string; kind: ExceptionRecordKind; enterpriseId: string; operatorEnterpriseId: string; orderId: string; customerUserId: string;
  waybillId: string | null; incidentId: string | null; revision: number | bigint; body: unknown };
const columns = sql`e.id,e.kind,e.enterprise_id AS "enterpriseId",e.operator_enterprise_id AS "operatorEnterpriseId",e.order_id AS "orderId",e.customer_user_id AS "customerUserId",
  e.waybill_id AS "waybillId",e.incident_id AS "incidentId",v.revision,v.body`;
function identity(record: ExceptionRecord) {
  return { enterpriseId: record.value.enterpriseId, operatorEnterpriseId: record.value.operatorEnterpriseId, orderId: record.value.orderId, customerUserId: record.value.customerUserId,
    waybillId: "waybillId" in record.value ? record.value.waybillId
      : record.kind === "change_request" && record.value.operatorEnterpriseId !== record.value.enterpriseId ? record.value.proposal.waybillId : null,
    incidentId: "incidentId" in record.value ? record.value.incidentId : null };
}
export class PostgresExceptionsRepository implements ExceptionsRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredExceptionsReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能写入签收异常"); }
  private decode(row: Indexed): ExceptionRecord {
    const record = ExceptionRecordSchema.parse(row.body), fields = identity(record);
    if (record.kind !== row.kind || record.value.id !== row.id || record.value.tenantId !== this.tenantId || record.value.revision !== Number(row.revision)
      || Object.entries(fields).some(([key, value]) => row[key as keyof Indexed] !== value)) throw new Error("原签收异常历史版本与业务索引不符"); return record;
  }
  async get<K extends ExceptionRecordKind>(kind: K, id: string): Promise<ExceptionRecordOf<K> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_exception_records" e JOIN "multimodal_exception_versions" v
      ON v.tenant_id=e.tenant_id AND v.id=e.id AND v.revision=e.revision WHERE e.tenant_id=${this.tenantId} AND e.id=${id} AND e.kind=${kind}`);
    return rows[0] ? this.decode(rows[0]).value as ExceptionRecordOf<K> : undefined;
  }
  async version<K extends ExceptionRecordKind>(kind: K, id: string, revision: number): Promise<ExceptionRecordOf<K> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_exception_records" e JOIN "multimodal_exception_versions" v
      ON v.tenant_id=e.tenant_id AND v.id=e.id AND v.kind=e.kind WHERE e.tenant_id=${this.tenantId} AND e.id=${id} AND e.kind=${kind} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]).value as ExceptionRecordOf<K> : undefined;
  }
  async records<K extends ExceptionRecordKind>(orderId: string, kind: K): Promise<ExceptionRecordOf<K>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_exception_records" e JOIN "multimodal_exception_versions" v
      ON v.tenant_id=e.tenant_id AND v.id=e.id AND v.revision=e.revision WHERE e.tenant_id=${this.tenantId} AND e.order_id=${orderId} AND e.kind=${kind} ORDER BY e.id`);
    return rows.map(row => this.decode(row).value as ExceptionRecordOf<K>);
  }
  async page(query: OperatorExceptionsQuery, operatorEnterpriseId?: string, drafts?: { userId: string; enterpriseId: string | null }) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},e.updated_at AS "updatedAt"
      FROM "multimodal_exception_records" e JOIN "multimodal_exception_versions" v ON v.tenant_id=e.tenant_id AND v.id=e.id AND v.revision=e.revision
      WHERE e.tenant_id=${this.tenantId} AND e.order_id=${query.orderId}
      ${query.kind ? sql`AND e.kind=${query.kind}` : empty} ${query.state ? sql`AND e.state=${query.state}` : empty}
      ${query.waybillId ? sql`AND e.waybill_id=${query.waybillId}` : empty}
      AND (e.kind<>'emergency_plan' OR e.operator_enterprise_id=${drafts?.enterpriseId ?? null})
      AND (e.kind<>'incident_draft' OR (COALESCE((v.body #>> '{value,createdBy}'), jsonb_typeof((v.body #> '{value,createdBy}')))=${drafts?.userId ?? null}
        AND (v.body #> '{value,requesterEnterpriseId}')=CAST(CAST(${JSON.stringify(drafts?.enterpriseId ?? null)} AS JSONB) AS JSON)))
      AND (e.kind<>'change_request' OR jsonb_typeof((v.body #> '{value,submittedAt}'))='string'
        OR (COALESCE((v.body #>> '{value,createdBy}'), jsonb_typeof((v.body #> '{value,createdBy}')))=${drafts?.userId ?? null}
          AND (v.body #> '{value,requesterEnterpriseId}')=CAST(CAST(${JSON.stringify(drafts?.enterpriseId ?? null)} AS JSONB) AS JSON)))
      ${drafts?.enterpriseId === null ? sql`AND (e.kind<>'claim' OR COALESCE((v.body #>> '{value,direction}'), jsonb_typeof((v.body #> '{value,direction}')))='customer_compensation')` : empty}
      ${drafts?.enterpriseId === null ? sql`AND (e.kind<>'change_request' OR e.operator_enterprise_id=e.enterprise_id)` : empty}
      ${operatorEnterpriseId ? sql`AND e.operator_enterprise_id=${operatorEnterpriseId} AND e.kind IN ('delivery','incident','incident_draft','emergency','emergency_plan','change_request') AND e.waybill_id IS NOT NULL` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("原异常分页缺少总数观察"); return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  /** 运营仅查已登记的原异常。本人草稿、应急预案、理赔凭证沿各自的业务权限读取。 */
  async operationsIncidents(enterpriseId: string, query: IncidentPageQuery) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`
      WITH visible AS (
        SELECT ${columns}, e."updated_at" AS "updatedAt"
        FROM "multimodal_exception_records" e JOIN "multimodal_exception_versions" v
          ON v."tenant_id" = e."tenant_id" AND v."id" = e."id" AND v."revision" = e."revision"
        WHERE e."tenant_id" = ${this.tenantId} AND e."kind" = 'incident'
          AND (e."enterprise_id" = ${enterpriseId} OR e."operator_enterprise_id" = ${enterpriseId})
          ${query.recordId ? sql`AND e."id" = ${query.recordId}` : empty}
          ${query.orderId ? sql`AND e."order_id" = ${query.orderId}` : empty}
          ${query.waybillId ? sql`AND e."waybill_id" = ${query.waybillId}` : empty}
          ${query.state ? sql`AND e."state" = ${query.state}` : empty}
          ${query.category ? sql`AND v."body" #>> '{value,category}' = ${query.category}` : empty}
          ${query.from ? sql`AND e."updated_at" >= ${new Date(query.from)}` : empty}
          ${query.until ? sql`AND e."updated_at" < ${new Date(query.until)}` : empty}
      )
      SELECT page.*, totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
        (SELECT * FROM visible ORDER BY "updatedAt" DESC, "id" DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page."updatedAt" DESC, page."id" DESC`);
    if (!rows.length) throw new Error("运营异常分页缺少原总数");
    const incidents = rows.filter(row => row.id).map(row => {
      const record = this.decode(row);
      if (record.kind !== "incident") throw new Error("原异常分页类型不符");
      return record.value;
    });
    return { rows: incidents, total: Number(rows[0].total) };
  }
  async policies(orderId: string, projectId: string | null) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_exception_records" e JOIN "multimodal_exception_versions" v
      ON v.tenant_id=e.tenant_id AND v.id=e.id AND v.revision=e.revision WHERE e.tenant_id=${this.tenantId} AND e.kind='policy'
      AND (e.order_id=${orderId} OR (${projectId} IS NOT NULL AND COALESCE((v.body #>> '{value,projectId}'), jsonb_typeof((v.body #> '{value,projectId}')))=${projectId}
        AND COALESCE((v.body #>> '{value,scope}'), jsonb_typeof((v.body #> '{value,scope}')))='project')) ORDER BY e.id`);
    return rows.map(row => { const record = this.decode(row); if (record.kind !== "policy") throw new Error("保单来源类型不符"); return record.value; });
  }
  async save(record: ExceptionRecord, expectedRevision: number) {
    ExceptionRecordSchema.parse(record); const { kind, value } = record, fields = identity(record); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("签收异常版本必须连续");
    const policyKey = record.kind === "policy" && record.value.state !== "withdrawn" ? createHash("sha256").update(JSON.stringify([
      record.value.scope, record.value.scope === "project" ? record.value.projectId : record.value.orderId,
      record.value.insurer.legalName.normalize("NFKC").toLowerCase(), record.value.policyNumber.normalize("NFKC").toLowerCase()])).digest("hex") : null;
    const claimKey = record.kind === "claim" && !["rejected", "withdrawn"].includes(record.value.state) ? createHash("sha256").update(JSON.stringify([
      record.value.orderId, record.value.incidentId, record.value.direction, record.value.counterparty.directoryPartyId])).digest("hex") : null;
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_exception_records"
        (tenant_id,id,kind,enterprise_id,operator_enterprise_id,order_id,customer_user_id,waybill_id,incident_id,policy_key,claim_key,state,revision,updated_at)
        VALUES (${this.tenantId},${value.id},${kind},${fields.enterpriseId},${fields.operatorEnterpriseId},${fields.orderId},${fields.customerUserId},
          ${fields.waybillId},${fields.incidentId},${policyKey},${claimKey},${value.state},${value.revision},${new Date(value.updatedAt)})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_exception_records" SET state=${value.state},policy_key=${policyKey},claim_key=${claimKey},revision=${value.revision},updated_at=${new Date(value.updatedAt)}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind} AND enterprise_id=${fields.enterpriseId} AND operator_enterprise_id=${fields.operatorEnterpriseId}
            AND order_id=${fields.orderId} AND customer_user_id=${fields.customerUserId} AND waybill_id IS NOT DISTINCT FROM ${fields.waybillId} AND incident_id IS NOT DISTINCT FROM ${fields.incidentId} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "原签收异常版本或主体关系已经变化");
      }
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_exception_versions" (tenant_id,id,kind,revision,body) VALUES (${this.tenantId},${value.id},${kind},${value.revision},CAST(${JSON.stringify(record)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "原签收异常版本或同范围保单已存在"); throw error; }
  }
  operation(operationId: string) { return readExceptionOperation(this.tx, this.tenantId, operationId); }
  async saveReceipt(value: StoredExceptionsReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(receipt.enterpriseId);
    decodeExceptionReceipt(this.tenantId, receipt.operationId, { actorId, fingerprint, enterpriseId: receipt.enterpriseId, result: enterprise, exceptionResult: receipt });
    if (receipt.action === "apply_change_commissions") {
      if (!receipt.commissionCancellations?.length || receipt.actorEnterpriseId !== receipt.enterpriseId || receipt.records.length !== 1
        || receipt.records[0].kind !== "change_request" || receipt.commissionCancellations.some(reference => reference.requestId !== receipt.records[0].id
          || reference.requestRevision + 1 !== receipt.records[0].revision || reference.operationId === receipt.operationId || reference.appliedBy !== actorId)
        || new Set(receipt.commissionCancellations.map(reference => reference.commissionId)).size !== receipt.commissionCancellations.length
        || new Set(receipt.commissionCancellations.map(reference => reference.operationId)).size !== receipt.commissionCancellations.length)
        throw new Error("原委托取消父收据缺少准确申请、办理人及原操作结果");
    } else if (receipt.commissionCancellations) throw new Error("其他动作不能夹带委托取消结果");
    if (receipt.contractAdjustment) {
      const result = receipt.contractAdjustment;
      if (result.orderId !== receipt.orderId || receipt.records.length !== 1 || receipt.records[0].kind !== "change_request"
        || receipt.records[0].id !== result.requestId || receipt.records[0].revision !== result.requestRevision + 1) throw new Error("合同调整原收据缺少准确申请结果");
      const rows = await this.tx.$queryRaw<Array<{ body: unknown }>>(sql`SELECT v.body FROM "multimodal_order_records" c JOIN "multimodal_order_versions" v
        ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind AND v.revision=c.revision
        WHERE c.tenant_id=${this.tenantId} AND c.kind='order' AND c.id=${result.orderId} AND c.revision=${result.orderRevision}`);
      const document = rows[0] ? OrderDocumentSchema.parse(rows[0].body) : undefined;
      if (!document || document.kind !== "order" || document.value.enterpriseId !== receipt.enterpriseId || document.value.customerUserId !== receipt.requesterUserId)
        throw new Error("合同调整缺少同一原事务的订单结果");
      const adjustment = result.returnedDelivery ? document.value.returnedDeliveryTerminations?.find(item => item.id === result.adjustmentId)
        : document.value.contractAdjustments?.find(item => item.id === result.adjustmentId);
      if (result.returnedDelivery) {
        remainingDeliveryObligations(document.value);
        if (result.releasedShare || !adjustment || !("returnedDelivery" in adjustment)
          || JSON.stringify(adjustment.returnedDelivery) !== JSON.stringify(result.returnedDelivery))
          throw new Error("合同终止原结果缺少同次实退依据，不能作为重订或普通合同减量保存");
      } else effectiveOrderAllocations(document.value);
      if (!adjustment || adjustment.operationId !== receipt.operationId || adjustment.appliedBy !== actorId || adjustment.requestId !== result.requestId
        || adjustment.requestRevision !== result.requestRevision || adjustment.agreementHash !== result.agreementHash || adjustment.resultOrderRevision !== result.orderRevision)
        throw new Error("合同调整原结果的来源、操作及版本不符");
    }
    for (const reference of receipt.records) {
      const saved = await this.get(reference.kind, reference.id);
      if (receipt.action === "apply_change_contract" && (reference.kind !== "change_request" || !saved || !("agreement" in saved)
        || saved.agreement?.executionStatus !== "contract_applied" || saved.agreement.contractExecution?.operationId !== receipt.operationId
        || saved.agreement.contractExecution?.adjustmentId !== receipt.contractAdjustment?.adjustmentId
        || JSON.stringify(saved.agreement.contractExecution?.returnedDelivery) !== JSON.stringify(receipt.contractAdjustment?.returnedDelivery)))
        throw new Error("原申请缺少同次合同实施结果");
      if (!saved || saved.revision !== reference.revision || saved.state !== reference.state || saved.orderId !== receipt.orderId
        || saved.enterpriseId !== receipt.enterpriseId || saved.customerUserId !== receipt.requesterUserId) throw new Error("原异常收据没有相符的本次业务结果");
      if (receipt.action === "apply_change_commissions") {
        if (reference.kind !== "change_request" || !("agreement" in saved)) throw new Error("原委托取消没有本次申请结果");
        for (const cancellation of receipt.commissionCancellations!) {
          if (!saved.agreement?.commissionExecutions?.some(value => JSON.stringify(value) === JSON.stringify(cancellation))
            || cancellation.appliedBy !== saved.updatedBy || Date.parse(cancellation.appliedAt) > Date.parse(saved.updatedAt))
            throw new Error("原申请缺少本次准确委托取消回链");
          const approved = assertChangeCommissionCancellationReference(saved, cancellation),
            scope = { tenantId: this.tenantId, enterpriseId: receipt.enterpriseId, orderId: receipt.orderId, projectId: saved.projectId },
            operations = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; body: unknown }>>(sql`SELECT actor_id AS "actorId",fingerprint,plans_result AS body
              FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${cancellation.operationId}`),
            versions = await this.tx.$queryRaw<Array<{ body: unknown }>>(sql`SELECT v.body FROM "multimodal_plan_records" c JOIN "multimodal_plan_versions" v
              ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind WHERE c.tenant_id=${this.tenantId} AND c.id=${cancellation.commissionId}
              AND c.kind='commission' AND c.enterprise_id=${receipt.enterpriseId} AND c.order_id=${receipt.orderId}
              AND v.revision IN (${cancellation.sourceRevision},${cancellation.resultRevision})`),
            records = versions.map(row => PlanRecordSchema.parse(row.body)), source = records.find(record => record.value.revision === cancellation.sourceRevision),
            result = records.find(record => record.value.revision === cancellation.resultRevision);
          if (!operations[0] || source?.kind !== "commission" || result?.kind !== "commission") throw new Error("同一原事务缺少委托取消收据或准确历史");
          assertChangeCommissionCancellationReceipt(scope, cancellation, { ...PlansReceiptSchema.parse(operations[0].body), actorId: operations[0].actorId, fingerprint: operations[0].fingerprint });
          assertChangeCommissionCancellationVersions(scope, cancellation, source.value, result.value, approved);
        }
      }
      if (["claim", "emergency"].includes(reference.kind) && (!receipt.incidentId || !("incidentId" in saved) || saved.incidentId !== receipt.incidentId)) throw new Error("原办理收据异常索引不符");
    }
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
    await saveIndependentExceptionReceipt(this.tx, this.tenantId, value, EnterpriseSchema.parse(enterprise));
    await this.original.audit(value);
  }
}
