/** 营运申请列表同时核当前退款与原草稿，任一历史关联不可见时在COUNT/LIMIT之前排除。 */
import { sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import { MultimodalError } from "../../contracts";
import { SettlementReadScope } from "../list-scope/contracts";

export function refundApplicationListPredicate(tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "退款申请查询范围与原仓储不符");
  const businesses = scope.scope.kind === "businesses" ? JSON.stringify(scope.scope.businesses) : undefined;
  const business = (body: Sql) => sql`JSON_TYPE(${body})='OBJECT' AND ${businesses === undefined ? sql`1=1` : sql`JSON_CONTAINS(${businesses},${body})=1`}`;
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const refund = (body: Sql, movementId: Sql) => sql`EXISTS (SELECT 1 FROM multimodal_money_movements application_movement
    WHERE ${sameEnterprise(sql`application_movement`)} AND application_movement.id=${movementId}
      AND ((${business(sql`JSON_EXTRACT(application_movement.body,'$.business')`)}) OR
        (JSON_TYPE(JSON_EXTRACT(application_movement.body,'$.business'))='NULL' AND ${scope.allowUnboundMoney ? sql`1=1` : sql`1=0`}))
      AND (SELECT COUNT(*) FROM JSON_TABLE(${body},'$.allocations[*]' COLUMNS (allocation_id VARCHAR(36) PATH '$.allocationId' ERROR ON EMPTY ERROR ON ERROR)) application_selection
        INNER JOIN multimodal_settlement_allocations application_allocation ON ${sameEnterprise(sql`application_allocation`)}
          AND application_allocation.id=application_selection.allocation_id AND application_allocation.kind='allocate' AND application_allocation.movement_id=${movementId}
        INNER JOIN multimodal_charges application_charge ON ${sameEnterprise(sql`application_charge`)} AND application_charge.id=application_allocation.charge_id
        WHERE ${business(sql`JSON_EXTRACT(application_charge.body,'$.business')`)})=JSON_LENGTH(JSON_EXTRACT(${body},'$.allocations')))`;
  return sql`(EXISTS (SELECT 1 FROM multimodal_refunds application_refund WHERE ${sameEnterprise(sql`application_refund`)}
    AND application_refund.id=application_row.refund_id AND ${refund(sql`application_refund.body`, sql`application_refund.movement_id`)})
    AND ${refund(sql`JSON_EXTRACT(application_row.body,'$.draft')`, sql`JSON_UNQUOTE(JSON_EXTRACT(application_row.body,'$.draft.movementId'))`)})`;
}
