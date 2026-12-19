/** CRM活动/待办与原操作持久化；只执行参数化SQL，不自行开第二连接或写公共业务表。 */
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError } from "./contracts";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { CrmActivitySchema, CrmFollowUpTaskSchema, CrmTimelineReceiptSchema,
  type CrmActivity, type CrmFollowUpTask } from "./timeline-contracts";
import type { CrmStoredTimelineReceipt, CrmTimelineContext, CrmTimelineRequest, CrmTimelineExecution,
  CrmTimelineStore, CrmTimelineAccess } from "./timeline-service";

const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
export class PostgresCrmTimelineStore<Tx extends CoreHostSqlTransaction> implements CrmTimelineStore {
  readonly customers: PostgresCrmCustomerRepository<Tx>;
  constructor(readonly tx: Tx, readonly tenantId: string, private readonly audit: (receipt: CrmStoredTimelineReceipt) => Promise<void>) {
    this.customers = new PostgresCrmCustomerRepository(tx, tenantId, async () => { throw new Error("timeline_cannot_write_customer"); });
  }
  customer(id: string, ownerId: string) { return this.customers.customer(id, ownerId); }
  async activity(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_activities"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} FOR UPDATE`;
    return rows[0] ? this.own(CrmActivitySchema.parse(json(rows[0].value))) : undefined;
  }
  async task(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_followup_tasks"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} FOR UPDATE`;
    return rows[0] ? this.own(CrmFollowUpTaskSchema.parse(json(rows[0].value))) : undefined;
  }
  async list(customerId: string, offset: number, limit: number) {
    const activities = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_activities"
      WHERE "tenant_id"=${this.tenantId} AND "customer_id"=${customerId} ORDER BY id LIMIT ${limit + 1} OFFSET ${offset}`;
    const tasks = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_followup_tasks"
      WHERE "tenant_id"=${this.tenantId} AND "customer_id"=${customerId} ORDER BY id LIMIT ${limit + 1} OFFSET ${offset}`;
    return { activities: activities.slice(0, limit).map(row => this.own(CrmActivitySchema.parse(json(row.value)))),
      tasks: tasks.slice(0, limit).map(row => this.own(CrmFollowUpTaskSchema.parse(json(row.value)))),
      nextOffset: activities.length > limit || tasks.length > limit ? offset + limit : null };
  }
  async recordActivity(value: CrmActivity) {
    const activity = this.own(CrmActivitySchema.parse(value));
    await this.tx.$executeRaw`INSERT INTO "crm_activities" ("tenant_id",id,"customer_id","collaboration_id","source_event_id",revision,value)
      VALUES (${this.tenantId},${activity.id},${activity.customerId},${activity.collaborationId},${activity.source.eventId},
        ${activity.revision},CAST(${JSON.stringify(activity)} AS JSONB))`;
  }
  async createTask(value: CrmFollowUpTask) {
    const task = this.own(CrmFollowUpTaskSchema.parse(value));
    await this.tx.$executeRaw`INSERT INTO "crm_followup_tasks" ("tenant_id",id,"customer_id","activity_id","collaboration_id","assignee_id",state,"due_at",revision,value)
      VALUES (${this.tenantId},${task.id},${task.customerId},${task.activityId},${task.collaborationId},${task.assigneeId},
        ${task.state},(CAST(${new Date(task.dueAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),${task.revision},CAST(${JSON.stringify(task)} AS JSONB))`;
  }
  async receipt(operationId: string): Promise<CrmStoredTimelineReceipt | undefined> {
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId",fingerprint,result FROM "crm_timeline_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!rows[0]) return;
    return { ...CrmTimelineReceiptSchema.parse(json(rows[0].result)), tenantId: this.tenantId, actorId: rows[0].actorId, fingerprint: rows[0].fingerprint };
  }
  async saveReceipt(value: CrmStoredTimelineReceipt) {
    this.own(value);
    const result = CrmTimelineReceiptSchema.parse({ operationId: value.operationId, action: value.action,
      customerId: value.customerId, objectId: value.objectId, revision: value.revision });
    await this.tx.$executeRaw`INSERT INTO "crm_timeline_operations" ("tenant_id","operation_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${value.operationId},${value.actorId},${value.fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
    await this.audit(value);
  }
  private own<T extends { tenantId: string }>(value: T): T {
    if (value.tenantId !== this.tenantId) throw new CrmError("denied", "CRM活动或待办不属于当前租户");
    return value;
  }
}
export interface CrmTimelinePostgresAuthority<Tx extends CoreHostSqlTransaction> {
  withCurrent<T>(transaction: Tx, request: CrmTimelineRequest, work: (access: CrmTimelineAccess) => Promise<T>): Promise<T>;
  audit(transaction: Tx, receipt: CrmStoredTimelineReceipt): Promise<void>;
  context(transaction: Tx, request: CrmTimelineRequest, access: CrmTimelineAccess): Omit<CrmTimelineContext, "store" | "access">;
}
export function createPostgresCrmTimelineExecution<Tx extends CoreHostSqlTransaction>(database: CoreHostSqlClient<Tx>,
  authority: CrmTimelinePostgresAuthority<Tx>): CrmTimelineExecution<Tx> {
  const join: CrmTimelineExecution<Tx>["join"] = (transaction, request, work) => {
    if (!transaction || "$transaction" in transaction) throw new Error("timeline_requires_original_transaction");
    return authority.withCurrent(transaction, request, access => work({ access,
      store: new PostgresCrmTimelineStore(transaction, access.tenantId, receipt => authority.audit(transaction, receipt)),
      ...authority.context(transaction, request, access) }));
  };
  return { join, run(request, work) {
    if (request.authentication !== "session") throw new CrmError("denied", "后台委托只接受正式原事务参加者");
    return database.$transaction(transaction => join(transaction, request, work), { isolationLevel: "ReadCommitted" });
  } };
}
