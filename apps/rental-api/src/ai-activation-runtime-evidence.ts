/** v3 直接启动复核实际宿主、隔离 Client 来源和工作区解析。完整文件仍由原底座、准备器和各 Core 包读口核对。 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { CoreArtifactHashSchema, CoreDeploymentLockSchema, CorePackagePathSchema, CoreSourceSchema } from "@rental-os/core-contracts";
import { CORE_ARCHIVE_LIMITS } from "@rental-os/core-contracts/archive";
import type { CoreCapabilityActivationLock } from "@rental-os/core-contracts/capability-activation";
import { corePackageFiles } from "@rental-os/core-contracts/package";
import { readCorePackageOrdinaryFile } from "@rental-os/platform-core-host/core-package-preflight";
import { readActivatedRentalPlatformObservation, readActivatedRentalPreparation } from "./ai-installation-observation";

const profile = z.enum(["rental", "rental-collaboration"]);
const buildFile = "rental-host.build-provenance.json";
const previousLockFile = "core.deployment.lock.json";
const deploymentSchemaFile = "apps/rental-api/prisma-deployment/schema.prisma";
const resolvers = z.object({
  from: CorePackagePathSchema, specifier: z.string().min(1).max(1024),
  expected: CorePackagePathSchema.optional(), dependency: CorePackagePathSchema.optional()
}).strict().refine(item => Boolean(item.expected) !== Boolean(item.dependency));
const contextSchema = z.object({
  format: z.literal("rental-host-context-1"), host: z.literal("rental"), aiMode: z.literal("enabled"), installation: z.literal("activate-capability"),
  ledgerVersion: z.literal(3), deployment: z.literal("pending"), profile, entry: CorePackagePathSchema,
  deploymentLockSha256: CoreArtifactHashSchema, originalNpmLockSha256: CoreArtifactHashSchema,
  buildProvenance: z.object({ file: z.literal(buildFile), sha256: CoreArtifactHashSchema }).strict(),
  files: z.array(z.object({ file: CorePackagePathSchema, sha256: CoreArtifactHashSchema })).min(1).max(CORE_ARCHIVE_LIMITS.files),
  runtime: z.object({ clients: z.array(CorePackagePathSchema), resolutions: z.array(resolvers).min(1).max(CORE_ARCHIVE_LIMITS.files * 32) })
});
const buildSchema = z.object({
  format: z.literal("rental-host-activation-build-1"), source: CoreSourceSchema, activationClientSource: z.unknown(),
  previousLockSha256: CoreArtifactHashSchema, previousContextSha256: CoreArtifactHashSchema.optional(),
  baselineLockSha256: CoreArtifactHashSchema.optional(), platformArchiveSha256: CoreArtifactHashSchema, npmLockSha256: CoreArtifactHashSchema
});
const npmLockSchema = z.object({ lockfileVersion: z.literal(3), packages: z.record(z.unknown()) });
const dependencySchema = z.object({ version: z.string().min(1), link: z.literal(false).optional(),
  resolved: z.string().regex(/^https:\/\//u), integrity: z.string().regex(/^sha(?:256|384|512)-/u) }).passthrough();
export type ActivatedRentalRuntimeHost = { profile: z.infer<typeof profile>; entry: string };
const runtimeEvidence = Symbol("activated-rental-runtime-evidence");
export type ActivatedRentalRuntimeEvidence = Readonly<{
  [runtimeEvidence]: true;
  observe(lock: CoreCapabilityActivationLock): Promise<"verified" | "changed" | "unavailable">;
}>;
type RuntimeContext = z.infer<typeof contextSchema>;
const clientEntries = ["apps/platform-api/generated/client", "apps/rental-api/generated/client"] as const;
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const relativeFile = (root: string, file: string) => relative(root, file).split(sep).join("/");
const dependencyIdentity = (value: unknown) => {
  const identity = { ...dependencySchema.parse(value) };
  // 对齐原开发锁的身份规则：安装分类标志不改变包、来源、完整性或依赖声明。
  for (const field of ["dev", "optional", "devOptional", "peer"]) delete identity[field];
  return identity;
};

export async function requireActivatedRentalRuntimeEvidence(lock: CoreCapabilityActivationLock,
  environment: NodeJS.ProcessEnv, host: ActivatedRentalRuntimeHost): Promise<ActivatedRentalRuntimeEvidence> {
  const root = resolve(__dirname, "../../.."), contextFile = resolve(root, "rental-host.context.json");
  const lockFile = resolve(root, "apps/rental-api/prisma-deployment/core.deployment.lock.json");
  const configuredLock = environment.RENTAL_DEPLOYMENT_LOCK?.trim();
  if (!configuredLock || !isAbsolute(configuredLock) || relative(lockFile, configuredLock) !== "" || !isAbsolute(host.entry))
    throw new Error("存量启用须选择本次候选的实际部署锁和宿主入口");
  const bytes = await readCorePackageOrdinaryFile(contextFile, 8 * 1024 * 1024);
  const capturedDigest = digest(bytes), context = contextSchema.parse(JSON.parse(bytes.toString("utf8")));
  if (context.profile !== host.profile || relativeFile(root, realpathSync(host.entry)) !== context.entry
    || !context.files.some(item => item.file === context.entry) || !isDeepStrictEqual(context.runtime.clients, clientEntries))
    throw new Error("实际 v3 启动入口、宿主或所选 Client 与同次运行清单不同");

  await requireRecordedClientSource(root, lock, context);
  const platform = await readActivatedRentalPlatformObservation({ get: name => environment[name] }, lock);
  if (!platform) throw new Error("存量启用缺少完整底座归档和公共运行证据");
  const preparation = await readActivatedRentalPreparation(lock);
  if (preparation.lockSha256 !== context.deploymentLockSha256 || preparation.contextSha256 !== capturedDigest)
    throw new Error("存量启用启动锁或完整上下文与同次准备记录不同");
  await requireRecordedModuleResolutions(root, lock, context);
  const capturedEntry = resolve(root, context.entry);
  const stillSelected = async () => {
    const configured = environment.RENTAL_DEPLOYMENT_LOCK?.trim();
    return Boolean(configured && isAbsolute(configured) && relative(lockFile, configured) === ""
      && relative(capturedEntry, realpathSync(host.entry)) === ""
      && digest(await readCorePackageOrdinaryFile(contextFile, 8 * 1024 * 1024)) === capturedDigest
      && digest(await readCorePackageOrdinaryFile(lockFile, 8 * 1024 * 1024)) === context.deploymentLockSha256);
  };
  if (!await stillSelected()) throw new Error("存量启用运行上下文或部署锁在核对期间已变化");
  return Object.freeze({ [runtimeEvidence]: true as const, async observe(value: CoreCapabilityActivationLock) {
    if (!isDeepStrictEqual(value, lock)) return "changed" as const;
    try {
      if (!await stillSelected()) return "changed" as const;
      // 安装诊断另核底座归档与完整准备目录；这里确认当前解析和 Client 来源仍属于本次启动。
      await requireRecordedClientSource(root, lock, context);
      await requireRecordedModuleResolutions(root, lock, context);
      return await stillSelected() ? "verified" as const : "changed" as const;
    } catch { return "unavailable" as const; }
  } });
}

/** 直接启动只接受候选内原制备记录；不依赖生成 Client 的外部隔离目录。 */
async function requireRecordedClientSource(root: string, lock: CoreCapabilityActivationLock, context: RuntimeContext) {
  const files = new Map(context.files.map(item => [item.file, item.sha256]));
  const error = () => new Error("存量启用的隔离 Client 来源与当前候选不同");
  if (files.size !== context.files.length || files.get(buildFile) !== context.buildProvenance.sha256) throw error();
  const readPinned = async (file: string, maxBytes: number) => {
    const bytes = await readCorePackageOrdinaryFile(resolve(root, file), maxBytes);
    if (digest(bytes) !== files.get(file)) throw error();
    return bytes;
  };
  const [buildBytes, previousBytes, schemaBytes] = await Promise.all([
    readPinned(buildFile, CORE_ARCHIVE_LIMITS.fileBytes), readPinned(previousLockFile, 8 * 1024 * 1024),
    readPinned(deploymentSchemaFile, CORE_ARCHIVE_LIMITS.fileBytes)
  ]);
  const build = buildSchema.parse(JSON.parse(buildBytes.toString("utf8")));
  const previous = CoreDeploymentLockSchema.parse(JSON.parse(previousBytes.toString("utf8")));
  const ai = lock.base.dataCapabilities?.find(item => item.id === "ai-native");
  const extension = lock.postCapability.find(item => item.coreId === "rental");
  const previousLockSha256 = digest(previousBytes), previousContextSha256 = build.previousContextSha256;
  const expected = { format: "zelo-activation-client-source-1", sourceCommit: build.source.commit, previousLockSha256,
    ...(previousContextSha256 !== undefined ? { previousContextSha256 } : {}), platformSha256: previous.platform.sha256,
    cores: previous.cores.map(({ manifest, sha256 }) => ({ coreId: manifest.id, sha256 })),
    npmLockSha256: context.originalNpmLockSha256, schemaSha256: digest(schemaBytes) };
  if (!isDeepStrictEqual(previous, lock.previous) || !isDeepStrictEqual(build.source, ai?.source)
    || !isDeepStrictEqual(build.source, extension?.migration.source)
    || (build.baselineLockSha256 !== undefined || previousContextSha256 !== undefined) && build.baselineLockSha256 !== previousLockSha256
    || build.previousLockSha256 !== expected.previousLockSha256 || build.platformArchiveSha256 !== expected.platformSha256
    || build.npmLockSha256 !== expected.npmLockSha256 || !isDeepStrictEqual(build.activationClientSource, expected)) throw error();
}

async function requireRecordedModuleResolutions(root: string, lock: CoreCapabilityActivationLock, context: RuntimeContext) {
  const npmBytes = await readCorePackageOrdinaryFile(resolve(root, "package-lock.json"), 16 * 1024 * 1024);
  if (digest(npmBytes) !== context.originalNpmLockSha256
    || !context.files.some(item => item.file === "package-lock.json" && item.sha256 === context.originalNpmLockSha256))
    throw new Error("存量启用运行 npm 锁与同次准备记录不同");
  const originalNpm = npmLockSchema.parse(JSON.parse(npmBytes.toString("utf8")));
  // 开发候选复用原工作区安装；独立目录只接受自己安装的 npm 依赖。
  const development = dirname(root), output = dirname(development);
  const dependencyRoot = basename(root).startsWith("public-ai-") && basename(development) === "development"
    && basename(output) === "output" ? dirname(output) : root;
  const installedNpm = dependencyRoot === root ? originalNpm : npmLockSchema.parse(JSON.parse(
    (await readCorePackageOrdinaryFile(resolve(dependencyRoot, "package-lock.json"), 16 * 1024 * 1024)).toString("utf8")));
  const knownFiles = new Set(context.files.map(item => item.file));
  // Core 文件沿各自完整包 pin 验证，制备器不会重复写入上下文文件表。
  for (const { manifest } of lock.base.cores) for (const file of corePackageFiles(manifest))
    knownFiles.add(`packages/${manifest.id}-core/${file}`);
  const clients = new Set<string>();
  const checkedDependencies = new Set<string>();
  const owners = new Map<string, NodeJS.Require>();
  for (const { from, expected, dependency, specifier } of context.runtime.resolutions) {
    if (!knownFiles.has(from)) throw new Error("存量启用运行来源不属于同次候选");
    let owner = owners.get(from);
    if (!owner) owners.set(from, owner = createRequire(resolve(root, from)));
    const actual = realpathSync(owner.resolve(specifier));
    if (expected) {
      if (!knownFiles.has(expected) || relativeFile(root, actual) !== expected)
        throw new Error("存量启用实际解析到了不同的工作区模块：" + specifier);
      for (const client of clientEntries) if (expected === `${client}/index.js`) clients.add(client);
    } else {
      if (!dependency || !/(?:^|\/)node_modules\//u.test(dependency)) throw new Error("存量启用缺少外部模块锁定位置");
      const directory = resolve(dependencyRoot, dependency), part = relative(directory, actual);
      if (!part || part === ".." || part.startsWith(".." + sep) || isAbsolute(part))
        throw new Error("存量启用实际解析到了其他安装中的外部模块：" + specifier);
      if (checkedDependencies.has(dependency)) continue;
      const expectedPackage = dependencyIdentity(originalNpm.packages[dependency]);
      if (!isDeepStrictEqual(dependencyIdentity(installedNpm.packages[dependency]), expectedPackage))
        throw new Error("存量启用外部模块与原 npm 锁不同：" + dependency);
      const version = z.object({ version: z.string() }).parse(JSON.parse(
        (await readCorePackageOrdinaryFile(resolve(directory, "package.json"), 1024 * 1024)).toString("utf8"))).version;
      if (version !== expectedPackage.version) throw new Error("存量启用外部模块实际版本与原 npm 锁不同：" + dependency);
      checkedDependencies.add(dependency);
    }
  }
  if (clients.size !== clientEntries.length) throw new Error("存量启用运行清单缺少同次实际 Client");
}
