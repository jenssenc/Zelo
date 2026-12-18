/** Core 命名空间内的构件状态与只追加历史，使用宿主唯一 Client/原事务。
 * 迁移由 Core 显式声明并沿原迁移账应用；导入本模块不建表、不读取环境、不连接数据库。 */
import { CoreIdSchema, type CoreRemovalAssessment } from "@rental-os/core-contracts";
import { BusinessComponentsError, BusinessIdSchema, FieldIdSchema } from "@rental-os/core-contracts/business-components";
import { prismaRuntime as prisma } from "../../prisma-runtime";
import type { Sql } from "@prisma/client/runtime/library";
import type { BusinessHistory, BusinessState, BusinessStateKind, BusinessStateStore } from "./ports";

export interface BusinessSqlTransaction {
  $executeRaw(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<number>;
  $queryRaw<T>(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<T>;
}
function names(coreId: string) {
  const prefix = `core_${CoreIdSchema.parse(coreId).replace(/-/g, "_")}_bc`;
  if (prefix.length > 48) throw new Error("构件 Core 标识过长");
  return { state: prefix, history: `${prefix}_history`, lock: `${prefix}_locks` };
}
/** 在作者的迁移文件中保存本次输出原文及摘要，不在运行时自动执行 DDL。 */
export function businessComponentsMigration(coreId: string): string {
  const n = names(coreId);
  const columns = ['"tenant_id" VARCHAR(64) NOT NULL', '"object_type" VARCHAR(48) NOT NULL', '"kind" VARCHAR(16) NOT NULL',
    '"id" VARCHAR(64) NOT NULL', '"owner_id" VARCHAR(64) NOT NULL', '"revision" INTEGER NOT NULL CHECK ("revision" >= 0)',
    '"body" JSONB NOT NULL', '"updated_at" TIMESTAMP(3) NOT NULL'];
  const table = (name: string, definitions: string[]) => `CREATE TABLE "${name}" (\n  ${definitions.join(",\n  ")}\n);\n`;
  return table(n.lock, [columns[0], columns[1], 'PRIMARY KEY ("tenant_id", "object_type")'])
    + table(n.state, [...columns, 'PRIMARY KEY ("tenant_id", "object_type", "kind", "id")'])
    + `CREATE INDEX "${n.state}_owner_lookup" ON "${n.state}" ("tenant_id", "object_type", "kind", "owner_id", "id");\n`
    + table(n.history, [...columns, '"actor_id" VARCHAR(64) NOT NULL', 'PRIMARY KEY ("tenant_id", "object_type", "kind", "id", "revision")']);

}

/** 并入Core自己的移除预检；只读本命名空间历史，不代替业务/平台依赖权威，也不删除表。 */
export async function assessBusinessComponentsRemoval(reader: Pick<BusinessSqlTransaction, "$queryRaw">,
  coreId: string, tenantId?: string): Promise<CoreRemovalAssessment> {
  const tables = names(coreId);
  const where = tenantId === undefined ? prisma.empty : prisma.sql`WHERE "tenant_id" = ${BusinessIdSchema.parse(tenantId)}`;
  const rows = await reader.$queryRaw<Array<{ state: boolean | number | bigint; history: boolean | number | bigint }>>(prisma.sql`
    SELECT EXISTS(SELECT 1 FROM ${prisma.raw(`"${tables.state}"`)} ${where}) AS state,
      EXISTS(SELECT 1 FROM ${prisma.raw(`"${tables.history}"`)} ${where}) AS history`);
  if (rows.length !== 1 || Object.values(rows[0]).some(value => ![true, false, 0, 1, 0n, 1n].includes(value)))
    throw new BusinessComponentsError("unavailable", "构件移除缺少完整依赖证据");
  return { blockers: Boolean(Number(rows[0].state)) || Boolean(Number(rows[0].history)) ? [{ kind: "history", code: "components_history",
    message: "仍有字段/视图/批次/附件/评论历史，须保留本Core受权读取与原引用" }] : [] };
}
type Row<T> = { id: string; revision: number; ownerId: string; body: T; updatedAt: Date; actorId?: string };
const state = <T>(row: Row<T>): BusinessState<T> => ({ id: row.id, revision: Number(row.revision), ownerId: row.ownerId,
  value: typeof row.body === "string" ? JSON.parse(row.body) as T : row.body, updatedAt: row.updatedAt.toISOString() });
const columns = prisma.sql`id, revision, owner_id AS "ownerId", body, updated_at AS "updatedAt"`;

export class PostgresBusinessStateStore implements BusinessStateStore {
  private readonly tables: ReturnType<typeof names>;
  constructor(private readonly tx: BusinessSqlTransaction, coreId: string, private readonly tenantId: string,
    private readonly objectType: string, private readonly actorId: string, private readonly clock = () => new Date()) {
    this.tables = names(coreId); BusinessIdSchema.parse(tenantId); BusinessIdSchema.parse(actorId); FieldIdSchema.parse(objectType);
  }
  async lock(): Promise<void> {
    const table = prisma.raw(`"${this.tables.lock}"`);
    await this.tx.$executeRaw(prisma.sql`INSERT INTO ${table} (tenant_id, object_type) VALUES (${this.tenantId}, ${this.objectType})
      ON CONFLICT (tenant_id, object_type) DO NOTHING`);
    await this.tx.$queryRaw(prisma.sql`SELECT tenant_id FROM ${table} WHERE tenant_id = ${this.tenantId} AND object_type = ${this.objectType} FOR UPDATE`);
  }
  private get table() { return prisma.raw(`"${this.tables.state}"`); }
  private get where() { return prisma.sql`tenant_id = ${this.tenantId} AND object_type = ${this.objectType}`; }
  async get<T>(kind: BusinessStateKind, id: string): Promise<BusinessState<T> | undefined> {
    BusinessIdSchema.parse(id);
    const rows = await this.tx.$queryRaw<Row<T>[]>(prisma.sql`SELECT ${columns} FROM ${this.table} WHERE ${this.where} AND kind = ${kind} AND id = ${id}`);
    return rows[0] && state(rows[0]);
  }
  async list<T>(kind: BusinessStateKind, input: { ownerId?: string; objectId?: string; offset?: number; limit?: number } = {}): Promise<BusinessState<T>[]> {
    const offset = input.offset ?? 0, limit = input.limit ?? 100;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 5001)
      throw new BusinessComponentsError("invalid", "状态分页超限");
    const rows = await this.tx.$queryRaw<Row<T>[]>(prisma.sql`SELECT ${columns} FROM ${this.table} WHERE ${this.where} AND kind = ${kind}
      ${input.ownerId ? prisma.sql`AND owner_id = ${input.ownerId}` : prisma.empty}
      ${input.objectId ? prisma.sql`AND body->>'objectId' = ${input.objectId}` : prisma.empty} ORDER BY id LIMIT ${limit} OFFSET ${offset}`);
    return rows.map(state);
  }
  async put<T>(kind: BusinessStateKind, input: { id: string; ownerId: string; expectedRevision: number; value: T }): Promise<BusinessState<T>> {
    BusinessIdSchema.parse(input.id); BusinessIdSchema.parse(input.ownerId);
    const next = input.expectedRevision + 1;
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || next > 4_000_000_000)
      throw new BusinessComponentsError("conflict", "修订号无效");
    const at = this.clock(), body = JSON.stringify(input.value);
    if (Buffer.byteLength(body) > 8 * 1024 * 1024) throw new BusinessComponentsError("invalid", "构件状态超限");
    if (input.expectedRevision === 0) {
      if (await this.get(kind, input.id)) throw new BusinessComponentsError("conflict", "记录已存在，请读取原版本");
      await this.tx.$executeRaw(prisma.sql`INSERT INTO ${this.table} (tenant_id, object_type, kind, id, owner_id, revision, body, updated_at)
        VALUES (${this.tenantId}, ${this.objectType}, ${kind}, ${input.id}, ${input.ownerId}, ${next}, CAST(${body} AS JSONB), ${at})`);
    } else {
      const changed = await this.tx.$executeRaw(prisma.sql`UPDATE ${this.table} SET revision = ${next}, body = CAST(${body} AS JSONB), updated_at = ${at}
        WHERE ${this.where} AND kind = ${kind} AND id = ${input.id} AND owner_id = ${input.ownerId} AND revision = ${input.expectedRevision}`);
      if (changed !== 1) throw new BusinessComponentsError("conflict", "记录已经变化，请读取当前版本");
    }
    // 传输快照仅存在于有期限的当前行；历史保存摘要和原键，避免保留另一份过期导出/上传正文。
    const historical = ["batch", "export"].includes(kind) ? transferHistory(input.value) : input.value;
    await this.tx.$executeRaw(prisma.sql`INSERT INTO ${prisma.raw(`"${this.tables.history}"`)}
      (tenant_id, object_type, kind, id, owner_id, revision, actor_id, body, updated_at)
      VALUES (${this.tenantId}, ${this.objectType}, ${kind}, ${input.id}, ${input.ownerId}, ${next}, ${this.actorId}, CAST(${JSON.stringify(historical)} AS JSONB), ${at})`);
    return { id: input.id, revision: next, ownerId: input.ownerId, value: input.value, updatedAt: at.toISOString() };
  }
  async history<T>(kind: BusinessStateKind, id: string, offset = 0): Promise<BusinessHistory<T>[]> {
    BusinessIdSchema.parse(id);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) throw new BusinessComponentsError("invalid", "历史分页无效");
    const rows = await this.tx.$queryRaw<Row<T>[]>(prisma.sql`SELECT ${columns}, actor_id AS "actorId" FROM ${prisma.raw(`"${this.tables.history}"`)}
      WHERE ${this.where} AND kind = ${kind} AND id = ${id} ORDER BY revision DESC LIMIT 100 OFFSET ${offset}`);
    return rows.map(row => ({ ...state(row), actorId: row.actorId! }));
  }
  async redactExpired(now: Date): Promise<number> {
    // 批次仍保存原 operationId/结果；删去输入时绝不把已占用项改回 pending。
    let count = 0;
    for (const kind of ["batch", "export"] as const) {
      const rows = await this.tx.$queryRaw<Row<Record<string, unknown>>[]>(prisma.sql`SELECT ${columns} FROM ${this.table}
        WHERE ${this.where} AND kind = ${kind} AND body->>'expiresAt' <= ${now.toISOString()}
        AND (body->'redacted') IS NULL ORDER BY id LIMIT 100`);
      for (const row of rows) {
        const previous = state(row);
        await this.put(kind, { id: previous.id, ownerId: previous.ownerId, expectedRevision: previous.revision,
          value: { ...transferHistory(previous.value), redacted: true } }); count++;
      }
    }
    return count;
  }
}
function transferHistory(value: unknown): Record<string, unknown> {
  const source = value as Record<string, unknown>, { rows, ...rest } = source;
  return { ...rest, ...(Array.isArray(rows) ? { rows: rows.map((row: Record<string, unknown>) => {
    const { input: _input, record: _record, values: _values, ...reference } = row; return reference;
  }) } : {}) };
}
