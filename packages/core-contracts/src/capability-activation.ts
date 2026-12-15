/** 已有标准安装追加可选能力的固定材料；不执行 SQL、不产生迁移收据或业务授权。
 * 原平台、Core 和已装能力保持不变；新装 v2 与存量启用 v3 不互相冒用。 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { CoreArtifactHashSchema, type CoreDataContract } from "./manifest";
import { CoreDataObservationSchema, CoreDeploymentLockSchema, type CoreDeploymentLock } from "./update";
import { checkCoreCombination } from "./compatibility";
import { checkPlatformDataCapabilities, coreDeploymentHostVersions } from "./data-capability";
import { isCoreVersionSupported } from "./version";
import { CorePhasedMigrationLockSchema, corePrismaMigrationName, platformCapabilityPrismaMigrationName,
  corePostCapabilityPrismaMigrationName, createCoreMigrationDeployment, createCorePhasedMigrationDeployment } from "./deployment";

/** 只收已完成且未回退的原账；失败正文不进入锁或诊断。生产者另核 applied_steps_count 和 logs 标志。 */
export const CoreActivationMigrationReceiptSchema = z.object({
  id: z.string().min(1).max(255).regex(/^[^\u0000-\u001f\u007f]+$/u),
  migrationName: z.string().min(1).max(255).regex(/^[^/\\\u0000-\u001f\u007f]+$/u),
  checksum: CoreArtifactHashSchema,
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime()
}).strict().refine(value => Date.parse(value.finishedAt) >= Date.parse(value.startedAt), "迁移完成时间早于开始时间");
export type CoreActivationMigrationReceipt = z.infer<typeof CoreActivationMigrationReceiptSchema>;

/** 原名称由正式锁内文件/所有者确定，绝不按观察内容猜测或重命名。 */
export function coreActivationBasePlans(value: CoreDeploymentLock) {
  const lock = CoreDeploymentLockSchema.parse(value);
  const platformNames = lock.platform.data.migrations.map(item => {
    const name = /^prisma\/migrations\/([^/]+)\/migration\.sql$/u.exec(item.file)?.[1];
    if (!name) throw new Error("公共迁移缺少标准原账目录名");
    return name;
  });
  return [{ owner: "platform", data: lock.platform.data, names: platformNames },
    ...lock.cores.map(({ manifest }) => ({ owner: `core:${manifest.id}`, data: manifest.data,
      names: manifest.data.migrations.map(item => corePrismaMigrationName(manifest.id, item.id)) })),
    ...(lock.dataCapabilities ?? []).map(release => ({ owner: `capability:${release.id}`, data: release.data,
      names: release.data.migrations.map(item => platformCapabilityPrismaMigrationName(release.id, item.id)) }))];
}

export function requireCoreActivationHistory(previous: CoreDeploymentLock, value: unknown): CoreActivationMigrationReceipt[] {
  const receipts = CoreActivationMigrationReceiptSchema.array().min(1).max(10000).parse(value);
  const plans = coreActivationBasePlans(previous), names = plans.flatMap(plan => plan.names);
  const known = new Set(names);
  if (new Set(names).size !== names.length || names.length !== receipts.length
    || new Set(receipts.map(item => item.id)).size !== receipts.length
    || new Set(receipts.map(item => item.migrationName)).size !== receipts.length
    || receipts.some((item, index) => !known.has(item.migrationName)
      || index > 0 && Date.parse(item.startedAt) < Date.parse(receipts[index - 1].startedAt)))
    throw new Error("原账包含未知、重复、缺失或乱序迁移");
  for (const plan of plans) {
    const observed = receipts.filter(item => plan.names.includes(item.migrationName));
    if (observed.some((item, index) => item.migrationName !== plan.names[index]
      || item.checksum !== plan.data.migrations[index].sha256))
      throw new Error("所属模块的原迁移顺序或摘要与旧锁不一致");
  }
  return receipts;
}

/** 必须来自同次真实原账和物理读取。此纯核对不把调用方声明变成部署已完成的证明。 */
export function requireCoreActivationBaseline(previous: CoreDeploymentLock, value: unknown) {
  const lock = CoreDeploymentLockSchema.parse(previous), observed = CoreDataObservationSchema.parse(value);
  const matches = (data: CoreDataContract, state: typeof observed.platform | undefined) => Boolean(state
    && state.execution?.state === "ready" && state.version === data.version
    && isDeepStrictEqual(state.appliedMigrations, data.migrations.map(({ id, sha256 }) => ({ id, sha256 }))));
  if (!matches(lock.platform.data, observed.platform) || observed.cores.length !== lock.cores.length
    || (observed.dataCapabilities?.length ?? 0) !== (lock.dataCapabilities?.length ?? 0)
    || lock.cores.some(({ manifest }) => !matches(manifest.data, observed.cores.find(item => item.coreId === manifest.id)))
    || (lock.dataCapabilities ?? []).some(release => !matches(release.data,
      observed.dataCapabilities?.find(item => item.capabilityId === release.id))))
    throw new Error("已有安装尚未取得完整原账与物理基线");
  return observed;
}

const activationLock = z.object({
  lockVersion: z.literal(3), previous: CoreDeploymentLockSchema, base: CoreDeploymentLockSchema,
  postCapability: CorePhasedMigrationLockSchema.shape.postCapability.element.array().max(100),
  originalMigrations: CoreActivationMigrationReceiptSchema.array().min(1).max(10000)
}).strict();
type ActivationLock = z.infer<typeof activationLock>;

function pendingMigrations(lock: ActivationLock) {
  const previous = new Set(lock.originalMigrations.map(item => item.migrationName));
  return [...coreActivationBasePlans(lock.base).flatMap(plan => plan.names.map((migrationName, index) => ({
    owner: plan.owner, migrationName, checksum: plan.data.migrations[index].sha256
  }))).filter(item => !previous.has(item.migrationName)),
  ...lock.postCapability.map(post => ({ owner: `post-capability:${post.coreId}`,
    migrationName: corePostCapabilityPrismaMigrationName(post.coreId, post.migration.id), checksum: post.migration.sha256 }))]
    .sort((a, b) => a.migrationName < b.migrationName ? -1 : a.migrationName > b.migrationName ? 1 : 0);
}

function requireActivationSelection(lock: ActivationLock) {
  requireCoreActivationHistory(lock.previous, lock.originalMigrations);
  if (!isDeepStrictEqual(lock.previous.platform, lock.base.platform) || !isDeepStrictEqual(lock.previous.cores, lock.base.cores))
    throw new Error("可选能力启用不能同时更换底座、增删 Core 或升级原包");
  const old = lock.previous.dataCapabilities ?? [], selected = lock.base.dataCapabilities ?? [];
  if (old.some(release => !isDeepStrictEqual(release, selected.find(item => item.id === release.id))))
    throw new Error("可选能力启用不能替换或移除已装能力");
  const added = selected.filter(release => !old.some(item => item.id === release.id));
  if (!added.length || checkPlatformDataCapabilities(lock.previous).length
    || checkCoreCombination(lock.previous.cores.map(pin => pin.manifest), coreDeploymentHostVersions(lock.previous)).issues.length
    || checkPlatformDataCapabilities(lock.base).length
    || checkCoreCombination(lock.base.cores.map(pin => pin.manifest), coreDeploymentHostVersions(lock.base)).issues.length)
    throw new Error("新增能力缺失或固定组合不兼容");
  const postFiles = new Set<string>();
  for (const post of lock.postCapability) {
    const core = lock.base.cores.find(pin => pin.manifest.id === post.coreId)?.manifest.data;
    const capability = added.find(item => item.id === post.prerequisites.capability.id);
    const matches = (data: CoreDataContract, version: string, requirement: typeof post.prerequisites.core) =>
      isCoreVersionSupported(version, requirement.version)
      && data.migrations.some(item => item.id === requirement.migration.id && item.sha256 === requirement.migration.sha256);
    const fileKey = `${post.coreId}:${post.migration.file}`;
    if (!core || !capability || !matches(core, core.version, post.prerequisites.core)
      || !matches(capability.data, capability.version, post.prerequisites.capability)
      || !post.migration.file.endsWith(".sql") || postFiles.has(fileKey)
      || core.migrations.some(item => item.id === post.migration.id || item.file === post.migration.file))
      throw new Error("后置扩展须属于原 Core、新增能力及其准确前置，不能替换原迁移");
    postFiles.add(fileKey);
  }
  const pending = pendingMigrations(lock), lastOriginal = [...lock.originalMigrations.map(item => item.migrationName)].sort().at(-1)!;
  if (!pending.length || new Set(pending.map(item => item.migrationName)).size !== pending.length
    || pending.some(item => item.migrationName <= lastOriginal))
    throw new Error("新增迁移须追加在原目录链之后，不能插入或替换历史迁移");
  const executionNames = [...lock.originalMigrations.map(item => item.migrationName), ...pending.map(item => item.migrationName)];
  for (const plan of coreActivationBasePlans(lock.base)) {
    const names = new Set(plan.names);
    if (!isDeepStrictEqual(executionNames.filter(name => names.has(name)), plan.names))
      throw new Error("所属模块的声明顺序与原账加增量目录顺序不同");
  }
  const postNames = lock.postCapability.map(post => corePostCapabilityPrismaMigrationName(post.coreId, post.migration.id));
  if (!isDeepStrictEqual(postNames, [...postNames].sort())) throw new Error("后置扩展顺序与实际目录顺序不同");
}

export const CoreCapabilityActivationLockSchema = activationLock.superRefine((lock, context) => {
  try { requireActivationSelection(lock); }
  catch (error) { context.addIssue({ code: "custom", message: error instanceof Error ? error.message : "存量能力启用材料不一致" }); }
});
export type CoreCapabilityActivationLock = z.infer<typeof CoreCapabilityActivationLockSchema>;

export function coreCapabilityActivationMigrations(value: CoreCapabilityActivationLock) {
  return pendingMigrations(CoreCapabilityActivationLockSchema.parse(value));
}

/** 准备完整原目录与新增目录；旧收据仍留在原库，不生成 INSERT/UPDATE 或 resolve 指令。 */
export function createCoreCapabilityActivationDeployment(input: Parameters<typeof createCoreMigrationDeployment>[0] & {
  previous: CoreDeploymentLock; originalMigrations: readonly CoreActivationMigrationReceipt[];
  observed: unknown; postCapability?: Parameters<typeof createCorePhasedMigrationDeployment>[0]["postCapability"];
}) {
  const lock = CoreCapabilityActivationLockSchema.parse({ lockVersion: 3, previous: input.previous, base: input.lock,
    originalMigrations: input.originalMigrations, postCapability: (input.postCapability ?? []).map(item => item.release) });
  requireCoreActivationBaseline(lock.previous, input.observed);
  const previousCapabilities = new Map((lock.previous.dataCapabilities ?? []).map(release => {
    const files = input.dataCapabilities?.get(release.id);
    if (!files) throw new Error("缺少已装能力的原固定包");
    return [release.id, files] as const;
  }));
  const previousFiles = createCoreMigrationDeployment({ ...input, lock: lock.previous, dataCapabilities: previousCapabilities });
  const files = input.postCapability?.length ? createCorePhasedMigrationDeployment({ ...input,
    lock: lock.base, postCapability: input.postCapability }).files : new Map(createCoreMigrationDeployment({ ...input, lock: lock.base }));
  const hash = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
  const previousSql = [...previousFiles.keys()].filter(file => file.endsWith("/migration.sql"));
  if (previousSql.length !== lock.originalMigrations.length || lock.originalMigrations.some(receipt => {
    const bytes = previousFiles.get(`migrations/${receipt.migrationName}/migration.sql`);
    return !bytes || hash(bytes) !== receipt.checksum;
  })) throw new Error("候选迁移目录未保持每条原账的准确名称和摘要");
  for (const [file, bytes] of previousFiles) if (file.endsWith("/migration.sql")) {
    const target = files.get(file);
    if (!target || hash(target) !== hash(bytes)) throw new Error("候选改变了已应用迁移的原文件");
  }
  const pending = pendingMigrations(lock);
  if ([...files.keys()].filter(file => file.endsWith("/migration.sql")).length !== previousSql.length + pending.length
    || pending.some(item => {
      const bytes = files.get(`migrations/${item.migrationName}/migration.sql`);
      return !bytes || hash(bytes) !== item.checksum;
    })) throw new Error("新增迁移目录与增量锁不一致");
  files.set("core.deployment.lock.json", Buffer.from(JSON.stringify(lock, null, 2) + "\n"));
  return { lock, files, pending, status: "prepared" as const, deployment: "pending" as const };
}
