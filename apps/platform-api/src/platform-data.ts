/** 公共宿主数据发行基线。迁移摘要与实际物理观察分开，只有读取原账/结构后可判准入。 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CoreDataContractSchema } from "@rental-os/core-contracts";
import { mysqlStructureFromMigrations, readMysqlPhysicalData, extendMysqlPublicForeignKeys,
  type MysqlForeignKeyExtension } from "@rental-os/platform-core-host";
import type { CoreMysqlDataPlan } from "@rental-os/core-host/mysql-deployment";

export const PUBLIC_PLATFORM_DATA_VERSION = "0.1.16";
const migrations = [
  { id: "platform.foundation", name: "20261115000000_public_foundation", sha256: "b220ba5046f16900f7d475351ec466ae56c8b9c02cc5de703c8ded83784a710a" },
  { id: "platform.core-access", name: "20261115010000_core_access", sha256: "ef03bb4bae3ff0337213cb1f87aa2ebeb8338faec016be05de645dfea54c2411" },
  { id: "platform.core-bindings", name: "20261115020000_core_bindings", sha256: "5666ecd0d42099cf0865e8d8116709d3f7a07c77d360972cbe5866f15fa1a8bb" },
  { id: "platform.subscription-term", name: "20261115030000_public_subscription_term", sha256: "ff2ca9614628d7b5282c22293bb81b8c6e70ce0d3d69be2da301fc0a89e7449b" },
  { id: "platform.subscription-operations", name: "20261117000000_public_subscription_operations", sha256: "60ebbcaf2d572514a5ce4209a074a8c9d31454a4fbcb4b07380915dde4d8fa66" },
  { id: "platform.integrations", name: "20261117010000_public_integrations", sha256: "890c05aa5badc36a9be3aa7c6f12792e2c01acdcde65e4e7b53dd384fcb1346c" },
  { id: "platform.official-calendars", name: "20261118000000_public_official_calendars", sha256: "5a9cbd12aeb905da46d332a028460e6f4bc30d96a7b7381c45c497d472d8e568" },
  { id: "platform.files", name: "20261118010000_public_files", sha256: "f64d360bd77e354f95217f31ccb7e340bd8b9d00f82a7a025539d51de2731d38" },
  { id: "platform.notifications", name: "20261118020000_public_notifications", sha256: "a5b991a6d3cc165b364670ca325c9a15a84f40fc8ba05be1db5ffb4e75c88bfd" },
  { id: "platform.async-jobs", name: "20261118030000_public_async_jobs", sha256: "fd3ccad20ee14afd431ee347b1ae0da0fdd2e536293cad219aaea9c8fdfe809c" },
  { id: "platform.operator-invitations", name: "20261119000000_public_operator_invitations", sha256: "a6ab2db65a955f38a996b7ea30e2eda3f4da2f16810123fea9922fd30f017441" },
  { id: "platform.support-email", name: "20261119010000_public_support_email", sha256: "390396ac626f9200c6f84c1822a74b58dffe8ab51a6cbe6ffa871c067a6b4db4" },
  { id: "platform.demo-requests", name: "20261119020000_public_demo_requests", sha256: "89093496ffbffb3be3af1050532911e633cfb41caf7115e0cc3e8d0f46e3a61b" },
  { id: "platform.rate-limit", name: "20261123000000_public_rate_limit", sha256: "817c3136e13aa079826469eaafd39c23d20f935d2906654b0b7ca625d056cb12" },
  { id: "platform.file-storage-key", name: "20261129000000_public_file_storage_key", sha256: "c397dd5442b70b75389b04de9efc4e68d96d8d14490ab3a185597fb73868316d" },
  { id: "platform.automation", name: "20261129010000_public_automation", sha256: "ac6026e1d1d701a31ecd75ea527bfa0ac6dfead49f4010302b962879b8dc3254" },
  { id: "platform.commerce", name: "20261129020000_public_commerce", sha256: "baccad53dc0d01fd55ff35437b5d01c57c670ea21c4624597d60d0fdfadf3858" },
  { id: "platform.collaboration", name: "20261129030000_public_collaboration", sha256: "ae6f4e723f5987238ae41e0a47c83c1ef7fcd612e4122cb1f716acb70c00ac57" },
  { id: "platform.external-integrations", name: "20261129040000_public_external_integrations", sha256: "d231d3fd5f240343ba36f2525247b4efe164e44ef0c624fab5c6c51bbd5c97be" },
  { id: "platform.personal-notifications", name: "20261205000000_public_personal_notifications", sha256: "037dd49ab77dced9919a17adec79e879d32df7dd5a0028d8cb9b3d6508faa57f" },
  { id: "platform.external-clients", name: "20261207000000_public_external_clients", sha256: "d32fa95e7d4901954e670576e523ab1d123c8ebabb266cab3c485720d0adadc6" }
] as const;

export function createPublicPlatformDataPlan(coreForeignKeys: readonly MysqlForeignKeyExtension[] = []): CoreMysqlDataPlan {
  const texts = migrations.map(migration => {
    const file = resolve(__dirname, "../prisma/migrations", migration.name, "migration.sql");
    const content = readFileSync(file);
    if (createHash("sha256").update(content).digest("hex") !== migration.sha256)
      throw new Error(`公共迁移原文摘要变化：${migration.name}`);
    return content.toString("utf8");
  });
  const expected = extendMysqlPublicForeignKeys(mysqlStructureFromMigrations(texts), coreForeignKeys);
  const data = CoreDataContractSchema.parse({ version: PUBLIC_PLATFORM_DATA_VERSION,
    readable: { minInclusive: "0.1.0", maxExclusive: "0.2.0" }, migrations: migrations.map(migration => ({ id: migration.id,
      file: `prisma/migrations/${migration.name}/migration.sql`, sha256: migration.sha256 })) });
  return { data, migrationNames: migrations.map(migration => migration.name),
    readPhysical: database => readMysqlPhysicalData(database, expected, data.version) };
}
