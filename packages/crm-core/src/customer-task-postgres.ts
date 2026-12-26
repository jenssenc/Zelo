/** 客户待办、修订、收据和审计共用当前主体及客户行锁，归属与归档在释放前核定。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CRM_CORE_ID, CrmError, CrmMemberIdSchema, type CrmRenewalCheck } from "./contracts";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { isCrmCustomerOrigin, resolveCrmCustomerId } from "./customer-merge-location";
import { CrmCustomerTaskSchema, CrmCustomerTaskReceiptSchema, CrmCustomerTaskVersionSchema,
  type CrmCustomerTask, type CrmCustomerTaskVersion, type CrmCustomerTaskQuery } from "./customer-task-contracts";
import { CrmCustomerTaskService, type CrmCustomerTaskExecution, type CrmCustomerTaskRequest,
  type CrmCustomerTaskUnit, type CrmOriginalCustomerTask } from "./customer-task-service";

type TaskRow = { id: string; assigneeId: string; state: string; revision: number | bigint; dueAt: Date; value: unknown };
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
class PostgresCrmCustomerTasks implements CrmCustomerTaskUnit {
  constructor(private readonly tx: CoreHostSqlTransaction, private readonly tenantId: string,
    private readonly customerId: string, private readonly userId: string, private readonly audit: (value: CrmOriginalCustomerTask) => Promise<void>,
    readonly verifyRenewal?: CrmCustomerTaskUnit["verifyRenewal"]) {}
  private checked(input: unknown) {
    const task = CrmCustomerTaskSchema.parse(json(input));
    if (task.customerId !== this.customerId || task.state === "pending" && task.assigneeId !== this.userId)
      throw new CrmError("denied", "待办不属于当前获权客户和处理人");
    if ((task.state === "pending") === Boolean(task.resolution))
      throw new CrmError("state_conflict", "待办状态与处置依据不一致");
    return task;
  }
  private decode(row: TaskRow) {
    const task = this.checked(row.value);
    if (task.id !== row.id || task.assigneeId !== row.assigneeId || task.state !== row.state
      || task.revision !== Number(row.revision) || task.dueAt !== row.dueAt.toISOString())
      throw new CrmError("state_conflict", "待办持久化状态不一致");
    return task;
  }
  async list(query: CrmCustomerTaskQuery, limit: number) {
    const cursor = query.after;
    const rows = await this.tx.$queryRaw<TaskRow[]>(sql`SELECT id,"assignee_id" AS "assigneeId",state,revision,"due_at" AS "dueAt",value
      FROM "crm_customer_tasks" WHERE "tenant_id"=${this.tenantId} AND "customer_id"=${this.customerId} AND (state<>'pending' OR "assignee_id"=${this.userId})
      ${query.state === "all" ? empty : sql`AND state=${query.state}`}
      ${query.dueBefore ? sql`AND "due_at"<(CAST(${new Date(query.dueBefore)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC')` : empty}
      ${cursor ? sql`AND ("due_at">(CAST(${new Date(cursor.dueAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR ("due_at"=(CAST(${new Date(cursor.dueAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id>${cursor.id}))` : empty}
      ORDER BY "due_at",id LIMIT ${limit}`);
    return rows.map(row => this.decode(row));
  }
  async pendingCount() {
    const rows = await this.tx.$queryRaw<Array<{ count: number | bigint }>>`SELECT COUNT(*)::int AS count FROM "crm_customer_tasks"
      WHERE "tenant_id"=${this.tenantId} AND "customer_id"=${this.customerId} AND state='pending'`;
    if (rows.length !== 1 || !Number.isSafeInteger(Number(rows[0].count)) || Number(rows[0].count) < 0)
      throw new CrmError("state_conflict", "客户待办计数不完整");
    return Number(rows[0].count);
  }
  async read(id: string) {
    const rows = await this.tx.$queryRaw<TaskRow[]>`SELECT id,"assignee_id" AS "assigneeId",state,revision,"due_at" AS "dueAt",value
      FROM "crm_customer_tasks" WHERE "tenant_id"=${this.tenantId} AND "customer_id"=${this.customerId}
      AND (state<>'pending' OR "assignee_id"=${this.userId}) AND id=${id} FOR UPDATE`;
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async history(id: string, before: number | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ revision: number | bigint; value: unknown }>>(sql`SELECT revision,value
      FROM "crm_customer_task_versions" WHERE "tenant_id"=${this.tenantId} AND "task_id"=${id}
      ${before === undefined ? empty : sql`AND revision<${before}`} ORDER BY revision DESC LIMIT ${limit}`);
    return Promise.all(rows.map(async row => {
      const version = CrmCustomerTaskVersionSchema.parse(json(row.value));
      if (version.task.id !== id || !await isCrmCustomerOrigin(this.tx, this.tenantId, version.task.customerId, this.customerId) || version.task.revision !== Number(row.revision))
        throw new CrmError("state_conflict", "待办历史修订不一致");
      return version;
    }));
  }
  async insert(input: CrmCustomerTask) {
    const task = this.checked(input);
    if (task.revision !== 1 || task.state !== "pending") throw new CrmError("state_conflict", "仅可新建未完待办");
    const changed = await this.tx.$executeRaw`INSERT INTO "crm_customer_tasks" ("tenant_id",id,"customer_id","assignee_id",state,revision,"due_at",value)
      VALUES (${this.tenantId},${task.id},${task.customerId},${task.assigneeId},${task.state},${task.revision},(CAST(${new Date(task.dueAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(task)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("state_conflict", "客户待办未保存");
  }
  async update(input: CrmCustomerTask, expectedRevision: number) {
    const task = this.checked(input);
    if (task.revision !== expectedRevision + 1) throw new CrmError("revision_conflict", "待办修订无效");
    const changed = await this.tx.$executeRaw`UPDATE "crm_customer_tasks" SET state=${task.state},revision=${task.revision},"due_at"=(CAST(${new Date(task.dueAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(task)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "customer_id"=${this.customerId} AND "assignee_id"=${this.userId} AND id=${task.id}
      AND state='pending' AND revision=${expectedRevision}`;
    if (changed !== 1) throw new CrmError("revision_conflict", "客户待办在提交前变化");
  }
  async append(input: CrmCustomerTaskVersion) {
    const version = CrmCustomerTaskVersionSchema.parse(input), task = this.checked(version.task);
    const changed = await this.tx.$executeRaw`INSERT INTO "crm_customer_task_versions" ("tenant_id","task_id",revision,value)
      VALUES (${this.tenantId},${task.id},${task.revision},CAST(${JSON.stringify(version)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("state_conflict", "待办原版本未保存");
  }
  async original(operationId: string) {
    const rows = await this.tx.$queryRaw<Array<{ taskId: string; actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "task_id" AS "taskId","actor_id" AS "actorId",fingerprint,result FROM "crm_customer_task_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!rows[0]) return;
    const { taskId, actorId, fingerprint, result } = rows[0], receipt = CrmCustomerTaskReceiptSchema.parse(json(result));
    if (receipt.operationId !== operationId || receipt.taskId !== taskId) throw new CrmError("state_conflict", "原待办收据不一致");
    return { actorId: CrmMemberIdSchema.parse(actorId), fingerprint, receipt };
  }
  acceptsReceiptCustomer(customerId: string) { return isCrmCustomerOrigin(this.tx, this.tenantId, customerId, this.customerId); }
  async save(value: CrmOriginalCustomerTask) {
    const { receipt, actorId, fingerprint } = value;
    const changed = await this.tx.$executeRaw`INSERT INTO "crm_customer_task_operations" ("tenant_id","operation_id","task_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.taskId},${actorId},${fingerprint},CAST(${JSON.stringify(receipt)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("state_conflict", "原待办操作未保存");
    await this.audit(value);
  }
}
/** 只供已持有原客户权威的研究参加者读取；沿原处理人谓词及解码，不另开事务。 */
export function readCrmCustomerTaskContext(tx: CoreHostSqlTransaction, tenantId: string, customerId: string, userId: string, id: string) {
  return new PostgresCrmCustomerTasks(tx, tenantId, customerId, userId, async () => { throw new CrmError("denied", "研究不能写入待办"); }).read(id);
}

export interface CrmCustomerTaskPostgresAuthority<Tx extends PlatformCoreTransaction> {
  audit: PlatformCoreBusinessAudit<Tx>;
  verifyRenewalOn?(tx: Tx, principal: CrmCustomerTaskRequest["principal"], customerId: string, check: CrmRenewalCheck): Promise<void>;
  authorize(tx: Tx, request: CrmCustomerTaskRequest): Promise<{ tenantId: string; userId: string; revalidate(): Promise<void> }>;
}
/** 与普通HTTP共用同一事务体；加入者不能跳过原CRM授权、本人客户、收据和审计。 */
async function runCustomerTaskOn<Tx extends PlatformCoreTransaction, T>(input: CrmCustomerTaskPostgresAuthority<Tx>,
  tx: Tx, request: CrmCustomerTaskRequest, work: (unit: CrmCustomerTaskUnit) => Promise<T>): Promise<T> {
    if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
      throw new CrmError("denied", "客户待办必须加入原Native事务");
    request = structuredClone(request);
    const lease = await input.authorize(tx, request), mutation = request.action !== "read";
    const followOrigin = !mutation && (request.purpose === "original_receipt" || request.resolveCreationCustomer);
    const currentId = followOrigin ? await resolveCrmCustomerId(tx, lease.tenantId, request.customerId) : request.customerId;
    if (!currentId) throw new CrmError("not_found", "原待办关联的最终客户不可读");
    if (lease.userId !== request.principal.subjectId || lease.tenantId !== request.principal.tenantId)
      throw new CrmError("denied", "待办当前主体不一致");
    const customer = await new PostgresCrmCustomerRepository(tx, lease.tenantId, async () => { throw Error("Task cannot write customer"); })
      .customer(currentId, lease.userId);
    if (!customer || customer.id !== currentId || (customer.archived && (mutation || !request.includeArchived)))
      throw new CrmError("not_found", "当前客户不可访问或不允许写入待办");
    const verify = input.verifyRenewalOn;
    const store = new PostgresCrmCustomerTasks(tx, lease.tenantId, currentId, lease.userId, ({ actorId, fingerprint, receipt }) =>
      input.audit.recordCoreBusinessReceipt(tx, { tenantId: lease.tenantId, userId: actorId, coreId: CRM_CORE_ID,
        targetType: "crm-customer-task", targetId: receipt.taskId, operationId: receipt.operationId,
        revision: receipt.revision, fingerprint, state: receipt.action }),
      verify && request.action === "create" ? check => verify(tx, request.principal, currentId, check) : undefined);
    const result = await work(store);
    await lease.revalidate();
    return result;
}
export function createPostgresCrmCustomerTaskExecution<Tx extends PlatformCoreTransaction>(input: CrmCustomerTaskPostgresAuthority<Tx> & {
  database: CoreHostSqlClient<Tx>;
}): CrmCustomerTaskExecution {
  return { run: (request, work) => input.database.$transaction(tx => runCustomerTaskOn(input, tx, request, work),
    { isolationLevel: "ReadCommitted" }) };
}

/** 仅供服务端批准/原收据参加者使用；工厂不创建事务，句柄随回调关闭，不能交给worker保存。 */
export function createPostgresCrmCustomerTaskParticipant<Tx extends PlatformCoreTransaction>(input: CrmCustomerTaskPostgresAuthority<Tx>) {
  // 原任务草稿没有待办编号。沿同一事务的本人客户、成员和待办读取权核实并在交付前复验。
  function readForCustomer<T>(tx: Tx, principal: CrmCustomerTaskRequest["principal"], customerId: string, read: () => Promise<T>) {
    return runCustomerTaskOn(input, tx, { principal, customerId, action: "read", purpose: "business", includeArchived: false }, () => read());
  }
  return Object.freeze({ readForCustomer, async join<T>(tx: Tx,
    work: (tasks: Pick<CrmCustomerTaskService, "create" | "receipt" | "creationReceipt" | "verifyAssignment" | "verifyCreation">) => Promise<T>): Promise<T> {
    if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
      throw new CrmError("denied", "客户待办必须加入原Native事务");
    let active = true;
    const pending = new Set<Promise<unknown>>();
    const service = new CrmCustomerTaskService({ run: (request, consume) => {
      if (!active || !["create", "read"].includes(request.action)) throw new CrmError("denied", "待办参加者生命周期已结束");
      const operation = runCustomerTaskOn(input, tx, request, async unit => {
        if (!active) throw new CrmError("denied", "待办参加者生命周期已结束");
        const result = await consume(unit);
        if (!active) throw new CrmError("denied", "待办参加者生命周期已结束");
        return result;
      });
      pending.add(operation);
      void operation.then(() => pending.delete(operation), () => pending.delete(operation));
      return operation;
    } });
    const tasks = Object.freeze({ verifyAssignment: service.verifyAssignment.bind(service), verifyCreation: service.verifyCreation.bind(service),
      create: service.create.bind(service), receipt: service.receipt.bind(service),
      creationReceipt: service.creationReceipt.bind(service) });
    try { return await work(tasks); } finally {
      active = false;
      // 回调遗落的异步调用不能在外层准备提交后继续写入。先排空再让原事务失败。
      if (pending.size) {
        await Promise.allSettled([...pending]);
        throw new CrmError("denied", "待办参加者存在未等待的调用");
      }
    }
  } });
}
