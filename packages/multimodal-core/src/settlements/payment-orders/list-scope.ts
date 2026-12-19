/** 按完整原业务范围筛选受益计划；同一谓词用于COUNT和分页，任一原债务或付款不可见时不返回整单。 */
import { type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { MultimodalError } from "../../contracts";
import { SettlementReadScope } from "../list-scope/contracts";

export function allocationListPredicate(tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "受益分配查询范围与原仓储不符");
  const businesses = scope.scope.kind === "businesses" ? JSON.stringify(scope.scope.businesses) : undefined;
  const business = (value: Sql) => sql`jsonb_typeof(CAST(${value} AS JSONB))='object' AND ${businesses === undefined ? sql`1=1` : sql`((CAST(${businesses} AS JSONB) @> CAST(${value} AS JSONB)))`}`;
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const movement = (row: Sql) => sql`((${business(sql`(${row}.body #> '{business}')`)}) OR
    (jsonb_typeof((${row}.body #> '{business}'))='null' AND ${scope.allowUnboundMoney ? sql`1=1` : sql`1=0`}))`;
  return sql`(EXISTS (SELECT 1 FROM "multimodal_money_movements" allocation_source
    WHERE ${sameEnterprise(sql`allocation_source`)} AND allocation_source.id=payment_row.source_movement_id
      AND allocation_source.id=COALESCE((payment_row.body #>> '{sourceMovementId}'), jsonb_typeof((payment_row.body #> '{sourceMovementId}'))) AND allocation_source.kind='receipt'
      AND ${business(sql`(allocation_source.body #> '{business}')`)})
    AND (CASE jsonb_typeof((payment_row.body #> '{items}')) WHEN 'array' THEN jsonb_array_length((payment_row.body #> '{items}')) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array((payment_row.body #> '{items}'), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END)>0
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(payment_row.body -> 'items') allocation_item(value)
      LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(allocation_item.value -> 'debts')='array'
        THEN allocation_item.value -> 'debts' ELSE '[]'::jsonb END) allocation_debt(value) ON TRUE
      CROSS JOIN LATERAL (SELECT allocation_item.value ->> 'counterpartyId' AS counterparty_id,
        allocation_item.value ->> 'paymentMovementId' AS payment_movement_id, allocation_debt.value ->> 'chargeId' AS charge_id) allocation_line
      LEFT JOIN "multimodal_charges" allocation_charge ON ${sameEnterprise(sql`allocation_charge`)} AND allocation_charge.id=allocation_line.charge_id
      LEFT JOIN "multimodal_money_movements" allocation_payment ON ${sameEnterprise(sql`allocation_payment`)} AND allocation_payment.id=allocation_line.payment_movement_id
      WHERE allocation_line.counterparty_id IS NULL OR allocation_charge.id IS NULL OR allocation_charge.direction<>'payable' OR allocation_charge.counterparty_id<>allocation_line.counterparty_id
        OR COALESCE((${business(sql`(allocation_charge.body #> '{business}')`)}),FALSE)=FALSE
        OR (allocation_line.payment_movement_id IS NOT NULL AND (allocation_payment.id IS NULL OR allocation_payment.kind<>'payment'
          OR allocation_payment.counterparty_id<>allocation_line.counterparty_id OR COALESCE(${movement(sql`allocation_payment`)},FALSE)=FALSE))))`;
}
