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

export async function readPostgresPhysicalData(database: Pick<CoreHostSqlTransaction, "$queryRaw">,
  expected: readonly PostgresTableShape[], version: string): Promise<CorePhysicalDataObservation | undefined> {
  const tableNames = expected.map(table => table.name);
  if (!tableNames.length) throw new Error("物理平台检查必须有实际数据表");
  const [tables, columns, indexes, checks, foreignKeys] = await Promise.all([
    database.$queryRaw<Array<{ tableName: string }>>(sql`
      SELECT c.relname AS "tableName"
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relname IN (${join(tableNames)})
      ORDER BY c.relname`),
    database.$queryRaw<Array<{ tableName: string; name: string; type: string; nullable: boolean; defaultValue: string | null }>>(sql`
      SELECT c.relname AS "tableName", a.attname AS "name",
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS "type",
        (NOT a.attnotnull) AS "nullable",
        pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS "defaultValue"
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relname IN (${join(tableNames)})
      ORDER BY c.relname, a.attnum`),
    database.$queryRaw<Array<{ tableName: string; name: string; position: number | bigint; columnName: string; isUnique: boolean }>>(sql`
      SELECT t.relname AS "tableName", ic.relname AS "name",
        ord.pos::int AS "position", a.attname AS "columnName", i.indisunique AS "isUnique"
      FROM pg_catalog.pg_class t
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_index i ON i.indrelid = t.oid AND i.indisvalid AND i.indpred IS NULL
      JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
      CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS ord(attnum, pos)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum
      WHERE n.nspname = current_schema() AND t.relkind = 'r' AND t.relname IN (${join(tableNames)})
      ORDER BY t.relname, ic.relname, ord.pos`),
    database.$queryRaw<Array<{ tableName: string; name: string; clause: string; validated: boolean }>>(sql`
      SELECT t.relname AS "tableName", con.conname AS "name",
        pg_catalog.pg_get_constraintdef(con.oid) AS "clause", con.convalidated AS "validated"
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class t ON t.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = current_schema() AND con.contype = 'c' AND t.relname IN (${join(tableNames)})
      ORDER BY t.relname, con.conname`),
    database.$queryRaw<Array<{ tableName: string; name: string; position: number | bigint; columnName: string; targetTable: string;
      targetColumn: string; sameSchema: boolean; deleteRule: string; updateRule: string }>>(sql`
      SELECT t.relname AS "tableName", con.conname AS "name", ord.pos::int AS "position",
        a.attname AS "columnName", ft.relname AS "targetTable", fa.attname AS "targetColumn",
        (fn.nspname = current_schema()) AS "sameSchema",
        con.confdeltype::text AS "deleteRule", con.confupdtype::text AS "updateRule"
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class t ON t.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_class ft ON ft.oid = con.confrelid
      JOIN pg_catalog.pg_namespace fn ON fn.oid = ft.relnamespace
      CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS ord(attnum, fattnum, pos)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum
      JOIN pg_catalog.pg_attribute fa ON fa.attrelid = ft.oid AND fa.attnum = ord.fattnum
      WHERE n.nspname = current_schema() AND con.contype = 'f' AND t.relname IN (${join(tableNames)})
      ORDER BY t.relname, con.conname, ord.pos`)
  ]);
  if (tables.length !== expected.length) return;
  const tablesByName = byTable(tables), columnsByTable = byTable(columns), indexesByTable = byTable(indexes),
    checksByTable = byTable(checks), foreignKeysByTable = byTable(foreignKeys);
  for (const table of expected) {
    if (!tablesByName.get(table.name)?.[0]) return;
    const fields = columnsByTable.get(table.name) ?? [];
    if (fields.length !== table.columns.length || fields.some((row, index) => {
      const field = table.columns[index];
      return row.name !== field.name
        || postgresColumnType(row.type) !== field.type
        || Boolean(row.nullable) !== field.nullable
        || postgresColumnDefault(field.type, row.defaultValue) !== field.defaultValue;
    })) return;
    const tableIndexes = indexesByTable.get(table.name) ?? [];
    for (const index of table.indexes) {
      const rows = tableIndexes.filter(row => row.name === index.name);
      if (rows.length !== index.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || row.columnName !== index.columns[at] || Boolean(row.isUnique) !== index.unique)) return;
    }
    if (tableIndexes.some(row => Boolean(row.isUnique) && !table.indexes.some(index => index.name === row.name && index.unique))) return;
    const tableChecks = checksByTable.get(table.name) ?? [];
    if (tableChecks.length !== table.checks.length || table.checks.some(check => {
      const expectedShape = postgresCheckShape(check.clause);
      return !expectedShape || !tableChecks.some(row => row.name === check.name && Boolean(row.validated)
        && postgresCheckShape(row.clause) === expectedShape);
    })) return;
    const keys = foreignKeysByTable.get(table.name) ?? [];
    if (keys.length !== table.foreignKeys.reduce((count, key) => count + key.columns.length, 0)) return;
    for (const key of table.foreignKeys) {
      const rows = keys.filter(row => row.name === key.name);
      if (rows.length !== key.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || row.columnName !== key.columns[at] || row.targetTable !== key.targetTable || row.targetColumn !== key.targetColumns[at]
        || !row.sameSchema || fkAction(row.deleteRule) !== key.deleteRule || fkAction(row.updateRule) !== key.updateRule)) return;
    }
  }
  return { version, observedAt: new Date().toISOString(), sha256: createHash("sha256").update(JSON.stringify(
    { tables, columns, indexes, checks, foreignKeys }, (_key, value) => typeof value === "bigint" ? value.toString() : value)).digest("hex") };
}
