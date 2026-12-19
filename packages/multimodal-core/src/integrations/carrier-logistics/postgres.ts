/** 原版本表的有界读取适配。只发参数化SELECT，持原Core租户锁；无迁移、快照账或根事务。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import type { LogisticsFacts } from "./authority";
import type { LogisticsQuery } from "./contracts";
import { SourceRecord } from "./records";
export const LOGISTICS_SOURCE_LIMIT = 1000;
export async function scanLogisticsIn<Native extends CarrierSourceNative>(context: CarrierContext<Native>, facts: LogisticsFacts<Native>,
  query: Pick<LogisticsQuery, "kind" | "mode" | "id" | "from"> & { cutoffAt: string }, trace?: { bindings: string[]; movements: string[] }) {
  const railway = query.kind === "railway_booking", storedKind = railway ? "booking" : query.kind;
  const project = Boolean(facts.scope.projectId), plan = ["plan", "commission", "position", "movement"].includes(query.kind),
    handover = ["handover", "stay", "task"].includes(query.kind), container = ["binding", "tracking"].includes(query.kind);
  const family: SourceRecord["family"] = plan ? project && query.kind !== "commission" ? "project_plans" : "plans" : handover ? "handovers" : container ? "containers" : "waybills";
  const current = plan ? sql`"multimodal_plan_records"` : handover ? sql`"multimodal_handover_records"` : container ? sql`"multimodal_container_records"` : sql`"multimodal_waybill_records"`,
    versions = plan ? sql`"multimodal_plan_versions"` : handover ? sql`"multimodal_handover_versions"` : container ? sql`"multimodal_container_versions"` : sql`"multimodal_waybill_versions"`;
  let relation = family === "project_plans" ? sql`c.project_id=${facts.scope.projectId}` : handover ? sql`(c.order_id=${facts.order.id} OR c.receiver_order_id=${facts.order.id})` : sql`c.order_id=${facts.order.id}`;
  if (family === "project_plans") relation = sql`${relation} AND ${query.kind === "plan"
    ? sql`(NULLIF(jsonb_path_query_array(v.body, '$.value.bindings[*].orderId'), '[]'::jsonb) @> CAST(CAST(${JSON.stringify(facts.order.id)} AS JSONB) AS JSONB))`
    : sql`COALESCE((v.body #>> '{value,contractId}'), jsonb_typeof((v.body #> '{value,contractId}')))=${facts.order.id}`}`;
  if (railway) {
    // Booking 的运单索引列为空，按选中版本保留的铁路父来源找候选；授权仍由原领域证明。
    relation = sql`COALESCE((v.body #>> '{value,railwayRequest,source,orderId}'), jsonb_typeof((v.body #> '{value,railwayRequest,source,orderId}')))=${facts.order.id}
      AND COALESCE((v.body #>> '{value,railwayRequest,source,enterpriseId}'), jsonb_typeof((v.body #> '{value,railwayRequest,source,enterpriseId}')))=${facts.order.enterpriseId}`;
    if (facts.commission) {
      // 三种委托路径与 railwayExecutionInput 一致，必须在有界扫描前限定真实受托段。
      const commission = sql`CASE COALESCE((v.body #>> '{value,railwayRequest,origin,execution,kind}'), jsonb_typeof((v.body #> '{value,railwayRequest,origin,execution,kind}')))
        WHEN 'commission' THEN COALESCE((v.body #>> '{value,railwayRequest,origin,execution,commissionId}'), jsonb_typeof((v.body #> '{value,railwayRequest,origin,execution,commissionId}')))
        WHEN 'project' THEN CASE WHEN COALESCE((v.body #>> '{value,railwayRequest,origin,execution,reference,basis,kind}'), jsonb_typeof((v.body #> '{value,railwayRequest,origin,execution,reference,basis,kind}')))='commission'
          THEN COALESCE((v.body #>> '{value,railwayRequest,origin,execution,reference,basis,id}'), jsonb_typeof((v.body #> '{value,railwayRequest,origin,execution,reference,basis,id}'))) END
        WHEN 'reverse' THEN COALESCE((v.body #>> '{value,railwayRequest,origin,execution,reference,commission,id}'), jsonb_typeof((v.body #> '{value,railwayRequest,origin,execution,reference,commission,id}'))) END`;
      relation = sql`${relation} AND c.enterprise_id=${facts.scope.enterpriseId} AND ${commission}=${facts.commission.id}`;
    }
  }
  if (query.kind === "tracking") {
    if (!trace || trace.bindings.length + trace.movements.length === 0) return { records: [] as SourceRecord[], complete: true };
    relation = sql`(EXISTS (SELECT 1 FROM jsonb_array_elements(jsonb_path_query_array(v.body, '$.value.bindingReferences[*].id')) reference(value)
      WHERE CAST(${JSON.stringify(trace.bindings)} AS JSONB) @> jsonb_build_array(reference.value))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(jsonb_path_query_array(v.body, '$.value.custodyReferences[*].id')) reference(value)
        WHERE CAST(${JSON.stringify(trace.movements)} AS JSONB) @> jsonb_build_array(reference.value)))`;
  }
  // 当前对象也从不可变版本选截止前最后修订，后续更新不会令前一页对象无声消失。
  const time = sql`COALESCE((v.body #>> '{value,updatedAt}'), jsonb_typeof((v.body #> '{value,updatedAt}')))`;
  const rows = await context.native.$queryRaw<Array<{ id: string; revision: number | bigint; kind: string; body: unknown }>>(sql`
    SELECT v.id,v.revision,v.kind,v.body FROM ${current} c JOIN ${versions} v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind
    WHERE c.tenant_id=${context.tenantId} AND c.kind=${storedKind} AND ${relation} AND ${time}<${query.cutoffAt}
      ${query.from ? sql`AND ${time}>=${query.from}` : empty} ${query.id ? sql`AND c.id=${query.id}` : empty}
      ${query.mode === "current" ? sql`AND NOT EXISTS (SELECT 1 FROM ${versions} newer WHERE newer.tenant_id=v.tenant_id AND newer.id=v.id
        AND newer.kind=v.kind AND newer.revision>v.revision AND COALESCE((newer.body #>> '{value,updatedAt}'), jsonb_typeof((newer.body #> '{value,updatedAt}')))<${query.cutoffAt})` : empty}
    ORDER BY v.id,v.revision LIMIT ${LOGISTICS_SOURCE_LIMIT + 1}`);
  const complete = rows.length <= LOGISTICS_SOURCE_LIMIT;
  const records = rows.slice(0, LOGISTICS_SOURCE_LIMIT).map(row => {
    const value = SourceRecord.parse({ family, record: row.body });
    if (value.record.kind !== storedKind || value.record.kind !== row.kind || value.record.value.id !== row.id || value.record.value.revision !== Number(row.revision)
      || value.record.value.tenantId !== context.tenantId || Date.parse(value.record.value.updatedAt) >= Date.parse(query.cutoffAt)) return fail("state_conflict", "原版本身份或截止索引不符");
    if (railway) {
      const parent = value.record.kind === "booking" ? value.record.value.railwayRequest?.source : undefined;
      if (!parent || parent.orderId !== facts.order.id || parent.enterpriseId !== facts.order.enterpriseId
        || facts.commission && parent.operatorEnterpriseId !== facts.scope.enterpriseId) return fail("state_conflict", "原铁路请车版本与合同索引不符");
    }
    return value;
  });
  return { records, complete };
}
