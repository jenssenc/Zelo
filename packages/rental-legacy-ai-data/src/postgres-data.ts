/** 固定 AI 数据贡献的 PostgreSQL 17 结构计划，供所选宿主沿原迁移账核定可用性。
 * 只解析已校验材料和读取实际结构；不执行回填、迁移或推断旧库已经升级。 */
import type { CorePostgresDataPlan } from "@rental-os/core-host/postgres-deployment";
import { postgresMigrationStatements, postgresStructureFromMigrations } from "@rental-os/platform-core-host/postgres-structure";
import { readPostgresPhysicalData } from "@rental-os/platform-core-host/postgres-physical";
import { assertAiNativeDataContribution, type AiNativeDataContribution } from "./data";

export function createAiNativePostgresDataPlanFromContribution(contribution: AiNativeDataContribution): CorePostgresDataPlan {
  assertAiNativeDataContribution(contribution);
  const structureStatements: string[] = [];
  for (const migration of contribution.migrations) {
    for (const statement of postgresMigrationStatements(migration.sql)) {
      if (/^UPDATE\b/i.test(statement)) throw new Error("AI 数据计划包含未核定的回填语句");
      structureStatements.push(statement);
    }
  }
  const expected = postgresStructureFromMigrations([structureStatements.join(";\n") + ";"]);
  const data = structuredClone(contribution.data), version = data.version;
  return {
    data,
    migrationNames: contribution.migrations.map(migration => migration.name),
    readPhysical: database => readPostgresPhysicalData(database, expected, version)
  };
}
