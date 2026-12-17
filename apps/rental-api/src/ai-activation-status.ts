/** 存量多 Core 启用的宿主诊断适配；公共合同和原账读取仍在 core-contracts/core-host。
 * 复用 SaaS 同事务围栏，分别核包、Client、完整原账和初始化；不迁移、不重建准备收据。 */
import { isDeepStrictEqual } from "node:util";
import { coreRegisteredSummary, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { corePostCapabilityPrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { CorePhasedInstallationObservationSchema, CoreInstallationInitializationSchema, PHASED_INSTALLATION_HTTP,
  type CorePhasedInstallationObservation, type CoreInstallationInitialization } from "@rental-os/core-contracts/phased-installation";
import type { CoreDeployedCatalogue } from "@rental-os/core-host";
import type { RentalApplication } from "@rental-os/rental-core/application";
import type { RentalDatabaseClient, RentalDatabaseTransaction } from "./database";
import type { ActivatedRentalAiSelection } from "./ai-activation-selection";
import { createRentalInstallationStatus } from "./ai-installation-status";
import { readActivatedRentalPreparation, readActivatedRentalExtensionObservation,
  readFreshRentalClientObservation, readFreshRentalInitialization } from "./ai-installation-observation";

export type RentalActivationInitialization = {
  readonly coreId: string;
  readonly scope?: "installation";
  /** 由所属 Core 的原初始化权威只读供给；不能从锁或表存在推断已初始化。 */
  read(transaction: RentalDatabaseTransaction): Promise<CoreInstallationInitialization>;
} | { readonly coreId: string;
  /** 已核固定 Core 的初始化归原业务绑定；不提供全局 initialized 常量或代办业务绑定。 */
  readonly scope: "binding";
};
type Observed = Extract<CorePhasedInstallationObservation, { status: "observed" }>;
const unchecked = (): CoreInstallationInitialization => ({ state: "not_checked", receipt: "not_checked" });
const safe = async <T>(read: () => Promise<T> | T): Promise<T | null> => { try { return await read(); } catch { return null; } };

export function createActivatedRentalInstallationStatus(input: {
  database: RentalDatabaseClient;
  authentication: RentalApplication["authSource"];
  catalogue: CoreDeployedCatalogue;
  activated: ActivatedRentalAiSelection;
  readPlatform(): Promise<CoreDeploymentLock["platform"] | null>;
  initialization?: readonly RentalActivationInitialization[];
}) {
  const lock = input.activated.lock;
  const initializers = new Map<string, RentalActivationInitialization>();
  for (const source of input.initialization ?? []) {
    if (source.coreId === "rental" || !lock.base.cores.some(pin => pin.manifest.id === source.coreId)
      || initializers.has(source.coreId) || (source.scope === "binding" ? "read" in source
        : source.scope !== undefined && source.scope !== "installation" || typeof source.read !== "function"))
      throw new Error("初始化观察须来自已选择的额外 Core，不能重复或替换原 Rental 观察");
    initializers.set(source.coreId, source.scope === "binding" ? { coreId: source.coreId, scope: "binding" }
      : { coreId: source.coreId, scope: "installation", read: source.read.bind(source) });
  }
  const materials = async () => ({ installed: input.activated.readInstalled(),
    platform: await safe(input.readPlatform), preparation: await safe(() => readActivatedRentalPreparation(lock)),
    extension: await safe(() => readActivatedRentalExtensionObservation(lock)),
    client: await safe(() => readFreshRentalClientObservation(input.activated.schema)),
    runtime: await safe(() => input.activated.observeRuntime()) });
  const deploymentChanged = () => CorePhasedInstallationObservationSchema.parse({
    format: PHASED_INSTALLATION_HTTP.format, status: "unavailable", observedAt: new Date().toISOString(),
    issues: [{ scope: "materials", code: "deployment_changed" }]
  });

  return createRentalInstallationStatus({ ...input, observe: async transaction => {
    const before = await materials();
    if (before.runtime === "changed") return deploymentChanged();
    const result: Observed = { format: PHASED_INSTALLATION_HTTP.format, status: "observed", observedAt: new Date().toISOString(), lock,
      preparation: before.preparation ? { status: "prepared", deployment: "pending" } : null,
      installed: before.installed.installed ? { platform: before.platform, ...before.installed.installed,
        postCapability: before.extension ? lock.postCapability : [] } : null,
      registered: [...input.catalogue.registrations.values()].map(item => coreRegisteredSummary(item.manifest)),
      runtimeClient: before.client && before.runtime === "verified" ? { schemaSha256: before.client.schemaSha256 } : null,
      database: { base: null, postCapability: [], originalMigrations: null },
      initialization: { platform: unchecked(), cores: lock.base.cores.map(pin => ({ coreId: pin.manifest.id, ...unchecked(),
        ...(initializers.get(pin.manifest.id)?.scope === "binding" ? { scope: "binding" as const } : {}) })) }, issues: [] };
    const add = (scope: Observed["issues"][number]["scope"], code: string) => {
      if (!result.issues.some(item => item.scope === scope && item.code === code)) result.issues.push({ scope, code });
    };
    const finish = async () => {
      const after = await materials();
      return after.runtime === "changed" || !isDeepStrictEqual(before, after) ? deploymentChanged() : result;
    };
    if (!result.installed || !before.preparation || !before.extension) add("materials", "materials_unavailable");
    if (!before.platform || !result.runtimeClient) add("materials", "runtime_identity_unverified");
    // 运行 Client 无法复核时仍可独立读原账；用于构造物理计划的原包或扩展缺失时，
    // 不能拿进程启动时的计划替当前选择出具数据库就绪结论。
    if (!before.installed.installed || !before.extension) {
      add("initialization", "initialization_unchecked");
      return finish();
    }
    const inspected = await safe(() => input.activated.inspect(transaction));
    // 原选择器拒绝读取期间失效的完整包/计划。只保留未核结果，
    // finish 继续核材料变化，外层原事务的 SaaS 复权仍必须成功。
    if (!inspected) {
      add("database", "observation_unavailable");
      add("initialization", "initialization_unchecked");
      return finish();
    }
    const data = inspected.observation;
    if (inspected.packageReason !== "verified" || !isDeepStrictEqual(inspected.installed, before.installed.installed))
      return deploymentChanged();
    result.database.base = data.data;
    result.database.originalMigrations = data.originalMigrations;
    // 只有完整新增原账和物理观察均已通过才投影 ready；缺失不能用锁里的 SQL 摘要补结果。
    result.database.postCapability = lock.postCapability.map(post => {
      const physical = data.physical.find(item => item.owner === corePostCapabilityPrismaMigrationName(post.coreId, post.migration.id))?.observation ?? null;
      return { coreId: post.coreId, migrationId: post.migration.id, physical,
        appliedMigration: data.data ? { id: post.migration.id, sha256: post.migration.sha256 } : null,
        execution: data.data ? { state: "ready" as const } : null };
    });
    if (!data.data) add("database", data.reason === "ledger_conflict" ? "ledger_mismatch"
      : data.reason === "migration_incomplete" ? "ledger_incomplete"
      : data.reason === "verified" ? "observation_unavailable" : data.reason);
    if (data.data) {
      const original = await safe(() => readFreshRentalInitialization(input.database, transaction));
      if (original) {
        result.initialization.platform = { ...original.platform, receipt: original.platform.receipt ?? "not_found" };
        result.initialization.cores = result.initialization.cores.map(core => core.coreId === "rental"
          ? original.cores[0] : core);
      }
      for (const core of result.initialization.cores) {
        const source = initializers.get(core.coreId);
        if (source && source.scope !== "binding") Object.assign(core,
          await safe(async () => CoreInstallationInitializationSchema.parse(await source.read(transaction))) ?? unchecked());
      }
    }
    const states = [result.initialization.platform, ...result.initialization.cores.filter(core => core.scope !== "binding")];
    if (states.some(item => item.state === "conflict")) add("initialization", "initialization_conflict");
    if (states.some(item => item.state === "uninitialized")) add("initialization", "initialization_required");
    if (states.some(item => item.state === "not_checked")) add("initialization", "initialization_unchecked");
    return finish();
  } });
}
