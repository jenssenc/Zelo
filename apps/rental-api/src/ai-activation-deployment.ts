/** 已有 Rental＋其他 Core 的公共 AI 增量材料；保留全部原 Core、SQL 与原账身份。
 * 只准备候选，不执行迁移/初始化；新装与旧 mixed 安装继续由各自原入口处理。 */
import { isDeepStrictEqual } from "node:util";
import { compareCoreReleaseVersions, CoreDeploymentLockSchema, type CoreDeploymentLock, type CoreManifest,
  type CorePlatformDataCapabilityRelease } from "@rental-os/core-contracts";
import { createCoreCapabilityActivationDeployment, type CoreActivationMigrationReceipt
} from "@rental-os/core-contracts/capability-activation";
import { corePostCapabilityPrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { createCoreInstallationPreparation } from "@rental-os/core-contracts/phased-installation";
import { readPublicAiDataPackage } from "@rental-os/public-ai-data/public-data-package";
import { createRentalDeploymentFiles } from "./prepare-deployment";
import { rentalHostLegacyApiRoutes } from "./openapi";
import { createRentalAiActivationPlan, composeRentalPublicAiPrismaSchema,
  readRentalAiDataExtension } from "./ai-data-extension";

export function createRentalAiActivationDeployment(input: Omit<Parameters<typeof createRentalDeploymentFiles>[0], "ai"> & {
  previous: CoreDeploymentLock; originalMigrations: readonly CoreActivationMigrationReceipt[]; observed: unknown;
  publicAi: { release: CorePlatformDataCapabilityRelease; files: ReadonlyMap<string, Uint8Array> };
  mcp?: { release: CorePlatformDataCapabilityRelease; files: ReadonlyMap<string, Uint8Array> };
  extension: { source: CoreManifest["source"]; files: ReadonlyMap<string, Uint8Array> };
}) {
  const previous = CoreDeploymentLockSchema.parse(input.previous);
  if ((previous.dataCapabilities?.length ?? 0) > 0 || "ai" in input)
    throw new Error("此入口只追加普通安装尚未启用的公共 AI，不转换旧 mixed AI 数据");
  const rental = previous.cores.find(pin => pin.manifest.id === "rental");
  if (!rental || compareCoreReleaseVersions(rental.manifest.version, "0.2.3") < 0)
    throw new Error("此公共 AI 宿主需要 Rental 0.2.3 或更高版本的任务历史读合同；先沿普通 Core 前进流程采用兼容包");
  const ordinary = createRentalDeploymentFiles({ ...input,
    coreOrder: input.coreOrder === undefined ? previous.cores.map(pin => pin.manifest.id) : input.coreOrder });
  // 普通准备、v3 和 runtime-source 共用原锁顺序；显式传入另一顺序也不能改变安装身份。
  if (!isDeepStrictEqual(previous.platform, ordinary.lock.platform) || !isDeepStrictEqual(previous.cores, ordinary.lock.cores))
    throw new Error("增量准备须保留原底座与全部 Core 的固定包");
  const ai = readPublicAiDataPackage(input.publicAi.files, input.publicAi.release), mcp = input.mcp;
  if (mcp && (mcp.release.id !== "mcp" || !isDeepStrictEqual(mcp.release.source, previous.platform.source)))
    throw new Error("MCP 须来自同一固定底座来源");
  const extension = readRentalAiDataExtension(input.extension.files);
  const { mysql, postCapability } = createRentalAiActivationPlan(ai.contribution, ai.release, extension,
    input.extension.source, ordinary.rental.manifest.data.version);
  const prepared = createCoreCapabilityActivationDeployment({ previous, originalMigrations: input.originalMigrations,
    observed: input.observed, lock: { ...previous, dataCapabilities: [ai.release, ...(mcp ? [mcp.release] : [])] },
    platform: input.publicMigrations,
    cores: new Map([["rental", input.coreFiles], ...(input.additionalCores ?? []).map(item => [item.pin.manifest.id, item.files] as const)]),
    dataCapabilities: new Map([[ai.release.id, input.publicAi.files], ...(mcp ? [[mcp.release.id, mcp.files] as const] : [])]),
    legacyApiRoutes: { rental: rentalHostLegacyApiRoutes() },
    postCapability: [{ release: postCapability, sql: Buffer.from(mysql.extension.sql) }]
  });
  const observedMigrations = prepared.pending.filter(item => item.owner === `capability:${ai.release.id}`
    || item.owner === `post-capability:${postCapability.coreId}`).map(item => item.migrationName);
  if (!isDeepStrictEqual(observedMigrations, [...mysql.publicAi.migrationNames,
    corePostCapabilityPrismaMigrationName(postCapability.coreId, postCapability.migration.id)]))
    throw new Error("存量启用新增目录与宿主物理核验计划不同");
  const schema = composeRentalPublicAiPrismaSchema(input.publicSchema, ai.contribution, ordinary.rental.schema, extension);
  prepared.files.set("schema.prisma", Buffer.from(schema));
  return { ...prepared, schema, preparation: createCoreInstallationPreparation(prepared),
    runtimeSource: { format: "rental-activation-ai-runtime-1" as const,
    platform: prepared.lock.base.platform.source,
    cores: prepared.lock.base.cores.map(pin => ({ coreId: pin.manifest.id, source: pin.manifest.source, sha256: pin.sha256 })),
    extension: prepared.lock.postCapability[0].migration.source } };
}
