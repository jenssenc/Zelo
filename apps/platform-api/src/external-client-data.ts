/** 选装前核原迁移账及完整物理结构；不执行迁移或初始化，不把schema/版本号当就绪。 */
import { ServiceUnavailableException } from "@nestjs/common";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/mysql";
import { createPublicPlatformDataPlan } from "./platform-data";
export async function requireExternalClientData(database: CoreHostSqlTransaction): Promise<void> {
  const plan = createPublicPlatformDataPlan();
  const rows = await database.$queryRaw<Array<{ name: string; checksum: string; finishedAt: Date | null; rolledBackAt: Date | null }>>`
    SELECT migration_name AS name,checksum,finished_at AS finishedAt,rolled_back_at AS rolledBackAt FROM _prisma_migrations`;
  for (let index = 0; index < plan.migrationNames.length; index++) {
    const applied = rows.filter(row => row.name === plan.migrationNames[index] && row.rolledBackAt === null);
    if (applied.length !== 1 || !applied[0].finishedAt || applied[0].checksum !== plan.data.migrations[index].sha256)
      throw new ServiceUnavailableException("外部客户所需的原公共迁移账尚未核定");
  }
  if (!await plan.readPhysical(database)) throw new ServiceUnavailableException("外部客户所需的公共物理结构与固定数据版本不符");
}
