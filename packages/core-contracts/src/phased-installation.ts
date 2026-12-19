/** 新装 v2 / 存量能力启用 v3 的准备清单与只读 HTTP 封套，供宿主与诊断工具共用。
 * 复用原锁、迁移与物理观察；不计算业务状态、不执行初始化，也不扩展 v1 升级权限。
 * 生产者须在原 SaaS 身份/权限复核边界读取真实材料，缺依据返回 null/not_checked。
 */
import { z } from "zod";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { CORE_ARCHIVE_LIMITS } from "./archive";
import { CoreArtifactHashSchema, CoreIdSchema, CoreMigrationSchema, CorePackagePathSchema } from "./manifest";
import { CorePhasedMigrationLockSchema, corePostCapabilityPrismaMigrationName } from "./deployment";
import { CoreCapabilityActivationLockSchema, CoreActivationMigrationReceiptSchema, coreActivationBasePlans } from "./capability-activation";
import { CoreRegisteredSummarySchema } from "./management-http";
import { CorePlatformDataCapabilityReleaseSchema } from "./data-capability";
import {
  CoreDataObservationSchema, CoreMigrationExecutionSchema, CorePackagePinSchema,
  CorePhysicalDataObservationSchema, CorePlatformReleaseSchema
} from "./update";

/** path 相对宿主的 /api 前缀；无查询/动作参数，沿 operator/SaaS/system:tenant:manage 只读。 */
export const PHASED_INSTALLATION_HTTP = Object.freeze({
  method: "GET", path: "platform/core-installation/status", format: "zelo-phased-installation-observation-1"
} as const);

export const CORE_PHASED_INSTALLATION_ISSUE_CODES = [
  "materials_unavailable", "runtime_identity_unverified", "deployment_changed",
  "ledger_unavailable", "ledger_incomplete", "ledger_mismatch", "physical_unavailable", "physical_mismatch",
  "initialization_unchecked", "initialization_required", "initialization_conflict", "observation_unavailable"
] as const;

export const CoreInstallationInitializationSchema = z.object({
  state: z.enum(["not_checked", "uninitialized", "initialized", "conflict"]),
  receipt: z.enum(["not_checked", "not_found", "recorded"]),
  mustChangePassword: z.boolean().optional()
}).strict();
export type CoreInstallationInitialization = z.infer<typeof CoreInstallationInitializationSchema>;

/** 未声明范围的旧观察沿用安装级语义。绑定级事实由当前成员 scope 读口核定，不能假报已初始化。 */
export const CoreInstallationCoreInitializationSchema = CoreInstallationInitializationSchema.extend({
  coreId: CoreIdSchema,
  scope: z.enum(["installation", "binding"]).optional()
}).refine(value => value.scope !== "binding" || value.state === "not_checked"
  && value.receipt === "not_checked" && value.mustChangePassword === undefined,
"绑定级初始化不能在安装观察中伪称已核验");

const issue = z.object({
  scope: z.enum(["materials", "database", "initialization"]),
  // 新原因可保持不可用；消费者只显示自身认识的代码，不显示异常原文或凭据。
  code: z.string().min(1).max(64).regex(/^[a-z][a-z0-9_]*$/u)
}).strict();
const header = {
  format: z.literal(PHASED_INSTALLATION_HTTP.format),
  observedAt: CorePhysicalDataObservationSchema.shape.observedAt
};
const postCapability = z.object({
  coreId: CoreIdSchema,
  migrationId: CoreMigrationSchema.shape.id,
  appliedMigration: CoreMigrationSchema.pick({ id: true, sha256: true }).nullable(),
  execution: CoreMigrationExecutionSchema.nullable(),
  physical: CorePhysicalDataObservationSchema.nullable()
}).strict();

/** 只读消费者保留完整锁；不能将 v3.base 伪装成新装或普通升级输入。 */
export const CoreInstallationLockSchema = z.union([CorePhasedMigrationLockSchema, CoreCapabilityActivationLockSchema]);
export type CoreInstallationLock = z.infer<typeof CoreInstallationLockSchema>;

const preparedFile = z.object({ path: CorePackagePathSchema,
  bytes: z.number().int().min(1).max(CORE_ARCHIVE_LIMITS.fileBytes), sha256: CoreArtifactHashSchema }).strict();

/** 实际候选文件的通用清单；prepared 只表示材料完整，不是运行、迁移或批准收据。 */
export const CoreInstallationPreparationSchema = z.object({
  format: z.literal("zelo-core-installation-preparation-1"),
  state: z.literal("prepared"), deployment: z.literal("pending"),
  installation: z.enum(["fresh-ai", "activate-capability"]),
  lock: preparedFile, schema: preparedFile, migrationLock: preparedFile,
  data: z.object({ platform: CorePlatformReleaseSchema, cores: CorePackagePinSchema.array().max(100),
    capabilities: CorePlatformDataCapabilityReleaseSchema.array().max(100) }).strict(),
  postCapability: CorePhasedMigrationLockSchema.shape.postCapability.element.array().max(100),
  files: preparedFile.array().min(3).max(CORE_ARCHIVE_LIMITS.files)
}).strict();
export type CoreInstallationPreparation = z.infer<typeof CoreInstallationPreparationSchema>;

/** 供各宿主的正式准备器使用。只接受完整 v2/v3 和原组合器输出，逐项核 SQL、原账身份与完整文件集合。
 * 不读磁盘、不造 context/build provenance；schema 的同源组合和实际 Client 仍由宿主原权威核定。 */
export function createCoreInstallationPreparation(input: {
  lock: CoreInstallationLock; files: ReadonlyMap<string, Uint8Array>;
}): CoreInstallationPreparation {
  const lock = CoreInstallationLockSchema.parse(input.lock);
  const migrations = new Map<string, string>();
  const addMigration = (name: string, sha256: string) => {
    const file = `migrations/${name}/migration.sql`;
    CorePackagePathSchema.parse(file);
    if (name.includes("/") || migrations.has(file)) throw new Error("安装材料含重复迁移或非标准目录名");
    migrations.set(file, sha256);
  };
  for (const plan of coreActivationBasePlans(lock.base))
    plan.names.forEach((name, index) => addMigration(name, plan.data.migrations[index].sha256));
  for (const post of lock.postCapability)
    addMigration(corePostCapabilityPrismaMigrationName(post.coreId, post.migration.id), post.migration.sha256);
  const required = ["core.deployment.lock.json", "schema.prisma", "migrations/migration_lock.toml", ...migrations.keys()];
  const expected = new Set(required);
  if (input.files.size !== expected.size || input.files.size > CORE_ARCHIVE_LIMITS.files
    || [...input.files.keys()].some(file => !expected.has(file))) throw new Error("安装材料文件集合与完整锁不一致");
  const bytes = new Map<string, Buffer>(), metadata = new Map<string, z.infer<typeof preparedFile>>();
  let total = 0;
  for (const file of required) {
    const source = input.files.get(file);
    if (!(source instanceof Uint8Array) || !source.byteLength || source.byteLength > CORE_ARCHIVE_LIMITS.fileBytes
      || (total += source.byteLength) > CORE_ARCHIVE_LIMITS.totalBytes) throw new Error("安装材料缺失或超过读取限制");
    const content = Buffer.from(source), sha256 = createHash("sha256").update(content).digest("hex");
    if (migrations.has(file) && migrations.get(file) !== sha256) throw new Error("安装迁移原文与锁内摘要不一致");
    // SQL 摘要核过后只留描述，不再持有整套材料的第二份正文。
    if (file === "core.deployment.lock.json" || file === "migrations/migration_lock.toml") bytes.set(file, content);
    metadata.set(file, { path: file, bytes: content.byteLength, sha256 });
  }
  if (!isDeepStrictEqual(CoreInstallationLockSchema.parse(JSON.parse(bytes.get("core.deployment.lock.json")!.toString("utf8"))), lock)
    || bytes.get("migrations/migration_lock.toml")!.toString("utf8") !== 'provider = "postgresql"\n')
    throw new Error("安装材料的完整锁或迁移执行器与正式准备结果不同");
  if (lock.lockVersion === 3 && lock.originalMigrations.some(receipt =>
    metadata.get(`migrations/${receipt.migrationName}/migration.sql`)?.sha256 !== receipt.checksum))
    throw new Error("安装材料改变了原迁移身份或SQL摘要");
  return CoreInstallationPreparationSchema.parse({ format: "zelo-core-installation-preparation-1",
    state: "prepared", deployment: "pending", installation: lock.lockVersion === 3 ? "activate-capability" : "fresh-ai",
    lock: metadata.get("core.deployment.lock.json"), schema: metadata.get("schema.prisma"),
    migrationLock: metadata.get("migrations/migration_lock.toml"),
    data: { platform: lock.base.platform, cores: lock.base.cores, capabilities: lock.base.dataCapabilities ?? [] },
    postCapability: lock.postCapability, files: [...metadata.values()].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0) });
}

/** installed/registered/Client 须来自实际运行包核验；database 须来自同次原账和物理读取。 */
export const CorePhasedInstallationObservationSchema = z.discriminatedUnion("status", [
  z.object({ ...header, status: z.literal("unavailable"), issues: issue.array().min(1).max(100) }).strict(),
  z.object({
    ...header, status: z.literal("observed"), lock: CoreInstallationLockSchema,
    preparation: z.object({ status: z.literal("prepared"), deployment: z.literal("pending") }).strict().nullable(),
    installed: z.object({
      platform: CorePlatformReleaseSchema.nullable(), cores: CorePackagePinSchema.array().max(100),
      dataCapabilities: CorePlatformDataCapabilityReleaseSchema.array().max(100),
      postCapability: CorePhasedMigrationLockSchema.shape.postCapability.element.array().max(100)
    }).strict().nullable(),
    registered: CoreRegisteredSummarySchema.array().max(100),
    runtimeClient: z.object({ schemaSha256: CoreArtifactHashSchema }).strict().nullable(),
    database: z.object({ base: CoreDataObservationSchema.nullable(), postCapability: postCapability.array().max(100),
      // v3 须给出同次真实读取的原账身份；旧 v2 消费者没有该字段仍保持原语义。
      originalMigrations: CoreActivationMigrationReceiptSchema.array().min(1).max(10000).nullable().optional()
    }).strict(),
    initialization: z.object({ platform: CoreInstallationInitializationSchema,
      cores: CoreInstallationCoreInitializationSchema.array().max(100) }).strict(),
    issues: issue.array().max(100)
  }).strict()
]);
export type CorePhasedInstallationObservation = z.infer<typeof CorePhasedInstallationObservationSchema>;
