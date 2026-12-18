/** 日期的合并来源只沿不可变合并账核定；客户端字段和旧客户标识不授执行或历史读权。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmMaintenanceDueDateSchema, type CrmMaintenanceDueDate } from "./maintenance-contracts";
import { readCrmCustomerMergeResult } from "./customer-merge-commit-postgres";
export async function assertCrmMaintenanceDateMergeOrigin(tx: CoreHostSqlTransaction, tenantId: string, date: CrmMaintenanceDueDate) {
  const origin = date.mergeOrigin; if (!origin) return;
  const [row] = await tx.$queryRaw<Array<{ operationId: string }>>`SELECT "operation_id" AS "operationId" FROM "crm_customer_merge_results"
    WHERE "tenant_id"=${tenantId} AND id=${origin.mergeId}`;
  if (!row) throw new CrmError("state_conflict", "到期依据缺少原合并来源");
  const result = await readCrmCustomerMergeResult(tx, tenantId, { operationId: row.operationId });
  if (!result) throw new CrmError("state_conflict", "到期依据缺少可核定的原合并结果");
  const change = result.changes.find(value => value.recordType === "maintenance-date" && value.id === origin.dateId);
  const copied = change && (change.after as { copied?: unknown }).copied;
  const value = copied === undefined ? undefined : CrmMaintenanceDueDateSchema.parse(copied);
  if (result.tenantId !== tenantId || result.receipt.mergeId !== origin.mergeId || result.receipt.sourceId !== origin.customerId || result.receipt.targetId !== date.customerId
    || !value || value.id !== date.id || value.customerId !== date.customerId || value.ownerId !== date.ownerId
    || requestFingerprint(value.mergeOrigin) !== requestFingerprint(origin))
    throw new CrmError("state_conflict", "到期依据与原合并、客户或负责人成果不同");
}
