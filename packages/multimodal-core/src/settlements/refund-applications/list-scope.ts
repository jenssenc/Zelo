/** 营运申请列表同时核当前退款与原草稿，任一历史关联不可见时在COUNT/LIMIT之前排除。 */
import { type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { MultimodalError } from "../../contracts";
import { SettlementReadScope } from "../list-scope/contracts";

export function refundApplicationListPredicate(tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "退款申请查询范围与原仓储不符");
  const businesses = scope.scope.kind === "businesses" ? JSON.stringify(scope.scope.businesses) : undefined;
  const business = (body: Sql) => sql`jsonb_typeof(CAST(${body} AS JSONB))='object' AND ${businesses === undefined ? sql`1=1` : sql`((CAST(${businesses} AS JSONB) @> CAST(${body} AS JSONB)))`}`;
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const refund = (body: Sql, movementId: Sql) => sql`EXISTS (SELECT 1 FROM "multimodal_money_movements" application_movement
    WHERE ${sameEnterprise(sql`application_movement`)} AND application_movement.id=${movementId}
      AND ((${business(sql`(application_movement.body #> '{business}')`)}) OR
        (jsonb_typeof((application_movement.body #> '{business}'))='null' AND ${scope.allowUnboundMoney ? sql`1=1` : sql`1=0`}))
      AND (SELECT COUNT(*)::int FROM jsonb_array_elements(CAST(${body} AS JSONB) -> 'allocations') application_selection(value)
        INNER JOIN "multimodal_settlement_allocations" application_allocation ON ${sameEnterprise(sql`application_allocation`)}
          AND application_allocation.id=(application_selection.value ->> 'allocationId') AND application_allocation.kind='allocate' AND application_allocation.movement_id=${movementId}
        INNER JOIN "multimodal_charges" application_charge ON ${sameEnterprise(sql`application_charge`)} AND application_charge.id=application_allocation.charge_id
        WHERE ${business(sql`(application_charge.body #> '{business}')`)})=(CASE jsonb_typeof((${body} #> '{allocations}')) WHEN 'array' THEN jsonb_array_length((${body} #> '{allocations}')) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array((${body} #> '{allocations}'), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END))`;
  return sql`(EXISTS (SELECT 1 FROM "multimodal_refunds" application_refund WHERE ${sameEnterprise(sql`application_refund`)}
    AND application_refund.id=application_row.refund_id AND ${refund(sql`application_refund.body`, sql`application_refund.movement_id`)})
    AND ${refund(sql`(application_row.body #> '{draft}')`, sql`COALESCE((application_row.body #>> '{draft,movementId}'), jsonb_typeof((application_row.body #> '{draft,movementId}')))`)})`;
}
