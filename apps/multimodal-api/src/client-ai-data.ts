/** 制备及选择货主任务所需的原数据组合，不应用迁移、不发布工具、不创建任务。 */
import { createHash } from "node:crypto";
import { dirname, isAbsolute, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CORE_CONTRACT_VERSION, CoreDeploymentLockSchema, checkPlatformDataCapabilities, coreDeploymentHostVersions,
  type CoreDeploymentLock, type CoreManifest } from "@rental-os/core-contracts";
import { CORE_ARCHIVE_LIMITS, createCoreArchive } from "@rental-os/core-contracts/archive";
import { createCoreMigrationDeployment, writeCoreMigrationDeployment } from "@rental-os/core-contracts/deployment";
import { inspectCorePackageFiles, readCorePackageFiles } from "@rental-os/core-contracts/package";
import { readPlatformDataCapabilityPackage } from "@rental-os/core-contracts/platform-data-package";
import { samePrismaSchema } from "@rental-os/core-contracts/prisma";
import { readCorePackageOrdinaryFile } from "@rental-os/platform-core-host/core-package-preflight";
import { assertPublicAiClientAccountData, composePublicAiPrismaSchema } from "@rental-os/ai-native-data/public-data";
import { readPublicAiDataPackage } from "@rental-os/ai-native-data/public-data-package";
import { createPublicAiPostgresDataPlan } from "@rental-os/ai-native-data/public-postgres-data";
import { createPublicPlatformDataPlan } from "@rental-os/platform-api/data-plan";
import type { MultimodalClientAiData } from "./assembly";

const capabilityId = "ai-native";
const agentEntry = "dist/orders/customer-transport/agent-entry";
const readOrdinary = (file: string) => readCorePackageOrdinaryFile(file, CORE_ARCHIVE_LIMITS.fileBytes);
const platformRoot = () => resolve(dirname(require.resolve("@rental-os/platform-api/data-plan")), "..");
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function assertCore(manifest: CoreManifest) {
  if (manifest.id !== "multimodal" || !manifest.assets?.includes(`${agentEntry}.js`) || !manifest.assets.includes(`${agentEntry}.d.ts`))
    throw new Error("货主任务须使用含正式查运任务入口的多式联运标准包");
}

function checkedLock(input: CoreDeploymentLock, combined: boolean) {
  const lock = CoreDeploymentLockSchema.parse(input), release = lock.dataCapabilities?.[0];
  const platform = createPublicPlatformDataPlan();
  if (lock.cores.length !== (combined ? 1 : 0) || lock.dataCapabilities?.length !== 1 || release?.id !== capabilityId
    || lock.platform.versions.node !== process.versions.node || lock.platform.versions.contract !== CORE_CONTRACT_VERSION
    || !isDeepStrictEqual(lock.platform.data, platform.data) || checkPlatformDataCapabilities(lock).length)
    throw new Error("货主任务须使用相容底座和单一公共 AI 固定数据包；制备输入须为零 Core 锁");
  if (combined) assertCore(lock.cores[0].manifest);
  return { lock, release, platform };
}

function clientContribution(files: ReadonlyMap<string, Uint8Array>, release: ReturnType<typeof checkedLock>["release"]) {
  const { contribution } = readPublicAiDataPackage(files, release);
  assertPublicAiClientAccountData(contribution);
  return contribution;
}

/** 已核公共基线与完整 Core 包组合为唯一迁移目录。输出仍待实际执行与观察。 */
export function createMultimodalClientAiDeploymentFiles(input: {
  baseLock: CoreDeploymentLock;
  coreFiles: ReadonlyMap<string, Uint8Array>;
  aiFiles: ReadonlyMap<string, Uint8Array>;
  platformSchema: string;
  platformMigrations: Parameters<typeof createCoreMigrationDeployment>[0]["platform"];
}) {
  const { lock: base, release } = checkedLock(input.baseLock, false);
  const contribution = clientContribution(input.aiFiles, release);
  const inspected = inspectCorePackageFiles(input.coreFiles, coreDeploymentHostVersions(base));
  if (!inspected.ok || !inspected.manifest) throw new Error("多式联运包的清单、迁移或资产未通过正式核验");
  const { manifest } = inspected;
  assertCore(manifest);
  const { sha256: coreSha } = createCoreArchive(input.coreFiles);
  const lock = CoreDeploymentLockSchema.parse({ ...base, cores: [{ manifest, sha256: coreSha }] });
  const files = new Map(createCoreMigrationDeployment({ lock, platform: input.platformMigrations,
    cores: new Map([[manifest.id, input.coreFiles]]), dataCapabilities: new Map([[capabilityId, input.aiFiles]]) }));
  // 多式联运用原 SQL 仓储，无行业 Prisma 模型；同一宿主 Client 选入平台与公共 AI 模型。
  files.set("schema.prisma", Buffer.from(composePublicAiPrismaSchema(input.platformSchema, contribution)));
  return { lock, files };
}

export async function prepareMultimodalClientAiDeployment(args: readonly string[]) {
  if (args.length !== 4 || args.some(value => !isAbsolute(value)))
    throw new Error("用法：client-ai-data.js <公共AI部署锁> <公共AI数据包目录> <多式联运包目录> <新部署目录>；均须绝对路径");
  const root = platformRoot(), directory = resolve(args[3]);
  if (dirname(directory) !== root) throw new Error("新部署目录须位于当前 apps/platform-api 下，生成同一宿主 Client");
  const { lock: baseLock, release, platform } = checkedLock(CoreDeploymentLockSchema.parse(JSON.parse((await readOrdinary(args[0])).toString("utf8"))), false);
  const { files: aiFiles } = readPlatformDataCapabilityPackage(args[1], release);
  const coreFiles = readCorePackageFiles(args[2], CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  const platformSchema = (await readOrdinary(resolve(root, "prisma/schema.prisma"))).toString("utf8");
  const platformMigrations = await Promise.all(platform.migrationNames.map(async (name, index) => ({ name,
    sql: await readOrdinary(resolve(root, platform.data.migrations[index].file)) })));
  const { lock, files } = createMultimodalClientAiDeploymentFiles({ baseLock, aiFiles, coreFiles, platformSchema, platformMigrations });
  writeCoreMigrationDeployment(directory, files);
  return { status: "prepared" as const, deployment: "pending" as const, directory, lock: resolve(directory, "core.deployment.lock.json"),
    coreSha256: lock.cores[0].sha256, dataSha256: release.sha256, schemaSha256: sha256(files.get("schema.prisma")!),
    lockSha256: sha256(files.get("core.deployment.lock.json")!) };
}

/** 在建立宿主前核归档与该宿主实际生成的 Client，数据库准入仍在原事务里。 */
export async function selectMultimodalClientAiData(input: CoreDeploymentLock, directory: string): Promise<MultimodalClientAiData> {
  if (!isAbsolute(directory)) throw new Error("须提供固定公共 AI 数据包的绝对目录");
  const { release } = checkedLock(input, true);
  const { files } = readPlatformDataCapabilityPackage(directory, release);
  const contribution = clientContribution(files, release), root = platformRoot();
  const platformSchema = (await readOrdinary(resolve(root, "prisma/schema.prisma"))).toString("utf8");
  const expected = composePublicAiPrismaSchema(platformSchema, contribution);
  const generated = await readOrdinary(resolve(root, "generated/client/schema.prisma"));
  if (!samePrismaSchema(generated.toString("utf8"), expected)) throw new Error("货主任务所选 Prisma Client 与原固定组合不一致");
  const delegates = [...expected.matchAll(/^model\s+([A-Za-z][A-Za-z0-9_]*)\s*\{/gmu)]
    .map(([, name]) => name[0].toLowerCase() + name.slice(1));
  return Object.freeze({ ...createPublicAiPostgresDataPlan(contribution), capabilityId, packageSha256: release.sha256,
    assertSelectedClient(database: object) {
      if (delegates.some(name => !Object.hasOwn(database, name) || typeof Reflect.get(database, name)?.findFirst !== "function"))
        throw new Error("货主任务须与原 Auth 共用所选公共 AI Client，实际连接池缺少组合模型");
    } });
}

if (require.main === module) void prepareMultimodalClientAiDeployment(process.argv.slice(2))
  .then(result => { process.stdout.write(JSON.stringify(result) + "\n"); })
  .catch(error => { process.stderr.write((error instanceof Error ? error.message : "货主 AI 部署准备失败") + "\n"); process.exitCode = 1; });
