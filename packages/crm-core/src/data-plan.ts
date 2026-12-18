/** 校验 CRM 固定 PG17 迁移摘要并读取当前 Schema 的真实结构；不执行 DDL、不自动迁移。 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { postgresStructureFromMigrations } from "@rental-os/platform-core-host/postgres-structure";
import { readPostgresPhysicalData } from "@rental-os/platform-core-host/postgres-physical";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CRM_DATA_VERSION } from "./contracts";
import { CRM_MIGRATIONS } from "./manifest";

export function readCrmCurrentPhysicalData(reader: Pick<CoreHostSqlTransaction, "$queryRaw">) {
  const migrations = CRM_MIGRATIONS.map(migration => {
    const bytes = readFileSync(resolve(__dirname, "..", migration.file));
    if (createHash("sha256").update(bytes).digest("hex") !== migration.sha256)
      throw new Error("CRM 迁移与固定清单不一致");
    return bytes.toString("utf8");
  });
  return readPostgresPhysicalData(reader, postgresStructureFromMigrations(migrations), CRM_DATA_VERSION);
}
