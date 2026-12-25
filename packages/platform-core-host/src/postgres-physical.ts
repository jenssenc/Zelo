/** 当前平台物理数据观察；只读取 PostgreSQL pg_catalog，不执行迁移或把迁移清单当就绪。
 * 列/键/检查/外键必须与固定数据版本一致，可追加非唯一索引，不接受额外写入约束。
 * 查询 pg_catalog 对缺失表安全返回空行，不会触发 PostgreSQL 25P02 事务中止。 */
import { createHash } from "node:crypto";
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CorePhysicalDataObservation } from "@rental-os/core-contracts";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { postgresCheckShape, postgresColumnDefault, postgresColumnType, type PostgresTableShape } from "./postgres-structure";

function groupBy<Row>(rows: readonly Row[], key: (row: Row) => string): Map<string, Row[]> {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const name = key(row), group = result.get(name);
    if (group) group.push(row);
    else result.set(name, [row]);
  }
  return result;
}

const fkAction = (code: string): string =>
  code === "a" ? "NO ACTION" : code === "r" ? "RESTRICT" : code === "c" ? "CASCADE"
    : code === "n" ? "SET NULL" : code === "d" ? "SET DEFAULT" : code;

type TableRow = { tableName: string };
type ColumnRow = { tableName: string; name: string; type: string; nullable: boolean; defaultValue: string | null };
type IndexRow = { tableName: string; name: string; position: number | bigint; columnName: string; isUnique: boolean };
type CheckRow = { tableName: string; name: string; clause: string; validated: boolean };
type ForeignKeyRow = {
  tableName: string; name: string; position: number | bigint; columnName: string; targetTable: string;
  targetColumn: string; sameSchema: boolean; deleteRule: string; updateRule: string;
};
type CatalogSnapshot = {
  tables: TableRow[];
  columns: ColumnRow[];
  indexes: IndexRow[];
  indexOptions: Record<string, { method: string; options: number[]; customKeys: boolean }>;
  primaryKeys: Record<string, string>;
  enumValues: Record<string, string[]>;
  checks: CheckRow[];
  foreignKeys: ForeignKeyRow[];
  extraConstraints: number | bigint;
};

// 每个声明最多保留一对已匹配的 CHECK 原文。每次先读当前目录，再核原文和验证状态。
type ExpectedCheck = PostgresTableShape["checks"][number];
const matchedChecks = new WeakMap<ExpectedCheck, { expected: string; observed: string }>();
function matchesCheck(check: ExpectedCheck, row: CheckRow): boolean {
  if (row.validated !== true) return false;
  const cached = matchedChecks.get(check);
  if (cached && cached.expected === check.clause && cached.observed === row.clause) return true;
  const expected = postgresCheckShape(check.clause);
  if (!expected || postgresCheckShape(row.clause) !== expected) return false;
  matchedChecks.set(check, { expected: check.clause, observed: row.clause });
  return true;
}

function matchesType(field: PostgresTableShape["columns"][number], type: string, enums: CatalogSnapshot["enumValues"]) {
  if (!field.enumValues) return postgresColumnType(type) === field.type;
  // format_type 按需引用标识符，迁移中的枚举名称则始终有双引号。
  const quoted = type.startsWith('"') ? type : `"${type}"`;
  const labels = enums[type];
  return field.type === quoted && Array.isArray(labels) && field.enumValues.length === labels.length
    && field.enumValues.every((label, at) => labels[at] === label);
}

export async function readPostgresPhysicalData(database: Pick<CoreHostSqlTransaction, "$queryRaw">,
  expected: readonly PostgresTableShape[], version: string): Promise<CorePhysicalDataObservation | undefined> {
  const tableNames = expected.map(table => table.name);
  if (!tableNames.length || new Set(tableNames).size !== tableNames.length) throw new Error("物理平台检查须有唯一的实际表名");
  // 以文本传输整份快照，避免 Prisma 在跨引擎传递时逐字段反序列化、再编码同一份 JSON。
  const snapshotRows = await database.$queryRaw<Array<{ snapshot: CatalogSnapshot | string }>>(sql`
    WITH target_tables AS (
      SELECT c.oid, c.relname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relpersistence = 'p'
        AND c.relname IN (${join(tableNames)})
        -- Fixed migrations declare ordinary tables. RLS and inheritance can change which rows readers see.
        AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits h WHERE h.inhparent = c.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits h WHERE h.inhrelid = c.oid)
    ), target_indexes AS (
      SELECT t.relname, i.indrelid, i.indexrelid, i.indkey, i.indnkeyatts, i.indisunique, i.indisprimary,
        i.indisvalid, i.indnullsnotdistinct, i.indpred IS NOT NULL AS partial, i.indexprs IS NOT NULL AS expression,
        i.indclass, i.indcollation, i.indoption
      FROM target_tables t
      JOIN pg_catalog.pg_index i ON i.indrelid = t.oid
    )
    SELECT json_build_object(
      'tables', COALESCE((
        SELECT json_agg(q) FROM (
          SELECT t.relname AS "tableName"
          FROM target_tables t
          ORDER BY t.relname
        ) q
      ), '[]'::json),
      'columns', COALESCE((
        SELECT json_agg(q) FROM (
          SELECT t.relname AS "tableName", a.attname AS "name",
            pg_catalog.format_type(a.atttypid, a.atttypmod) AS "type",
            (NOT a.attnotnull) AS "nullable",
            pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS "defaultValue"
          FROM target_tables t
          JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
          LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = t.oid AND d.adnum = a.attnum
          ORDER BY t.relname, a.attnum
        ) q
      ), '[]'::json),
      'indexes', COALESCE((
        SELECT json_agg(q) FROM (
          SELECT i.relname AS "tableName", ic.relname AS "name",
            ord.pos::int AS "position",
            a.attname AS "columnName",
            i.indisunique AS "isUnique"
          FROM target_indexes i
          JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
          CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS ord(attnum, pos)
          LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ord.attnum
          WHERE i.indisvalid AND NOT i.partial AND ord.pos <= i.indnkeyatts AND ord.attnum > 0
          ORDER BY i.relname, ic.relname, ord.pos
        ) q
      ), '[]'::json),
      -- 同一 schema 内索引名唯一。只传输偏离默认 B-tree 的属性，保留原键列摘要。
      'indexOptions', COALESCE((
        SELECT json_object_agg(q.name, q) FROM (
          SELECT ic.relname AS name, am.amname AS method, i.indoption::int2[] AS options,
            -- 固定迁移仅声明普通键。非默认操作符类和排序规则会改变可用的比较与索引扫描。
            (i.expression
              OR i.indclass::oid[] && ARRAY(SELECT oid FROM pg_catalog.pg_opclass WHERE NOT opcdefault)
              OR NOT (i.indcollation::oid[] <@ ARRAY[0::oid, 'pg_catalog."default"'::regcollation::oid])) AS "customKeys"
          FROM target_indexes i
          JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
          JOIN pg_catalog.pg_am am ON am.oid = ic.relam
          WHERE i.indisvalid AND NOT i.partial
        ) q WHERE q.method <> 'btree' OR q."customKeys" OR 0 <> ANY(q.options)
      ), '{}'::json),
      'primaryKeys', COALESCE((
        SELECT json_object_agg(i.relname, ic.relname)
        FROM target_indexes i
        JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
        WHERE i.indisprimary AND i.indisvalid
      ), '{}'::json),
      'enumValues', COALESCE((
        SELECT json_object_agg(q.type_name, q.labels) FROM (
          SELECT pg_catalog.format_type(e.enumtypid, NULL) AS type_name,
            json_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
          FROM pg_catalog.pg_enum e
          JOIN pg_catalog.pg_type ty ON ty.oid = e.enumtypid
          JOIN pg_catalog.pg_namespace ns ON ns.oid = ty.typnamespace
          WHERE ns.nspname = current_schema()
          GROUP BY e.enumtypid
        ) q
      ), '{}'::json),
      'checks', COALESCE((
        SELECT json_agg(q) FROM (
          SELECT t.relname AS "tableName", con.conname AS "name",
            pg_catalog.pg_get_constraintdef(con.oid) AS "clause", con.convalidated AS "validated"
          FROM pg_catalog.pg_constraint con
          JOIN target_tables t ON t.oid = con.conrelid
          WHERE con.contype = 'c'
          ORDER BY t.relname, con.conname
        ) q
      ), '[]'::json),
      'foreignKeys', COALESCE((
        SELECT json_agg(q) FROM (
          SELECT t.relname AS "tableName", con.conname AS "name", ord.pos::int AS "position",
            (SELECT attname FROM pg_catalog.pg_attribute WHERE attrelid = con.conrelid AND attnum = ord.attnum) AS "columnName",
            ft.relname AS "targetTable",
            (SELECT attname FROM pg_catalog.pg_attribute WHERE attrelid = con.confrelid AND attnum = ord.fattnum) AS "targetColumn",
            (fn.nspname = current_schema()) AS "sameSchema",
            con.confdeltype::text AS "deleteRule", con.confupdtype::text AS "updateRule"
          FROM pg_catalog.pg_constraint con
          JOIN target_tables t ON t.oid = con.conrelid
          JOIN pg_catalog.pg_class ft ON ft.oid = con.confrelid
          JOIN pg_catalog.pg_namespace fn ON fn.oid = ft.relnamespace
          CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS ord(attnum, fattnum, pos)
          WHERE con.contype = 'f' AND con.convalidated
          ORDER BY t.relname, con.conname, ord.pos
        ) q
      ), '[]'::json),
      'extraConstraints', (
        -- 当前迁移合同只声明普通列。标识列和生成列会改变可写性，即使 pg_attrdef 表达式相同。
        (SELECT count(*)::int FROM pg_catalog.pg_attribute a JOIN target_tables t ON t.oid = a.attrelid
          WHERE a.attnum > 0 AND NOT a.attisdropped AND (a.attidentity <> '' OR a.attgenerated <> ''
            OR a.attcollation NOT IN (0::oid, 'pg_catalog."default"'::regcollation::oid)))
        +
        (SELECT count(*)::int FROM pg_catalog.pg_constraint con JOIN target_tables t ON t.oid = con.conrelid
          WHERE con.contype = 'x' OR con.condeferrable
            OR (con.contype = 'f' AND (NOT con.convalidated OR con.confmatchtype <> 's' OR con.confdelsetcols IS NOT NULL)))
        +
        (SELECT count(*)::int FROM target_indexes i
          WHERE i.indisunique AND (NOT i.indisvalid OR i.indnullsnotdistinct OR i.partial
            OR 0 = ANY(i.indkey::int2[])))
      )
    )::text AS "snapshot"`);
  if (!Array.isArray(snapshotRows) || snapshotRows.length !== 1 || !snapshotRows[0]?.snapshot) return;
  const snapshot = snapshotRows[0].snapshot;
  const parsed: CatalogSnapshot = typeof snapshot === "string" ? JSON.parse(snapshot) : snapshot;
  if (parsed.extraConstraints !== 0 || !parsed.primaryKeys || !parsed.enumValues || !parsed.indexOptions) return;
  const { tables, columns, indexes, checks, foreignKeys } = parsed;
  if (tables.length !== expected.length) return;
  const actualTables = new Set(tables.map(row => row.tableName));
  const columnsByTable = groupBy(columns, row => row.tableName);
  const indexesByTable = groupBy(indexes, row => row.tableName);
  const checksByTable = groupBy(checks, row => row.tableName);
  const foreignKeysByTable = groupBy(foreignKeys, row => row.tableName);
  for (const table of expected) {
    if (!actualTables.has(table.name)) return;
    const fields = columnsByTable.get(table.name) ?? [];
    if (fields.length !== table.columns.length || fields.some((row, index) => {
      const field = table.columns[index];
      return row.name !== field.name
        || !matchesType(field, row.type, parsed.enumValues)
        || Boolean(row.nullable) !== field.nullable
        || postgresColumnDefault(field.type, row.defaultValue) !== field.defaultValue;
    })) return;
    const tableIndexes = indexesByTable.get(table.name) ?? [];
    const indexesByName = groupBy(tableIndexes, row => row.name);
    for (const index of table.indexes) {
      if (index.primary !== undefined && index.primary !== (parsed.primaryKeys[table.name] === index.name)) return;
      const actual = Object.hasOwn(parsed.indexOptions, index.name) ? parsed.indexOptions[index.name] : undefined;
      if (actual?.customKeys || (actual?.method ?? "btree") !== (index.method ?? "btree")) return;
      const rows = indexesByName.get(index.name);
      if (!rows || rows.length !== index.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || (actual?.options[at] ?? 0) !== (index.sortOptions?.[at] ?? 0)
        || row.columnName !== index.columns[at] || Boolean(row.isUnique) !== index.unique)) return;
      indexesByName.delete(index.name);
    }
    for (const rows of indexesByName.values()) if (rows.some(row => row.isUnique)) return;
    const tableChecks = checksByTable.get(table.name) ?? [];
    if (tableChecks.length !== table.checks.length) return;
    const checksByName = groupBy(tableChecks, row => row.name);
    for (const check of table.checks) {
      const rows = checksByName.get(check.name);
      if (rows?.length !== 1 || !matchesCheck(check, rows[0])) return;
      checksByName.delete(check.name);
    }
    const keys = foreignKeysByTable.get(table.name) ?? [];
    const fksByName = groupBy(keys, row => row.name);
    if (fksByName.size !== table.foreignKeys.length) return;
    for (const key of table.foreignKeys) {
      const rows = fksByName.get(key.name);
      if (!rows || rows.length !== key.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || row.columnName !== key.columns[at] || row.targetTable !== key.targetTable || row.targetColumn !== key.targetColumns[at]
        || !row.sameSchema || fkAction(row.deleteRule) !== key.deleteRule || fkAction(row.updateRule) !== key.updateRule)) return;
      fksByName.delete(key.name);
    }
  }
  // 原摘要只覆盖五组目录行。文本快照经 JSON.parse 后没有 bigint，避免逐字段调用转换器。
  const material = { tables, columns, indexes, checks, foreignKeys };
  const bytes = typeof snapshot === "string" ? JSON.stringify(material)
    : JSON.stringify(material, (_key, value) => typeof value === "bigint" ? value.toString() : value);
  return { version, observedAt: new Date().toISOString(), sha256: createHash("sha256").update(bytes).digest("hex") };
}
