import { crmPlatformData } from "./platform-data-port";
/** 归档沿原父对象锁检查全部负责人依赖。这里只读原事实，不取消任务、推断 unknown 或操作文件提供者。 */
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { ServiceUnavailableException } from "@nestjs/common";
import { CrmError, CrmIdSchema } from "./contracts";
import { crmCustomerOriginIds } from "./customer-merge-location";
import { hasCrmPendingOutreach } from "./outreach-postgres";

export type CrmPendingRecordUpload = { objectType: string; objectId: string | null };
export type CrmPendingRecordUploads<Tx> = (tx: Tx, tenantId: string) => Promise<CrmPendingRecordUpload[]>;
const flag = (value: unknown) => {
  if (![true, false, 0, 1, 0n, 1n].includes(value as boolean | number | bigint))
    throw new CrmError("state_conflict", "归档依赖观察不完整");
  return value === true || value === 1 || value === 1n;
};

async function requireNoUploads<Tx extends CoreHostSqlTransaction>(tx: Tx, tenantId: string,
  objectType: "customer" | "lead", objectId: string, origins: string[], reader?: CrmPendingRecordUploads<Tx>) {
  if (!reader) throw new ServiceUnavailableException("当前宿主尚未装配原在途上传观察，归档操作不可用");
  const uploads = await reader(tx, tenantId);
  if (!Array.isArray(uploads) || uploads.length > 500) throw new CrmError("state_conflict", "在途上传范围超过可核定上限，请先核对原上传结果");
  for (const upload of uploads) {
    if (!upload || typeof upload.objectType !== "string" || upload.objectId !== null && !CrmIdSchema.safeParse(upload.objectId).success)
      throw new CrmError("state_conflict", "原在途上传缺少可核定的业务主关联");
    if (upload.objectType === objectType && upload.objectId && origins.includes(upload.objectId))
      throw new CrmError("state_conflict", "当前记录仍有在途上传，请先核对原文件操作");
  }
  const opportunities = [...new Set(uploads.filter(value => value.objectType === "opportunity" && value.objectId).map(value => value.objectId!))];
  const activities = [...new Set(uploads.filter(value => value.objectType === "activity" && value.objectId).map(value => value.objectId!))];
  if (objectType === "customer" && opportunities.length) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "crm_opportunities"
      WHERE "tenant_id"=${tenantId} AND "customer_id"=${objectId} AND id IN (${join(opportunities)}) LIMIT 1`);
    if (rows.length) throw new CrmError("state_conflict", "客户商机仍有在途上传，请先核对原文件操作");
  }
  if (activities.length) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(sql`SELECT a.id FROM "crm_manual_activities" a
      LEFT JOIN "crm_opportunities" o ON o."tenant_id"=a."tenant_id" AND a."object_type"='opportunity' AND o.id=a."object_id"
      WHERE a."tenant_id"=${tenantId} AND a.id IN (${join(activities)}) AND
        (${objectType === "lead" ? sql`a."object_type"='lead' AND a."object_id"=${objectId}`
          : sql`a."object_type"='customer' AND a."object_id"=${objectId} OR a."object_type"='opportunity' AND o."customer_id"=${objectId}`}) LIMIT 1`);
    if (rows.length) throw new CrmError("state_conflict", "关联活动仍有在途上传，请先核对原文件操作");
  }
}

export async function requireCrmCustomerArchiveDependencies<Tx extends CoreHostSqlTransaction>(tx: Tx, tenantId: string,
  customerId: string, now: Date, uploads?: CrmPendingRecordUploads<Tx>, outreachIntentsAvailable = false, outreachDeliveryAvailable = false, outreachRunsAvailable = false, outreachRulesAvailable = false, outreachPendingFeedbackAvailable = false) {
  const origins = await crmCustomerOriginIds(tx, tenantId, customerId);
  if (outreachIntentsAvailable && await hasCrmPendingOutreach(tx, tenantId, customerId, outreachDeliveryAvailable, outreachRunsAvailable, outreachRulesAvailable, outreachPendingFeedbackAvailable))
    throw new CrmError("state_conflict", "客户仍有待审核、待派发或待核对的触达事实，请先处理原意图及派发结果");
  const [row] = await tx.$queryRaw<Array<{ openOpportunity: unknown; pendingTask: unknown; conversion: unknown; merge: unknown; pendingWrite: unknown }>>(sql`SELECT
    EXISTS(SELECT 1 FROM "crm_opportunities" WHERE "tenant_id"=${tenantId} AND "customer_id"=${customerId}
      AND COALESCE((value #>> '{status}'),'') NOT IN ('won','lost')) AS "openOpportunity",
    (EXISTS(SELECT 1 FROM "crm_customer_tasks" WHERE "tenant_id"=${tenantId} AND "customer_id"=${customerId} AND state='pending')
      OR EXISTS(SELECT 1 FROM "crm_opportunity_tasks" t JOIN "crm_opportunities" o ON o."tenant_id"=t."tenant_id" AND o.id=t."opportunity_id"
        WHERE t."tenant_id"=${tenantId} AND o."customer_id"=${customerId} AND t.state='pending')
      OR EXISTS(SELECT 1 FROM "crm_followup_tasks" WHERE "tenant_id"=${tenantId} AND "customer_id" IN (${join(origins)}) AND state='pending')) AS "pendingTask",
    EXISTS(SELECT 1 FROM "crm_lead_conversion_previews" WHERE "tenant_id"=${tenantId} AND consumed=FALSE AND "expires_at">(CAST(${now} AS TIMESTAMPTZ) AT TIME ZONE 'UTC')
      AND (value #>> '{customer,kind}')='existing'
      AND (value #>> '{customer,id}') IN (${join(origins)})) AS conversion,
    EXISTS(SELECT 1 FROM "crm_customer_merge_previews" p WHERE p."tenant_id"=${tenantId} AND (p."source_id"=${customerId} OR p."target_id"=${customerId})
      AND p."expires_at">(CAST(${now} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND NOT EXISTS(SELECT 1 FROM "crm_customer_merge_results" r WHERE r."tenant_id"=p."tenant_id" AND r."preview_id"=p.id)) AS merge,
    EXISTS(SELECT 1 FROM "crm_import_execution_rows" r LEFT JOIN "crm_customer_operations" p ON p."tenant_id"=r."tenant_id"
      AND p."operation_id"=(r.value #>> '{operationId}')
      WHERE r."tenant_id"=${tenantId} AND r.state IN ('processing','unknown') AND
      ((r.value #>> '{action,target,id}') IN (${join(origins)})
        OR (r.value #>> '{action,anchor,customerId}') IN (${join(origins)})
        OR (p.result #>> '{customerId}') IN (${join(origins)}))) AS "pendingWrite"`);
  if (!row) throw new CrmError("state_conflict", "客户归档依赖观察缺失");
  const blocked = { openOpportunity: flag(row.openOpportunity), pendingTask: flag(row.pendingTask), conversion: flag(row.conversion), merge: flag(row.merge), pendingWrite: flag(row.pendingWrite) };
  if (blocked.openOpportunity) throw new CrmError("state_conflict", "客户仍有关联开放或关闭状态未核明的商机，请先按原流程核定真实结果");
  if (blocked.pendingTask) throw new CrmError("state_conflict", "客户或关联商机仍有未完成待办，转交负责人不会解除归档阻断");
  if (blocked.conversion || blocked.merge) throw new CrmError("state_conflict", "客户仍有有效转化或合并预览，请先核定原操作或等待预览失效");
  if (blocked.pendingWrite) throw new CrmError("state_conflict", "客户仍有处理中或未知导入操作，请先按原键核对");
  const automated = await crmPlatformData(tx).readPlatformFact8<Array<{ pending: unknown }>>([tenantId, join(origins)]);
  if (automated.length !== 1 || flag(automated[0].pending))
    throw new CrmError("state_conflict", "客户仍有未结束或未知自动跟进，请先停止并核定原执行结果");
  await requireNoUploads(tx, tenantId, "customer", customerId, origins, uploads);
}

export async function requireCrmLeadArchiveDependencies<Tx extends CoreHostSqlTransaction>(tx: Tx, tenantId: string,
  leadId: string, now: Date, uploads?: CrmPendingRecordUploads<Tx>) {
  const [row] = await tx.$queryRaw<Array<{ pendingTask: unknown; conversion: unknown; pendingWrite: unknown }>>`SELECT
    EXISTS(SELECT 1 FROM "crm_lead_tasks" WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND state='pending') AS "pendingTask",
    EXISTS(SELECT 1 FROM "crm_lead_conversion_previews" WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId}
      AND consumed=FALSE AND "expires_at">(CAST(${now} AS TIMESTAMPTZ) AT TIME ZONE 'UTC')) AS conversion,
    EXISTS(SELECT 1 FROM "crm_import_execution_rows" r JOIN "crm_lead_operations" p ON p."tenant_id"=r."tenant_id"
      AND p."operation_id"=(r.value #>> '{operationId}')
      WHERE r."tenant_id"=${tenantId} AND p."lead_id"=${leadId} AND r.state IN ('processing','unknown')) AS "pendingWrite"`;
  if (!row) throw new CrmError("state_conflict", "线索归档依赖观察缺失");
  const pending = flag(row.pendingTask), conversion = flag(row.conversion), pendingWrite = flag(row.pendingWrite);
  if (pending) throw new CrmError("state_conflict", "线索仍有未完成待办，请先核定原待办去向");
  if (conversion) throw new CrmError("state_conflict", "线索仍有有效转化预览，请先核定原操作或等待预览失效");
  if (pendingWrite) throw new CrmError("state_conflict", "线索仍有未核定的原导入结果，请先按原键核对");
  await requireNoUploads(tx, tenantId, "lead", leadId, [leadId], uploads);
}
