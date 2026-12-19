/** MCP 的只读 PostgreSQL 17 结构计划；原 SQL 和账本不由此执行或补造。
 * 宿主登记同一计划到原迁移账观察器，结构通过不等于能力或权限就绪。 */
import type { CorePlatformDataCapabilityRelease } from '@rental-os/core-contracts';
import type { CorePostgresDataPlan } from '@rental-os/core-host/postgres-deployment';
import { postgresCheckShape, postgresMigrationStatements, postgresStructureFromMigrations } from '@rental-os/platform-core-host/postgres-structure';
import { readPostgresPhysicalData } from '@rental-os/platform-core-host/postgres-physical';
import { readMcpDataPackage } from './data-capability.js';

/** 列注释留在原迁移材料中；公共物理合同只观察列、键、约束与索引。 */
function structuralSql(sql: string): string {
  return postgresMigrationStatements(sql).filter(statement => !/^COMMENT ON COLUMN "[^"]+"\."[^"]+" IS '(?:''|[^'])*'$/u.test(statement))
    .join(';\n') + ';';
}

/** 原账名仅在取得同一 PG 数据链实际执行证据后由宿主传入。 */
export function createMcpPostgresDataPlan(input: {
  files: ReadonlyMap<string, Uint8Array>;
  release: CorePlatformDataCapabilityRelease;
  originalMigrationNames?: readonly string[];
}): CorePostgresDataPlan {
  const fixed = readMcpDataPackage(input.files, input.release);
  const expected = postgresStructureFromMigrations(fixed.migrations.map(migration => structuralSql(migration.sql)));
  if (expected.length !== 30 || expected.some(table => {
    const identifiers = [table.name, ...table.columns.map(column => column.name),
      ...table.indexes.map(index => index.name), ...table.checks.map(check => check.name),
      ...table.foreignKeys.map(key => key.name)];
    return identifiers.some(value => Buffer.byteLength(value, 'utf8') > 63)
      || table.checks.some(check => !postgresCheckShape(check.clause))
      || table.foreignKeys.some(key => !table.indexes.some(index => key.columns.every((column, at) => index.columns[at] === column)));
  })) throw new Error('MCP PG 结构材料不完整、标识符越界或缺少外键索引');
  const data = structuredClone(fixed.release.data);
  const migrationNames = input.originalMigrationNames === undefined
    ? data.migrations.map(migration => `platform-capability.${migration.id}`) : [...input.originalMigrationNames];
  if (migrationNames.length !== data.migrations.length || new Set(migrationNames).size !== migrationNames.length
    || migrationNames.some(value => typeof value !== 'string' || !value || value.length > 255 || /[\u0000-\u001f\u007f]/u.test(value)))
    throw new Error('MCP 原迁移名与固定材料未逐项对应');
  return { data, migrationNames, readPhysical: database => readPostgresPhysicalData(database, expected, data.version) };
}
