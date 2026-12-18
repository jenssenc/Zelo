/** 独立记录Core的构件贡献。原ItemService和同一SQL仓储仍是唯一业务写入/收据来源；不装配Rental或AI。 */
import { z } from "zod";
import { sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import { BusinessComponentsError, BusinessObjectSchema, type BusinessActionInput, type BusinessRecord } from "@rental-os/core-contracts/business-components";
import { businessDigest, businessQuerySql, PostgresBusinessStateStore,
  type BusinessAccess, type BusinessObjectPort, type BusinessSqlTransaction } from "@rental-os/platform-server/business-components";
import { CORE_ID, CORE_VERSION, ItemError, ItemSchema, type ItemView } from "./contracts";
import { ItemService, type StoredReceipt } from "./service";
import { ItemPostgresRepository } from "./postgres";

import { RECORD_OBJECT } from "./business-definition";
export { RECORD_OBJECT, COMPONENT_PERMISSIONS } from "./business-definition";
const permission = (action: string) => `${CORE_ID}:item:${action}`;
const record = (value: ItemView): BusinessRecord => ({ id: value.id, revision: value.revision,
  values: { title: value.title, category: value.category, visibility: value.visibility, description: value.description, state: value.state }, extensionRevision: 0, definitionRevision: 0 });
const principal = (access: BusinessAccess) => ({ tenantId: access.tenantId, subjectId: access.userId, audience: "operator" as const });
const coreInput = (input: BusinessActionInput) => ({ operationId: input.operationId,
  ...(input.actionId === "create" ? {} : { itemId: input.objectId, expectedRevision: input.expectedRevision }),
  ...(input.actionId === "archive" ? {} : { title: input.values.title, category: input.values.category, visibility: input.values.visibility, description: input.values.description ?? "" }) });
export function createRecordsBusinessPort<Tx extends BusinessSqlTransaction>(input: {
  audit(tx: Tx, receipt: StoredReceipt): Promise<void>;
  newBusiness(tx: Tx, tenantId: string): Promise<void>;
  recipientAllowed(tx: Tx, tenantId: string, userId: string): Promise<boolean>;
}): BusinessObjectPort<Tx> {
  const inTransaction = (tx: Tx, access: BusinessAccess) => {
    const repository = new ItemPostgresRepository(tx, access.tenantId, receipt => input.audit(tx, receipt));
    return new ItemService({ run: async (request, work) => {
      if (request.principal.tenantId !== access.tenantId || request.principal.subjectId !== access.userId)
        throw new BusinessComponentsError("denied", "原事务主体不一致");
      access.require(permission(request.permission));
      if (request.permission !== "read") await repository.lock();
      return work(repository, { tenantId: access.tenantId, userId: access.userId });
    } });
  };
  const invoke = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work(); }
    catch (error) {
      if (error instanceof ItemError) throw new BusinessComponentsError(error.code === "not_found" ? "not_found" : error.code === "denied" ? "denied" : "conflict", error.message);
      if (error instanceof z.ZodError) throw new BusinessComponentsError("invalid", "记录输入不符合原Core合同");
      throw error;
    }
  };
  const inspect = async (tx: Tx, access: BusinessAccess, value: BusinessActionInput) => invoke(async () => {
    access.require(permission(value.actionId));
    const service = inTransaction(tx, access);
    if (value.actionId !== "archive" && value.values.visibility === "tenant") access.require(permission("share"));
    if (value.actionId === "create") {
      // 查重只返回当前本人范围的事实摘要，不释放其他主体的数据。
      const existing = await tx.$queryRaw<Array<{ id: string; revision: number }>>`SELECT id, revision FROM core_example_records_items
        WHERE tenant_id = ${access.tenantId} AND created_by = ${access.userId} AND title = ${String(value.values.title)} ORDER BY id LIMIT 1`;
      return { duplicate: existing.length > 0, facts: businessDigest([CORE_VERSION, value.actionId, value.values, existing]) };
    }
    const current = await service.get(principal(access), value.objectId!);
    if (current.createdBy !== access.userId) throw new BusinessComponentsError("denied", "只有创建者可以修改记录");
    if (current.state !== "active" || current.revision !== value.expectedRevision)
      throw new BusinessComponentsError("conflict", "记录已经变化或归档");
    return { duplicate: false, facts: businessDigest([CORE_VERSION, value.actionId, value.values, current]) };
  });
  return {
    definition: RECORD_OBJECT,
    async list(tx, access, query) {
      access.require(permission("read"));
      const state = new PostgresBusinessStateStore(tx, CORE_ID, access.tenantId, "record", access.userId);
      const extensions = await state.get<{ fields: Array<{ id: string; type: string }> }>("definition", "current");
      const expressions: Record<string, Sql> = { title: sql`i.title`, description: sql`i.description`, category: sql`i.category`, visibility: sql`i.visibility`, state: sql`i.state` };
      for (const field of extensions?.value.fields ?? []) {
        const expression = sql`NULLIF(v.body->'values'->>${field.id}, 'null')`;
        expressions[field.id] = field.type === "number" ? sql`CAST(${expression} AS DECIMAL(30,8))`
          : field.type === "boolean" ? sql`CASE ${expression} WHEN 'true' THEN TRUE WHEN 'false' THEN FALSE ELSE NULL END` : expression;
      }
      const clauses = businessQuerySql(query, expressions, sql`i.id ASC`);
      const rows = await tx.$queryRaw<Array<{ id: string | null; revision: number; title: string; description: string; category: string; visibility: string; state: string; total: number | bigint }>>(sql`
        WITH visible AS (SELECT i.id, i.revision, i.title, i.description, i.category, i.visibility, i.state,
          ROW_NUMBER() OVER (ORDER BY ${clauses.order}) AS position FROM core_example_records_items i
          LEFT JOIN core_example_records_bc v ON v.tenant_id = i.tenant_id AND v.object_type = 'record' AND v.kind = 'values' AND v.id = i.id
          WHERE i.tenant_id = ${access.tenantId} AND (i.created_by = ${access.userId} OR i.visibility = 'tenant') AND ${clauses.filter})
        SELECT page.*, total.total FROM (SELECT COUNT(*) AS total FROM visible) total LEFT JOIN
          (SELECT * FROM visible ORDER BY position LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.position`);
      return { total: Number(rows[0]?.total ?? 0), rows: rows.filter(row => row.id !== null).map(row => ({ id: row.id!, revision: Number(row.revision),
        values: { title: row.title, description: row.description, category: row.category, visibility: row.visibility, state: row.state }, definitionRevision: 0, extensionRevision: 0 })) };
    },
    get: (tx, access, id) => invoke(async () => record(await inTransaction(tx, access).get(principal(access), id))),
    inspect,
    apply: (tx, access, value) => invoke(async () => {
      const facts = await inspect(tx, access, value);
      if (value.expectedFacts !== undefined && facts.facts !== value.expectedFacts) throw new BusinessComponentsError("conflict", "记录依据已变化");
      const service = inTransaction(tx, access), actor = principal(access), parsed = coreInput(value);
      if (value.actionId === "create") await input.newBusiness(tx, access.tenantId);
      const receipt = value.actionId === "create" ? await service.create(actor, parsed) : value.actionId === "update" ? await service.update(actor, parsed)
        : value.actionId === "archive" ? await service.archive(actor, parsed) : undefined;
      if (!receipt) throw new BusinessComponentsError("invalid", "动作未登记");
      return { operationId: receipt.operationId, record: record(receipt.item) };
    }),
    receipt: (tx, access, operationId) => invoke(async () => {
      const receipt = await inTransaction(tx, access).receipt(principal(access), operationId);
      return receipt.status === "recorded" ? { operationId, record: record(receipt.receipt.item) } : undefined;
    }),
    async extensionTargets(tx, access, limit) {
      access.require(permission("configure"));
      const rows = await tx.$queryRaw<Array<{ id: string; createdBy: string; revision: number }>>(sql`
        SELECT id, created_by AS "createdBy", revision FROM core_example_records_items WHERE tenant_id = ${access.tenantId} ORDER BY id LIMIT ${limit}`);
      // 此示例只开放本人记录；不让管理员配置权限隐式扩展到其他成员的对象迁移。
      if (rows.some(row => row.createdBy !== access.userId)) throw new BusinessComponentsError("denied", "定义作用范围含其他成员记录，须由Core提供获权迁移参加者");
      return rows.map(row => ({ id: row.id, revision: Number(row.revision) }));
    },
    async canMention(tx, access, id, recipientId) {
      const record = await inTransaction(tx, access).get(principal(access), id);
      return (record.createdBy === recipientId || record.visibility === "tenant") && await input.recipientAllowed(tx, access.tenantId, recipientId);
    }
  };
}
