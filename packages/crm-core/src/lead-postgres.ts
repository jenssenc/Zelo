import { crmPlatformData } from "./platform-data-port";
/** 线索行锁、修订、原收据与审计同事务。列表/总数同谓词，公海不返回完整线索与联系资料。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreAccess, PlatformCoreBusinessAudit, PlatformCoreTransaction, PlatformCoreUsers } from "@rental-os/platform-core-host";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmMemberIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { CrmLeadPoolEntrySchema, CrmLeadReceiptSchema, CrmLeadSchema, CrmLeadVersionSchema,
  type CrmLead, type CrmLeadQuery, type CrmLeadPoolQuery } from "./lead-contracts";
import { lockCrmServiceMember } from "./collaboration-services";
import { createPostgresCrmLeadContactPointUnit } from "./lead-contact-point-postgres";
import { createPostgresCrmLeadOutreachStore, requireCrmLeadOutreachSettled } from "./lead-outreach-postgres";
import type { CrmLeadAccess, CrmLeadExecution, CrmLeadRequest, CrmLeadUnit } from "./lead-ports";
import type { CrmLeadConversionParticipant } from "./lead-conversion-service";
import { createPostgresCrmLeadTaskUnit } from "./lead-task-postgres";
import { CrmLeadConversionResultSchema } from "./lead-conversion-contracts";
import { requireCrmLeadArchiveDependencies, type CrmPendingRecordUploads } from "./record-archive-dependencies";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export function crmLeadReadPredicate(userId: string, readTenant = false) {
  return readTenant ? sql`TRUE` : sql`("owner_id"=${userId} OR state='converted' AND "history_owner_id"=${userId})`;
}
type Row = { id: string; ownerId: string | null; historyOwnerId: string | null; state: string; archived: boolean | number | bigint;
  revision: number | bigint; name: string; kind: string; sourceId: string; demand: string;
  createdAt: Date; updatedAt: Date; value: unknown };
const columns = sql`id,"owner_id" AS "ownerId","history_owner_id" AS "historyOwnerId",state,archived,revision,name,kind,"source_id" AS "sourceId",demand,
  "created_at" AS "createdAt","updated_at" AS "updatedAt",value`;
function decode(row: Row, tenantId: string) {
  const lead = CrmLeadSchema.parse(json(row.value));
  if (lead.tenantId !== tenantId || lead.id !== row.id || lead.ownerId !== row.ownerId || (lead.historyOwnerId ?? null) !== row.historyOwnerId
    || lead.historyOwnerId && lead.state !== "converted" || lead.state !== row.state
    || lead.archived !== Boolean(row.archived) || lead.revision !== Number(row.revision) || lead.name !== row.name
    || lead.kind !== row.kind || lead.sourceId !== row.sourceId || lead.demand !== row.demand
    || lead.createdAt !== row.createdAt.toISOString() || lead.updatedAt !== row.updatedAt.toISOString()
    || (lead.state === "invalid") !== Boolean(lead.invalidReason) || (lead.state === "converted") !== Boolean(lead.conversionId)
    || lead.state === "following" && (!lead.ownerId || !lead.engagement && !lead.contactPath))
    throw new CrmError("state_conflict", "线索持久化状态或主关联不一致");
  return lead;
}

async function lockOriginalConversion<Tx extends PlatformCoreTransaction>(tx: Tx, tenantId: string, lead: CrmLead) {
  const [original] = await tx.$queryRaw<Array<{ id: string; operationId: string; customerId: string; value: unknown }>>`
    SELECT id,"operation_id" AS "operationId","customer_id" AS "customerId",value FROM "crm_lead_conversions"
    WHERE "tenant_id"=${tenantId} AND "lead_id"=${lead.id} AND id=${lead.conversionId} FOR UPDATE`;
  const stored = original && json(original.value);
  const result = CrmLeadConversionResultSchema.safeParse(stored && typeof stored === "object" && "result" in stored ? stored.result : undefined);
  if (!original || !result.success || result.data.conversionId !== original.id || result.data.leadId !== lead.id
    || result.data.operationId !== original.operationId || result.data.customerId !== original.customerId || result.data.revision > lead.revision)
    throw new CrmError("state_conflict", "原转化事实不可核定");
}

/** 与线索写入保持相同配置→线索锁顺序；活动和附件只读取当前本人主关联。 */
export async function lockCrmLeadParent<Tx extends PlatformCoreTransaction>(tx: Tx, tenantId: string, userId: string,
  leadId: string, mutation: boolean, includeArchived = true) {
  await new PostgresCrmRepository(tx, tenantId, async () => { throw Error("Lead parent read cannot write settings"); }).lockSettings();
  const [row] = await tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_leads"
    WHERE "tenant_id"=${tenantId} AND id=${leadId} AND "owner_id"=${userId} FOR UPDATE`);
  const lead = row ? decode(row, tenantId) : undefined;
  if (!lead || lead.archived && (mutation || !includeArchived) || mutation && !["new", "following"].includes(lead.state))
    throw new CrmError("not_found", "当前线索主关联不可访问或不接受新的销售记录");
  return lead;
}

export function createPostgresCrmLeadExecution<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; users: PlatformCoreUsers<Tx> & AutomationIdentityReader<Tx>;
  access: PlatformCoreAccess<Tx>; audit: PlatformCoreBusinessAudit<Tx>;
  authorize(tx: Tx, request: CrmLeadRequest): Promise<CrmLeadAccess & { revalidate(): Promise<void> }>;
  conversion?(tx: Tx, request: CrmLeadRequest, access: CrmLeadAccess): CrmLeadConversionParticipant;
  pendingRecordUploads?: CrmPendingRecordUploads<Tx>;
  /** 外层复用此事务时保留原观察，须在外层收据/审计之后再次核验。 */
  retainObservation?(revalidate: () => Promise<void>): void;
}): CrmLeadExecution {
  return { run: (request, work) => input.database.$transaction(async tx => {
    const access = await input.authorize(tx, request), { tenantId, userId } = access;
    if (tenantId !== request.principal.tenantId || userId !== request.principal.subjectId) throw new CrmError("denied", "线索事务主体不一致");
    // 同租户线索写入共用配置行锁，使列表与总数、来源判断与提交处于同一观察边界。
    const configuration = new PostgresCrmRepository(tx, tenantId, async () => { throw Error("Lead execution cannot write settings"); });
    await configuration.lockSettings();
    const members = new Map<string, { fingerprint: string; receiveTasks: boolean }>();
    const archiveObservations = new Set<string>();
    const canReceive = (permissions: string[]) => request.action === "handoff-history"
      ? hasEffectivePermission(permissions, "crm:lead:read") && permissions.includes("crm:lead:correct")
      : ["read", "update", "follow"].every(action => hasEffectivePermission(permissions, `crm:lead:${action}`));
    let restoredHistoryOwner: string | undefined;
    const member = async (id: string, receiveTasks = false) => {
      const user = await lockCrmServiceMember(tx, input.users, { tenantId, userId: CrmMemberIdSchema.parse(id) });
      const eligible = id === restoredHistoryOwner ? hasEffectivePermission(user.permissions, "crm:lead:read") && user.permissions.includes("crm:lead:correct") : canReceive(user.permissions);
      if (!["own", "all"].includes(user.dataScope) || !eligible)
        throw new CrmError("denied", "接收人缺少本次线索管理所需权限");
      if (receiveTasks && !["read", "process"].every(action => hasEffectivePermission(user.permissions, `crm:task:${action}`)))
        throw new CrmError("denied", "接收人缺少线索待办读取或处理权限");
      await input.access.requireMember(tx, user, CRM_CORE_ID);
      const [assignment] = await crmPlatformData(tx).readCrmMemberAssignment4<Array<{ revision: number | bigint }>>([tenantId, CRM_CORE_ID, id]);
      if (!assignment) throw new CrmError("denied", "接收人已失去 CRM 成员分配");
      return requestFingerprint([id, user.isActive, user.mustChangePassword, user.dataScope, [...user.permissions].sort(), String(assignment.revision)]);
    };
    const unit: CrmLeadUnit = {
      archivesAvailable: Boolean(input.pendingRecordUploads && access.leadArchivesAvailable),
      async archiveDependencies(id, now) {
        if (!["archive", "unarchive"].includes(request.action)) throw new CrmError("denied", "当前动作没有归档依赖观察用途");
        await requireCrmLeadArchiveDependencies(tx, tenantId, id, now, input.pendingRecordUploads);
        if (access.leadOutreachAvailable) await requireCrmLeadOutreachSettled(tx, tenantId, id, Boolean(access.leadOutreachDeliveryAvailable), Boolean(access.leadOutreachFeedbackAvailable), Boolean(access.leadOutreachTemplatesAvailable), Boolean(access.leadOutreachRunsAvailable));
        archiveObservations.add(id);
      },
      outreach(target) {
        if (!request.outreach || !access.leadOutreachAvailable || target.principal !== request.principal
          || target.action !== request.outreach.action || target.purpose !== request.purpose)
          throw new CrmError("denied", "当前事务没有线索触达用途");
        const parent = async () => {
          const lead = await unit.read(target.leadId);
          if (!lead || lead.ownerId !== userId) throw new CrmError("not_found", "线索触达不在当前本人范围");
          return lead;
        };
        const points = createPostgresCrmLeadContactPointUnit(tx, access, target.leadId, parent, input.audit);
        return createPostgresCrmLeadOutreachStore(tx, access, target, parent, points, input.audit);
      },
      conversion: request.conversion ? input.conversion?.(tx, request, access) : undefined,
      tasks(leadId, receiverId) {
        if (!(request.task || request.taskDisposition) || !access.leadTasksAvailable
          || receiverId && (!request.taskDisposition || !members.get(receiverId)?.receiveTasks))
          throw new CrmError("denied", "当前事务未授权线索待办或接收资格");
        return createPostgresCrmLeadTaskUnit(tx, access, leadId, async () => {
          const lead = await unit.read(leadId);
          if (!lead || lead.ownerId !== userId) throw new CrmError("not_found", "待办不在本人线索范围");
          return lead;
        }, input.audit, receiverId);
      },
      hasPendingTasks: access.leadTasksAvailable ? async leadId => {
        const [row] = await tx.$queryRaw<Array<{ count: number | bigint }>>`SELECT COUNT(*)::int AS count FROM "crm_lead_tasks"
          WHERE "tenant_id"=${tenantId} AND "lead_id"=${leadId} AND state='pending'`;
        if (!row || !Number.isSafeInteger(Number(row.count)) || Number(row.count) < 0) throw new CrmError("state_conflict", "线索待办计数不完整");
        return Number(row.count) > 0;
      } : undefined,
      contactPoints(leadId) {
        if (!request.contactPoint) throw new CrmError("denied", "当前线索事务不允许联系方式操作");
        return createPostgresCrmLeadContactPointUnit(tx, access, leadId, async () => {
          const lead = await unit.read(leadId);
          if (!lead || lead.ownerId !== userId) throw new CrmError("not_found", "线索联系方式不在当前本人范围");
          return lead;
        }, input.audit);
      },
      async qualifyContactPath(leadId, pointId, channel) {
        if (request.action !== "follow" || !request.contactPath || request.contactPath.pointId !== pointId || request.contactPath.channel !== channel)
          throw new CrmError("denied", "当前事务未授权此联系路径核定");
        const points = createPostgresCrmLeadContactPointUnit(tx, access, leadId, async () => {
          const lead = await unit.read(leadId); if (!lead || lead.ownerId !== userId) throw new CrmError("not_found", "联系路径不在本人线索范围"); return lead;
        }, input.audit);
        const lead = await points.lead(); if (lead.archived || !["new", "following"].includes(lead.state)) return;
        const current = await points.read(pointId); if (!current || current.point.retiredAt
          || (current.point.kind === "email") !== (channel === "email")
          || !current.point.preferences.some(p => p.channel === channel && p.purpose === "sales_follow_up" && p.decision === "allowed")
          || await points.hasHold(current, channel, "sales_follow_up")) return;
        return { pointRevision: current.point.revision };
      },
      async options() {
        const settings = await configuration.settings();
        if (!settings) throw new CrmError("not_initialized", "CRM 尚未完成配置");
        return { timeZone: settings.timeZone, sources: settings.sources.filter(source => source.active).map(({ id, name }) => ({ id, name })) };
      },
      async sourceActive(id) { return (await this.options()).sources.some(source => source.id === id); },
      async list(query: CrmLeadQuery) {
        if (query.scope === "tenant" && !access.readTenant) throw new CrmError("denied", "租户线索范围未获授权");
        const criteria = sql`FROM "crm_leads" WHERE "tenant_id"=${tenantId}
          ${query.scope === "own" ? sql`AND ${crmLeadReadPredicate(userId)}`
            : query.ownerId ? sql`AND "owner_id"=${query.ownerId}` : empty}
          ${query.includeArchived ? empty : sql`AND archived=FALSE`}
          ${query.state ? sql`AND state=${query.state}` : empty} ${query.sourceId ? sql`AND "source_id"=${query.sourceId}` : empty}
          ${query.search ? sql`AND strpos(name, ${query.search})>0` : empty}`;
        const rows = await tx.$queryRaw<Row[]>(sql`SELECT ${columns} ${criteria} ORDER BY id LIMIT ${query.limit} OFFSET ${query.offset}`);
        const [count] = await tx.$queryRaw<Array<{ total: number | bigint }>>(sql`SELECT COUNT(*)::int AS total ${criteria}`);
        if (!count || !Number.isSafeInteger(Number(count.total))) throw new CrmError("state_conflict", "线索计数读取不完整");
        return { rows: rows.map(row => decode(row, tenantId)), total: Number(count.total) };
      },
      async pool(query: CrmLeadPoolQuery) {
        if (!access.readPool) throw new CrmError("denied", "公海摘要读取未获授权");
        const criteria = sql`FROM "crm_leads" WHERE "tenant_id"=${tenantId} AND "owner_id" IS NULL AND state='new' AND archived=FALSE
          ${query.sourceId ? sql`AND "source_id"=${query.sourceId}` : empty} ${query.search ? sql`AND strpos(name, ${query.search})>0` : empty}`;
        const rows = await tx.$queryRaw<Array<{ id: string; name: string; kind: string; sourceId: string; summary: string; revision: number | bigint; createdAt: Date }>>(
          sql`SELECT id,name,kind,"source_id" AS "sourceId",LEFT(demand,240) AS summary,revision,"created_at" AS "createdAt"
            ${criteria} ORDER BY id LIMIT ${query.limit} OFFSET ${query.offset}`);
        const [count] = await tx.$queryRaw<Array<{ total: number | bigint }>>(sql`SELECT COUNT(*)::int AS total ${criteria}`);
        if (!count || !Number.isSafeInteger(Number(count.total))) throw new CrmError("state_conflict", "公海计数读取不完整");
        return { rows: rows.map(row => CrmLeadPoolEntrySchema.parse({ ...row, revision: Number(row.revision), createdAt: row.createdAt.toISOString() })), total: Number(count.total) };
      },
      async read(id) {
        const manage = ["assign", "return-pool", "restore"].includes(request.action);
        const scope = request.action === "claim" ? sql`"owner_id" IS NULL AND state='new' AND archived=FALSE`
          : ["archive", "unarchive"].includes(request.action) ? access.archiveTenant ? sql`TRUE`
            : sql`(CASE WHEN state='converted' THEN COALESCE("history_owner_id","owner_id") ELSE "owner_id" END)=${userId}`
          : ["correct", "handoff-history"].includes(request.action) ? sql`COALESCE("history_owner_id","owner_id")=${userId}`
          : request.action === "read" && access.readTenant || manage && access.assignTenant ? sql`TRUE`
          : request.action === "read" ? crmLeadReadPredicate(userId) : sql`"owner_id"=${userId}`;
        const [row] = await tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_leads" WHERE "tenant_id"=${tenantId} AND id=${id} AND ${scope} FOR UPDATE`);
        const lead = row ? decode(row, tenantId) : undefined;
        if (request.action === "unarchive" && lead?.state === "converted") restoredHistoryOwner = lead.historyOwnerId ?? lead.ownerId ?? undefined;
        return lead;
      },
      async insert(input) {
        const value = CrmLeadSchema.parse(input);
        if (value.tenantId !== tenantId || value.ownerId !== userId || value.state !== "new" || value.revision !== 1 || value.archived || value.historyOwnerId)
          throw new CrmError("denied", "线索创建不符合当前本人范围");
        const inserted = await tx.$executeRaw`INSERT INTO "crm_leads" ("tenant_id",id,"owner_id",state,archived,revision,name,kind,"source_id",demand,"created_at","updated_at",value)
          VALUES (${tenantId},${value.id},${value.ownerId},${value.state},${value.archived},${value.revision},${value.name},${value.kind},${value.sourceId},${value.demand},
            (CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
        if (inserted !== 1) throw new CrmError("state_conflict", "线索未保存");
      },
      async update(input, previous) {
        const value = CrmLeadSchema.parse(input);
        if (value.tenantId !== tenantId || value.id !== previous.id || value.revision !== previous.revision + 1
          || value.createdAt !== previous.createdAt || value.createdBy !== previous.createdBy || previous.archived || previous.state === "converted" || value.historyOwnerId)
          throw new CrmError("state_conflict", "线索变更不符合原对象及修订");
        if (access.leadOutreachAvailable && (value.ownerId !== previous.ownerId
          || value.state !== previous.state && ["invalid", "converted"].includes(value.state)))
          await requireCrmLeadOutreachSettled(tx, tenantId, previous.id, Boolean(access.leadOutreachDeliveryAvailable), Boolean(access.leadOutreachFeedbackAvailable), Boolean(access.leadOutreachTemplatesAvailable), Boolean(access.leadOutreachRunsAvailable));
        const changed = await tx.$executeRaw`UPDATE "crm_leads" SET "owner_id"=${value.ownerId},state=${value.state},revision=${value.revision},
          name=${value.name},kind=${value.kind},"source_id"=${value.sourceId},demand=${value.demand},"updated_at"=(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB)
          WHERE "tenant_id"=${tenantId} AND id=${value.id} AND "owner_id" IS NOT DISTINCT FROM ${previous.ownerId} AND state=${previous.state}
            AND revision=${previous.revision} AND archived=FALSE`;
        if (changed !== 1) throw new CrmError("revision_conflict", "线索已被领取、转交或修改");
      },
      async noteCorrection(input, previous) {
        const value = CrmLeadSchema.parse(input);
        if (request.action !== "correct" || (previous.historyOwnerId ?? previous.ownerId) !== userId || previous.tenantId !== tenantId || previous.archived
          || previous.state !== "converted" || !previous.conversionId || value.updatedBy !== userId || value.revision !== previous.revision + 1
          || requestFingerprint({ ...value, revision: previous.revision, updatedAt: previous.updatedAt, updatedBy: previous.updatedBy }) !== requestFingerprint(previous))
          throw new CrmError("state_conflict", "纠错说明不能改写线索事实、归属或原转化结果");
        await lockOriginalConversion(tx, tenantId, previous);
        const changed = await tx.$executeRaw`UPDATE "crm_leads" SET revision=${value.revision},"updated_at"=(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB)
          WHERE "tenant_id"=${tenantId} AND id=${value.id} AND COALESCE("history_owner_id","owner_id")=${userId}
            AND state='converted' AND revision=${previous.revision} AND archived=FALSE`;
        if (changed !== 1) throw new CrmError("revision_conflict", "线索历史在纠错提交前变化");
      },
      async setArchived(inputValue, previous) {
        const value = CrmLeadSchema.parse(inputValue), managerId = previous.state === "converted" ? previous.historyOwnerId ?? previous.ownerId : previous.ownerId;
        if (!["archive", "unarchive"].includes(request.action) || previous.tenantId !== tenantId || value.updatedBy !== userId
          || !archiveObservations.has(previous.id) || previous.archived === value.archived || value.archived !== (request.action === "archive") || value.revision !== previous.revision + 1
          || managerId !== userId && !access.archiveTenant
          || value.ownerId !== previous.ownerId && (request.action !== "unarchive" || !access.assign || previous.state === "converted")
          || requestFingerprint({ ...value, ownerId: previous.ownerId, archived: previous.archived, revision: previous.revision, updatedAt: previous.updatedAt, updatedBy: previous.updatedBy }) !== requestFingerprint(previous)
          || request.action === "unarchive" && (!members.has(previous.state === "converted" ? managerId ?? "" : value.ownerId ?? "")))
          throw new CrmError("state_conflict", "归档不能改写原线索状态、转化映射或未经核定的归属");
        if (previous.state === "converted") await lockOriginalConversion(tx, tenantId, previous);
        const changed = await tx.$executeRaw`UPDATE "crm_leads" SET archived=${value.archived},"owner_id"=${value.ownerId},revision=${value.revision},
          "updated_at"=(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB) WHERE "tenant_id"=${tenantId} AND id=${previous.id}
          AND "owner_id" IS NOT DISTINCT FROM ${previous.ownerId} AND "history_owner_id" IS NOT DISTINCT FROM ${previous.historyOwnerId ?? null} AND state=${previous.state}
          AND archived=${previous.archived} AND revision=${previous.revision}`;
        if (changed !== 1) throw new CrmError("revision_conflict", "线索归档状态或当前归属在提交前变化");
      },
      async handoffHistory(input, previous) {
        const value = CrmLeadSchema.parse(input), { historyOwnerId: _old, ...before } = previous,
          { historyOwnerId: _new, ...after } = value;
        if (request.action !== "handoff-history" || previous.tenantId !== tenantId || previous.archived || previous.state !== "converted"
          || !previous.conversionId || (previous.historyOwnerId ?? previous.ownerId) !== userId || value.updatedBy !== userId
          || value.revision !== previous.revision + 1 || !value.historyOwnerId || value.historyOwnerId === userId || !members.has(value.historyOwnerId)
          || requestFingerprint({ ...after, revision: before.revision, updatedAt: before.updatedAt, updatedBy: before.updatedBy }) !== requestFingerprint(before))
          throw new CrmError("state_conflict", "历史管理交接不能改销售归属、原事实或转化映射");
        await lockOriginalConversion(tx, tenantId, previous);
        if (access.leadOutreachAvailable) await requireCrmLeadOutreachSettled(tx, tenantId, previous.id, Boolean(access.leadOutreachDeliveryAvailable), Boolean(access.leadOutreachFeedbackAvailable), Boolean(access.leadOutreachTemplatesAvailable), Boolean(access.leadOutreachRunsAvailable));
        const changed = await tx.$executeRaw`UPDATE "crm_leads" SET "history_owner_id"=${value.historyOwnerId},revision=${value.revision},
          "updated_at"=(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB) WHERE "tenant_id"=${tenantId} AND id=${value.id}
          AND COALESCE("history_owner_id","owner_id")=${userId} AND state='converted' AND archived=FALSE AND revision=${previous.revision}`;
        if (changed !== 1) throw new CrmError("revision_conflict", "历史管理归属在提交前变化");
      },
      async append(input) {
        const value = CrmLeadVersionSchema.parse(input);
        if (["archived", "unarchived"].includes(value.action) && (!value.reason || value.actorId !== userId
          || request.action !== (value.action === "archived" ? "archive" : "unarchive") || value.lead.archived !== (value.action === "archived")))
          throw new CrmError("state_conflict", "归档版本缺少原状态、专门动作或原因");
        if ((value.action === "correction-noted") !== Boolean(value.correction)
          || value.correction && (request.action !== "correct" || value.lead.state !== "converted" || value.lead.conversionId !== value.correction.conversionId
            || (value.lead.historyOwnerId ?? value.lead.ownerId) !== userId || !value.reason)) throw new CrmError("state_conflict", "纠错版本缺少专门动作、原转化或依据");
        if ((value.action === "history-handed-over") !== Boolean(value.historyHandoff)
          || value.historyHandoff && (request.action !== "handoff-history" || value.lead.state !== "converted" || value.lead.archived || !value.reason
            || value.historyHandoff.fromId !== userId || value.historyHandoff.toId !== value.lead.historyOwnerId
            || value.historyHandoff.conversionId !== value.lead.conversionId || value.historyHandoff.toId === userId))
          throw new CrmError("state_conflict", "历史交接版本缺少原管理归属、接收人或依据");
        const written = await tx.$executeRaw`INSERT INTO "crm_lead_versions" ("tenant_id","lead_id",revision,value)
          VALUES (${tenantId},${value.lead.id},${value.lead.revision},CAST(${JSON.stringify(value)} AS JSONB))`;
        if (written !== 1) throw new CrmError("state_conflict", "线索原版本未保存");
      },
      async history(id, before, limit) {
        const rows = await tx.$queryRaw<Array<{ revision: number | bigint; value: unknown }>>(sql`SELECT revision,value FROM "crm_lead_versions"
          WHERE "tenant_id"=${tenantId} AND "lead_id"=${id} ${before ? sql`AND revision<${before}` : empty} ORDER BY revision DESC LIMIT ${limit}`);
        return rows.map(row => { const version = CrmLeadVersionSchema.parse(json(row.value));
          if (version.lead.id !== id || version.lead.tenantId !== tenantId || version.lead.revision !== Number(row.revision))
            throw new CrmError("state_conflict", "线索历史关联不一致"); return version; });
      },
      async member(id, receiveTasks = false) {
        const required = receiveTasks || members.get(id)?.receiveTasks === true;
        members.set(id, { fingerprint: await member(id, required), receiveTasks: required });
      },
      async candidates(query) {
        let after = query.after ?? "", scanned = 0;
        const found: Array<{ memberId: string; displayName: string }> = [];
        while (scanned < 1000 && found.length <= query.limit) {
          const rows = await crmPlatformData(tx).readAvailableCrmMembers3<Array<{ id: string }>>([CRM_CORE_ID, tenantId, after, query.search ?? ""]);
          for (const row of rows) {
            scanned++; after = row.id; const user = await input.users.findUserById(row.id, tx);
            if (user && user.id === row.id && user.tenantId === tenantId && user.isActive && !user.isSaasAdmin && !user.mustChangePassword
              && ["own", "all"].includes(user.dataScope) && canReceive(user.permissions)
              && (!request.taskDisposition || ["read", "process"].every(action => hasEffectivePermission(user.permissions, `crm:task:${action}`)))
              && (request.action !== "handoff-history" || user.id !== userId))
              found.push({ memberId: user.id, displayName: user.displayName });
            if (found.length > query.limit) break;
          }
          if (rows.length < 100) break;
        }
        if (scanned >= 1000 && found.length <= query.limit) throw new CrmError("state_conflict", "接收人范围过大，请缩小姓名查询");
        const rows = found.slice(0, query.limit); return { rows, next: found.length > query.limit ? rows.at(-1)?.memberId : undefined };
      },
      async original(operationId) {
        const [row] = await tx.$queryRaw<Array<{ actorId: string; leadId: string; fingerprint: string; result: unknown }>>`
          SELECT "actor_id" AS "actorId","lead_id" AS "leadId",fingerprint,result FROM "crm_lead_operations" WHERE "tenant_id"=${tenantId} AND "operation_id"=${operationId}`;
        if (!row) return; const receipt = CrmLeadReceiptSchema.parse(json(row.result));
        if (receipt.operationId !== operationId || receipt.leadId !== row.leadId) throw new CrmError("state_conflict", "线索原收据关联不一致");
        return { actorId: CrmMemberIdSchema.parse(row.actorId), fingerprint: row.fingerprint, receipt };
      },
      async save(original) {
        const { actorId, fingerprint, receipt } = original;
        const written = await tx.$executeRaw`INSERT INTO "crm_lead_operations" ("tenant_id","operation_id","lead_id","actor_id",fingerprint,result)
          VALUES (${tenantId},${receipt.operationId},${receipt.leadId},${actorId},${fingerprint},CAST(${JSON.stringify(receipt)} AS JSONB))`;
        if (written !== 1) throw new CrmError("state_conflict", "线索原收据未保存");
        await input.audit.recordCoreBusinessReceipt(tx, { tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-lead",
          targetId: receipt.leadId, operationId: receipt.operationId, revision: receipt.revision, fingerprint, state: receipt.action });
      }
    };
    const result = await work(unit, access);
    const revalidate = async () => {
      for (const [id, value] of members) if (await member(id, value.receiveTasks) !== value.fingerprint)
        throw new CrmError("denied", "线索提交前接收资格已变化");
      await unit.conversion?.revalidate(); await access.revalidate();
    };
    input.retainObservation?.(revalidate); await revalidate(); return result;
  }, { isolationLevel: "ReadCommitted", ...(request.conversion || request.taskDisposition ? { timeout: 30_000 } : {}) }) };
}
