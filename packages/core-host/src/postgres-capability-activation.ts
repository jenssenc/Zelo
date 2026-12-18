/** 已有标准多 Core 安装的能力启用观察；只读完整原账和真实结构。
 * v3 固定历史身份，新增迁移只追加；不改账、不执行 DDL、不将失败/unknown 自动重试。 */
import { isDeepStrictEqual } from "node:util";
import { sqltag as sql } from "@prisma/client/runtime/library";
import { CoreDataObservationSchema, CoreDeploymentLockSchema, CorePhysicalDataObservationSchema,
  type CoreDataObservation, type CoreDeploymentLock, type CorePhysicalDataObservation } from "@rental-os/core-contracts";
import { CoreCapabilityActivationLockSchema, coreActivationBasePlans, coreCapabilityActivationMigrations,
  CoreActivationMigrationReceiptSchema, requireCoreActivationBaseline, requireCoreActivationHistory, type CoreActivationMigrationReceipt
} from "@rental-os/core-contracts/capability-activation";
import { corePostCapabilityPrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { CoreAccessError } from "./access";
import { createPostgresCoreDeploymentObservation, type CorePostgresDataPlan } from "./postgres-deployment";
import type { CoreHostSqlTransaction } from "./postgres";

type Reader = Pick<CoreHostSqlTransaction, "$queryRaw">;
type Plans = { platform: CorePostgresDataPlan; cores: readonly (CorePostgresDataPlan & { coreId: string })[];
  dataCapabilities?: readonly (CorePostgresDataPlan & { capabilityId: string })[] };
type Receipt = { id: string; migrationName: string; checksum: string; startedAt: Date; finishedAt: Date | null;
  rolledBackAt: Date | null; appliedSteps: number | bigint; hasFailure: number | bigint | boolean };
const unavailable = () => new CoreAccessError("core_unavailable", "已有安装的原账、增量迁移或物理结构尚未核定");
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());

async function readReceipts(database: Reader): Promise<Receipt[]> {
  const receipts = await database.$queryRaw<Receipt[]>(sql`
    SELECT id, migration_name AS "migrationName", checksum, started_at AS "startedAt", finished_at AS "finishedAt",
      rolled_back_at AS "rolledBackAt", applied_steps_count AS "appliedSteps",
      (logs IS NOT NULL AND logs <> '') AS "hasFailure"
    FROM _prisma_migrations ORDER BY started_at, id`);
  if (!Array.isArray(receipts) || receipts.length > 20000 || receipts.some(item => !item
    || typeof item.id !== "string" || !item.id || typeof item.migrationName !== "string" || !item.migrationName
    || typeof item.checksum !== "string" || !/^[a-f0-9]{64}$/u.test(item.checksum)
    || !validDate(item.startedAt) || item.finishedAt !== null && !validDate(item.finishedAt)
    || item.rolledBackAt !== null && !validDate(item.rolledBackAt)
    || ![true, false, 0, 1, 0n, 1n].includes(item.hasFailure)
    || typeof item.appliedSteps !== "number" && typeof item.appliedSteps !== "bigint")) throw unavailable();
  return receipts;
}
function completed(receipt: Receipt): CoreActivationMigrationReceipt {
  if (!validDate(receipt.finishedAt) || receipt.finishedAt < receipt.startedAt || receipt.rolledBackAt !== null
    || receipt.appliedSteps !== 1 && receipt.appliedSteps !== 1n
    || receipt.hasFailure !== false && receipt.hasFailure !== 0 && receipt.hasFailure !== 0n) throw unavailable();
  return CoreActivationMigrationReceiptSchema.parse({ id: receipt.id, migrationName: receipt.migrationName, checksum: receipt.checksum,
    startedAt: receipt.startedAt.toISOString(), finishedAt: receipt.finishedAt.toISOString() });
}

function fixedPlans(lock: CoreDeploymentLock, input: Plans) {
  const entries = [{ owner: "platform", plan: input.platform },
    ...input.cores.map(plan => ({ owner: `core:${plan.coreId}`, plan })),
    ...(input.dataCapabilities ?? []).map(plan => ({ owner: `capability:${plan.capabilityId}`, plan }))];
  const expected = coreActivationBasePlans(lock);
  if (entries.length !== expected.length || new Set(entries.map(item => item.owner)).size !== entries.length)
    throw unavailable();
  return expected.map(item => {
    const plan = entries.find(entry => entry.owner === item.owner)?.plan;
    if (!plan || !isDeepStrictEqual(plan.data, item.data) || !isDeepStrictEqual(plan.migrationNames, item.names)) throw unavailable();
    // 拷贝元数据并绑定检查方法；调用方之后修改计划不能改变原核定对象。
    return { ...item, readPhysical: plan.readPhysical.bind(plan) };
  });
}

/** 仅支持原 v1 标准安装。调用方须在同一只读事务中调用，并在正式迁移前重新采集/比对。 */
export function createPostgresCoreCapabilityActivationBaseline(input: Plans & { lock: CoreDeploymentLock }) {
  const lock = CoreDeploymentLockSchema.parse(input.lock), plans = fixedPlans(lock, input);
  const toPlan = (owner: string): CorePostgresDataPlan => {
    const plan = plans.find(item => item.owner === owner)!;
    return { data: plan.data, migrationNames: plan.names, readPhysical: plan.readPhysical };
  };
  return async (database: Reader) => {
    const first = await readReceipts(database);
    const originalMigrations = requireCoreActivationHistory(lock, first.map(completed));
    const observed = await createPostgresCoreDeploymentObservation({ database, platform: toPlan("platform"),
      cores: lock.cores.map(({ manifest }) => ({ coreId: manifest.id, ...toPlan(`core:${manifest.id}`) })),
      dataCapabilities: (lock.dataCapabilities ?? []).map(release => ({ capabilityId: release.id, ...toPlan(`capability:${release.id}`) }))
    }).read();
    requireCoreActivationBaseline(lock, observed);
    if (!isDeepStrictEqual(first, await readReceipts(database))) throw unavailable();
    return { originalMigrations, observed };
  };
}

export type CoreCapabilityActivationInspection = {
  data: CoreDataObservation | null;
  originalMigrations: CoreActivationMigrationReceipt[] | null;
  reason: "ledger_unavailable" | "ledger_conflict" | "migration_incomplete" | "physical_unavailable" | "physical_mismatch" | "verified";
  physical: Array<{ owner: string; observation: CorePhysicalDataObservation | null }>;
};

/** v3 的原迁移前缀必须逐行相同；新增链按真实先后核验，完整结构通过后才供原目录准入。 */
export function createPostgresCoreCapabilityActivationObservation(input: Plans & { lock: unknown;
  postCapability: readonly { coreId: string; migration: { id: string; sha256: string };
    version: string; readPhysical: CorePostgresDataPlan["readPhysical"] }[];
}) {
  const lock = CoreCapabilityActivationLockSchema.parse(input.lock), plans = fixedPlans(lock.base, input);
  const pending = coreCapabilityActivationMigrations(lock);
  if (input.postCapability.length !== lock.postCapability.length
    || new Set(input.postCapability.map(item => `${item.coreId}:${item.migration.id}`)).size !== input.postCapability.length) throw unavailable();
  const postPlans = lock.postCapability.map(post => {
    const plan = input.postCapability.find(item => item.coreId === post.coreId && item.migration.id === post.migration.id);
    const version = lock.base.dataCapabilities!.find(item => item.id === post.prerequisites.capability.id)!.data.version;
    if (!plan || !isDeepStrictEqual(plan.migration, { id: post.migration.id, sha256: post.migration.sha256 })
      || plan.version !== version) throw unavailable();
    return { owner: corePostCapabilityPrismaMigrationName(post.coreId, post.migration.id), version,
      readPhysical: plan.readPhysical.bind(plan) };
  });
  const physicalPlans = [...plans.map(plan => ({ owner: plan.owner, version: plan.data.version, readPhysical: plan.readPhysical })), ...postPlans];
  const inspect = async (database: Reader): Promise<CoreCapabilityActivationInspection> => {
    const result: CoreCapabilityActivationInspection = { data: null, originalMigrations: null, reason: "ledger_unavailable",
      physical: physicalPlans.map(plan => ({ owner: plan.owner, observation: null })) };
    try {
      const receipts = await readReceipts(database), count = lock.originalMigrations.length;
      result.reason = "ledger_conflict";
      if (receipts.length < count || receipts.length > count + pending.length
        || new Set(receipts.map(item => item.id)).size !== receipts.length
        || new Set(receipts.map(item => item.migrationName)).size !== receipts.length) return result;
      const originals = receipts.slice(0, count).map(completed);
      if (!isDeepStrictEqual(originals, lock.originalMigrations)) return result;
      result.originalMigrations = originals;
      const appended = receipts.slice(count);
      let completedThrough = Math.max(...lock.originalMigrations.map(item => Date.parse(item.finishedAt)));
      for (const [index, receipt] of appended.entries()) {
        if (receipt.migrationName !== pending[index].migrationName || receipt.checksum !== pending[index].checksum
          || receipt.startedAt.getTime() < completedThrough) return result;
        result.reason = "migration_incomplete";
        completed(receipt);
        completedThrough = receipt.finishedAt!.getTime();
        result.reason = "ledger_conflict";
      }
      result.reason = "migration_incomplete";
      if (appended.length !== pending.length) return result;
      for (const [index, plan] of physicalPlans.entries()) {
        result.reason = "physical_unavailable";
        const observed = CorePhysicalDataObservationSchema.safeParse(await plan.readPhysical(database));
        result.reason = "physical_mismatch";
        if (!observed.success || observed.data.version !== plan.version) return result;
        result.physical[index].observation = observed.data;
      }
      result.reason = "ledger_conflict";
      if (!isDeepStrictEqual(receipts, await readReceipts(database))) return result;
      const state = (owner: string) => {
        const plan = plans.find(item => item.owner === owner)!;
        return { version: plan.data.version, execution: { state: "ready" as const }, appliedMigrations:
          receipts.filter(item => plan.names.includes(item.migrationName)).map((item, index) => ({
            id: plan.data.migrations[index].id, sha256: item.checksum })) };
      };
      result.data = CoreDataObservationSchema.parse({ platform: state("platform"),
        cores: lock.base.cores.map(({ manifest }) => ({ coreId: manifest.id, ...state(`core:${manifest.id}`) })),
        dataCapabilities: (lock.base.dataCapabilities ?? []).map(release => ({ capabilityId: release.id, ...state(`capability:${release.id}`) })) });
      result.reason = "verified";
      return result;
    } catch { return result; /* 不向诊断输出连接信息、SQL 或迁移日志正文。 */ }
  };
  return Object.assign(async (database: Reader) => {
    const result = await inspect(database);
    if (!result.data) throw unavailable();
    return result.data;
  }, { inspect });
}
