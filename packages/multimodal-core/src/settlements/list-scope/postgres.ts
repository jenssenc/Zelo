/** 由同事务权威范围生成分页前谓词；原账全文跨业务时必须全部获权，历史金额和正文保持原值。 */
import { type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { MultimodalError } from "../../contracts";
import { SettlementReadScope } from "./contracts";
export type SettlementListKind = "charge" | "movement" | "refund" | "statement" | "cost" | "reconciliation";

/** 逐个比对完整的业务类型和原号，单笔对象与多笔快照分别核对。 */
export function financialBusinessScope(scope: SettlementReadScope) {
  if (scope.scope.kind === "enterprise") return {
    business: (value: Sql) => sql`jsonb_typeof(${value})='object'`,
    allBusinesses: (_values: Sql) => sql`TRUE`
  };
  const allowed = sql`SELECT value FROM jsonb_array_elements(CAST(${JSON.stringify(scope.scope.businesses)} AS JSONB))`;
  return {
    business: (value: Sql) => sql`(${value} IN (${allowed}))`,
    allBusinesses: (values: Sql) => sql`(${values} IS NOT NULL AND NOT EXISTS (
      SELECT value FROM jsonb_array_elements(${values}) EXCEPT ${allowed}))`
  };
}

export function settlementListPredicate(kind: SettlementListKind, tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "财务查询范围与原仓储不符");
  const { business, allBusinesses } = financialBusinessScope(scope);
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const movement = (row: Sql) => sql`((jsonb_typeof((${row}.body #> '{business}'))='object'
    AND ${business(sql`(${row}.body #> '{business}')`)}) OR
    (jsonb_typeof((${row}.body #> '{business}'))='null' AND ${scope.allowUnboundMoney ? sql`1=1` : sql`1=0`}))`;
  const movementReference = (row: Sql) => sql`EXISTS (SELECT 1 FROM "multimodal_money_movements" scope_movement
    WHERE ${sameEnterprise(sql`scope_movement`)} AND scope_movement.id=${row}.movement_id AND ${movement(sql`scope_movement`)})`;
  const statement = (row: Sql) => sql`(
    (SELECT COUNT(*)::int FROM "multimodal_statement_items" scope_line INNER JOIN "multimodal_charges" scope_charge
      ON scope_charge.tenant_id=scope_line.tenant_id AND scope_charge.enterprise_id=scope_line.enterprise_id AND scope_charge.id=scope_line.charge_id
      WHERE ${sameEnterprise(sql`scope_line`)} AND scope_line.statement_id=${row}.id
        AND (((${row}.body #> '{lines}') @> jsonb_build_array(jsonb_build_object('chargeId', scope_charge.id))))
        AND ${business(sql`(scope_charge.body #> '{business}')`)})=(CASE jsonb_typeof((${row}.body #> '{lines}')) WHEN 'array' THEN jsonb_array_length((${row}.body #> '{lines}')) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array((${row}.body #> '{lines}'), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END)
    AND ${allBusinesses(sql`COALESCE(NULLIF(jsonb_path_query_array(${row}.body, '$.chargeSnapshots[*].business'), '[]'::jsonb),'[]'::jsonb)`)}
    AND ((NULLIF(jsonb_path_query_array(${row}.body, '$.lines[*].chargeId'), '[]'::jsonb) @> CAST(COALESCE(NULLIF(jsonb_path_query_array(${row}.body, '$.chargeSnapshots[*].chargeId'), '[]'::jsonb),'[]'::jsonb) AS JSONB))))`;
  switch (kind) {
    case "charge": return business(sql`(ledger.body #> '{business}')`);
    case "movement": return movement(sql`ledger`);
    case "refund": return sql`(${movementReference(sql`ledger`)} AND
      (SELECT COUNT(*)::int FROM "multimodal_settlement_allocations" scope_allocation INNER JOIN "multimodal_charges" scope_charge
        ON scope_charge.tenant_id=scope_allocation.tenant_id AND scope_charge.enterprise_id=scope_allocation.enterprise_id AND scope_charge.id=scope_allocation.charge_id
        WHERE ${sameEnterprise(sql`scope_allocation`)} AND scope_allocation.movement_id=ledger.movement_id AND scope_allocation.kind='allocate'
          AND (((ledger.body #> '{allocations}') @> jsonb_build_array(jsonb_build_object('allocationId', scope_allocation.id))))
          AND ${business(sql`(scope_charge.body #> '{business}')`)})=(CASE jsonb_typeof((ledger.body #> '{allocations}')) WHEN 'array' THEN jsonb_array_length((ledger.body #> '{allocations}')) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array((ledger.body #> '{allocations}'), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END))`;
    case "statement": return statement(sql`ledger`);
    case "cost": return allBusinesses(sql`NULLIF(jsonb_path_query_array(ledger.body, '$.allocations[*].business'), '[]'::jsonb)`);
    case "reconciliation": return sql`(${movementReference(sql`ledger`)} AND
      (SELECT COUNT(*)::int FROM "multimodal_charges" scope_charge WHERE ${sameEnterprise(sql`scope_charge`)}
        AND (((ledger.body #> '{chargeIds}') @> CAST(to_jsonb(CAST(scope_charge.id AS TEXT)) AS JSONB)))
        AND ${business(sql`(scope_charge.body #> '{business}')`)})=(CASE jsonb_typeof((ledger.body #> '{chargeIds}')) WHEN 'array' THEN jsonb_array_length((ledger.body #> '{chargeIds}')) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array((ledger.body #> '{chargeIds}'), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END)
      AND ${allBusinesses(sql`NULLIF(jsonb_path_query_array(ledger.body, '$.candidates[*].business'), '[]'::jsonb)`)}
      AND (((ledger.body #> '{chargeIds}') @> CAST(NULLIF(jsonb_path_query_array(ledger.body, '$.candidates[*].chargeId'), '[]'::jsonb) AS JSONB)))
      AND (ledger.statement_id IS NULL OR EXISTS (SELECT 1 FROM "multimodal_statements" scope_statement
        WHERE ${sameEnterprise(sql`scope_statement`)} AND scope_statement.id=ledger.statement_id AND ${statement(sql`scope_statement`)})))`;
  }
}
