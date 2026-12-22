/** 当前平台物理数据观察；只读取 PostgreSQL pg_catalog，不执行迁移或把迁移清单当就绪。
 * 列/键/检查/外键必须与固定数据版本一致，可追加非唯一索引，不接受额外写入约束。
 * 查询 pg_catalog 对缺失表安全返回空行，不会触发 PostgreSQL 25P02 事务中止。 */
import { createHash } from "node:crypto";
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CorePhysicalDataObservation } from "@rental-os/core-contracts";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { postgresCheckShape, postgresColumnDefault, postgresColumnType, type PostgresTableShape } from "./postgres-structure";

function byTable<Row extends { tableName: string }>(rows: readonly Row[]): Map<string, Row[]> {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const group = result.get(row.tableName);
    if (group) group.push(row);
    else result.set(row.tableName, [row]);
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
  primaryKeys: Record<string, string>;
  enumValues: Record<string, string[]>;
  checks: CheckRow[];
  foreignKeys: ForeignKeyRow[];
  extraConstraints: number | bigint;
};

interface CompiledExpectedTable {
  uniqueIndexNames: ReadonlySet<string>;
  checkShapes: ReadonlyArray<string | undefined>;
  foreignKeyColumnTotal: number;
}

const compiledExpectedCache = new WeakMap<readonly PostgresTableShape[], Map<string, CompiledExpectedTable>>();

function compileExpected(expected: readonly PostgresTableShape[]): Map<string, CompiledExpectedTable> {
  let cached = compiledExpectedCache.get(expected);
  if (cached) return cached;
  cached = new Map();
  for (const table of expected) {
    cached.set(table.name, {
      uniqueIndexNames: new Set(table.indexes.filter(index => index.unique).map(index => index.name)),
      checkShapes: table.checks.map(check => postgresCheckShape(check.clause)),
      foreignKeyColumnTotal: table.foreignKeys.reduce((count, key) => count + key.columns.length, 0),
    });
  }
  compiledExpectedCache.set(expected, cached);
  return cached;
}

function byName<Row extends { name: string }>(rows: readonly Row[]): Map<string, Row[]> {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const group = result.get(row.name);
    if (group) group.push(row);
    else result.set(row.name, [row]);
  }
  return result;
}

export async function readPostgresPhysicalData(database: Pick<CoreHostSqlTransaction, "$queryRaw">,
  expected: readonly PostgresTableShape[], version: string): Promise<CorePhysicalDataObservation | undefined> {
  const tableNames = expected.map(table => table.name);
  if (!tableNames.length) throw new Error("物理平台检查必须有实际数据表");
  const snapshotRows = await database.$queryRaw<Array<{ snapshot: CatalogSnapshot | string }>>(sql`
    WITH target_tables AS (
      SELECT c.oid, c.relname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relname IN (${join(tableNames)})
    )
    SELECT json_build_object(
      'tables', COALESCE((
        SELECT json_agg(row_to_json(q)) FROM (
          SELECT t.relname AS "tableName"
          FROM target_tables t
          ORDER BY t.relname
        ) q
      ), '[]'::json),
      'columns', COALESCE((
        SELECT json_agg(row_to_json(q)) FROM (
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
        SELECT json_agg(row_to_json(q)) FROM (
          SELECT t.relname AS "tableName", ic.relname AS "name",
            ord.pos::int AS "position", a.attname AS "columnName", i.indisunique AS "isUnique"
          FROM target_tables t
          JOIN pg_catalog.pg_index i ON i.indrelid = t.oid AND i.indisvalid AND i.indpred IS NULL
          JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
          CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS ord(attnum, pos)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum
          WHERE ord.pos <= i.indnkeyatts
          ORDER BY t.relname, ic.relname, ord.pos
        ) q
      ), '[]'::json),
      'primaryKeys', COALESCE((
        SELECT json_object_agg(t.relname, ic.relname)
        FROM target_tables t
        JOIN pg_catalog.pg_index i ON i.indrelid = t.oid AND i.indisprimary AND i.indisvalid
        JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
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
        SELECT json_agg(row_to_json(q)) FROM (
          SELECT t.relname AS "tableName", con.conname AS "name",
            pg_catalog.pg_get_constraintdef(con.oid) AS "clause", con.convalidated AS "validated"
          FROM pg_catalog.pg_constraint con
          JOIN target_tables t ON t.oid = con.conrelid
          WHERE con.contype = 'c'
          ORDER BY t.relname, con.conname
        ) q
      ), '[]'::json),
      'foreignKeys', COALESCE((
        SELECT json_agg(row_to_json(q)) FROM (
          SELECT t.relname AS "tableName", con.conname AS "name", ord.pos::int AS "position",
            a.attname AS "columnName", ft.relname AS "targetTable", fa.attname AS "targetColumn",
            (fn.nspname = current_schema()) AS "sameSchema",
            con.confdeltype::text AS "deleteRule", con.confupdtype::text AS "updateRule"
          FROM pg_catalog.pg_constraint con
          JOIN target_tables t ON t.oid = con.conrelid
          JOIN pg_catalog.pg_class ft ON ft.oid = con.confrelid
          JOIN pg_catalog.pg_namespace fn ON fn.oid = ft.relnamespace
          CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS ord(attnum, fattnum, pos)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum
          JOIN pg_catalog.pg_attribute fa ON fa.attrelid = ft.oid AND fa.attnum = ord.fattnum
          WHERE con.contype = 'f' AND con.convalidated
          ORDER BY t.relname, con.conname, ord.pos
        ) q
      ), '[]'::json),
      'extraConstraints', (
        (SELECT count(*)::int FROM pg_catalog.pg_constraint con JOIN target_tables t ON t.oid = con.conrelid
          WHERE con.contype = 'x' OR con.condeferrable
            OR (con.contype = 'f' AND (NOT con.convalidated OR con.confmatchtype <> 's' OR con.confdelsetcols IS NOT NULL)))
        +
        (SELECT count(*)::int FROM pg_catalog.pg_index i JOIN target_tables t ON t.oid = i.indrelid
          WHERE i.indisunique AND (NOT i.indisvalid OR i.indnullsnotdistinct OR i.indpred IS NOT NULL
            OR 0 = ANY(i.indkey::int2[])))
      )
    ) AS "snapshot"`);
  if (!Array.isArray(snapshotRows) || snapshotRows.length !== 1 || !snapshotRows[0]?.snapshot) return;
  const parsed: CatalogSnapshot = typeof snapshotRows[0].snapshot === "string"
    ? JSON.parse(snapshotRows[0].snapshot) : snapshotRows[0].snapshot;
  if (parsed.extraConstraints !== 0 || !parsed.primaryKeys || !parsed.enumValues) return;
  const { tables, columns, indexes, checks, foreignKeys } = parsed;
  if (tables.length !== expected.length) return;
  const compiledByTable = compileExpected(expected);
  const tablesByName = byTable(tables), columnsByTable = byTable(columns), indexesByTable = byTable(indexes),
    checksByTable = byTable(checks), foreignKeysByTable = byTable(foreignKeys);
  for (const table of expected) {
    if (!tablesByName.get(table.name)?.[0]) return;
    const compiled = compiledByTable.get(table.name)!;
    const fields = columnsByTable.get(table.name) ?? [];
    if (fields.length !== table.columns.length || fields.some((row, index) => {
      const field = table.columns[index];
      const labels = parsed.enumValues[field.type];
      return row.name !== field.name
        || postgresColumnType(row.type) !== field.type
        || (field.enumValues && (!Array.isArray(labels) || labels.length !== field.enumValues.length
          || field.enumValues.some((label, at) => labels[at] !== label)))
        || Boolean(row.nullable) !== field.nullable
        || postgresColumnDefault(field.type, row.defaultValue) !== field.defaultValue;
    })) return;
    const tableIndexes = indexesByTable.get(table.name) ?? [];
    const indexesByName = byName(tableIndexes);
    for (const index of table.indexes) {
      if (index.primary !== undefined && index.primary !== (parsed.primaryKeys[table.name] === index.name)) return;
      const rows = indexesByName.get(index.name);
      if (!rows || rows.length !== index.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || row.columnName !== index.columns[at] || Boolean(row.isUnique) !== index.unique)) return;
    }
    if (tableIndexes.some(row => Boolean(row.isUnique) && !compiled.uniqueIndexNames.has(row.name))) return;
    const tableChecks = checksByTable.get(table.name) ?? [];
    if (tableChecks.length !== table.checks.length) return;
    const checksByName = byName(tableChecks);
    if (table.checks.some((check, index) => {
      const expectedShape = compiled.checkShapes[index];
      const observedRows = checksByName.get(check.name);
      return !expectedShape || !observedRows || observedRows.length !== 1 || !Boolean(observedRows[0].validated)
        || postgresCheckShape(observedRows[0].clause) !== expectedShape;
    })) return;
    const keys = foreignKeysByTable.get(table.name) ?? [];
    if (keys.length !== compiled.foreignKeyColumnTotal) return;
    const fksByName = byName(keys);
    for (const key of table.foreignKeys) {
      const rows = fksByName.get(key.name);
      if (!rows || rows.length !== key.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || row.columnName !== key.columns[at] || row.targetTable !== key.targetTable || row.targetColumn !== key.targetColumns[at]
        || !row.sameSchema || fkAction(row.deleteRule) !== key.deleteRule || fkAction(row.updateRule) !== key.updateRule)) return;
    }
  }
  // 新增的目录事实只用于拒绝漂移，原有合规安装仍使用同一份物理摘要材料。
  return { version, observedAt: new Date().toISOString(), sha256: createHash("sha256").update(JSON.stringify(
    { tables, columns, indexes, checks, foreignKeys }, (_key, value) => typeof value === "bigint" ? value.toString() : value)).digest("hex") };
}
