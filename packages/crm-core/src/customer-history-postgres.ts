/** 时间线从原事实派生，只在当前客户/商机范围内读取。分页前过滤来源 ACL，释放前再次复权。 */
import { empty, join, sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError } from "./contracts";
import { CrmCustomerSchema } from "./customer-contracts";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { CrmManualActivityVersionSchema } from "./manual-activity-contracts";
import { CrmCustomerTaskVersionSchema } from "./customer-task-contracts";
import { CrmOpportunityTaskSchema } from "./opportunity-task-contracts";
import { CrmOpportunityStageEventSchema, CrmOpportunityCloseRecordSchema } from "./opportunity-contracts";
import { CrmActivitySchema, CrmFollowUpTaskSchema, type CrmServiceSource } from "./timeline-contracts";
import { CrmCustomerHistoryEntrySchema, type CrmCustomerHistoryEntry, type CrmCustomerHistoryQuery,
  type CrmHistoryCategory, type CrmHistoryCursor } from "./customer-history-contracts";
import type { CrmCustomerHistoryExecution } from "./customer-history-service";
import { CrmCustomerHandoffReceiptSchema } from "./customer-handoff-contracts";
import { CrmLeadRecordTransferSchema, CrmLeadRecordQuerySchema } from "./lead-record-contracts";
import { readCrmLeadRecordTransfers } from "./lead-record-postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { crmCustomerOriginIds } from "./customer-merge-location";
import { CrmCustomerMergeCommitReceiptSchema } from "./customer-merge-contracts";
import { CrmCustomerArchiveEventSchema } from "./customer-archive-contracts";

type Row = { kind: string; eventKey: string; at: string; recordedAt: string; recordId: string; revision: number | bigint;
  subjectType: "customer" | "opportunity"; subjectId: string; value: unknown; context: unknown };
type Lease = { tenantId: string; userId: string; categories: CrmHistoryCategory[]; serviceHistoryAvailable: boolean;
  opportunityProjections?: boolean; leadRecordsAvailable?: boolean; customerMergesAvailable?: boolean; customerArchivesAvailable?: boolean; revalidate(): Promise<void> };
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;

/** 各分支在排序之前限定租户、当前主关联负责人、动作权限及任务接收人。 */
function branches(tenantId: string, userId: string, customerId: string, origins: string[], lease: Lease, query: CrmCustomerHistoryQuery): Sql[] {
  const allowed = (category: CrmHistoryCategory) => lease.categories.includes(category) && (!query.category || query.category === category);
  const opportunityReadable = lease.categories.includes("opportunity"), selections: Sql[] = [];
  const mergedBefore = (value: Sql) => sql`((${value} #> '{customerMerge,at}') IS NULL
    OR (${value} #>> '{customerMerge,at}')<=${query.asOf})`;
  if (allowed("customer")) selections.push(sql`SELECT 'customer',CONCAT('customer:',c.id,':0000000000000001'),
    (c.value #>> '{createdAt}'),(c.value #>> '{createdAt}'),
    c.id,1,'customer',${customerId},c.value,NULL
    FROM "crm_customers" c WHERE c."tenant_id"=${tenantId} AND c.id IN (${join(origins)})`);
  if (allowed("customer") && lease.opportunityProjections) selections.push(sql`SELECT 'customer_handoff',
    CONCAT('customer_handoff:',h."operation_id",':',LPAD((h.result #>> '{revision}'),16,'0')),
    (h.result #>> '{at}'),(h.result #>> '{at}'),
    h."customer_id",(h.result #>> '{revision}'),'customer',${customerId},h.result,NULL
    FROM "crm_customer_handoff_operations" h WHERE h."tenant_id"=${tenantId} AND h."customer_id" IN (${join(origins)})`);
  if (allowed("customer") && lease.customerMergesAvailable) selections.push(sql`SELECT 'customer_merge',CONCAT('customer_merge:',m.id),
    (m.value #>> '{receipt,at}'),(m.value #>> '{receipt,at}'),
    m.id,m."target_revision",'customer',${customerId},(m.value #> '{receipt}'),NULL
    FROM "crm_customer_merge_results" m WHERE m."tenant_id"=${tenantId} AND m."source_id" IN (${join(origins)}) AND m."target_id" IN (${join(origins)})`);
  if (allowed("customer") && lease.customerArchivesAvailable) selections.push(sql`SELECT 'customer_archive',
    CONCAT('customer_archive:',e."customer_id",':',LPAD(e.revision,16,'0')),
    (e.value #>> '{at}'),(e.value #>> '{at}'),
    e."customer_id",e.revision,'customer',${customerId},e.value,NULL
    FROM "crm_customer_archive_events" e WHERE e."tenant_id"=${tenantId} AND e."customer_id" IN (${join(origins)})`);
  if (allowed("activity")) selections.push(sql`SELECT 'manual',CONCAT('manual:',a.id,':',LPAD(v.revision,16,'0')),
    CASE WHEN (v.value #>> '{action}')='created'
      THEN (v.value #>> '{activity,occurredAt}') ELSE (v.value #>> '{at}') END,
    (v.value #>> '{at}'),a.id,v.revision,a."object_type",a."object_id",v.value,NULL
    FROM "crm_manual_activity_versions" v JOIN "crm_manual_activities" a ON a."tenant_id"=v."tenant_id" AND a.id=v."activity_id"
    LEFT JOIN "crm_opportunities" o ON a."object_type"='opportunity' AND o."tenant_id"=a."tenant_id" AND o.id=a."object_id"
    WHERE a."tenant_id"=${tenantId} AND ((a."object_type"='customer' AND a."object_id"=${customerId})
      OR (${opportunityReadable} AND a."object_type"='opportunity' AND o."customer_id"=${customerId} AND o."owner_id"=${userId}))
      AND ${mergedBefore(sql`a.value`)} AND ${mergedBefore(sql`o.value`)}`);
  if (allowed("activity") && lease.leadRecordsAvailable) selections.push(sql`SELECT 'lead_record',
    CONCAT('lead_record:',h."record_id",':',LPAD(h."source_revision",16,'0')),
    (h.value #>> '{record,activity,occurredAt}'),(h.value #>> '{transferredAt}'),
    h."record_id",h."source_revision",'customer',${customerId},h.value,NULL
    FROM "crm_lead_record_handoffs" h WHERE h."tenant_id"=${tenantId} AND h."customer_id" IN (${join(origins)}) AND h."record_type"='activity'`);
  if (allowed("task")) {
    selections.push(sql`SELECT 'customer_task',CONCAT('customer_task:',t.id,':',LPAD(v.revision,16,'0')),
      (v.value #>> '{at}'),(v.value #>> '{at}'),t.id,v.revision,'customer',t."customer_id",v.value,NULL
      FROM "crm_customer_task_versions" v JOIN "crm_customer_tasks" t ON t."tenant_id"=v."tenant_id" AND t.id=v."task_id"
      WHERE t."tenant_id"=${tenantId} AND t."customer_id"=${customerId} AND t."assignee_id"=${userId} AND ${mergedBefore(sql`t.value`)}`);
    if (opportunityReadable) {
      selections.push(sql`SELECT 'opportunity_task_created',CONCAT('opportunity_task:',o.id,':',t.id,':0000000000000001'),
        (t.value #>> '{createdAt}'),(t.value #>> '{createdAt}'),t.id,1,'opportunity',o.id,t.value,NULL
        FROM "crm_opportunity_tasks" t JOIN "crm_opportunities" o ON o."tenant_id"=t."tenant_id" AND o.id=t."opportunity_id"
        WHERE o."tenant_id"=${tenantId} AND o."customer_id"=${customerId} AND o."owner_id"=${userId}
          AND (t.value #>> '{assigneeId}')=${userId} AND ${mergedBefore(sql`o.value`)} AND ${mergedBefore(sql`t.value`)}`);
      const resolvedRevision = sql`COALESCE((t.value #>> '{resolutionRevision}'),t.revision)`;
      selections.push(sql`SELECT 'opportunity_task_resolved',CONCAT('opportunity_task:',o.id,':',t.id,':',LPAD(${resolvedRevision},16,'0')),
        (t.value #>> '{resolution,at}'),(t.value #>> '{resolution,at}'),t.id,${resolvedRevision},'opportunity',o.id,t.value,NULL
        FROM "crm_opportunity_tasks" t JOIN "crm_opportunities" o ON o."tenant_id"=t."tenant_id" AND o.id=t."opportunity_id"
        WHERE o."tenant_id"=${tenantId} AND o."customer_id"=${customerId} AND o."owner_id"=${userId} AND t.state IN ('completed','cancelled')
          AND (t.value #>> '{assigneeId}')=${userId} AND ${mergedBefore(sql`o.value`)} AND ${mergedBefore(sql`t.value`)}`);
    }
  }
  if (allowed("opportunity")) {
    selections.push(sql`SELECT 'stage',CONCAT('stage:',o.id,':',LPAD(e.revision,16,'0')),
      (e.value #>> '{at}'),(e.value #>> '{at}'),o.id,e.revision,'opportunity',o.id,e.value,
      jsonb_build_object('title',(o.value #>> '{title}'))
      FROM "crm_opportunity_stage_events" e JOIN "crm_opportunities" o ON o."tenant_id"=e."tenant_id" AND o.id=e."opportunity_id"
      WHERE o."tenant_id"=${tenantId} AND o."customer_id"=${customerId} AND o."owner_id"=${userId} AND ${mergedBefore(sql`o.value`)}`);
    selections.push(sql`SELECT 'close',CONCAT('close:',o.id,':',r.id,':',LPAD(r.revision,16,'0')),
      (r.value #>> '{recordedAt}'),(r.value #>> '{recordedAt}'),r.id,r.revision,'opportunity',o.id,r.value,
      jsonb_build_object('title',(o.value #>> '{title}'))
      FROM "crm_opportunity_close_results" r JOIN "crm_opportunities" o ON o."tenant_id"=r."tenant_id" AND o.id=r."opportunity_id"
      WHERE o."tenant_id"=${tenantId} AND o."customer_id"=${customerId} AND o."owner_id"=${userId} AND ${mergedBefore(sql`o.value`)}`);
  }
  if (allowed("service") && lease.serviceHistoryAvailable) {
    selections.push(sql`SELECT 'service',CONCAT('service:',a.id,':',LPAD(a.revision,16,'0')),
      (a.value #>> '{occurredAt}'),(a.value #>> '{recordedAt}'),a.id,a.revision,'customer',a."customer_id",a.value,a.value
      FROM "crm_activities" a WHERE a."tenant_id"=${tenantId} AND a."customer_id"=${customerId} AND (a.value #> '{revoked}')=FALSE`);
    selections.push(sql`SELECT 'followup',CONCAT('followup:',t.id,':0000000000000001'),
      (t.value #>> '{createdAt}'),(t.value #>> '{createdAt}'),t.id,1,'customer',t."customer_id",t.value,a.value
      FROM "crm_followup_tasks" t JOIN "crm_activities" a ON a."tenant_id"=t."tenant_id" AND a.id=t."activity_id" AND a."customer_id"=t."customer_id"
      WHERE t."tenant_id"=${tenantId} AND t."customer_id"=${customerId} AND t."assignee_id"=${userId} AND (a.value #> '{revoked}')=FALSE`);
  }
  return selections;
}

function project(row: Row, customerId: string, origins: string[], tenantId: string): { entry: CrmCustomerHistoryEntry; source?: CrmServiceSource } {
  const base = { key: row.eventKey, at: row.at, recordedAt: row.recordedAt, recordId: row.recordId,
    revision: Number(row.revision), subject: { type: row.subjectType, id: row.subjectId } };
  const check = (id: string, revision: number) => {
    if (id !== row.recordId || revision !== Number(row.revision)) throw new CrmError("state_conflict", "时间线原记录标识不一致");
  };
  let fields: Partial<CrmCustomerHistoryEntry>, source: CrmServiceSource | undefined;
  if (row.kind === "customer") {
    const customer = CrmCustomerSchema.parse(json(row.value)); check(customer.id, 1);
    if (!origins.includes(customer.id) || customer.tenantId !== tenantId || row.subjectId !== customerId)
      throw new CrmError("state_conflict", "客户创建事实不属于当前合并来源");
    fields = { category: "customer", action: "created" };
  } else if (row.kind === "customer_handoff") {
    const receipt = CrmCustomerHandoffReceiptSchema.parse(json(row.value)); check(receipt.customerId, receipt.revision);
    if (!origins.includes(receipt.customerId) || row.subjectId !== customerId || receipt.at !== row.at) throw new CrmError("state_conflict", "客户交接事实不一致");
    fields = { category: "customer", action: "transferred" };
  } else if (row.kind === "customer_merge") {
    const receipt = CrmCustomerMergeCommitReceiptSchema.parse(json(row.value)); check(receipt.mergeId, receipt.targetRevision);
    if (!origins.includes(receipt.sourceId) || !origins.includes(receipt.targetId) || receipt.at !== row.at || row.subjectId !== customerId)
      throw new CrmError("state_conflict", "客户合并事实不属于当前已核来源");
    fields = { category: "customer", action: "merged" };
  } else if (row.kind === "customer_archive") {
    const event = CrmCustomerArchiveEventSchema.parse(json(row.value)); check(event.customerId, event.revision);
    if (!origins.includes(event.customerId) || row.subjectId !== customerId || event.at !== row.at)
      throw new CrmError("state_conflict", "客户归档事件与当前原关系不一致");
    fields = { category: "customer", action: event.action, summary: event.reason };
  } else if (row.kind === "manual") {
    const version = CrmManualActivityVersionSchema.parse(json(row.value)); check(version.activity.id, version.activity.revision);
    if (version.activity.scope.objectType !== row.subjectType || (row.subjectType === "customer"
      ? row.subjectId !== customerId || !origins.includes(version.activity.scope.objectId) : version.activity.scope.objectId !== row.subjectId))
      throw new CrmError("state_conflict", "活动主关联与时间线不一致");
    fields = { category: "activity", action: version.action,
      summary: version.action === "revoked" ? version.reason : version.activity.summary };
  } else if (row.kind === "lead_record") {
    const transfer = CrmLeadRecordTransferSchema.parse(json(row.value)), record = transfer.record;
    if (record.kind !== "activity" || !origins.includes(transfer.customerId) || row.subjectId !== customerId
      || record.activity.scope.objectType !== "lead" || record.activity.scope.objectId !== transfer.leadId)
      throw new CrmError("state_conflict", "交接活动与当前客户主关联不一致");
    check(record.recordId, record.sourceRevision);
    fields = { category: "activity", action: "transferred", summary: record.activity.summary, leadConversionId: transfer.conversionId };
  } else if (row.kind === "customer_task") {
    const version = CrmCustomerTaskVersionSchema.parse(json(row.value)); check(version.task.id, version.task.revision);
    if (!origins.includes(version.task.customerId) || row.subjectId !== customerId) throw new CrmError("state_conflict", "待办主关联与时间线不一致");
    fields = { category: "task", action: version.action, title: version.task.title, dueAt: version.task.dueAt, summary: version.reason };
  } else if (row.kind === "opportunity_task_created" || row.kind === "opportunity_task_resolved") {
    const task = CrmOpportunityTaskSchema.parse(json(row.value)), created = row.kind === "opportunity_task_created";
    check(task.id, created ? 1 : task.resolutionRevision ?? task.revision);
    if (task.customerId !== customerId || task.opportunityId !== row.subjectId || !created && (!task.resolution || task.state === "pending"))
      throw new CrmError("state_conflict", "商机待办事实与时间线不一致");
    fields = { category: "task", action: created ? "created" : task.state === "completed" ? "completed" : "cancelled",
      title: task.title, dueAt: task.dueAt, summary: created ? undefined : task.resolution?.note };
  } else if (row.kind === "stage") {
    const event = CrmOpportunityStageEventSchema.parse(json(row.value)); check(row.subjectId, event.revision);
    fields = { category: "opportunity", action: event.reopenedCloseId ? "reopened" : event.previousPipelineVersion ? "migrated"
      : event.previousStageId ? "moved" : "created", title: (json(row.context) as { title: string }).title, stageName: event.stageName, summary: event.reason };
  } else if (row.kind === "close") {
    const event = CrmOpportunityCloseRecordSchema.parse(json(row.value)); check(event.id, event.revision);
    if (!origins.includes(event.customerId) || event.opportunityId !== row.subjectId) throw new CrmError("state_conflict", "商机关闭事实不一致");
    // 金额与附件正文不进入时间线；详情继续使用其原字段/文件权威。
    fields = { category: "opportunity", action: event.outcome, title: (json(row.context) as { title: string }).title };
  } else if (row.kind === "service" || row.kind === "followup") {
    const activity = CrmActivitySchema.parse(json(row.context)); source = activity.source;
    if (activity.tenantId !== tenantId || source.reference.tenantId !== tenantId || activity.customerId !== customerId || activity.revoked)
      throw new CrmError("state_conflict", "原服务主关联不一致");
    if (row.kind === "service") {
      check(activity.id, activity.revision); fields = { category: "service", action: "completed", summary: activity.summary };
    } else {
      const task = CrmFollowUpTaskSchema.parse(json(row.value)); check(task.id, 1);
      if (task.tenantId !== tenantId || task.activityId !== activity.id || task.customerId !== customerId)
        throw new CrmError("state_conflict", "服务跟进主关联不一致");
      fields = { category: "service", action: "created", title: task.title, dueAt: task.dueAt };
    }
  } else throw new CrmError("state_conflict", "未知时间线事实类型");
  return { entry: CrmCustomerHistoryEntrySchema.parse({ ...base, ...fields }), source };
}

export function createPostgresCrmCustomerHistory<Tx extends CoreHostSqlTransaction>(input: {
  database: CoreHostSqlClient<Tx>;
  authorize(tx: Tx, principal: CorePrincipal): Promise<Lease>;
  /** false 只表示来源当前不可读；运输/存储故障须抛出，不能伪装成空列表。 */
  observeSource(tx: Tx, principal: CorePrincipal, source: CrmServiceSource): Promise<boolean>;
}): CrmCustomerHistoryExecution {
  return { read: (principal, customerId, query) => input.database.$transaction(async tx => {
    const lease = await input.authorize(tx, principal);
    if (lease.tenantId !== principal.tenantId || lease.userId !== principal.subjectId)
      throw new CrmError("denied", "时间线主体不一致");
    const customer = await new PostgresCrmCustomerRepository(tx, lease.tenantId, async () => { throw Error("History is read-only"); }).customer(customerId, lease.userId);
    if (!customer || customer.archived && !query.includeArchived) throw new CrmError("not_found", "客户不在当前时间线范围");
    // 原游标只读取在原观察时间前已并入的来源；后来合并的 mutable 引用也在 SQL 分页前剔除。
    const origins = lease.customerMergesAvailable ? await crmCustomerOriginIds(tx, lease.tenantId, customerId, query.asOf) : [customerId];
    const selections = branches(lease.tenantId, lease.userId, customerId, origins, lease, query), entries: CrmCustomerHistoryEntry[] = [], sources: CrmServiceSource[] = [];
    let before: CrmHistoryCursor | undefined = query.before, exhausted = !selections.length, examined = 0;
    while (!exhausted && entries.length <= query.limit) {
      // 来源关系须逐项复权；工作量超限则整次失败，绝不把未扫描的记录当成空结果。
      if (examined >= 1000) throw new CrmError("state_conflict", "时间线范围过大，请缩小日期或记录类型后重试");
      // 固定列名，避免按类别筛选后由第一条分支的表达式决定列名。
      const rows = await tx.$queryRaw<Row[]>(sql`
        WITH history(kind,"eventKey","eventAt","recordedAt","recordId",revision,"subjectType","subjectId",value,context) AS (
          ${join(selections, " UNION ALL ")}
        )
        SELECT kind,"eventKey","eventAt" AS at,"recordedAt","recordId",revision,"subjectType","subjectId",value,context FROM history
        WHERE "recordedAt"<=${query.asOf} AND "eventAt"<=${query.asOf}
        ${query.from ? sql`AND "eventAt">=${query.from}` : empty} ${query.until ? sql`AND "eventAt"<${query.until}` : empty}
        ${before ? sql`AND ("eventAt"<${before.at} OR ("eventAt"=${before.at} AND "eventKey"<${before.key}))` : empty}
        ORDER BY "eventAt" DESC,"eventKey" DESC LIMIT 100`);
      exhausted = rows.length < 100; examined += rows.length;
      for (const row of rows) {
        if (row.kind === "lead_record") {
          const proof = await readCrmLeadRecordTransfers(tx, lease.tenantId, customerId,
            CrmLeadRecordQuerySchema.parse({ kind: "activity", limit: 1 }), row.recordId);
          if (requestFingerprint(proof.rows[0]) !== requestFingerprint(json(row.value)))
            throw new CrmError("state_conflict", "时间线交接记录与原转化证明不一致");
        }
        const result = project(row, customerId, origins, lease.tenantId);
        before = { at: result.entry.at, key: result.entry.key };
        if (result.source && !await input.observeSource(tx, principal, result.source)) continue;
        entries.push(result.entry); if (result.source) sources.push(result.source);
        if (entries.length > query.limit) break;
      }
    }
    for (const source of sources) if (!await input.observeSource(tx, principal, source))
      throw new CrmError("denied", "时间线读取期间原服务范围已变化");
    if (lease.customerMergesAvailable && requestFingerprint(await crmCustomerOriginIds(tx, lease.tenantId, customerId, query.asOf)) !== requestFingerprint(origins))
      throw new CrmError("denied", "时间线释放前的合并来源已变化");
    await lease.revalidate();
    return { entries, categories: lease.categories, serviceHistoryAvailable: lease.serviceHistoryAvailable };
  }, { isolationLevel: "ReadCommitted" }) };
}
