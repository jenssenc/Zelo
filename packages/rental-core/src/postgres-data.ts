/** Rental新库数据计划（PostgreSQL 17），从本版不可变SQL观察实际结构与原Prisma账。
 * 只读取包内迁移；不执行DDL，不把旧混合库或迁移清单视为已部署。 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CorePostgresDataPlan } from "@rental-os/core-host/postgres-deployment";
import { postgresForeignKeyExtension, postgresMigrationStatements, postgresStructureFromMigrations, readPostgresPhysicalData,
  type PostgresForeignKeyExtension } from "@rental-os/platform-core-host";
import { createRentalDataRelease, RENTAL_DATA_MIGRATIONS, RENTAL_DATA_READABLE, RENTAL_DATA_VERSION,
  type RentalDataRelease } from "./data";

export interface RentalPostgresDataPlan extends CorePostgresDataPlan {
  /** 宿主把所选Core的公共外键交给公共数据计划，两个所有者分别核实际结构。 */
  readonly publicForeignKeys: readonly PostgresForeignKeyExtension[];
}

export function createRentalPostgresDataPlan(): RentalPostgresDataPlan {
  const release = createRentalDataRelease({ version: RENTAL_DATA_VERSION, readable: RENTAL_DATA_READABLE,
    migrations: RENTAL_DATA_MIGRATIONS.map(migration => ({ ...migration,
      bytes: readFileSync(resolve(__dirname, "..", migration.file)) })) });
  return createRentalPostgresDataPlanFromRelease(release);
}

/** 固定安装包的同一次字节快照供新宿主使用；不再读取作者目录的另一份迁移。 */
export function createRentalPostgresDataPlanFromRelease(release: RentalDataRelease): RentalPostgresDataPlan {
  const statements = postgresMigrationStatements(release.migrationSql.join("\n"));
  const publicTables = new Set(["auth_sessions", "OperationLog"]);
  const publicForeignKeys: PostgresForeignKeyExtension[] = [], ownStatements: string[] = [];
  for (const statement of statements) {
    const table = /^ALTER\s+TABLE\s+"([^"]+)"/i.exec(statement)?.[1];
    if (table && publicTables.has(table)) publicForeignKeys.push(postgresForeignKeyExtension(statement));
    else ownStatements.push(statement);
  }
  const expected = postgresStructureFromMigrations([ownStatements.join(";\n") + ";"]);
  return { data: release.data, migrationNames: release.deploymentMigrationNames, publicForeignKeys,
    readPhysical: database => readPostgresPhysicalData(database, expected, release.data.version) };
}
