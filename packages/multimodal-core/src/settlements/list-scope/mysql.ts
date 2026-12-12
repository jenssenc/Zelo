/** 由同事务权威范围生成分页前谓词；原账全文跨业务时必须全部获权，历史金额和正文保持原值。 */
import { sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import { MultimodalError } from "../../contracts";
import { SettlementReadScope } from "./contracts";
export type SettlementListKind = "charge" | "movement" | "refund" | "statement" | "cost" | "reconciliation";

export function settlementListPredicate(kind: SettlementListKind, tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "财务查询范围与原仓储不符");
  const businesses = scope.scope.kind === "businesses" ? JSON.stringify(scope.scope.businesses) : undefined;
  const business = (value: Sql) => businesses === undefined ? sql`1=1` : sql`JSON_CONTAINS(${businesses},${value})=1`;
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const movement = (row: Sql) => sql`((JSON_TYPE(JSON_EXTRACT(${row}.body,'$.business'))='OBJECT'
    AND ${business(sql`JSON_EXTRACT(${row}.body,'$.business')`)}) OR
    (JSON_TYPE(JSON_EXTRACT(${row}.body,'$.business'))='NULL' AND ${scope.allowUnboundMoney ? sql`1=1` : sql`1=0`}))`;
  const movementReference = (row: Sql) => sql`EXISTS (SELECT 1 FROM multimodal_money_movements scope_movement
    WHERE ${sameEnterprise(sql`scope_movement`)} AND scope_movement.id=${row}.movement_id AND ${movement(sql`scope_movement`)})`;
  const statement = (row: Sql) => sql`(
    (SELECT COUNT(*) FROM multimodal_statement_items scope_line INNER JOIN multimodal_charges scope_charge
      ON scope_charge.tenant_id=scope_line.tenant_id AND scope_charge.enterprise_id=scope_line.enterprise_id AND scope_charge.id=scope_line.charge_id
      WHERE ${sameEnterprise(sql`scope_line`)} AND scope_line.statement_id=${row}.id
        AND JSON_CONTAINS(JSON_EXTRACT(${row}.body,'$.lines'),JSON_OBJECT('chargeId',scope_charge.id))=1
        AND ${business(sql`JSON_EXTRACT(scope_charge.body,'$.business')`)})=JSON_LENGTH(JSON_EXTRACT(${row}.body,'$.lines'))
    AND ${business(sql`COALESCE(JSON_EXTRACT(${row}.body,'$.chargeSnapshots[*].business'),JSON_ARRAY())`)}
    AND JSON_CONTAINS(JSON_EXTRACT(${row}.body,'$.lines[*].chargeId'),
      COALESCE(JSON_EXTRACT(${row}.body,'$.chargeSnapshots[*].chargeId'),JSON_ARRAY()))=1)`;
  switch (kind) {
    case "charge": return business(sql`JSON_EXTRACT(ledger.body,'$.business')`);
    case "movement": return movement(sql`ledger`);
    case "refund": return sql`(${movementReference(sql`ledger`)} AND
      (SELECT COUNT(*) FROM multimodal_settlement_allocations scope_allocation INNER JOIN multimodal_charges scope_charge
        ON scope_charge.tenant_id=scope_allocation.tenant_id AND scope_charge.enterprise_id=scope_allocation.enterprise_id AND scope_charge.id=scope_allocation.charge_id
        WHERE ${sameEnterprise(sql`scope_allocation`)} AND scope_allocation.movement_id=ledger.movement_id AND scope_allocation.kind='allocate'
          AND JSON_CONTAINS(JSON_EXTRACT(ledger.body,'$.allocations'),JSON_OBJECT('allocationId',scope_allocation.id))=1
          AND ${business(sql`JSON_EXTRACT(scope_charge.body,'$.business')`)})=JSON_LENGTH(JSON_EXTRACT(ledger.body,'$.allocations')))`;
    case "statement": return statement(sql`ledger`);
    case "cost": return business(sql`JSON_EXTRACT(ledger.body,'$.allocations[*].business')`);
    case "reconciliation": return sql`(${movementReference(sql`ledger`)} AND
      (SELECT COUNT(*) FROM multimodal_charges scope_charge WHERE ${sameEnterprise(sql`scope_charge`)}
        AND JSON_CONTAINS(JSON_EXTRACT(ledger.body,'$.chargeIds'),JSON_QUOTE(scope_charge.id))=1
        AND ${business(sql`JSON_EXTRACT(scope_charge.body,'$.business')`)})=JSON_LENGTH(JSON_EXTRACT(ledger.body,'$.chargeIds'))
      AND ${business(sql`JSON_EXTRACT(ledger.body,'$.candidates[*].business')`)}
      AND JSON_CONTAINS(JSON_EXTRACT(ledger.body,'$.chargeIds'),JSON_EXTRACT(ledger.body,'$.candidates[*].chargeId'))=1
      AND (ledger.statement_id IS NULL OR EXISTS (SELECT 1 FROM multimodal_statements scope_statement
        WHERE ${sameEnterprise(sql`scope_statement`)} AND scope_statement.id=ledger.statement_id AND ${statement(sql`scope_statement`)})))`;
  }
}
