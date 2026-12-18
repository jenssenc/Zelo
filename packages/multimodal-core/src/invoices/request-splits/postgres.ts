/** 分票只新增不可变收据及原申请关联；读取绑定原租户／企业，所有写入和审计参加原Native。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import { InvoiceId } from "../contracts";
import { invoiceConflict } from "../ledger";
import type { StoredInvoiceRequestSplitReceipt } from "./contracts";
import type { InvoiceRequestSplitRepository } from "./ports";
import { createInvoiceRequestSplitOperations, type InvoiceRequestSplitAudit } from "./operations";
import { multimodalSql as mmSql } from "../../postgres-sql";


export class PostgresInvoiceRequestSplitRepository implements InvoiceRequestSplitRepository {
  private readonly operations: ReturnType<typeof createInvoiceRequestSplitOperations>;
  constructor(readonly native: MultimodalSqlTransaction, readonly tenantId: string, writable: boolean, audit: InvoiceRequestSplitAudit) {
    this.operations = createInvoiceRequestSplitOperations(native, tenantId, writable, audit);
  }
  async parentOperation(enterpriseId: string, parentRequestId: string) {
    InvoiceId.parse(enterpriseId); InvoiceId.parse(parentRequestId);
    const rows = await this.native.$queryRaw<Array<{ operationId: string }>>(mmSql`SELECT operation_id AS "operationId" FROM "multimodal_invoice_split_receipts"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND parent_request_id=${parentRequestId}`);
    if (rows.length > 1) return invoiceConflict("原申请有多个并行分票结果");
    return rows[0] && InvoiceId.parse(rows[0].operationId);
  }
  async links(enterpriseId: string, operationId: string) {
    InvoiceId.parse(enterpriseId); InvoiceId.parse(operationId);
    const rows = await this.native.$queryRaw<Array<{ tenantId: string; enterpriseId: string; parentRequestId: string; childRequestId: string; ordinal: number | bigint }>>(mmSql`
      SELECT tenant_id AS "tenantId",enterprise_id AS "enterpriseId",parent_request_id AS "parentRequestId",
        child_request_id AS "childRequestId",ordinal FROM "multimodal_invoice_split_links"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND operation_id=${operationId} ORDER BY ordinal ASC`);
    if (rows.length > 100 || new Set(rows.map(row => row.childRequestId)).size !== rows.length
      || rows.some((row, index) => row.tenantId !== this.tenantId || row.enterpriseId !== enterpriseId
        || !Number.isSafeInteger(Number(row.ordinal)) || Number(row.ordinal) !== index + 1)) return invoiceConflict("原分票关系范围或连续序号不完整");
    return rows.map(row => ({ parentRequestId: InvoiceId.parse(row.parentRequestId), childRequestId: InvoiceId.parse(row.childRequestId), ordinal: Number(row.ordinal) }));
  }
  operation(operationId: string) { return this.operations.operation(operationId); }
  saveReceipt(receipt: StoredInvoiceRequestSplitReceipt) { return this.operations.saveReceipt(receipt); }
}
