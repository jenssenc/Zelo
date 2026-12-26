/** 校验 CRM 固定 PG17 迁移摘要并读取当前 Schema 的真实结构；不执行 DDL、不自动迁移。 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { postgresStructureFromMigrations } from "@rental-os/platform-core-host/postgres-structure";
import { readPostgresPhysicalData } from "@rental-os/platform-core-host/postgres-physical";
import type { CorePhysicalDataObservation } from "@rental-os/core-contracts";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CRM_DATA_VERSION } from "./contracts";
import { CRM_MIGRATIONS } from "./manifest";

// 只复用已核摘要的迁移解析结果。实际目录、原账及当前 Schema 仍在本次请求的原事务中观察。
let parsed: { key: string; tables: ReturnType<typeof postgresStructureFromMigrations> } | undefined;
function crmStructure() {
  const migrations = CRM_MIGRATIONS.map(migration => {
    const bytes = readFileSync(resolve(__dirname, "..", migration.file));
    if (createHash("sha256").update(bytes).digest("hex") !== migration.sha256)
      throw new Error("CRM 迁移与固定清单不一致");
    return bytes.toString("utf8");
  });
  const key = CRM_MIGRATIONS.map(m => m.sha256).join(":");
  if (parsed?.key !== key) parsed = { key, tables: postgresStructureFromMigrations(migrations) };
  return parsed.tables;
}

export function readCrmCurrentPhysicalData(reader: Pick<CoreHostSqlTransaction, "$queryRaw">) {
  return readPostgresPhysicalData(reader, crmStructure(), CRM_DATA_VERSION);
}

/** 保留原设置专属观察的三表范围与版本；结构仍由固定 PG 基线和当前 Schema 的实际元数据核定。 */
export async function readCrmSettingsPhysicalData(reader: Pick<CoreHostSqlTransaction, "$queryRaw">,
  clock: () => Date = () => new Date()): Promise<CorePhysicalDataObservation | undefined> {
  const names = new Set(["crm_pipeline_versions", "crm_settings", "crm_setting_operations"]);
  const observation = await readPostgresPhysicalData(reader, crmStructure().filter(table => names.has(table.name)), "0.1.0");
  return observation && { ...observation, observedAt: clock().toISOString() };
}
