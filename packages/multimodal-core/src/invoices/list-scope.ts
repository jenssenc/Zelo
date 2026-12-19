/** 票据列表在分页前核全部原费用、申请及本方账簿；范围来自原事务，不能从查询参数授予。 */
import { type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { MultimodalError } from "../contracts";
import { SettlementReadScope } from "../settlements/list-scope/contracts";
export function invoiceListPredicate(kind: "request" | "book" | "observation", tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "票据查询范围与原仓储不符");
  const businesses = scope.scope.kind === "businesses" ? JSON.stringify(scope.scope.businesses) : undefined;
  const business = (value: Sql) => businesses === undefined ? sql`1=1` : sql`((CAST(${businesses} AS JSONB) @> CAST(${value} AS JSONB)))`;
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const charges = (ids: Sql, party: Sql, direction: Sql) => sql`((CASE jsonb_typeof(CAST(${ids} AS JSONB)) WHEN 'array' THEN jsonb_array_length(${ids}) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array(CAST(${ids} AS JSONB), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END)>0 AND
    (SELECT COUNT(*)::int FROM "multimodal_charges" invoice_scope_charge WHERE ${sameEnterprise(sql`invoice_scope_charge`)}
      AND ((CAST(${ids} AS JSONB) @> CAST(to_jsonb(CAST(invoice_scope_charge.id AS TEXT)) AS JSONB)))
      AND invoice_scope_charge.counterparty_id=${party}
      AND invoice_scope_charge.direction=CASE WHEN ${direction}='outgoing' THEN 'receivable' ELSE 'payable' END
      AND ${business(sql`(invoice_scope_charge.body #> '{business}')`)})=(CASE jsonb_typeof(CAST(${ids} AS JSONB)) WHEN 'array' THEN jsonb_array_length(${ids}) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array(CAST(${ids} AS JSONB), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END))`;
  // 红票同一费用可选多个原蓝票分配，按原行号逐行核，不能按唯一费用数误删合法申请。
  const request = (row: Sql) => sql`((CASE jsonb_typeof((${row}.body #> '{lines}')) WHEN 'array' THEN jsonb_array_length((${row}.body #> '{lines}')) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array((${row}.body #> '{lines}'), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END)>0 AND
    (SELECT COUNT(*)::int FROM "multimodal_invoice_request_lines" invoice_scope_line INNER JOIN "multimodal_charges" invoice_scope_charge
      ON invoice_scope_charge.tenant_id=invoice_scope_line.tenant_id AND invoice_scope_charge.enterprise_id=invoice_scope_line.enterprise_id
        AND invoice_scope_charge.id=invoice_scope_line.charge_id
      WHERE ${sameEnterprise(sql`invoice_scope_line`)} AND invoice_scope_line.request_id=${row}.id
        AND COALESCE((${row}.body -> 'lines' -> CAST(invoice_scope_line.line_number AS INTEGER) ->> 'chargeId'), jsonb_typeof((${row}.body -> 'lines' -> CAST(invoice_scope_line.line_number AS INTEGER) -> 'chargeId')))=invoice_scope_charge.id
        AND invoice_scope_charge.counterparty_id=${row}.counterparty_id AND invoice_scope_charge.direction='receivable'
        AND ${business(sql`(invoice_scope_charge.body #> '{business}')`)})=(CASE jsonb_typeof((${row}.body #> '{lines}')) WHEN 'array' THEN jsonb_array_length((${row}.body #> '{lines}')) WHEN 'object' THEN jsonb_array_length(jsonb_path_query_array((${row}.body #> '{lines}'), '$.*')) WHEN 'null' THEN 1 WHEN 'string' THEN 1 WHEN 'number' THEN 1 WHEN 'boolean' THEN 1 ELSE NULL END)
    AND ${business(sql`COALESCE(NULLIF(jsonb_path_query_array(${row}.body, '$.lines[*].basis.business'), '[]'::jsonb),'[]'::jsonb)`)})`;
  const requestReference = (row: Sql) => sql`(${row}.request_id IS NULL OR EXISTS (SELECT 1 FROM "multimodal_invoice_requests" invoice_scope_request
    WHERE ${sameEnterprise(sql`invoice_scope_request`)} AND invoice_scope_request.id=${row}.request_id
      AND invoice_scope_request.counterparty_id=${row}.counterparty_id AND ${request(sql`invoice_scope_request`)}))`;
  const book = (row: Sql) => sql`(${charges(sql`(${row}.body #> '{affectedChargeIds}')`, sql`${row}.counterparty_id`, sql`${row}.direction`)}
    AND ${requestReference(row)})`;
  if (kind === "request") return request(sql`invoice_row`);
  if (kind === "book") return book(sql`invoice_row`);
  return sql`(${charges(sql`(invoice_row.body #> '{registration,affectedChargeIds}')`, sql`invoice_row.counterparty_id`, sql`invoice_row.direction`)}
    AND ${requestReference(sql`invoice_row`)}
    AND (jsonb_typeof((invoice_row.body #> '{bookId}'))='null' OR EXISTS (SELECT 1 FROM "multimodal_invoice_books" invoice_scope_book
      WHERE ${sameEnterprise(sql`invoice_scope_book`)} AND invoice_scope_book.id=COALESCE((invoice_row.body #>> '{bookId}'), jsonb_typeof((invoice_row.body #> '{bookId}')))
        AND invoice_scope_book.document_id=invoice_row.document_id AND invoice_scope_book.counterparty_id=invoice_row.counterparty_id
        AND invoice_scope_book.direction=invoice_row.direction AND ${book(sql`invoice_scope_book`)})))`;
}
