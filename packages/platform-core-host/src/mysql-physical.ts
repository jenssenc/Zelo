/** 当前平台物理数据观察；只读取information_schema，不执行迁移或把迁移清单当就绪。
 * 列/键/检查/外键必须与固定数据版本一致，可追加非唯一索引，不接受额外写入约束。
 * 外键元数据按库/表/约束关联，避免持有业务锁时反复扫描整个库的约束。 */
import { createHash } from "node:crypto";
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CorePhysicalDataObservation } from "@rental-os/core-contracts";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/mysql";
import { mysqlCheckShape, mysqlColumnDefault, mysqlColumnType, mysqlDefaultExpression, mysqlStructureFromMigrations,
  type MysqlTableShape } from "./mysql-structure";

/** 每次先由原包校验文件摘要。只复用同序同文的 DDL 解析结果，实际结构仍从本次事务读取。 */
export function createMysqlMigrationPhysicalReader(version: string, readVerifiedSql: () => readonly string[],
  normalize?: (text: string) => string) {
  let parsed: { texts: string[]; tables: MysqlTableShape[] } | undefined;
  return (database: Pick<CoreHostSqlTransaction, "$queryRaw">) => {
    const texts = readVerifiedSql();
    if (!parsed || parsed.texts.length !== texts.length || parsed.texts.some((text, index) => text !== texts[index])) {
      const tables = mysqlStructureFromMigrations(normalize ? texts.map(normalize) : texts);
      parsed = { texts: [...texts], tables };
    }
    return readMysqlPhysicalData(database, parsed.tables, version);
  };
}

/** 仅索引本次实际读取的行，保持数据库返回顺序、重复行及原摘要输入。 */
function byTable<Row extends { tableName: string }>(rows: readonly Row[]): Map<string, Row[]> {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const group = result.get(row.tableName);
    if (group) group.push(row);
    else result.set(row.tableName, [row]);
  }
  return result;
}

type Reader = Pick<CoreHostSqlTransaction, "$queryRaw">;
async function readStructure(database: Reader, tableNames: readonly string[]) {
  const [tables, columns, indexes, checks, foreignKeys] = await Promise.all([
    database.$queryRaw<Array<{ tableName: string; engine: string; collation: string }>>(sql`
      SELECT TABLE_NAME AS tableName, ENGINE AS engine, TABLE_COLLATION AS collation FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${join(tableNames)}) ORDER BY TABLE_NAME`),
    database.$queryRaw<Array<{ tableName: string; name: string; type: string; nullable: string; collation: string | null; defaultValue: string | null; extra: string }>>(sql`
      SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable,
        COLLATION_NAME AS collation, COLUMN_DEFAULT AS defaultValue, EXTRA AS extra FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${join(tableNames)}) ORDER BY TABLE_NAME,ORDINAL_POSITION`),
    database.$queryRaw<Array<{ tableName: string; name: string; position: number | bigint; columnName: string; nonUnique: number | bigint; prefix: number | bigint | null }>>(sql`
      SELECT TABLE_NAME AS tableName, INDEX_NAME AS name, SEQ_IN_INDEX AS position, COLUMN_NAME AS columnName,
        NON_UNIQUE AS nonUnique, SUB_PART AS prefix FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${join(tableNames)}) ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX`),
    database.$queryRaw<Array<{ tableName: string; name: string; clause: string; enforced: string }>>(sql`
      SELECT t.TABLE_NAME AS tableName,t.CONSTRAINT_NAME AS name,c.CHECK_CLAUSE AS clause,t.ENFORCED AS enforced
      FROM information_schema.TABLE_CONSTRAINTS t STRAIGHT_JOIN information_schema.CHECK_CONSTRAINTS c
        ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME
      WHERE t.CONSTRAINT_SCHEMA=DATABASE() AND t.TABLE_NAME IN (${join(tableNames)}) AND t.CONSTRAINT_TYPE='CHECK'
      ORDER BY t.TABLE_NAME,t.CONSTRAINT_NAME`),
    database.$queryRaw<Array<{ tableName: string; name: string; position: number | bigint; columnName: string; targetTable: string;
      targetColumn: string; sameSchema: number | bigint; deleteRule: string; updateRule: string }>>(sql`
      SELECT k.TABLE_NAME AS tableName,k.CONSTRAINT_NAME AS name,k.ORDINAL_POSITION AS position,k.COLUMN_NAME AS columnName,
        k.REFERENCED_TABLE_NAME AS targetTable,k.REFERENCED_COLUMN_NAME AS targetColumn,(k.REFERENCED_TABLE_SCHEMA=DATABASE()) AS sameSchema,
        r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule FROM information_schema.KEY_COLUMN_USAGE k
      JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA
        AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
      WHERE k.CONSTRAINT_SCHEMA=DATABASE() AND k.TABLE_NAME IN (${join(tableNames)}) AND k.REFERENCED_TABLE_NAME IS NOT NULL
      ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION`)
  ]);
  return { tables, columns, indexes, checks, foreignKeys };
}

type Structure = Awaited<ReturnType<typeof readStructure>>;
const batchRead = Symbol("mysqlPhysicalBatch");
type PhysicalReader = Reader & { [batchRead]?: (names: string[]) => Promise<Structure> };

/** 每个观察独立收集同时发起的物理读取。直接 SQL 和未选择合读的旧读取器沿原事务。 */
export function createMysqlPhysicalBatch(database: Reader): Reader {
  let pending: { names: string[]; result: Promise<Structure | undefined> } | undefined;
  const collect = async (names: string[], firstSize: number) => {
    pending = undefined;
    if (names.length === firstSize) return readStructure(database, names);
    // 同名或大小写相近的表仍分别观察，避免丢失单个所有者应看到的额外记录。
    if (names.length > 512 || names.some(name => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name))
      || new Set(names.map(name => name.toLowerCase())).size !== names.length) return;
    try {
      const rows = await readStructure(database, names);
      const selected = new Set(names);
      if (Object.values(rows).some(set => set.some(row => !selected.has(row.tableName)))) return;
      return rows;
    } catch {
      // 合读失败时由原独立读口确定每个模块的状态，一个可选 Core 的故障不能使其他模块失效。
      return;
    }
  };
  const reader: PhysicalReader = {
    $queryRaw: database.$queryRaw.bind(database),
    async [batchRead](names) {
      if (!pending) {
        const group = [...names];
        pending = { names: group, result: Promise.resolve().then(() => collect(group, names.length)) };
      } else pending.names.push(...names);
      const batch = pending;
      const rows = await batch.result;
      if (!rows) return readStructure(database, names);
      if (batch.names.length === names.length) return rows;
      const selected = new Set(names);
      const belongs = (row: { tableName: string }) => selected.has(row.tableName);
      return { tables: rows.tables.filter(belongs), columns: rows.columns.filter(belongs),
        indexes: rows.indexes.filter(belongs), checks: rows.checks.filter(belongs), foreignKeys: rows.foreignKeys.filter(belongs) };
    }
  };
  return reader;
}

export async function readMysqlPhysicalData(database: Reader,
  expected: readonly MysqlTableShape[], version: string): Promise<CorePhysicalDataObservation | undefined> {
  const tableNames = expected.map(table => table.name);
  if (!tableNames.length) throw new Error("物理平台检查必须有实际数据表");
  const collect = (database as PhysicalReader)[batchRead];
  const { tables, columns, indexes, checks, foreignKeys } = await (collect ? collect(tableNames) : readStructure(database, tableNames));
  if (tables.length !== expected.length) return;
  const tablesByName = byTable(tables), columnsByTable = byTable(columns), indexesByTable = byTable(indexes),
    checksByTable = byTable(checks), foreignKeysByTable = byTable(foreignKeys);
  for (const table of expected) {
    const actual = tablesByName.get(table.name)?.[0];
    if (!actual || actual.engine !== "InnoDB" || actual.collation !== table.collation) return;
    const fields = columnsByTable.get(table.name) ?? [];
    if (fields.length !== table.columns.length || fields.some((row, index) => {
      const field = table.columns[index];
      return row.name !== field.name || mysqlColumnType(row.type) !== field.type || row.nullable !== (field.nullable ? "YES" : "NO")
        || row.collation !== field.collation
        || mysqlColumnDefault(field.type, row.extra.toUpperCase() === "DEFAULT_GENERATED"
          ? row.defaultValue === null ? null : mysqlDefaultExpression(row.defaultValue) : row.defaultValue) !== field.defaultValue
        || !["", "DEFAULT_GENERATED"].includes(row.extra.toUpperCase());
    })) return;
    const tableIndexes = indexesByTable.get(table.name) ?? [];
    for (const index of table.indexes) {
      const rows = tableIndexes.filter(row => row.name === index.name);
      if (rows.length !== index.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || row.columnName !== index.columns[at] || Number(row.nonUnique) !== (index.unique ? 0 : 1) || row.prefix !== null)) return;
    }
    if (tableIndexes.some(row => Number(row.nonUnique) === 0 && !table.indexes.some(index => index.name === row.name && index.unique))) return;
    const tableChecks = checksByTable.get(table.name) ?? [];
    if (tableChecks.length !== table.checks.length || table.checks.some(check => {
      const expectedShape = mysqlCheckShape(check.clause);
      return !expectedShape || !tableChecks.some(row => row.name === check.name && row.enforced === "YES"
        && mysqlCheckShape(row.clause) === expectedShape);
    })) return;
    const keys = foreignKeysByTable.get(table.name) ?? [];
    if (keys.length !== table.foreignKeys.reduce((count, key) => count + key.columns.length, 0)) return;
    for (const key of table.foreignKeys) {
      const rows = keys.filter(row => row.name === key.name);
      if (rows.length !== key.columns.length || rows.some((row, at) => Number(row.position) !== at + 1
        || row.columnName !== key.columns[at] || row.targetTable !== key.targetTable || row.targetColumn !== key.targetColumns[at]
        || Number(row.sameSchema) !== 1 || row.deleteRule !== key.deleteRule || row.updateRule !== key.updateRule)) return;
    }
  }
  return { version, observedAt: new Date().toISOString(), sha256: createHash("sha256").update(JSON.stringify(
    { tables, columns, indexes, checks, foreignKeys }, (_key, value) => typeof value === "bigint" ? value.toString() : value)).digest("hex") };
}
