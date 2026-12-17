/** 按完整原业务范围筛选受益计划；同一谓词用于COUNT和分页，任一原债务或付款不可见时不返回整单。 */
import { sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import { MultimodalError } from "../../contracts";
import { SettlementReadScope } from "../list-scope/contracts";

export function allocationListPredicate(tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "受益分配查询范围与原仓储不符");
  const businesses = scope.scope.kind === "businesses" ? JSON.stringify(scope.scope.businesses) : undefined;
  const business = (value: Sql) => sql`JSON_TYPE(${value})='OBJECT' AND ${businesses === undefined ? sql`1=1` : sql`JSON_CONTAINS(${businesses},${value})=1`}`;
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const movement = (row: Sql) => sql`((${business(sql`JSON_EXTRACT(${row}.body,'$.business')`)}) OR
    (JSON_TYPE(JSON_EXTRACT(${row}.body,'$.business'))='NULL' AND ${scope.allowUnboundMoney ? sql`1=1` : sql`1=0`}))`;
  return sql`(EXISTS (SELECT 1 FROM multimodal_money_movements allocation_source
    WHERE ${sameEnterprise(sql`allocation_source`)} AND allocation_source.id=payment_row.source_movement_id
      AND allocation_source.id=JSON_UNQUOTE(JSON_EXTRACT(payment_row.body,'$.sourceMovementId')) AND allocation_source.kind='receipt'
      AND ${business(sql`JSON_EXTRACT(allocation_source.body,'$.business')`)})
    AND JSON_LENGTH(JSON_EXTRACT(payment_row.body,'$.items'))>0
    AND NOT EXISTS (SELECT 1 FROM JSON_TABLE(payment_row.body,'$.items[*]' COLUMNS (
      counterparty_id VARCHAR(36) PATH '$.counterpartyId' ERROR ON EMPTY ERROR ON ERROR,
      payment_movement_id VARCHAR(36) PATH '$.paymentMovementId' NULL ON EMPTY ERROR ON ERROR,
      NESTED PATH '$.debts[*]' COLUMNS (charge_id VARCHAR(36) PATH '$.chargeId' NULL ON EMPTY ERROR ON ERROR))) allocation_line
      LEFT JOIN multimodal_charges allocation_charge ON ${sameEnterprise(sql`allocation_charge`)} AND allocation_charge.id=allocation_line.charge_id
      LEFT JOIN multimodal_money_movements allocation_payment ON ${sameEnterprise(sql`allocation_payment`)} AND allocation_payment.id=allocation_line.payment_movement_id
      WHERE allocation_charge.id IS NULL OR allocation_charge.direction<>'payable' OR allocation_charge.counterparty_id<>allocation_line.counterparty_id
        OR COALESCE((${business(sql`JSON_EXTRACT(allocation_charge.body,'$.business')`)}),0)=0
        OR (allocation_line.payment_movement_id IS NOT NULL AND (allocation_payment.id IS NULL OR allocation_payment.kind<>'payment'
          OR allocation_payment.counterparty_id<>allocation_line.counterparty_id OR COALESCE(${movement(sql`allocation_payment`)},0)=0))))`;
}
