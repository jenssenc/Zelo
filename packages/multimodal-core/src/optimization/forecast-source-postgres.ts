/** 从原合同/计划不可变版本读取截止事实；不写业务，不以当前状态替代历史。 */
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import { OrderDocumentSchema } from "../orders/contracts";
import { PlanRecordSchema } from "../transport-plans/contracts";
import { ProjectPlanRecordSchema } from "../transport-plans/project-contracts";
import { WaybillRecordSchema } from "../waybills/contracts";
import type { ForecastOriginalRepository, ForecastOriginalSnapshot } from "./forecast-source-ports";
interface Row { id: string; kind: string; revision: bigint | number; body: unknown }
const maximum = 10000;
export class PostgresForecastOriginalRepository implements ForecastOriginalRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string) {}
  async snapshot(enterpriseId: string, asOf: Date): Promise<ForecastOriginalSnapshot> {
    const cutoff = asOf.toISOString();
    // 先按原修订取截止版本，再筛选历史主体；草稿变更供应商不会改写先前受托事实。
    const orders = await this.tx.$queryRaw<Row[]>(sql`WITH history AS (
      SELECT v.id,v.kind,v.revision,v.body,ROW_NUMBER() OVER (PARTITION BY v.id ORDER BY v.revision DESC) AS sequence
      FROM "multimodal_order_versions" v WHERE v.tenant_id=${this.tenantId} AND v.kind='order'
        AND COALESCE(v.body #>> '{value,updatedAt}', jsonb_typeof(v.body #> '{value,updatedAt}'))<=${cutoff})
      SELECT id,kind,revision,body FROM history WHERE sequence=1
        AND COALESCE(body #>> '{value,enterpriseId}', jsonb_typeof(body #> '{value,enterpriseId}'))=${enterpriseId} ORDER BY id LIMIT ${maximum + 1}`);
    const result: ForecastOriginalSnapshot = { tenantId: this.tenantId, enterpriseId, asOf: cutoff,
      complete: orders.length <= maximum, orders: [], plans: [], projectPlans: [], commissions: [], waybills: [] };
    const index = (row: Row, kind: string, value: { id: string; revision: number; tenantId: string; updatedAt: string }) => {
      if (row.kind !== kind || row.id !== value.id || Number(row.revision) !== value.revision || value.tenantId !== this.tenantId
        || Date.parse(value.updatedAt) > asOf.getTime()) throw new Error("预测来源与原历史索引或截止时间不符");
    };
    for (const row of orders.slice(0, maximum)) {
      const record = OrderDocumentSchema.parse(row.body); index(row, record.kind, record.value);
      if (record.kind !== "order" || record.value.enterpriseId !== enterpriseId) throw new Error("预测合同来源不属于本企业");
      result.orders.push(record.value);
    }
    const projectIds = [...new Set(result.orders.flatMap(order => order.projectScope ? [order.projectScope.projectId] : []))];
    const plans = await this.tx.$queryRaw<Row[]>(sql`WITH history AS (
      SELECT v.id,v.kind,v.revision,v.body,ROW_NUMBER() OVER (PARTITION BY v.id ORDER BY v.revision DESC) AS sequence
      FROM "multimodal_plan_versions" v WHERE v.tenant_id=${this.tenantId} AND v.kind IN ('plan','commission')
        AND COALESCE(v.body #>> '{value,updatedAt}', jsonb_typeof(v.body #> '{value,updatedAt}'))<=${cutoff})
      SELECT id,kind,revision,body FROM history h WHERE sequence=1 AND (
        COALESCE(body #>> '{value,enterpriseId}', jsonb_typeof(body #> '{value,enterpriseId}'))=${enterpriseId}
        OR COALESCE(body #>> '{value,supplierEnterpriseId}', jsonb_typeof(body #> '{value,supplierEnterpriseId}'))=${enterpriseId}
        OR (kind='plan' AND jsonb_typeof(h.body #> '{value,projectId}')='string' AND CAST(${JSON.stringify(projectIds)} AS JSONB) ? (h.body #>> '{value,projectId}')))
      ORDER BY id LIMIT ${maximum + 1}`);
    result.complete = result.complete && plans.length <= maximum;
    for (const row of plans.slice(0, maximum)) {
      const project = ProjectPlanRecordSchema.safeParse(row.body);
      if (project.success) {
        index(row, project.data.kind, project.data.value);
        if (project.data.kind !== "plan") throw new Error("预测来源不是原项目计划");
        if (result.orders.some(order => order.projectScope?.projectId === project.data.value.projectId)) result.projectPlans.push(project.data.value);
        continue;
      }
      const record = PlanRecordSchema.parse(row.body); index(row, record.kind, record.value);
      if (record.kind === "plan" && record.value.enterpriseId === enterpriseId) result.plans.push(record.value);
      else if (record.kind === "commission" && (record.value.enterpriseId === enterpriseId || record.value.supplierEnterpriseId === enterpriseId)) result.commissions.push(record.value);
      else throw new Error("预测计划来源不在原企业关系范围");
    }
    const waybills = await this.tx.$queryRaw<Row[]>(sql`WITH history AS (
      SELECT v.id,v.kind,v.revision,v.body,ROW_NUMBER() OVER (PARTITION BY v.id ORDER BY v.revision DESC) AS sequence
      FROM "multimodal_waybill_versions" v WHERE v.tenant_id=${this.tenantId} AND v.kind='waybill'
        AND COALESCE(v.body #>> '{value,updatedAt}', jsonb_typeof(v.body #> '{value,updatedAt}'))<=${cutoff})
      SELECT id,kind,revision,body FROM history WHERE sequence=1
        AND COALESCE(body #>> '{value,operatorEnterpriseId}', jsonb_typeof(body #> '{value,operatorEnterpriseId}'))=${enterpriseId} ORDER BY id LIMIT ${maximum + 1}`);
    result.complete = result.complete && waybills.length <= maximum;
    for (const row of waybills.slice(0, maximum)) {
      const record = WaybillRecordSchema.parse(row.body); index(row, record.kind, record.value);
      if (record.kind !== "waybill" || record.value.operatorEnterpriseId !== enterpriseId) throw new Error("预测执行来源不属于本企业原运单");
      result.waybills.push(record.value);
    }
    return result;
  }
}
