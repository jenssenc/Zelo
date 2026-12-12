/** 票据列表在分页前核全部原费用、申请及本方账簿；范围来自原事务，不能从查询参数授予。 */
import { sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import { MultimodalError } from "../contracts";
import { SettlementReadScope } from "../settlements/list-scope/contracts";
export function invoiceListPredicate(kind: "request" | "book" | "observation", tenantId: string, enterpriseId: string, input: SettlementReadScope): Sql {
  const scope = SettlementReadScope.parse(input);
  if (scope.tenantId !== tenantId || scope.enterpriseId !== enterpriseId || scope.scope.kind === "enterprise" && scope.dataScope !== "all")
    throw new MultimodalError("denied", "票据查询范围与原仓储不符");
  const businesses = scope.scope.kind === "businesses" ? JSON.stringify(scope.scope.businesses) : undefined;
  const business = (value: Sql) => businesses === undefined ? sql`1=1` : sql`JSON_CONTAINS(${businesses},${value})=1`;
  const sameEnterprise = (row: Sql) => sql`${row}.tenant_id=${tenantId} AND ${row}.enterprise_id=${enterpriseId}`;
  const charges = (ids: Sql, party: Sql, direction: Sql) => sql`(JSON_LENGTH(${ids})>0 AND
    (SELECT COUNT(*) FROM multimodal_charges invoice_scope_charge WHERE ${sameEnterprise(sql`invoice_scope_charge`)}
      AND JSON_CONTAINS(${ids},JSON_QUOTE(invoice_scope_charge.id))=1
      AND invoice_scope_charge.counterparty_id=${party}
      AND invoice_scope_charge.direction=CASE WHEN ${direction}='outgoing' THEN 'receivable' ELSE 'payable' END
      AND ${business(sql`JSON_EXTRACT(invoice_scope_charge.body,'$.business')`)})=JSON_LENGTH(${ids}))`;
  // 红票同一费用可选多个原蓝票分配，按原行号逐行核，不能按唯一费用数误删合法申请。
  const request = (row: Sql) => sql`(JSON_LENGTH(JSON_EXTRACT(${row}.body,'$.lines'))>0 AND
    (SELECT COUNT(*) FROM multimodal_invoice_request_lines invoice_scope_line INNER JOIN multimodal_charges invoice_scope_charge
      ON invoice_scope_charge.tenant_id=invoice_scope_line.tenant_id AND invoice_scope_charge.enterprise_id=invoice_scope_line.enterprise_id
        AND invoice_scope_charge.id=invoice_scope_line.charge_id
      WHERE ${sameEnterprise(sql`invoice_scope_line`)} AND invoice_scope_line.request_id=${row}.id
        AND JSON_UNQUOTE(JSON_EXTRACT(${row}.body,CONCAT('$.lines[',invoice_scope_line.line_number,'].chargeId')))=invoice_scope_charge.id
        AND invoice_scope_charge.counterparty_id=${row}.counterparty_id AND invoice_scope_charge.direction='receivable'
        AND ${business(sql`JSON_EXTRACT(invoice_scope_charge.body,'$.business')`)})=JSON_LENGTH(JSON_EXTRACT(${row}.body,'$.lines'))
    AND ${business(sql`COALESCE(JSON_EXTRACT(${row}.body,'$.lines[*].basis.business'),JSON_ARRAY())`)})`;
  const requestReference = (row: Sql) => sql`(${row}.request_id IS NULL OR EXISTS (SELECT 1 FROM multimodal_invoice_requests invoice_scope_request
    WHERE ${sameEnterprise(sql`invoice_scope_request`)} AND invoice_scope_request.id=${row}.request_id
      AND invoice_scope_request.counterparty_id=${row}.counterparty_id AND ${request(sql`invoice_scope_request`)}))`;
  const book = (row: Sql) => sql`(${charges(sql`JSON_EXTRACT(${row}.body,'$.affectedChargeIds')`, sql`${row}.counterparty_id`, sql`${row}.direction`)}
    AND ${requestReference(row)})`;
  if (kind === "request") return request(sql`invoice_row`);
  if (kind === "book") return book(sql`invoice_row`);
  return sql`(${charges(sql`JSON_EXTRACT(invoice_row.body,'$.registration.affectedChargeIds')`, sql`invoice_row.counterparty_id`, sql`invoice_row.direction`)}
    AND ${requestReference(sql`invoice_row`)}
    AND (JSON_TYPE(JSON_EXTRACT(invoice_row.body,'$.bookId'))='NULL' OR EXISTS (SELECT 1 FROM multimodal_invoice_books invoice_scope_book
      WHERE ${sameEnterprise(sql`invoice_scope_book`)} AND invoice_scope_book.id=JSON_UNQUOTE(JSON_EXTRACT(invoice_row.body,'$.bookId'))
        AND invoice_scope_book.document_id=invoice_row.document_id AND invoice_scope_book.counterparty_id=invoice_row.counterparty_id
        AND invoice_scope_book.direction=invoice_row.direction AND ${book(sql`invoice_scope_book`)})))`;
}
