/** 合并逐项关闭源日期，明确保留时建立带原证明的新依据。原日期、版本和收据不迁移；触发另由原运行核定。 */
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmMaintenanceDueDateSchema, CrmMaintenanceDueDateVersionSchema, CrmMaintenanceDueDateReceiptSchema, type CrmMaintenanceDueDate } from "./maintenance-contracts";
import { PostgresCrmMaintenance } from "./maintenance-postgres";
import { CrmCustomerMergeReferenceSchema, type CrmStoredCustomerMergeResult,
  type CrmStoredCustomerMergePreview, type CommitCrmCustomerMerge } from "./customer-merge-contracts";
import type { CrmCustomerMergeAccess } from "./customer-merge-platform";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
const increment = (revision: number) => { if (revision >= 1000) throw new CrmError("revision_conflict", "原日期修订已达上限"); return revision + 1; };
type DateRow = { id: string; customerId: string; ownerId: string; revision: number | bigint; hash: string; value: unknown };
function decode(row: DateRow) {
  const date = CrmMaintenanceDueDateSchema.parse(json(row.value));
  if (date.id !== row.id || date.customerId !== row.customerId || date.ownerId !== row.ownerId || date.revision !== Number(row.revision) || date.revoked)
    throw new CrmError("state_conflict", "合并的当前到期依据与原索引不一致");
  return date;
}
async function history(tx: CoreHostSqlTransaction, tenantId: string, id: string, revision: number) {
  const versions = await tx.$queryRaw<Array<{ revision: number | bigint; value: unknown }>>`SELECT revision,value FROM "crm_maintenance_due_date_versions"
    WHERE "tenant_id"=${tenantId} AND "due_date_id"=${id} AND revision<=${revision} ORDER BY revision`;
  const operations = await tx.$queryRaw<Array<{ operationId: string; customerId: string; actorId: string; fingerprint: string; result: unknown }>>`
    SELECT "operation_id" AS "operationId","customer_id" AS "customerId","actor_id" AS "actorId",fingerprint,result FROM "crm_maintenance_due_date_operations"
    WHERE "tenant_id"=${tenantId} AND "due_date_id"=${id} ORDER BY "operation_id"`;
  if (versions.length !== revision || versions.some((row, index) => Number(row.revision) !== index + 1)) throw new CrmError("state_conflict", "原到期依据修订链缺失");
  return { revision, versionsHash: requestFingerprint(versions.map(row => { const value = CrmMaintenanceDueDateVersionSchema.parse(json(row.value));
    if (value.date.id !== id || value.date.revision !== Number(row.revision)) throw new CrmError("state_conflict", "原日期修订与索引不一致");
    return { revision: Number(row.revision), value }; })),
    operationsHash: requestFingerprint(operations.map(row => { const result = CrmMaintenanceDueDateReceiptSchema.parse(json(row.result));
      if (result.dueDateId !== id || result.operationId !== row.operationId || result.customerId !== row.customerId) throw new CrmError("state_conflict", "原日期收据与索引不一致");
      return { ...row, result }; }).filter(row => row.result.revision <= revision)) };
}
export async function readCrmMergeMaintenanceDates(tx: CoreHostSqlTransaction, tenantId: string, sourceId: string, targetId: string,
  access: CrmCustomerMergeAccess, postMerge: boolean) {
  const ids = postMerge ? [targetId] : [sourceId, targetId];
  const [restricted] = await tx.$queryRaw<Array<{ value: boolean | number | bigint }>>(sql`SELECT EXISTS(SELECT 1 FROM "crm_maintenance_due_dates"
    WHERE "tenant_id"=${tenantId} AND "customer_id" IN (${join(ids)}) AND revoked=FALSE AND ("owner_id"<>${access.userId} OR NOT ${Boolean(access.readMaintenanceDates)})) AS value`);
  if (!restricted) throw new CrmError("state_conflict", "到期依据合并范围不可核定");
  const rows = access.readMaintenanceDates ? await tx.$queryRaw<DateRow[]>(sql`SELECT id,"customer_id" AS "customerId","owner_id" AS "ownerId",revision,value,
    encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash FROM "crm_maintenance_due_dates" WHERE "tenant_id"=${tenantId} AND "customer_id" IN (${join(ids)})
      AND "owner_id"=${access.userId} AND revoked=FALSE ORDER BY "customer_id",id LIMIT 41 FOR UPDATE`) : [];
  if (rows.length > 40) throw new CrmError("state_conflict", "当前到期依据超过完整合并核定范围");
  const references = rows.map(row => { const date = decode(row); return CrmCustomerMergeReferenceSchema.parse({ recordType: "maintenance-date", id: date.id,
    customerId: date.customerId, revision: date.revision, contentHash: row.hash,
    maintenanceDate: { title: date.title, expiresAt: date.expiresAt, source: date.source } }); });
  return { references, restricted: Boolean(restricted.value), writeRestricted: !access.writeMaintenanceDates && references.some(ref => ref.customerId === sourceId) };
}
export function validateCrmMergeDatePlan(preview: CrmStoredCustomerMergePreview, command: CommitCrmCustomerMerge) {
  const dates = preview.snapshot.references.filter(ref => ref.recordType === "maintenance-date" && ref.customerId === preview.snapshot.source.id);
  const plan = command.maintenancePlan?.dates ?? [];
  if (new Set(plan.map(item => item.id)).size !== plan.length || dates.length !== plan.length
    || dates.some(ref => !plan.some(item => item.id === ref.id && item.expectedRevision === ref.revision)))
    throw new CrmError("revision_conflict", "合并须明确每个源到期依据的保留或撤销去向，修订须与原预览一致");
  return dates;
}
export async function commitCrmMergeMaintenanceDates(tx: CoreHostSqlTransaction, input: {
  tenantId: string; userId: string; preview: CrmStoredCustomerMergePreview; command: CommitCrmCustomerMerge; mergeId: string; at: string;
}): Promise<CrmStoredCustomerMergeResult["changes"]> {
  const expected = validateCrmMergeDatePlan(input.preview, input.command); if (!expected.length) return [];
  const { tenantId, userId, preview, mergeId, at } = input, sourceId = preview.snapshot.source.id, targetId = preview.snapshot.target.id;
  const repository = new PostgresCrmMaintenance(tx, tenantId, userId), original = await repository.dueDates(sourceId), target = await repository.dueDates(targetId);
  const plan = input.command.maintenancePlan!.dates;
  if (target.length + plan.filter(item => item.disposition === "retain").length > 20) throw new CrmError("state_conflict", "主客户到期依据不能容纳本次保留项，请调整去向后重新核对");
  const rows = await tx.$queryRaw<DateRow[]>`SELECT id,"customer_id" AS "customerId","owner_id" AS "ownerId",revision,value,encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash
    FROM "crm_maintenance_due_dates" WHERE "tenant_id"=${tenantId} AND "customer_id"=${sourceId} AND "owner_id"=${userId} AND revoked=FALSE ORDER BY id FOR UPDATE`;
  if (rows.length !== expected.length || rows.some(row => !expected.some(ref => ref.id === row.id && ref.revision === Number(row.revision) && ref.contentHash === row.hash)))
    throw new CrmError("revision_conflict", "合并源日期与原预览不一致");
  const changes: CrmStoredCustomerMergeResult["changes"] = [], reason = `客户合并：${preview.reason}`.slice(0, 240);
  for (const row of rows) {
    const before = decode(row), item = plan.find(item => item.id === before.id)!;
    if (!original.some(date => requestFingerprint(date) === requestFingerprint(before))) throw new CrmError("state_conflict", "原到期依据不能完整核定");
    const retainedHistory = await history(tx, tenantId, before.id, before.revision);
    const retained = CrmMaintenanceDueDateSchema.parse({ ...before, revision: increment(before.revision), revoked: true, updatedAt: at });
    await repository.saveDueDate(before, retained, reason);
    const operationId = `md${requestFingerprint([tenantId, mergeId, before.id, "revoke"]).slice(0, 32)}`;
    await repository.dueDateReceipt({ operationId, customerId: sourceId, dueDateId: before.id, revision: retained.revision, action: "revoked" },
      requestFingerprint(["crm.merge-maintenance-date", mergeId, before.id, "revoke"]));
    let copied: CrmMaintenanceDueDate | undefined;
    if (item.disposition === "retain") {
      const id = `md${requestFingerprint([tenantId, mergeId, before.id, "copy"]).slice(0, 32)}`;
      copied = CrmMaintenanceDueDateSchema.parse({ ...before, id, customerId: targetId, revision: 1, revoked: false, createdAt: at, updatedAt: at,
        mergeOrigin: { mergeId, customerId: sourceId, dateId: before.id } });
      await repository.saveDueDate(undefined, copied, reason);
      await repository.dueDateReceipt({ operationId: id, customerId: targetId, dueDateId: id, revision: 1, action: "saved" },
        requestFingerprint(["crm.merge-maintenance-date", mergeId, before.id, "copy"]));
    }
    changes.push({ recordType: "maintenance-date", id: before.id, before, after: { retained, retainedHistory,
      committedHistory: await history(tx, tenantId, retained.id, retained.revision),
      ...(copied ? { copied, copiedHistory: await history(tx, tenantId, copied.id, copied.revision) } : {}) } });
  }
  return changes;
}
export async function verifyCrmMergeMaintenanceDates(tx: CoreHostSqlTransaction, result: CrmStoredCustomerMergeResult) {
  for (const change of result.changes.filter(item => item.recordType === "maintenance-date")) {
    const before = CrmMaintenanceDueDateSchema.parse(change.before), after = change.after as {
      retained: unknown; copied?: unknown; retainedHistory: unknown; committedHistory: unknown; copiedHistory?: unknown };
    const values = [CrmMaintenanceDueDateSchema.parse(after.retained), ...(after.copied ? [CrmMaintenanceDueDateSchema.parse(after.copied)] : [])];
    for (const value of values) {
      const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_maintenance_due_dates"
        WHERE "tenant_id"=${result.tenantId} AND id=${value.id} AND "customer_id"=${value.customerId} AND "owner_id"=${result.actorId}`;
      if (!row || requestFingerprint(json(row.value)) !== requestFingerprint(value)) throw new CrmError("revision_conflict", "合并提交前的到期依据已变化");
    }
    if (requestFingerprint(await history(tx, result.tenantId, before.id, before.revision)) !== requestFingerprint(after.retainedHistory))
      throw new CrmError("state_conflict", "原到期依据修订证据不能改写");
    for (const value of values) {
      const expected = value.id === before.id ? after.committedHistory : after.copiedHistory;
      if (requestFingerprint(await history(tx, result.tenantId, value.id, value.revision)) !== requestFingerprint(expected))
        throw new CrmError("state_conflict", "合并到期依据的新修订或派生收据已变化");
    }
  }
}
