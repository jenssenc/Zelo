/** 同Native核旧operations及统一索引，只读已有收据；原结果投影仍由所属领域提供。 */
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation } from "../../operation-index";
import { OutboundDomainReceipt } from "./contracts";
import { fail } from "../carriers/rules";
import { multimodalSql as mmSql, multimodalSqlArguments as mmSqlArguments } from "../../postgres-sql";

export async function originalReceiptIndexIn(native: AutomationTransaction, tenantId: string, operationId: string) {
  if (!native || "$transaction" in native) return fail("denied", "原业务收据只能沿同一Native读取");
  const rows = await native.$queryRaw<Array<{ actorId: string; fingerprint: string; enterpriseId: string; result: unknown }>>
    (...mmSqlArguments(mmSql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result FROM "multimodal_operations"
      WHERE tenant_id=${tenantId} AND operation_id=${operationId}`));
  if (!rows.length) { await hasIndependentMultimodalOperation(native, tenantId, operationId); return undefined; }
  if (rows.length !== 1) return fail("state_conflict", "原业务收据索引重复");
  await assertLegacyMultimodalOperation(native, tenantId, operationId, rows[0]);
  return OutboundDomainReceipt.parse({ tenantId, operationId, actorId: rows[0].actorId,
    fingerprint: rows[0].fingerprint, enterpriseId: rows[0].enterpriseId });
}
