/** 公共宿主数据发行基线（PostgreSQL 17）。迁移摘要与实际物理观察分开，只有读取原账/结构后可判准入。 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CoreDataContractSchema } from "@rental-os/core-contracts";
import { postgresStructureFromMigrations, readPostgresPhysicalData, extendPostgresPublicForeignKeys,
  type PostgresForeignKeyExtension } from "@rental-os/platform-core-host";
import type { CorePostgresDataPlan } from "@rental-os/core-host/postgres-deployment";

export const PUBLIC_PLATFORM_DATA_VERSION = "0.2.0";
const migrations = [
  { id: "platform.foundation", name: "20261219000000_pg_public_foundation", sha256: "9fb8987c2ffaae6898b09ea70a3cb2a54b8413cfecfd781683327601e61c5c93" }
] as const;
const baseDataContract = CoreDataContractSchema.parse({
  version: PUBLIC_PLATFORM_DATA_VERSION,
  readable: { minInclusive: "0.2.0", maxExclusive: "0.3.0" },
  migrations: migrations.map(migration => ({
    id: migration.id,
    file: `prisma/migrations/${migration.name}/migration.sql`,
    sha256: migration.sha256,
  })),
});
const baseMigrationNames = migrations.map(migration => migration.name);
let foundation: ReturnType<typeof postgresStructureFromMigrations> | undefined;

export function createPublicPlatformDataPlan(coreForeignKeys: readonly PostgresForeignKeyExtension[] = []): CorePostgresDataPlan {
  const contents = migrations.map(migration => {
    const file = resolve(__dirname, "../prisma/migrations", migration.name, "migration.sql");
    const content = readFileSync(file);
    if (createHash("sha256").update(content).digest("hex") !== migration.sha256)
      throw new Error(`公共迁移原文摘要变化：${migration.name}`);
    return content;
  });
  // 每次核原件摘要，只在本模块内部复用对应的结构。Core 外键沿各自部署组合单独复制。
  foundation ??= postgresStructureFromMigrations(contents.map(content => content.toString("utf8")));
  const expected = coreForeignKeys.length ? extendPostgresPublicForeignKeys(foundation, coreForeignKeys) : foundation;
  const data = structuredClone(baseDataContract);
  return { data, migrationNames: [...baseMigrationNames],
    readPhysical: database => readPostgresPhysicalData(database, expected, data.version) };
}
