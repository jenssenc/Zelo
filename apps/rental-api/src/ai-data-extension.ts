/** Rental-owned AI tables and relationship extensions for one host Client.
 * Fixed public AI and Rental inputs are mandatory. SQL execution ordering stays
 * with the deployment host; this module does not manufacture migration receipts. */
import { isDeepStrictEqual } from "node:util";
import { sqltag as sql } from "@prisma/client/runtime/library";
import { CoreDataObservationSchema, CorePhysicalDataObservationSchema, CoreSourceSchema, checkCoreCombination, checkPlatformDataCapabilities,
  coreDeploymentHostVersions, isCoreVersionSupported, type CoreDataObservation, type CoreManifest, type CorePlatformDataCapabilityRelease,
  type CoreMigrationExecution, type CorePhysicalDataObservation } from "@rental-os/core-contracts";
import { CorePhasedMigrationLockSchema, corePostCapabilityPrismaMigrationName, platformCapabilityPrismaMigrationName,
  corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { CoreAccessError } from "@rental-os/core-host";
import type { CoreMysqlDataPlan } from "@rental-os/core-host/mysql-deployment";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/mysql";
import { mysqlForeignKeyExtension, mysqlMigrationStatements, mysqlStructureFromMigrations,
  type MysqlForeignKeyExtension } from "@rental-os/platform-core-host/mysql-structure";
import { readMysqlPhysicalData } from "@rental-os/platform-core-host/mysql-physical";
import type { PublicAiDataContribution } from "@rental-os/public-ai-data/public-data";
import { readPublicAiDataPackage } from "@rental-os/public-ai-data/public-data-package";
import { createPublicAiMysqlDataPlan } from "@rental-os/public-ai-data/public-mysql-data";

import { RENTAL_AI_EXTENSION_FILES, RENTAL_AI_EXTENSION_MIGRATION, assertRentalAiDataExtension, readRentalAiDataExtension,
  type RentalAiDataExtension } from "./ai-data-schema";
// 保持原正式出口与全部调用者；纯组合器供首次构建复用，不扩大数据库权限。
export { RENTAL_AI_EXTENSION_FILES, RENTAL_AI_EXTENSION_MIGRATION, readRentalAiDataExtension,
  createRentalAiPrismaContribution, composeRentalPublicAiPrismaSchema, type RentalAiDataExtension } from "./ai-data-schema";

export const RENTAL_AI_EXTENSION_PREREQUISITES = {
  publicAi: { minInclusive: "0.2.0", maxExclusive: "0.2.1" },
  rental: { minInclusive: "0.1.0", maxExclusive: "0.1.2",
    initial: { id: "rental.20261119030000-initial", sha256: "59e69aadf4db0138561ec9233955941da32a2f27f576583bd7915b9f1a7d05ae" } }
} as const;
/** Keep old lock requirements intact; the additive operations data has its own
 * bounded compatibility entry. Full migration hashes and physical plans remain mandatory. */
export function rentalAiExtensionPrerequisites(release: CorePlatformDataCapabilityRelease, rentalDataVersion = "0.1.1") {
  const expectedData = release.version === "0.2.24" ? "0.2.3" : release.version === "0.2.22" ? "0.2.2"
    : ["0.2.16", "0.2.18", "0.2.20"].includes(release.version) ? "0.2.1" : "0.2.0";
  if (release.id !== "ai-native" || release.data.version !== expectedData
    || release.version === "0.2.24" && release.prerequisites.platform.maxExclusive !== "0.1.17")
    throw new Error("Rental AI 扩展缺少已核的公共数据版本");
  const prerequisites = release.version === "0.2.0" ? RENTAL_AI_EXTENSION_PREREQUISITES
    : release.version === "0.2.2" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.2", maxExclusive: "0.2.3" } } as const
    : release.version === "0.2.4" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.4", maxExclusive: "0.2.5" } } as const
    : release.version === "0.2.6" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.6", maxExclusive: "0.2.7" } } as const
    : release.version === "0.2.8" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.8", maxExclusive: "0.2.9" } } as const
    : release.version === "0.2.10" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.10", maxExclusive: "0.2.11" } } as const
    : release.version === "0.2.12" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.12", maxExclusive: "0.2.13" } } as const
    : release.version === "0.2.14" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.14", maxExclusive: "0.2.15" } } as const
    : release.version === "0.2.16" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.16", maxExclusive: "0.2.17" } } as const
    : release.version === "0.2.18" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.18", maxExclusive: "0.2.19" } } as const
    : release.version === "0.2.20" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.20", maxExclusive: "0.2.21" } } as const
    : release.version === "0.2.22" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.22", maxExclusive: "0.2.23" } } as const
    : release.version === "0.2.24" ? { ...RENTAL_AI_EXTENSION_PREREQUISITES,
      publicAi: { minInclusive: "0.2.24", maxExclusive: "0.2.25" } } as const : undefined;
  if (!prerequisites) throw new Error("Rental AI 扩展不支持该公共数据发行");
  if (isCoreVersionSupported(rentalDataVersion, RENTAL_AI_EXTENSION_PREREQUISITES.rental)) return prerequisites;
  if (rentalDataVersion === "0.1.4") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.4", maxExclusive: "0.1.5" } } as const;
  if (rentalDataVersion === "0.1.5") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.5", maxExclusive: "0.1.6" } } as const;
  if (rentalDataVersion === "0.1.6") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.6", maxExclusive: "0.1.7" } } as const;
  if (rentalDataVersion === "0.1.7") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.7", maxExclusive: "0.1.8" } } as const;
  if (rentalDataVersion === "0.1.8") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.8", maxExclusive: "0.1.9" } } as const;
  if (rentalDataVersion === "0.1.9") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.9", maxExclusive: "0.1.10" } } as const;
  if (rentalDataVersion === "0.1.10") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.10", maxExclusive: "0.1.11" } } as const;
  if (rentalDataVersion === "0.1.11") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.11", maxExclusive: "0.1.12" } } as const;
  if (rentalDataVersion === "0.1.16") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.16", maxExclusive: "0.1.17" } } as const;
  if (rentalDataVersion === "0.1.15") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.15", maxExclusive: "0.1.16" } } as const;
  if (rentalDataVersion === "0.1.14") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.14", maxExclusive: "0.1.15" } } as const;
  if (rentalDataVersion === "0.1.13") return { ...prerequisites,
    rental: { ...prerequisites.rental, minInclusive: "0.1.13", maxExclusive: "0.1.14" } } as const;
  throw new Error("Rental AI 扩展不支持该 Rental 数据版本");
}

/** Observe the public tables with their selected keys and the Rental-owned
 * tables separately. Registration of the extension's receipt needs the host's
 * ordered deployment contract; physical evidence alone cannot mark it applied. */
export function createRentalAiMysqlPlans(ai: PublicAiDataContribution, extension: RentalAiDataExtension,
  release?: CorePlatformDataCapabilityRelease, rentalDataVersion = "0.1.1") {
  if (!release && !isCoreVersionSupported(rentalDataVersion, RENTAL_AI_EXTENSION_PREREQUISITES.rental))
    throw new Error("Rental 新数据版本的 AI 物理计划缺少固定公共发行");
  if (release ? !isDeepStrictEqual(release.data, ai.data) : ai.data.version !== "0.2.0")
    throw new Error("Rental AI 物理计划与所选公共发行不一致");
  assertRentalAiDataExtension(extension);
  const created = new Set<string>(), own: string[] = [], keys: MysqlForeignKeyExtension[] = [];
  for (const sql of mysqlMigrationStatements(extension.sql)) {
    const create = /^CREATE TABLE `([^`]+)`/iu.exec(sql);
    if (create) created.add(create[1]);
    const alter = /^ALTER TABLE `([^`]+)`/iu.exec(sql);
    if (alter && !created.has(alter[1])) keys.push(mysqlForeignKeyExtension(sql));
    else own.push(sql);
  }
  const expected = mysqlStructureFromMigrations([own.join(";\n") + ";"]);
  const publicAi = createPublicAiMysqlDataPlan(ai, keys), dataVersion = publicAi.data.version;
  return {
    publicAi,
    extension: {
      installation: "fresh-public" as const, owner: extension.owner, migration: { ...RENTAL_AI_EXTENSION_MIGRATION },
      prerequisites: structuredClone(release ? rentalAiExtensionPrerequisites(release, rentalDataVersion) : RENTAL_AI_EXTENSION_PREREQUISITES), sql: extension.sql,
      readPhysical: (database: Pick<CoreHostSqlTransaction, "$queryRaw">) => readMysqlPhysicalData(database, expected, dataVersion)
    }
  };
}

/** v3 准备与启动使用同一份原 SQL 计划和后置迁移声明；这里只构造预期，不连接数据库。 */
export function createRentalAiActivationPlan(ai: PublicAiDataContribution, release: CorePlatformDataCapabilityRelease,
  extension: RentalAiDataExtension, source: CorePlatformDataCapabilityRelease["source"], rentalDataVersion: string) {
  const mysql = createRentalAiMysqlPlans(ai, extension, release, rentalDataVersion);
  const prerequisite = mysql.extension.prerequisites;
  const { initial, ...rentalVersion } = prerequisite.rental, [publicMigration] = ai.data.migrations;
  if (!publicMigration) throw new Error("存量启用缺少公共 AI 原迁移前置");
  return { mysql, postCapability: { coreId: mysql.extension.owner, migration: { ...mysql.extension.migration, source },
    prerequisites: { core: { version: rentalVersion, migration: initial }, capability: { id: release.id,
      version: prerequisite.publicAi, migration: { id: publicMigration.id, sha256: publicMigration.sha256 } } } } };
}

type OriginalMigrationReceipt = { migrationName: string; checksum: string; finishedAt: Date | null; rolledBackAt: Date | null;
  startedAt?: Date; appliedSteps?: number | bigint };
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
type ObservationPlan = { version: string; read: CoreMysqlDataPlan["readPhysical"] };

export type FreshRentalAiDataReason = "not_checked" | "verified" | "ledger_unavailable" | "ledger_invalid"
  | "ledger_conflict" | "ledger_incomplete" | "physical_unavailable" | "physical_mismatch";
/** 原准入与诊断共用一次读取。null 表示没有取得证据，不能据缺账推断可重跑。 */
export interface FreshRentalAiDataInspection {
  data: CoreDataObservation | null;
  reason: FreshRentalAiDataReason;
  physical: Array<{ owner: string; observation: CorePhysicalDataObservation | null }>;
  postCapability: Array<{
    coreId: string;
    migration: { id: string; sha256: string };
    migrationName: string;
    receipt: { checksum: string; finishedAt: string | null; rolledBackAt: string | null } | null;
    execution: CoreMigrationExecution | null;
    physical: CorePhysicalDataObservation | null;
  }>;
}
type FreshRentalAiDataReader = ((database: Pick<CoreHostSqlTransaction, "$queryRaw">) => Promise<CoreDataObservation>) & {
  inspect(database: Pick<CoreHostSqlTransaction, "$queryRaw">): Promise<FreshRentalAiDataInspection>;
};

/** Data gate for the selected fresh installation. The caller supplies plans and
 * extension provenance from its fixed build and reuses its current SQL reader. */
export function createFreshRentalAiDataObservation(input: {
  lock: unknown;
  platform: CoreMysqlDataPlan;
  rental: CoreMysqlDataPlan;
  publicAiFiles: ReadonlyMap<string, Uint8Array>;
  extension: { source: CoreManifest["source"]; files: ReadonlyMap<string, Uint8Array> };
  mcp?: CoreMysqlDataPlan;
}): FreshRentalAiDataReader {
  const { base, postCapability } = CorePhasedMigrationLockSchema.parse(input.lock);
  const [pin] = base.cores, releases = base.dataCapabilities ?? [], [post] = postCapability;
  const release = releases.find(item => item.id === "ai-native"), mcp = releases.find(item => item.id === "mcp");
  if (base.cores.length !== 1 || pin.manifest.id !== "rental" || releases.length !== (input.mcp ? 2 : 1)
    || !release || Boolean(mcp) !== Boolean(input.mcp) || postCapability.length !== 1 || post.coreId !== "rental"
    || checkPlatformDataCapabilities(base).length
    || checkCoreCombination([pin.manifest], coreDeploymentHostVersions(base)).issues.length)
    throw new Error("Rental 新装锁与所选 Rental、公共 AI、MCP 或后置扩展不一致");
  if (input.mcp && (!mcp || !isDeepStrictEqual(mcp.source, base.platform.source)
    || !isDeepStrictEqual(input.mcp.data, mcp.data) || !isDeepStrictEqual(input.mcp.migrationNames,
      mcp.data.migrations.map(item => platformCapabilityPrismaMigrationName(mcp.id, item.id)))))
    throw new Error("新装 MCP 数据计划与锁内原材料不一致");

  const { contribution } = readPublicAiDataPackage(input.publicAiFiles, release);
  const [publicMigration] = contribution.data.migrations;
  const { publicAi, rental } = rentalAiExtensionPrerequisites(release, pin.manifest.data.version);
  const { initial, ...rentalVersion } = rental;
  const extensionSource = CoreSourceSchema.parse(input.extension.source);
  if (!isDeepStrictEqual(post.migration, { ...RENTAL_AI_EXTENSION_MIGRATION, source: extensionSource })
    || !isDeepStrictEqual(post.prerequisites, { core: { version: rentalVersion, migration: initial },
      capability: { id: release.id, version: publicAi, migration: { id: publicMigration.id, sha256: publicMigration.sha256 } } })
    || !isCoreVersionSupported(pin.manifest.data.version, rentalVersion)
    || !pin.manifest.data.migrations.some(item => item.id === initial.id && item.sha256 === initial.sha256))
    throw new Error("Rental AI 新装扩展的固定来源、原迁移或数据前置不一致");
  const platformNames = base.platform.data.migrations.map(item => /^prisma\/migrations\/([^/]+)\/migration\.sql$/u.exec(item.file)?.[1]);
  const rentalNames = pin.manifest.data.migrations.map(item => corePrismaMigrationName("rental", item.id));
  if (!isDeepStrictEqual(base.platform.data, input.platform.data) || !isDeepStrictEqual(pin.manifest.data, input.rental.data)
    || platformNames.some(name => !name) || !isDeepStrictEqual(input.platform.migrationNames, platformNames)
    || !isDeepStrictEqual(input.rental.migrationNames, rentalNames))
    throw new Error("Rental AI 新装原账计划与固定底座或 Rental 不一致");

  const ai = createRentalAiMysqlPlans(contribution, readRentalAiDataExtension(input.extension.files), release, pin.manifest.data.version);
  const capabilityPlans = [{ capabilityId: release.id, plan: ai.publicAi },
    ...(mcp && input.mcp ? [{ capabilityId: mcp.id, plan: input.mcp }] : [])];
  const basePlans = [input.platform, input.rental, ...capabilityPlans.map(item => item.plan)];
  const migrationName = corePostCapabilityPrismaMigrationName(post.coreId, post.migration.id);
  const expected = [...basePlans.flatMap(plan => plan.data.migrations.map((item, index) => ({
    name: plan.migrationNames[index], checksum: item.sha256
  }))), { name: migrationName, checksum: post.migration.sha256 }];
  const checksums = new Map(expected.map(item => [item.name, item.checksum]));
  if (checksums.size !== expected.length) throw new Error("Rental AI 新装原迁移名称冲突");

  const physical: ObservationPlan[] = [...basePlans.map(plan => ({ version: plan.data.version, read: plan.readPhysical.bind(plan) })),
    { version: contribution.data.version, read: ai.extension.readPhysical }];
  const unavailable = () => new CoreAccessError("core_unavailable", "Rental AI 新装的原迁移账或物理结构尚未核定");
  const inspect = async (database: Pick<CoreHostSqlTransaction, "$queryRaw">): Promise<FreshRentalAiDataInspection> => {
    const owners = ["platform", "rental", ...capabilityPlans.map(item => item.capabilityId), "rental-ai-extension"];
    const result: FreshRentalAiDataInspection = { data: null, reason: "ledger_unavailable",
      physical: owners.map(owner => ({ owner, observation: null })), postCapability: [{
      coreId: post.coreId, migration: { id: post.migration.id, sha256: post.migration.sha256 }, migrationName,
      receipt: null, execution: null, physical: null
    }] };
    const extension = result.postCapability[0];
    try {
      // Preserve the database order across phases. A v1, extra or mixed receipt
      // cannot be projected away to make this fresh installation look complete.
      const receipts = mcp ? await database.$queryRaw<OriginalMigrationReceipt[]>(sql`
        SELECT migration_name AS migrationName, checksum, started_at AS startedAt, finished_at AS finishedAt,
          rolled_back_at AS rolledBackAt, applied_steps_count AS appliedSteps
        FROM _prisma_migrations ORDER BY started_at, id`) : await database.$queryRaw<OriginalMigrationReceipt[]>(sql`
        SELECT migration_name AS migrationName, checksum, finished_at AS finishedAt, rolled_back_at AS rolledBackAt
        FROM _prisma_migrations ORDER BY started_at, id`);
      result.reason = "ledger_invalid";
      if (!Array.isArray(receipts)) return result;
      const original = receipts.filter(receipt => receipt?.migrationName === migrationName && receipt.rolledBackAt === null);
      if (original.length === 1 && typeof original[0].checksum === "string") extension.receipt = {
        checksum: original[0].checksum, finishedAt: validDate(original[0].finishedAt) ? original[0].finishedAt.toISOString() : null,
        rolledBackAt: null
      };
      extension.execution = { state: "unknown", migration: extension.migration };
      let applied = 0;
      const appliedReceipts: OriginalMigrationReceipt[] = [];
      for (const receipt of receipts) {
        const checksum = checksums.get(receipt?.migrationName);
        result.reason = "ledger_conflict";
        if (checksum === undefined || checksum !== receipt.checksum) return result;
        if (receipt.rolledBackAt !== null) {
          if (mcp || !validDate(receipt.rolledBackAt)) return result;
          continue;
        }
        if (receipt.migrationName !== expected[applied]?.name) return result;
        result.reason = "ledger_incomplete";
        if (!validDate(receipt.finishedAt)) return result;
        if (mcp && (!receipt.startedAt || !validDate(receipt.startedAt) || receipt.finishedAt < receipt.startedAt
          || (receipt.appliedSteps !== 1 && receipt.appliedSteps !== 1n))) return result;
        appliedReceipts.push(receipt);
        applied++;
      }
      result.reason = "ledger_incomplete";
      if (applied !== expected.length) return result;
      extension.execution = { state: "ready" };
      for (const [index, plan] of physical.entries()) {
        result.reason = "physical_unavailable";
        const observed = CorePhysicalDataObservationSchema.safeParse(await plan.read(database));
        result.reason = "physical_mismatch";
        if (!observed.success || observed.data.version !== plan.version) return result;
        result.physical[index].observation = observed.data;
        if (index === physical.length - 1) extension.physical = observed.data;
      }
      const state = (plan: CoreMysqlDataPlan, start: number) => ({ version: plan.data.version, execution: { state: "ready" as const },
        appliedMigrations: appliedReceipts.slice(start, start + plan.migrationNames.length)
          .map((receipt, index) => ({ id: plan.data.migrations[index].id, sha256: receipt.checksum })) });
      let offset = input.platform.migrationNames.length + input.rental.migrationNames.length;
      const dataCapabilities = capabilityPlans.map(({ capabilityId, plan }) => {
        const observed = { capabilityId, ...state(plan, offset) };
        offset += plan.migrationNames.length;
        return observed;
      });
      result.data = CoreDataObservationSchema.parse({ platform: state(input.platform, 0),
        cores: [{ coreId: "rental", ...state(input.rental, input.platform.migrationNames.length) }],
        dataCapabilities });
      result.reason = "verified";
      return result;
    } catch {
      // 原错误可能带连接串或数据库内容，诊断只公开固定阶段原因。
      return result;
    }
  };
  return Object.assign(async (database: Pick<CoreHostSqlTransaction, "$queryRaw">) => {
    const result = await inspect(database);
    if (!result.data) throw unavailable();
    return result.data;
  }, { inspect });
}

export function createFreshRentalAiDataAvailability(input: Parameters<typeof createFreshRentalAiDataObservation>[0]) {
  const observe = createFreshRentalAiDataObservation(input);
  return async (database: Pick<CoreHostSqlTransaction, "$queryRaw">) => { await observe(database); };
}
