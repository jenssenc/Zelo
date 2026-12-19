/** Public AI physical expectations (PostgreSQL 17) and the same Prisma migration ledger. */
import type { CorePostgresDataPlan } from "@rental-os/core-host/postgres-deployment";
import { extendPostgresPublicForeignKeys, postgresMigrationStatements, postgresStructureFromMigrations,
  type PostgresForeignKeyExtension } from "@rental-os/platform-core-host/postgres-structure";
import { readPostgresPhysicalData } from "@rental-os/platform-core-host/postgres-physical";
import { assertPublicAiDataContribution, type PublicAiDataContribution } from "./public-data";

/** Selected Core extensions supply keys derived from their fixed migration bytes. */
export function createPublicAiPostgresDataPlan(contribution: PublicAiDataContribution,
  foreignKeys: readonly PostgresForeignKeyExtension[] = []): CorePostgresDataPlan {
  assertPublicAiDataContribution(contribution);
  const structure: string[] = [];
  for (const item of contribution.migrations) for (const statement of postgresMigrationStatements(item.sql)) {
    if (/^UPDATE\b/i.test(statement)) throw new Error("公共 AI 数据计划含未核定回填");
    structure.push(statement);
  }
  const expected = extendPostgresPublicForeignKeys(postgresStructureFromMigrations([structure.join(";\n") + ";"]), foreignKeys);
  const data = structuredClone(contribution.data);
  return { data, migrationNames: contribution.migrations.map(item => item.name),
    readPhysical: database => readPostgresPhysicalData(database, expected, data.version) };
}
