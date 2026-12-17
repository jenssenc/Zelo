/** 新装与存量启用宿主的只读事实，供安装诊断复用。调用方负责同一身份事务；
 * 不初始化账号/品类，不生成 Client，不以这些局部事实判整套部署 ready。 */
import { createHash } from "node:crypto";
import { lstatSync, opendirSync, realpathSync, type Stats } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { CoreArtifactHashSchema, CorePackagePathSchema, CoreSourceSchema } from "@rental-os/core-contracts";
import { CORE_ARCHIVE_LIMITS } from "@rental-os/core-contracts/archive";
import { CorePhasedMigrationLockSchema } from "@rental-os/core-contracts/deployment";
import { CoreCapabilityActivationLockSchema } from "@rental-os/core-contracts/capability-activation";
import { CoreInstallationLockSchema, CoreInstallationPreparationSchema, createCoreInstallationPreparation }
  from "@rental-os/core-contracts/phased-installation";
import { readPackageArtifacts } from "@rental-os/core-contracts/package";
import { PlatformManagementRepository } from "@rental-os/platform-server";
import { readCorePackageOrdinaryFile } from "@rental-os/platform-core-host/core-package-preflight";
import { readRentalCategoryInitialization } from "@rental-os/rental-core/initialize-categories";
import { Prisma } from "../generated/client";
import { readCoreArchive } from "@rental-os/core-contracts/archive";
import { CorePackageArtifactSchema, createPlatformCorePackageArchiveIndexSource, inspectCorePackageArtifact }
  from "@rental-os/platform-core-host/core-package-preflight";
import { readPhasedPlatformRuntimeEvidence, readActivatedPlatformRuntimeEvidence }
  from "@rental-os/platform-core-host/core-package-deployment";
import type { RentalDatabaseClient, RentalDatabaseTransaction } from "./database";
import { samePrismaSchema } from "./ai-fresh-schema";
import { RENTAL_AI_EXTENSION_FILES, readRentalAiDataExtension } from "./ai-data-extension";

const artifact = z.object({ file: CorePackagePathSchema, sha256: CoreArtifactHashSchema });
const preparedFile = z.object({ path: CorePackagePathSchema, bytes: z.number().int().nonnegative(), sha256: CoreArtifactHashSchema });
const contextSchema = z.object({ format: z.literal("rental-host-context-1"), host: z.literal("rental"), installation: z.enum(["fresh-ai", "activate-capability"]),
  ledgerVersion: z.union([z.literal(2), z.literal(3)]), deployment: z.literal("pending"), deploymentLockSha256: CoreArtifactHashSchema,
  deploymentProvenance: z.literal("rental-host.deployment-provenance.json"),
  files: z.array(artifact).min(1).max(CORE_ARCHIVE_LIMITS.files) });
const legacyPreparedSchema = z.object({ format: z.literal("rental-host-deployment-provenance-1"), state: z.literal("prepared"),
  deployment: z.literal("pending"), installation: z.enum(["fresh-ai", "activate-capability"]), lock: preparedFile, schema: preparedFile,
  migrationLock: preparedFile, postCapability: CorePhasedMigrationLockSchema.shape.postCapability,
  data: z.object({ platform: z.unknown(), cores: z.unknown(), capabilities: z.unknown() }),
  files: z.array(preparedFile).min(1).max(CORE_ARCHIVE_LIMITS.files) });
const preparedSchema = z.union([CoreInstallationPreparationSchema, legacyPreparedSchema]);
type PlatformArchiveSettings = { get(name: "CORE_PACKAGE_STORAGE_ROOT" | "CORE_PLATFORM_PACKAGE_REFERENCE"): string | undefined };

/** 与原包管理共用受控归档索引；只接受完整 v2 锁对应的实际公共六包。 */
export async function readFreshRentalPlatformObservation(configuration: PlatformArchiveSettings, value: unknown) {
  return readRentalPlatformInstallationObservation(configuration, CorePhasedMigrationLockSchema.parse(value));
}

export async function readActivatedRentalPlatformObservation(configuration: PlatformArchiveSettings, value: unknown) {
  return readRentalPlatformInstallationObservation(configuration, CoreCapabilityActivationLockSchema.parse(value));
}

async function readRentalPlatformInstallationObservation(configuration: PlatformArchiveSettings, value: unknown) {
  const lock = CoreInstallationLockSchema.parse(value);
  const storage = configuration.get("CORE_PACKAGE_STORAGE_ROOT");
  const reference = configuration.get("CORE_PLATFORM_PACKAGE_REFERENCE");
  if (!storage || !reference) return null;
  if (!isAbsolute(storage)) throw new Error("Core 包存储根须为宿主配置的绝对目录");
  const artifact = CorePackageArtifactSchema.parse(await createPlatformCorePackageArchiveIndexSource({
    directory: join(storage, "archives") }).read(reference));
  if (artifact.kind !== "platform" || !isDeepStrictEqual(artifact.release, lock.base.platform)
    || !inspectCorePackageArtifact(artifact, undefined, {}).ok) throw new Error("底座归档与原完整锁不一致");
  const directories = ["packages/platform-contracts", "packages/core-contracts", "packages/core-host",
    "packages/platform-server", "packages/platform-core-host", "apps/platform-api"];
  const entries = [require.resolve("@rental-os/platform-contracts"), require.resolve("@rental-os/core-contracts"),
    require.resolve("@rental-os/core-host"), require.resolve("@rental-os/platform-server"),
    require.resolve("@rental-os/platform-core-host"), require.resolve("@rental-os/platform-api/data-plan")];
  const input = { directory: resolve(dirname(entries[5]), "../../.."),
    runtimeDirectories: new Map(directories.map((directory, index) => [directory, resolve(dirname(entries[index]), "..") ])),
    runtimeEntries: new Map(directories.map((directory, index) => [directory, entries[index]])),
    platformFiles: readCoreArchive(artifact.bytes, artifact.release.sha256).files,
    receiptFile: "rental-host.context.json", deploymentLockFile: "apps/rental-api/prisma-deployment/core.deployment.lock.json" };
  const verified = lock.lockVersion === 3 ? readActivatedPlatformRuntimeEvidence({ ...input, lock })
    : readPhasedPlatformRuntimeEvidence({ ...input, lock });
  return verified ? structuredClone(lock.base.platform) : null;
}

/** 只读取宿主打包器的原 prepared 记录及其原字节。不存在不重建回执，
 * prepared/deployment:pending 不表示服务运行或数据已迁移。 */
export async function readFreshRentalPreparation(value: unknown) {
  return readRentalInstallationPreparation(CorePhasedMigrationLockSchema.parse(value));
}

export async function readActivatedRentalPreparation(value: unknown) {
  return readRentalInstallationPreparation(CoreCapabilityActivationLockSchema.parse(value));
}

/** Prisma 按磁盘目录发现迁移。摘要读口只读已声明文件，还须拒绝目录中的额外项。 */
function requireFixedDeploymentTree(directory: string, files: readonly { path: string }[]): void {
  const tree = new Map<string, Map<string, "file" | "directory">>();
  for (const file of files) {
    const parts = file.path.split("/");
    let parent = "";
    for (const [index, name] of parts.entries()) {
      let expected = tree.get(parent);
      if (!expected) tree.set(parent, expected = new Map());
      const kind = index === parts.length - 1 ? "file" : "directory", previous = expected.get(name);
      if (previous && previous !== kind) throw new Error("原准备材料的文件和目录声明冲突");
      expected.set(name, kind);
      parent = parent ? parent + "/" + name : name;
    }
  }
  const checkedDirectories = new Map<string, Stats>();
  for (const [parent, expected] of tree) {
    const target = resolve(directory, parent), before = lstatSync(target);
    if (!before.isDirectory() || before.isSymbolicLink() || relative(target, realpathSync(target)) !== "")
      throw new Error("存量启用的迁移路径须保持为原普通目录");
    // 逐项读取目录，遇到第一个额外项立即停止，不读取其正文或进入其中。
    const entries = opendirSync(target);
    try {
      for (let entry = entries.readSync(); entry; entry = entries.readSync()) {
        const kind = expected.get(entry.name);
        if (!kind || entry.isSymbolicLink() || (kind === "file" ? !entry.isFile() : !entry.isDirectory()))
          throw new Error("实际迁移目录含未登记项或非普通入口");
        expected.delete(entry.name);
      }
    } finally { entries.closeSync(); }
    if (expected.size) throw new Error("实际迁移目录缺少声明文件");
    checkedDirectories.set(target, before);
  }
  for (const [target, before] of checkedDirectories) {
    const after = lstatSync(target);
    if (!after.isDirectory() || after.isSymbolicLink() || before.dev !== after.dev
      || before.ino !== after.ino || before.birthtimeMs !== after.birthtimeMs || before.mtimeMs !== after.mtimeMs)
      throw new Error("实际迁移目录在核对期间已变化");
  }
}

async function readRentalInstallationPreparation(value: unknown) {
  const lock = CoreInstallationLockSchema.parse(value), root = resolve(__dirname, "../../..");
  const contextFile = resolve(root, "rental-host.context.json");
  const contextBytes = await readCorePackageOrdinaryFile(contextFile, 8 * 1024 * 1024);
  const context = contextSchema.parse(JSON.parse(contextBytes.toString("utf8")));
  const installation = lock.lockVersion === 3 ? "activate-capability" : "fresh-ai";
  if (context.installation !== installation || context.ledgerVersion !== lock.lockVersion)
    throw new Error("原准备上下文与所选安装方式不同");
  const expected = context.files.find(item => item.file === context.deploymentProvenance);
  if (!expected || new Set(context.files.map(item => item.file)).size !== context.files.length)
    throw new Error("原准备材料清单缺失或重复");
  const verified = readPackageArtifacts(root, [expected], CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  const prepared = preparedSchema.parse(JSON.parse(Buffer.from(verified.files.get(expected.file)!).toString("utf8")));
  if (lock.lockVersion === 3 && prepared.format !== "zelo-core-installation-preparation-1")
    throw new Error("存量启用须使用完整的通用安装准备清单");
  if (prepared.installation !== installation || prepared.lock.path !== "core.deployment.lock.json" || prepared.schema.path !== "schema.prisma"
    || prepared.migrationLock.path !== "migrations/migration_lock.toml"
    || !isDeepStrictEqual(prepared.postCapability, lock.postCapability)
    || !isDeepStrictEqual(prepared.data, { platform: lock.base.platform, cores: lock.base.cores, capabilities: lock.base.dataCapabilities ?? [] })
    || prepared.lock.sha256 !== context.deploymentLockSha256
    || new Set(prepared.files.map(item => item.path)).size !== prepared.files.length
    || [prepared.lock, prepared.schema, prepared.migrationLock].some(item => !prepared.files.some(file => isDeepStrictEqual(file, item))))
    throw new Error("原准备结果与完整锁不同");
  const files = prepared.files.map(item => ({ file: "apps/rental-api/prisma-deployment/" + item.path, sha256: item.sha256 }));
  if (files.some(item => !context.files.some(file => isDeepStrictEqual(file, item)))) throw new Error("准备文件不属于原宿主材料");
  const actual = readPackageArtifacts(root, files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  if (prepared.files.some(item => actual.files.get("apps/rental-api/prisma-deployment/" + item.path)?.byteLength !== item.bytes)
    || !isDeepStrictEqual(CoreInstallationLockSchema.parse(JSON.parse(Buffer.from(
      actual.files.get("apps/rental-api/prisma-deployment/core.deployment.lock.json")!).toString("utf8"))), lock))
    throw new Error("实际部署材料与完整锁不同");
  if (prepared.format === "zelo-core-installation-preparation-1"
    && !isDeepStrictEqual(prepared, createCoreInstallationPreparation({ lock, files: new Map(prepared.files
      .map(item => [item.path, actual.files.get("apps/rental-api/prisma-deployment/" + item.path)!])) })))
    throw new Error("通用准备清单与实际完整安装材料不同");
  if (lock.lockVersion === 3) requireFixedDeploymentTree(resolve(actual.root, "apps/rental-api/prisma-deployment"), prepared.files);
  // 同一准备清单可以出现在不同运行上下文中。返回真实上下文摘要供前后材料复核，
  // 不能只比较锁和准备摘要而漏掉观察期间的运行选择替换；该摘要不写入公共响应或账。
  if (!contextBytes.equals(await readCorePackageOrdinaryFile(contextFile, 8 * 1024 * 1024)))
    throw new Error("原安装准备的运行上下文在核对期间变化");
  return { state: "prepared" as const, deployment: "pending" as const, sha256: expected.sha256,
    lockSha256: prepared.lock.sha256, contextSha256: createHash("sha256").update(contextBytes).digest("hex") };
}

/** 扩展按实际宿主目录读取，来源、原 schema/SQL/溯源摘要都保留。 */
export async function readFreshRentalExtensionObservation(value: unknown) {
  return readRentalInstallationExtension(CorePhasedMigrationLockSchema.parse(value));
}

export async function readActivatedRentalExtensionObservation(value: unknown) {
  return readRentalInstallationExtension(CoreCapabilityActivationLockSchema.parse(value));
}

export async function readActivatedRentalRuntimeExtension(value: unknown) {
  return readRentalRuntimeExtension(CoreCapabilityActivationLockSchema.parse(value));
}

async function readRentalInstallationExtension(value: unknown) {
  const { source } = await readRentalRuntimeExtension(value);
  return { source, files: RENTAL_AI_EXTENSION_FILES.map(item => ({ ...item })) };
}

async function readRentalRuntimeExtension(value: unknown) {
  const lock = CoreInstallationLockSchema.parse(value), root = resolve(__dirname, "..");
  const raw: unknown = JSON.parse((await readCorePackageOrdinaryFile(
    resolve(root, "prisma/ai-extension/runtime-source.json"), 8 * 1024 * 1024)).toString("utf8"));
  const source = lock.lockVersion === 3 ? z.object({ format: z.literal("rental-activation-ai-runtime-1"),
    platform: CoreSourceSchema, extension: CoreSourceSchema,
    cores: z.object({ coreId: z.string(), source: CoreSourceSchema, sha256: CoreArtifactHashSchema }).strict().array().max(100)
  }).strict().parse(raw) : z.object({ format: z.literal("rental-fresh-ai-runtime-1"), platform: CoreSourceSchema,
    rental: CoreSourceSchema, extension: CoreSourceSchema }).parse(raw);
  const coreSourcesMatch = "cores" in source
    ? isDeepStrictEqual(source.cores, lock.base.cores.map(pin => ({ coreId: pin.manifest.id, source: pin.manifest.source, sha256: pin.sha256 })))
    : isDeepStrictEqual(source.rental, lock.base.cores.find(pin => pin.manifest.id === "rental")?.manifest.source);
  if (lock.postCapability.length !== 1 || lock.postCapability[0].coreId !== "rental"
    || !isDeepStrictEqual(source.extension, lock.postCapability[0].migration.source)
    || !coreSourcesMatch || !isDeepStrictEqual(source.platform, lock.base.platform.source))
    throw new Error("实际扩展来源与完整锁不同");
  const files = new Map(await Promise.all(RENTAL_AI_EXTENSION_FILES.map(async item => [item.file,
    await readCorePackageOrdinaryFile(resolve(root, item.file), 32 * 1024 * 1024)] as const)));
  readRentalAiDataExtension(files);
  return { source: source.extension, files };
}

/** 只核关系增量在所选 schema 中的模型块；字段和数据库映射来自原发布，旧版不要求新模型。 */
function taskReadRelationClientMatches(schema: string) {
  const definition = /^model\s+AiTaskReadRelation\s*\{([\s\S]*?)^\}/mu.exec(schema)?.[1];
  const models = Prisma.dmmf.datamodel.models;
  const relation = models.find(model => model.name === "AiTaskReadRelation");
  const inverse = models.find(model => model.name === "AiTask")?.fields.find(field => field.name === "readRelations");
  if (!definition) return !relation && !inverse;
  if (!relation || inverse?.kind !== "object" || inverse.type !== "AiTaskReadRelation" || !inverse.isList || !inverse.isRequired)
    return false;
  const table = /^\s*@@map\("([^"]+)"\)/mu.exec(definition)?.[1];
  if (!table || relation.dbName !== table) return false;
  const declarations = definition.split(/\r?\n/u).map(line => line.trim())
    .filter(line => line && !line.startsWith("@@") && !line.startsWith("//"));
  const fields = new Map(relation.fields.map(field => [field.name, field]));
  return declarations.length > 0 && declarations.length === fields.size && declarations.every(line => {
    const declared = /^(\w+)\s+(\w+)(\?|\[\])?(?:\s|$)/u.exec(line);
    if (!declared) return false;
    const [, name, type, modifier] = declared, field = fields.get(name);
    const column = /(?:^|\s)@map\("([^"]+)"\)/u.exec(line)?.[1] ?? null;
    if (!field || field.type !== type || field.kind !== (type === "AiTask" ? "object" : "scalar")
      || field.isRequired !== (modifier !== "?") || field.isList !== (modifier === "[]")
      || (field.dbName ?? null) !== column || !fields.delete(name)) return false;
    if (type !== "AiTask") return true;
    const keys = /\bfields:\s*\[([^\]]+)\],\s*references:\s*\[([^\]]+)\]/u.exec(line);
    return Boolean(keys && field.relationName && field.relationName === inverse.relationName
      && isDeepStrictEqual(field.relationFromFields, keys[1].split(",").map(key => key.trim()))
      && isDeepStrictEqual(field.relationToFields, keys[2].split(",").map(key => key.trim())));
  });
}

/** 公共 AI 启动共用语义比较，同时核实际加载 Client 的模型及追加会话、任务读取字段。
 * schema 文件和 ModelName 相同仍不能证明运行中的生成 Client 含有这些字段。 */
export async function readFreshRentalClientObservation(schema: string) {
  const bytes = await readCorePackageOrdinaryFile(resolve(__dirname, "../generated/client/schema.prisma"), 32 * 1024 * 1024);
  const models = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map(item => item[1]).sort();
  const conversation = /^model\s+AiConversation\s*\{[\s\S]*?^\}/mu.exec(schema)?.[0] ?? "";
  const clientFields = Prisma.dmmf.datamodel.models.find(model => model.name === "AiConversation")?.fields;
  const staleConversationClient = [["capabilityVersion", "String"], ["coreAiBinding", "Json"]].some(([name, type]) => {
    const declared = new RegExp("^\\s*" + name + "\\s+" + type + "\\?(?:\\s|$)", "mu").test(conversation);
    const field = clientFields?.find(item => item.name === name);
    return declared ? !field || field.kind !== "scalar" || field.type !== type || field.isRequired || field.isList : Boolean(field);
  });
  if (!samePrismaSchema(bytes.toString("utf8"), schema) || !isDeepStrictEqual(Object.keys(Prisma.ModelName).sort(), models)
    || staleConversationClient)
    throw new Error("所选公共 AI Client 与固定 schema 不一致");
  if (!taskReadRelationClientMatches(schema)) throw new Error("所选公共 AI Client 的任务读取关系与固定 schema 不一致");
  return { state: "verified" as const, schemaSha256: createHash("sha256").update(schema).digest("hex"), models: models.length };
}

/** 平台部分保持原 installation 的固定账号、当前角色及原初始化收据语义。
 * 返回投影不包含账号、口令、日志内容或业务授权。 */
export async function readFreshRentalInitialization(database: RentalDatabaseClient, transaction: RentalDatabaseTransaction) {
  const tenant = await transaction.tenant.findUnique({ where: { code: "platform" }, select: { id: true } });
  let platform: { state: "uninitialized" | "initialized" | "conflict"; receipt?: "recorded" | "not_found"; mustChangePassword?: boolean };
  if (!tenant) {
    const remnants = await Promise.all([
      transaction.user.findUnique({ where: { id: "user_saas_admin" }, select: { id: true } }),
      transaction.role.findUnique({ where: { id: "role_saas_admin" }, select: { id: true } }),
      transaction.organizationUnit.findUnique({ where: { id: "org_saas_platform" }, select: { id: true } }),
      transaction.tenant.findUnique({ where: { id: "tenant_platform" }, select: { id: true } })
    ]);
    platform = { state: remnants.some(Boolean) ? "conflict" : "uninitialized" };
  } else {
    const admin = await new PlatformManagementRepository(database).findUserById("user_saas_admin", transaction);
    if (!admin?.isSaasAdmin || admin.tenantId !== tenant.id || !admin.permissions.includes("system:tenant:manage")
      || !admin.permissions.includes("system:tenant:bootstrap")) platform = { state: "conflict" };
    else {
      const receipt = await transaction.operationLog.findFirst({ where: { tenantId: tenant.id,
        userId: "user_saas_admin", action: "platform.initialized" }, select: { id: true } });
      platform = { state: "initialized", receipt: receipt ? "recorded" : "not_found", mustChangePassword: admin.mustChangePassword };
    }
  }
  const categories = await readRentalCategoryInitialization(transaction);
  const receipt = tenant ? await transaction.operationLog.findFirst({ where: { tenantId: tenant.id,
    userId: "user_saas_admin", action: "rental.categories.initialized" }, select: { id: true } }) : null;
  return { platform, cores: [{ coreId: "rental" as const, ...categories,
    receipt: receipt ? "recorded" as const : "not_found" as const }] };
}
