/**
 * 工单Core的PostgreSQL私有适配；执行器开启宿主事务，仓储不另开事务或读取默认租户。
 * 授权和人员锁由原宿主先取得，再用本租户Core锁保护原操作、工单和平台审计同事务。
 */
import { createHash } from "node:crypto";
import { empty, join, sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import type { CorePhysicalDataObservation, CoreRemovalAssessment } from "@rental-os/core-contracts";
import { TicketError, TicketIdSchema, TicketSchema, TicketPageSchema, TicketStatusCountsSchema, TICKETS_DATA_VERSION,
  type ListTickets, type Ticket, type TicketPage, type TicketPageQuery, type TicketStatusCounts } from "./contracts";
import type { TicketAccess, TicketExecution, TicketExecutionRequest, TicketRepository, TicketStoredReceipt } from "./service";

interface TicketRow {
  id: string; tenantId: string; subject: string; description: string; createdBy: string;
  assigneeId: string | null; state: Ticket["state"]; revision: bigint | number; createdAt: Date; updatedAt: Date;
  category: Ticket["category"];
}
/** 仅声明实际使用的驱动方法；原Prisma事务对象可直接满足，不依赖组合库生成的行业模型。 */
export interface TicketsSqlTransaction {
  $executeRaw(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<number>;
  $queryRaw<T>(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<T>;
}
export interface TicketsSqlClient<TTransaction extends TicketsSqlTransaction> {
  $transaction<T>(work: (tx: TTransaction) => Promise<T>, options: { isolationLevel: "ReadCommitted" }): Promise<T>;
}
const columns = sql`id, tenant_id AS "tenantId", subject, description, created_by AS "createdBy",
  assignee_id AS "assigneeId", state, revision, category, created_at AS "createdAt", updated_at AS "updatedAt"`;
const ticket = (row: TicketRow): Ticket => TicketSchema.parse({ ...row, revision: Number(row.revision),
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });

class PostgresTicketRepository implements TicketRepository {
  constructor(private readonly tx: TicketsSqlTransaction, private readonly tenantId: string,
    private readonly audit: (receipt: TicketStoredReceipt) => Promise<void>) {}

  /** 仅在原宿主已锁当前授权/人员后调用；租户范围小样例采用一条锁行串行写入。 */
  async lock(): Promise<void> {
    await this.tx.$executeRaw`INSERT INTO example_tickets_tenant_locks (tenant_id) VALUES (${this.tenantId}) ON CONFLICT (tenant_id) DO NOTHING`;
    await this.tx.$queryRaw`SELECT tenant_id FROM example_tickets_tenant_locks WHERE tenant_id = ${this.tenantId} FOR UPDATE`;
  }

  /** 已存在工单必有原租户锁行；观察只取得同一行锁，不用no-op写入冒充读取。 */
  async lockObservation(): Promise<void> {
    const rows = await this.tx.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT tenant_id FROM example_tickets_tenant_locks WHERE tenant_id = ${this.tenantId} FOR UPDATE`;
    if (rows.length !== 1 || rows[0].tenant_id !== this.tenantId)
      throw new TicketError("not_found", "原工单租户锁尚未观察到");
  }

  async list(query: ListTickets, viewerId?: string): Promise<Ticket[]> {
    const rows = await this.tx.$queryRaw<TicketRow[]>(sql`SELECT ${columns} FROM example_tickets
      ${this.visibleWhere(query, viewerId)} ORDER BY created_at DESC, id DESC LIMIT ${query.limit} OFFSET ${query.offset}`);
    return rows.map(ticket);
  }

  async page(query: TicketPageQuery, viewerId?: string): Promise<TicketPage> {
    // 一个CTE固定正文和总数的同一范围/语句快照；末页为空仍返回真实total，供页面重读有效页。
    // STRPOS精确匹配字面文本，百分号/下划线不作为通配符，值仍由原SQL模板参数化。
    const subject = query.subject ? sql`AND STRPOS(subject, ${query.subject}) > 0` : empty;
    const assignment = query.assignment === "assigned" ? sql`AND assignee_id IS NOT NULL`
      : query.assignment === "unassigned" ? sql`AND assignee_id IS NULL` : empty;
    const rows = await this.tx.$queryRaw<Array<(TicketRow | { id: null }) & { total: bigint | number }>>(sql`
      WITH visible_tickets AS (SELECT ${columns} FROM example_tickets ${this.visibleWhere(query, viewerId)} ${subject} ${assignment})
      SELECT page.*, totals.total FROM (SELECT COUNT(*) AS total FROM visible_tickets) totals
      LEFT JOIN (SELECT * FROM visible_tickets ORDER BY "createdAt" DESC, id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page."createdAt" DESC, page.id DESC`);
    if (!rows.length) throw new Error("工单分页查询缺少总数观察");
    return TicketPageSchema.parse({ total: Number(rows[0].total), rows: rows.flatMap(row => {
      if (row.id === null) return [];
      const { total: _total, ...value } = row;
      return [ticket(value)];
    }) });
  }

  async statusCounts(viewerId?: string): Promise<TicketStatusCounts> {
    // COUNT在同一语句快照读取全量可见范围；空集合也返回四个零，不受当前列表筛选/分页影响。
    const rows = await this.tx.$queryRaw<Array<Record<keyof TicketStatusCounts, bigint | number>>>(sql`
      SELECT COUNT(*) AS total,
        COUNT(CASE WHEN state = 'open' THEN 1 END) AS open,
        COUNT(CASE WHEN state = 'in_progress' THEN 1 END) AS in_progress,
        COUNT(CASE WHEN state = 'closed' THEN 1 END) AS closed
      FROM example_tickets ${this.visibleWhere({}, viewerId)}`);
    if (!rows.length) throw new Error("工单状态汇总缺少计数观察");
    const row = rows[0];
    return TicketStatusCountsSchema.parse({
      total: Number(row.total), open: Number(row.open), in_progress: Number(row.in_progress), closed: Number(row.closed)
    });
  }

  private visibleWhere(query: Pick<ListTickets, "state">, viewerId?: string): Sql {
    return sql`WHERE tenant_id = ${this.tenantId}
      ${viewerId === undefined ? empty : sql`AND (created_by = ${viewerId} OR assignee_id = ${viewerId})`}
      ${query.state ? sql`AND state = ${query.state}` : empty}`;
  }

  async find(id: string): Promise<Ticket | undefined> {
    const rows = await this.tx.$queryRaw<TicketRow[]>(sql`SELECT ${columns} FROM example_tickets
      WHERE tenant_id = ${this.tenantId} AND id = ${id}`);
    return rows[0] ? ticket(rows[0]) : undefined;
  }

  async create(value: Ticket): Promise<void> {
    this.own(value);
    await this.tx.$executeRaw`INSERT INTO example_tickets
      (tenant_id, id, subject, description, created_by, assignee_id, state, revision, category, created_at, updated_at)
      VALUES (${this.tenantId}, ${value.id}, ${value.subject}, ${value.description}, ${value.createdBy}, ${value.assigneeId},
        ${value.state}, ${value.revision}, ${value.category ?? null}, ${new Date(value.createdAt)}, ${new Date(value.updatedAt)})`;
  }

  async update(value: Ticket, expectedRevision: number): Promise<void> {
    this.own(value);
    const changed = await this.tx.$executeRaw`UPDATE example_tickets SET assignee_id = ${value.assigneeId}, state = ${value.state},
      revision = ${value.revision}, category = ${value.category ?? null}, updated_at = ${new Date(value.updatedAt)}
      WHERE tenant_id = ${this.tenantId} AND id = ${value.id} AND revision = ${expectedRevision}`;
    if (changed !== 1) throw new TicketError("revision_conflict", "工单已变化，请重新读取后操作");
  }

  async receipt(operationId: string): Promise<TicketStoredReceipt | undefined> {
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`
      SELECT actor_id AS "actorId", fingerprint, result FROM example_ticket_operations
      WHERE tenant_id = ${this.tenantId} AND operation_id = ${operationId}`;
    if (!rows[0]) return undefined;
    const value = TicketSchema.parse(rows[0].result);
    this.own(value);
    return { operationId, actorId: rows[0].actorId, fingerprint: rows[0].fingerprint, ticket: value };
  }

  /** 与原receipt→find相同对象，沿当前已锁租户的一条语句观察；不登记操作或改变工单。 */
  async startBasis(ticketId: string, operationId: string) {
    type Row = Omit<TicketRow, "id"> & { id: string | null; receiptId: string | null;
      receiptActor: string | null; receiptFingerprint: string | null; receiptResult: unknown };
    const rows = await this.tx.$queryRaw<Row[]>`SELECT t.id, t.tenant_id AS "tenantId", t.subject, t.description,
      t.created_by AS "createdBy", t.assignee_id AS "assigneeId", t.state, t.revision, t.category,
      t.created_at AS "createdAt", t.updated_at AS "updatedAt", o.operation_id AS "receiptId",
      o.actor_id AS "receiptActor", o.fingerprint AS "receiptFingerprint", o.result AS "receiptResult"
      FROM (SELECT 1) anchor
      LEFT JOIN example_ticket_operations o ON o.tenant_id = ${this.tenantId} AND o.operation_id = ${operationId}
      LEFT JOIN example_tickets t ON t.tenant_id = ${this.tenantId}
        AND t.id = CASE WHEN o.operation_id IS NULL THEN ${ticketId} ELSE (o.result->>'id') END`;
    if (rows.length !== 1) throw new TicketError("denied", "原工单依据观察不完整");
    const { receiptId, receiptActor, receiptFingerprint, receiptResult, ...row } = rows[0];
    let receipt: TicketStoredReceipt | undefined;
    if (receiptId !== null) {
      if (receiptId !== operationId || typeof receiptActor !== "string" || typeof receiptFingerprint !== "string")
        throw new TicketError("operation_conflict", "原操作依据不完整");
      const value = TicketSchema.parse(receiptResult); this.own(value);
      receipt = { operationId, actorId: receiptActor, fingerprint: receiptFingerprint, ticket: value };
    }
    return { ticket: row.id === null ? undefined : ticket({ ...row, id: row.id }), receipt };
  }

  async saveReceipt(value: TicketStoredReceipt): Promise<void> {
    this.own(value.ticket);
    await this.tx.$executeRaw`INSERT INTO example_ticket_operations (tenant_id, operation_id, actor_id, fingerprint, ticket_id, result)
      VALUES (${this.tenantId}, ${value.operationId}, ${value.actorId}, ${value.fingerprint}, ${value.ticket.id}, CAST(${JSON.stringify(value.ticket)} AS JSONB))`;
    await this.audit(value);
  }

  private own(value: Ticket): void {
    if (value.tenantId !== this.tenantId) throw new TicketError("denied", "工单对象不属于当前事务租户");
  }
}

export interface PostgresTicketsAuthority<TTransaction extends TicketsSqlTransaction> {
  /** 原Auth适配按固定顺序锁主体、受派成员及Core权限；不得到Core锁之后再补人员锁。 */
  authorize(tx: TTransaction, request: TicketExecutionRequest): Promise<TicketAccess & {
    /** 复核同一原主体/租约的有效期；行锁不能冻结时间，也不授权改用另一主体。 */
    revalidate(): Promise<void>;
  }>;
  /** 通过原平台审计入口使用同一事务；失败向上抛出，不返回空成功。 */
  audit(tx: TTransaction, receipt: TicketStoredReceipt): Promise<void>;
}

/** 借用原宿主已开启的事务；本参加者不能提交、回滚或为批准另开业务事务。 */
export interface PostgresTicketsExecution<TTransaction extends TicketsSqlTransaction> extends TicketExecution {
  withTransaction<T>(transaction: TTransaction, consume: (execution: TicketExecution) => Promise<T>, before?: TicketExecutionRequest): Promise<T>;
}

/** 私有PostgreSQL入口只将受限工单仓储交给领域服务；未提供真实授权/审计实现时不能装配。 */
export function createPostgresTicketsExecution<TTransaction extends TicketsSqlTransaction>(client: TicketsSqlClient<TTransaction>, authority: PostgresTicketsAuthority<TTransaction>): PostgresTicketsExecution<TTransaction> {
  const unavailable = () => new TicketError("denied", "原工单事务参加者已退出或不是事务连接");
  async function participate<T>(tx: TTransaction, consume: (execution: TicketExecution) => Promise<T>, before?: TicketExecutionRequest): Promise<T> {
    if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function") throw unavailable();
    let active = true, pending = 0;
    const leases: Array<() => Promise<void>> = [];
    const current = () => { if (!active) throw unavailable(); };
    const execution: TicketExecution = { async run(request, work) {
      current();
      // 同一Native连接内不并发抢人员/Core锁。调用方必须等待一次原操作结束。
      if (pending !== 0) throw unavailable();
      pending++;
      let running = true, queries = 0;
      try {
        const { principal, permission } = request;
        const access = await authority.authorize(tx, request);
        current();
        leases.push(access.revalidate.bind(access));
        if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId)
          throw new TicketError("denied", "工单授权与当前事务主体不一致");
        if (request.assigneeId && access.authorizedAssigneeId !== request.assigneeId)
          throw new TicketError("denied", "受派成员尚未通过当前事务授权");
        const store = new PostgresTicketRepository(tx, access.tenantId, receipt => authority.audit(tx, receipt));
        if (request.readOnly !== undefined && request.readOnly !== true) throw unavailable();
        if (permission !== "read" && permission !== "read.all") {
          if (request.readOnly) await store.lockObservation();
          else await store.lock();
        }
        current();
        const scoped = <Args extends unknown[], Result>(method: (...args: Args) => Promise<Result>, write = false) => async (...args: Args) => {
          current(); if (!running) throw unavailable();
          if (write && request.readOnly) throw unavailable();
          queries++;
          try { const result = await method(...args); current(); if (!running) throw unavailable(); return result; }
          finally { queries--; }
        };
        const repository: TicketRepository = Object.freeze({
          list: scoped(store.list.bind(store)), page: scoped(store.page.bind(store)), statusCounts: scoped(store.statusCounts.bind(store)),
          find: scoped(store.find.bind(store)), create: scoped(store.create.bind(store), true), update: scoped(store.update.bind(store), true),
          receipt: scoped(store.receipt.bind(store)), startBasis: scoped(store.startBasis.bind(store)), saveReceipt: scoped(store.saveReceipt.bind(store), true)
        });
        const result = await work(repository, access);
        current();
        if (queries !== 0) throw unavailable();
        // 人员/授权行锁保留当前修订，提交前另复核会自然流逝的会话/订阅期限。
        await access.revalidate();
        current();
        return result;
      } finally { running = false; pending--; }
    } };
    try {
      // 批准参加者先用同一授权与工单锁冻结原操作；随后才能核无旧收据、准备批准及执行业务。
      if (before) await execution.run(before, async () => undefined);
      const result = await consume(Object.freeze(execution));
      if (pending !== 0) throw unavailable();
      for (const revalidate of leases) { current(); await revalidate(); }
      current();
      return result;
    } finally { active = false; }
  }
  return Object.freeze({
    run: <T>(request: TicketExecutionRequest, work: (repository: TicketRepository, access: TicketAccess) => Promise<T>) =>
      client.$transaction(tx => participate(tx, execution => execution.run(request, work)), { isolationLevel: "ReadCommitted" }),
    withTransaction: participate
  });
}

function normalizePgCheck(clause: string): string {
  return clause
    .replace(/^CHECK\s*/i, "")
    .replace(/::(?:character varying|text|bigint|integer)\[\]/gi, "")
    .replace(/::(?:character varying|text|bigint|integer)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function matchesTicketStateCheck(clause: string): boolean {
  const norm = normalizePgCheck(clause).replace(/[()"]/g, "");
  return /^state = ANY ARRAY\['open', 'in_progress', 'closed'\]$/i.test(norm)
    || /^state IN \('open', 'in_progress', 'closed'\)$/i.test(norm);
}

function matchesTicketRevisionCheck(clause: string): boolean {
  const norm = normalizePgCheck(clause).replace(/[()"']/g, "");
  return /^revision >= 1 AND revision <= 9007199254740991$/i.test(norm);
}

/** 读取工单三表的真实列、键和受执行约束；缺项返回未就绪，零DDL/业务数据读写。 */
export async function readTicketsPhysicalData(reader: Pick<TicketsSqlTransaction, "$queryRaw">,
  clock: () => Date = () => new Date()): Promise<CorePhysicalDataObservation | undefined> {
  const tableNames = ["example_tickets_tenant_locks", "example_tickets", "example_ticket_operations"];
  const [tables, columns, indexes, checks, foreignKeys] = await Promise.all([
    reader.$queryRaw<Array<{ tableName: string }>>(sql`
      SELECT c.relname AS "tableName"
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND c.relname IN (${join(tableNames)})
      ORDER BY c.relname`),
    reader.$queryRaw<Array<{ tableName: string; name: string; type: string; nullable: boolean; hasDefault: boolean }>>(sql`
      SELECT c.relname AS "tableName", a.attname AS "name",
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS "type",
        (NOT a.attnotnull) AS "nullable",
        (a.atthasdef OR a.attidentity <> '' OR a.attgenerated <> '') AS "hasDefault"
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND c.relname IN (${join(tableNames)})
        AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum`),
    reader.$queryRaw<Array<{ tableName: string; name: string; primary: boolean; unique: boolean; position: number | bigint; columnName: string }>>(sql`
      SELECT t.relname AS "tableName", ic.relname AS "name", i.indisprimary AS "primary", i.indisunique AS "unique",
        k.ord AS "position", a.attname AS "columnName"
      FROM pg_catalog.pg_class t
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_index i ON i.indrelid = t.oid
      JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
      JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord) ON TRUE
      JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
      WHERE n.nspname = current_schema() AND t.relkind IN ('r', 'p') AND t.relname IN (${join(tableNames)})
        AND i.indisvalid AND i.indisready AND i.indexprs IS NULL AND i.indpred IS NULL
      ORDER BY t.relname, ic.relname, k.ord`),
    reader.$queryRaw<Array<{ tableName: string; name: string; validated: boolean; clause: string }>>(sql`
      SELECT t.relname AS "tableName", con.conname AS "name", con.convalidated AS "validated",
        pg_catalog.pg_get_constraintdef(con.oid) AS "clause"
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class t ON t.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = current_schema() AND t.relname IN (${join(tableNames)}) AND con.contype = 'c'
      ORDER BY t.relname, con.conname`),
    reader.$queryRaw<Array<{ tableName: string; name: string; position: number | bigint; columnName: string; targetTable: string; targetColumn: string; sameSchema: boolean; deleteRule: string; updateRule: string }>>(sql`
      SELECT t.relname AS "tableName", con.conname AS "name", k.ord AS "position",
        a.attname AS "columnName", rt.relname AS "targetTable", ra.attname AS "targetColumn",
        (rn.nspname = n.nspname) AS "sameSchema", con.confdeltype::text AS "deleteRule", con.confupdtype::text AS "updateRule"
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class t ON t.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_class rt ON rt.oid = con.confrelid
      JOIN pg_catalog.pg_namespace rn ON rn.oid = rt.relnamespace
      JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(attnum, refattnum, ord) ON TRUE
      JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
      JOIN pg_catalog.pg_attribute ra ON ra.attrelid = rt.oid AND ra.attnum = k.refattnum
      WHERE n.nspname = current_schema() AND t.relname IN (${join(tableNames)}) AND con.contype = 'f' AND con.convalidated
      ORDER BY t.relname, con.conname, k.ord`)
  ]);
  if (tables.length !== tableNames.length || tableNames.some(name => !tables.some(table => table.tableName === name))) return;
  const expectedColumns: Record<string, Array<[string, string, boolean?]>> = {
    example_tickets_tenant_locks: [["tenant_id", "character varying(36)"]],
    example_tickets: [["tenant_id", "character varying(36)"], ["id", "character varying(36)"], ["subject", "character varying(160)"], ["description", "text"],
      ["created_by", "character varying(36)"], ["assignee_id", "character varying(36)", true], ["state", "character varying(20)"], ["revision", "bigint"],
      ["created_at", "timestamp(3) without time zone"], ["updated_at", "timestamp(3) without time zone"], ["category", "character varying(32)", true]],
    example_ticket_operations: [["tenant_id", "character varying(36)"], ["operation_id", "character varying(36)"], ["actor_id", "character varying(36)"],
      ["fingerprint", "character(64)"], ["ticket_id", "character varying(36)"], ["result", "jsonb"]]
  };
  for (const [table, expected] of Object.entries(expectedColumns)) {
    const actual = columns.filter(column => column.tableName === table);
    if (actual.length !== expected.length || expected.some(([name, type, nullable], index) => {
      const column = actual[index];
      return column.name !== name || column.type !== type || Boolean(column.nullable) !== Boolean(nullable) || Boolean(column.hasDefault);
    })) return;
  }
  const expectedPrimaryKeys: Record<string, string[]> = {
    example_tickets_tenant_locks: ["tenant_id"],
    example_tickets: ["tenant_id", "id"],
    example_ticket_operations: ["tenant_id", "operation_id"]
  };
  for (const [table, expected] of Object.entries(expectedPrimaryKeys)) {
    const actual = indexes.filter(index => index.tableName === table && index.primary);
    if (actual.length !== expected.length || actual.some((index, position) => Number(index.position) !== position + 1 || index.columnName !== expected[position])) return;
  }
  const expectedIndexes: Array<[string, string, string[]]> = [
    ["example_tickets", "example_tickets_creator", ["tenant_id", "created_by", "created_at", "id"]],
    ["example_tickets", "example_tickets_assignee", ["tenant_id", "assignee_id", "created_at", "id"]],
    ["example_tickets", "example_tickets_state", ["tenant_id", "state", "created_at", "id"]],
    ["example_ticket_operations", "example_ticket_operations_object", ["tenant_id", "ticket_id"]]
  ];
  for (const [table, name, expected] of expectedIndexes) {
    const actual = indexes.filter(index => index.tableName === table && index.name === name && !index.unique);
    if (actual.length !== expected.length || actual.some((index, position) => Number(index.position) !== position + 1 || index.columnName !== expected[position])) return;
  }
  // 可加非唯一索引调优；额外唯一约束会改变本版允许的业务写入，须按数据版本处理。
  if (indexes.some(index => index.unique && !index.primary)) return;
  if (checks.length !== 2 || checks.some(check => check.tableName !== "example_tickets" || !check.validated)) return;
  const state = checks.find(check => check.name === "example_tickets_state_valid"), revision = checks.find(check => check.name === "example_tickets_revision_valid");
  if (!state || !revision || !matchesTicketStateCheck(state.clause) || !matchesTicketRevisionCheck(revision.clause)) return;
  if (foreignKeys.length !== 2 || foreignKeys.some((key, index) => key.tableName !== "example_ticket_operations"
    || key.name !== "example_ticket_operations_ticket" || Number(key.position) !== index + 1
    || key.columnName !== ["tenant_id", "ticket_id"][index] || key.targetTable !== "example_tickets"
    || key.targetColumn !== ["tenant_id", "id"][index] || !key.sameSchema
    || !["r", "a"].includes(key.deleteRule) || !["r", "a"].includes(key.updateRule))) return;
  return { version: TICKETS_DATA_VERSION, observedAt: clock().toISOString(),
    sha256: createHash("sha256").update(JSON.stringify({ tables, columns, indexes, checks, foreignKeys },
      (_key, value) => typeof value === "bigint" ? value.toString() : value)).digest("hex") };
}

/** 部署移除读取全Core，可选租户仅限定依赖观察；停用不要求历史排空，也不删除数据。 */
export async function readTicketsRemoval(reader: Pick<TicketsSqlTransaction, "$queryRaw">,
  tenantId?: string): Promise<CoreRemovalAssessment> {
  const tenant = tenantId === undefined ? undefined : TicketIdSchema.parse(tenantId);
  if (!await readTicketsPhysicalData(reader)) return { blockers: [{ kind: "unknown", code: "tickets_data_unavailable",
    message: "工单实际数据结构未核定，不能证明业务和历史依赖已排空" }] };
  const where = tenant === undefined ? empty : sql`WHERE tenant_id = ${tenant}`;
  const scope = tenant === undefined ? empty : sql`AND tenant_id = ${tenant}`;
  const rows = await reader.$queryRaw<Array<{ unfinished: number | bigint | boolean; history: number | bigint | boolean; receipts: number | bigint | boolean }>>(sql`
    SELECT EXISTS(SELECT 1 FROM example_tickets WHERE state <> 'closed' ${scope}) AS unfinished,
      EXISTS(SELECT 1 FROM example_tickets ${where}) AS history,
      EXISTS(SELECT 1 FROM example_ticket_operations ${where}) AS receipts`);
  const flag = (value: number | bigint | boolean) => value === true || value === 1 || value === 1n;
  if (rows.length !== 1 || [rows[0].unfinished, rows[0].history, rows[0].receipts].some(value => ![true, false, 0, 1, 0n, 1n].includes(value)))
    throw new Error("工单移除依赖读取未返回完整存在性证据");
  const blockers: CoreRemovalAssessment["blockers"] = [];
  if (flag(rows[0].unfinished)) blockers.push({ kind: "in_flight", code: "tickets_unfinished", message: "存在未关闭工单，须保留其原业务处理者" });
  if (flag(rows[0].history)) blockers.push({ kind: "history", code: "tickets_history_retained", message: "存在历史工单，须保留受权历史读取实现" });
  if (flag(rows[0].receipts)) blockers.push({ kind: "history", code: "tickets_receipts_retained", message: "存在工单原操作收据，须保留原结果核对实现" });
  return { blockers };
}
