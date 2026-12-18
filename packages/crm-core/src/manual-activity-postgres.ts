/** 主关联锁贯穿活动、版本、原操作和审计，不借活动作者身份扩大访问范围。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CRM_CORE_ID, CrmError, CrmIdSchema, CrmMemberIdSchema } from "./contracts";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { isCrmCustomerOrigin, resolveCrmCustomerId } from "./customer-merge-location";
import { lockCrmOpportunityParent } from "./opportunity-postgres";
import { lockCrmLeadParent } from "./lead-postgres";
import { CrmManualActivitySchema, CrmManualActivityScopeSchema, CrmManualActivityReceiptSchema, CrmManualActivityVersionSchema,
  type CrmManualActivity, type CrmManualActivityScope, type CrmManualActivityQuery, type CrmManualActivityVersion } from "./manual-activity-contracts";
import type { CrmManualActivityExecution, CrmManualActivityRequest, CrmManualActivityUnit, CrmOriginalActivity } from "./manual-activity-service";

type ActivityRow = { id: string; revision: number | bigint; occurredAt: Date; revoked: boolean | number | bigint; value: unknown };
const json = (data: unknown) => typeof data === "string" ? JSON.parse(data) : data;

class PostgresCrmManualActivities implements CrmManualActivityUnit {
  constructor(private readonly tx: CoreHostSqlTransaction, private readonly tenantId: string,
    private readonly scope: CrmManualActivityScope, private readonly audit: (value: CrmOriginalActivity) => Promise<void>) {}

  private checked(input: unknown) {
    const value = CrmManualActivitySchema.parse(json(input));
    if (value.scope.objectType !== this.scope.objectType || value.scope.objectId !== this.scope.objectId)
      throw new CrmError("denied", "活动主关联不一致");
    return value;
  }

  private decode(row: ActivityRow) {
    const value = this.checked(row.value);
    if (value.id !== row.id || value.revision !== Number(row.revision)
      || value.occurredAt !== row.occurredAt.toISOString() || value.revoked !== Boolean(row.revoked))
      throw new CrmError("state_conflict", "活动持久化状态不一致");
    return value;
  }

  async list(query: CrmManualActivityQuery, limit: number) {
    const cursor = query.before && { ...query.before, date: new Date(query.before.occurredAt) };
    const rows = await this.tx.$queryRaw<ActivityRow[]>(sql`
      SELECT id,revision,"occurred_at" AS "occurredAt",revoked,value FROM "crm_manual_activities"
      WHERE "tenant_id"=${this.tenantId} AND "object_type"=${this.scope.objectType} AND "object_id"=${this.scope.objectId}
      ${query.includeRevoked ? empty : sql`AND revoked=FALSE`}
      ${cursor ? sql`AND ("occurred_at"<(CAST(${cursor.date} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR ("occurred_at"=(CAST(${cursor.date} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${cursor.id}))` : empty}
      ORDER BY "occurred_at" DESC,id DESC LIMIT ${limit}`);
    return rows.map(row => this.decode(row));
  }

  async read(id: string) {
    const rows = await this.tx.$queryRaw<ActivityRow[]>`SELECT id,revision,"occurred_at" AS "occurredAt",revoked,value
      FROM "crm_manual_activities" WHERE "tenant_id"=${this.tenantId} AND "object_type"=${this.scope.objectType}
      AND "object_id"=${this.scope.objectId} AND id=${id} FOR UPDATE`;
    return rows[0] ? this.decode(rows[0]) : undefined;
  }

  async history(id: string, before: number | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ revision: number | bigint; value: unknown }>>(sql`
      SELECT revision,value FROM "crm_manual_activity_versions" WHERE "tenant_id"=${this.tenantId} AND "activity_id"=${id}
      ${before === undefined ? empty : sql`AND revision<${before}`} ORDER BY revision DESC LIMIT ${limit}`);
    return Promise.all(rows.map(async row => {
      const version = CrmManualActivityVersionSchema.parse(json(row.value)), record = version.activity;
      const same = record.scope.objectType === this.scope.objectType && (record.scope.objectId === this.scope.objectId
        || this.scope.objectType === "customer" && await isCrmCustomerOrigin(this.tx, this.tenantId, record.scope.objectId, this.scope.objectId));
      if (!same) throw new CrmError("state_conflict", "活动历史主关联与原合并映射不一致");
      if (record.id !== id || record.revision !== Number(row.revision))
        throw new CrmError("state_conflict", "活动历史修订不一致");
      return version;
    }));
  }

  async insert(input: CrmManualActivity) {
    const row = this.checked(input);
    const changed = await this.tx.$executeRaw`INSERT INTO "crm_manual_activities" ("tenant_id",id,"object_type","object_id","occurred_at",revoked,revision,value)
      VALUES (${this.tenantId},${row.id},${row.scope.objectType},${row.scope.objectId},(CAST(${new Date(row.occurredAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),${row.revoked},
        ${row.revision},CAST(${JSON.stringify(row)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("state_conflict", "销售活动未保存");
  }

  async update(input: CrmManualActivity, expectedRevision: number) {
    const row = this.checked(input);
    const changed = await this.tx.$executeRaw`UPDATE "crm_manual_activities" SET revision=${row.revision},revoked=${row.revoked},value=CAST(${JSON.stringify(row)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "object_type"=${row.scope.objectType} AND "object_id"=${row.scope.objectId} AND id=${row.id}
      AND revision=${expectedRevision} AND revoked=FALSE`;
    if (changed !== 1) throw new CrmError("revision_conflict", "销售活动在提交前变化");
  }

  async append(input: CrmManualActivityVersion) {
    const version = CrmManualActivityVersionSchema.parse(input), row = this.checked(version.activity);
    const changed = await this.tx.$executeRaw`INSERT INTO "crm_manual_activity_versions" ("tenant_id","activity_id",revision,value)
      VALUES (${this.tenantId},${row.id},${row.revision},CAST(${JSON.stringify(version)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("state_conflict", "原活动版本未保存");
  }

  async original(operationId: string) {
    const rows = await this.tx.$queryRaw<Array<{ activityId: string; actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "activity_id" AS "activityId","actor_id" AS "actorId",fingerprint,result FROM "crm_manual_activity_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!rows[0]) return;
    const { activityId, actorId, fingerprint, result } = rows[0], receipt = CrmManualActivityReceiptSchema.parse(json(result));
    if (receipt.operationId !== operationId || receipt.id !== activityId)
      throw new CrmError("state_conflict", "原活动操作记录不一致");
    return { actorId: CrmMemberIdSchema.parse(actorId), fingerprint, receipt };
  }
  async acceptsReceiptScope(scope: CrmManualActivityScope) {
    return scope.objectType === this.scope.objectType && (scope.objectId === this.scope.objectId
      || this.scope.objectType === "customer" && await isCrmCustomerOrigin(this.tx, this.tenantId, scope.objectId, this.scope.objectId));
  }

  async save(value: CrmOriginalActivity) {
    const { receipt, actorId, fingerprint } = value;
    const changed = await this.tx.$executeRaw`INSERT INTO "crm_manual_activity_operations" ("tenant_id","operation_id","activity_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.id},${actorId},${fingerprint},CAST(${JSON.stringify(receipt)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("state_conflict", "原活动收据未保存");
    await this.audit(value);
  }
}

async function lockActivityScope<Tx extends PlatformCoreTransaction>(tx: Tx, tenantId: string, userId: string,
  scope: CrmManualActivityScope, mutation: boolean, includeArchived: boolean, projectionAvailable = false) {
  if (scope.objectType === "lead") {
    await lockCrmLeadParent(tx, tenantId, userId, scope.objectId, mutation, includeArchived);
    return;
  }
  const customer = scope.objectType === "opportunity"
    ? await lockCrmOpportunityParent(tx, tenantId, userId, scope.objectId, mutation, projectionAvailable)
    : await new PostgresCrmCustomerRepository(tx, tenantId, async () => { throw Error("Activity cannot write customer"); })
        .customer(scope.objectId, userId);
  if (!customer || (scope.objectType === "customer" && customer.id !== scope.objectId)
    || (customer.archived && (mutation || !includeArchived)))
    throw new CrmError("not_found", "当前活动主关联不可访问");
}

/** 原主关联权威已锁定后，研究参加者复用同一活动解码与行锁，再按研究合同投影。 */
export function readCrmManualActivityContext(tx: CoreHostSqlTransaction, tenantId: string, scope: CrmManualActivityScope, id: string) {
  return new PostgresCrmManualActivities(tx, tenantId, scope, async () => { throw new CrmError("denied", "研究不能写入活动"); }).read(id);
}

/** 只用活动编号定位候选主关联。沿原写入锁顺序锁客户、商机、活动并再次核关联。 */
export async function lockCrmManualActivityAttachment<Tx extends PlatformCoreTransaction>(tx: Tx, input: {
  tenantId: string; userId: string; activityId: string; mutation: boolean; opportunityReadable: boolean; opportunityProjections?: boolean; leadReadable?: boolean;
}) {
  const { tenantId, userId, mutation, opportunityReadable } = input, activityId = CrmIdSchema.parse(input.activityId);
  const [row] = await tx.$queryRaw<Array<{ objectType: string; objectId: string }>>`
    SELECT "object_type" AS "objectType","object_id" AS "objectId" FROM "crm_manual_activities"
    WHERE "tenant_id"=${tenantId} AND id=${activityId}`;
  if (!row) throw new CrmError("not_found", "当前活动不可访问");
  const scope = CrmManualActivityScopeSchema.parse(row);
  if (scope.objectType === "opportunity" && !opportunityReadable || scope.objectType === "lead" && !input.leadReadable)
    throw new CrmError("not_found", "当前活动不可访问");
  await lockActivityScope(tx, tenantId, userId, scope, mutation, true, input.opportunityProjections === true);
  const store = new PostgresCrmManualActivities(tx, tenantId, scope, async () => { throw Error("Attachment cannot write activity"); });
  const activity = await store.read(activityId);
  if (!activity || (activity.revoked && mutation)) throw new CrmError("not_found", "当前状态不允许此活动附件操作");
  return activity;
}

export function createPostgresCrmManualActivityExecution<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; audit: PlatformCoreBusinessAudit<Tx>;
  authorize(tx: Tx, request: CrmManualActivityRequest): Promise<{ tenantId: string; userId: string; opportunityProjections?: boolean; revalidate(): Promise<void> }>;
}): CrmManualActivityExecution {
  return { run: (request, work) => input.database.$transaction(async tx => {
    const lease = await input.authorize(tx, request), { principal } = request;
    let scope = request.scope;
    if (request.purpose === "original_receipt" && scope.objectType === "customer") {
      const currentId = await resolveCrmCustomerId(tx, lease.tenantId, scope.objectId);
      if (!currentId) throw new CrmError("not_found", "原活动关联的最终客户不可读"); scope = { ...scope, objectId: currentId };
    }
    if (lease.userId !== principal.subjectId || lease.tenantId !== principal.tenantId)
      throw new CrmError("denied", "活动当前主体不一致");
    await lockActivityScope(tx, lease.tenantId, lease.userId, scope, request.action !== "read", request.includeArchived === true, lease.opportunityProjections === true);
    const store = new PostgresCrmManualActivities(tx, lease.tenantId, scope, ({ actorId, receipt, fingerprint }) =>
      input.audit.recordCoreBusinessReceipt(tx, { tenantId: lease.tenantId, userId: actorId, coreId: CRM_CORE_ID,
        targetType: "crm-manual-activity", targetId: receipt.id, operationId: receipt.operationId, revision: receipt.revision,
        fingerprint, state: receipt.action }));
    const result = await work(store);
    await lease.revalidate();
    return result;
  }, { isolationLevel: "ReadCommitted" }) };
}
