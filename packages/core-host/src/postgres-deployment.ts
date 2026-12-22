/** 读取原 Prisma 收据与模块真实物理观察；L1 保留单源，显式目标按各自来源核原账。
 * 无新迁移账、DDL、Client 生成或缺数据成功回退，不证明业务 Core 已完成分库就绪验收。 */
import { sqltag as sql } from "@prisma/client/runtime/library";
import { CoreDataContractSchema, CoreDataObservationSchema, CoreIdSchema, CorePhysicalDataObservationSchema,
  CoreDeploymentLockSchema, type CoreDeploymentLock, type CoreDataContract, type CoreDataObservation,
  type CorePhysicalDataObservation, type CoreMigrationExecution } from "@rental-os/core-contracts";
import { corePrismaMigrationName, platformCapabilityPrismaMigrationName, resolveCoreDataTargets,
  type CoreDataTarget } from "@rental-os/core-contracts/deployment";
import { CoreAccessError } from "./access";
import type { CoreHostSqlTransaction } from "./postgres";
import type { CoreDeploymentObservationSource } from "./deployment";

type Reader = Pick<CoreHostSqlTransaction, "$queryRaw">;
export interface CorePostgresDataPlan {
  data: CoreDataContract;
  /** 原部署所登记的Prisma migration_name，与模块不可变迁移ID对应，顺序与data.migrations相同。 */
  migrationNames: readonly string[];
  /** 各数据所有者的实际表/列/约束检查；缺失/未知返回undefined，不照抄data.version。 */
  readPhysical(database: Reader): Promise<CorePhysicalDataObservation | undefined>;
}
type Receipt = { migrationName: string; checksum: string; finishedAt: Date | null; rolledBackAt: Date | null; hasFailure: number | bigint | boolean };
type ObservationPlans = {
  platform: CorePostgresDataPlan;
  cores: readonly (CorePostgresDataPlan & { coreId: string })[];
  dataCapabilities?: readonly (CorePostgresDataPlan & { capabilityId: string })[];
};

/** 每次读取当前原账，按模块隔离缺失观察；平台缺物理证据拒绝全部新准入。 */
export function createPostgresCoreDeploymentObservation(input: {
  database: Reader;
  platform: CorePostgresDataPlan;
  cores: readonly (CorePostgresDataPlan & { coreId: string })[];
  dataCapabilities?: readonly (CorePostgresDataPlan & { capabilityId: string })[];
}): CoreDeploymentObservationSource {
  return createObservationBySources({ ...input, databases: new Map([["platform", input.database]]),
    coreTargets: new Map(input.cores.map(core => [core.coreId, "platform" as const])), strictTargets: false });
}

/** 显式目标的原账观察。只接受原 v1 锁；目标来自宿主配置，不从 URL 或查询结果推断。
 * 平台缺源拒绝，独立 Core 缺源仅缺该 Core；公共能力只使用平台读取器。 */
export function createPostgresCoreDeploymentObservationByTarget(input: ObservationPlans & {
  lock: CoreDeploymentLock;
  coreTargets: ReadonlyMap<string, CoreDataTarget>;
  databases: ReadonlyMap<CoreDataTarget, Reader>;
}): CoreDeploymentObservationSource {
  const selected = CoreDeploymentLockSchema.safeParse(input.lock);
  if (!selected.success) throw new CoreAccessError("core_unavailable", "分目标观察缺少完整原部署锁");
  const lock = selected.data;
  let targets: ReadonlyMap<string, CoreDataTarget>;
  try { targets = resolveCoreDataTargets(lock, input.coreTargets); }
  catch { throw new CoreAccessError("core_unavailable", "观察数据目标与原部署锁不一致"); }
  const matches = (value: CorePostgresDataPlan, data: CoreDataContract) => {
    const parsed = CoreDataContractSchema.safeParse(value.data);
    return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(data);
  };
  if (!matches(input.platform, lock.platform.data) || input.cores.length !== lock.cores.length
    || new Set(input.cores.map(core => core.coreId)).size !== lock.cores.length)
    throw new CoreAccessError("core_unavailable", "数据观察须完整对应锁定的平台与 Core");
  for (const core of input.cores) {
    const pin = lock.cores.find(pin => pin.manifest.id === core.coreId);
    if (!pin || !matches(core, pin.manifest.data) || !Array.isArray(core.migrationNames)
      || core.migrationNames.length !== pin.manifest.data.migrations.length
      || core.migrationNames.some((name, index) => name !== corePrismaMigrationName(core.coreId, pin.manifest.data.migrations[index].id)))
      throw new CoreAccessError("core_unavailable", "Core 观察与锁定原链或原迁移名不一致");
  }
  const capabilities = input.dataCapabilities ?? [];
  if (capabilities.length !== (lock.dataCapabilities?.length ?? 0)
    || new Set(capabilities.map(capability => capability.capabilityId)).size !== capabilities.length)
    throw new CoreAccessError("core_unavailable", "能力观察须完整对应锁定能力集合");
  for (const capability of capabilities) {
    const release = lock.dataCapabilities?.find(release => release.id === capability.capabilityId);
    if (!release || !matches(capability, release.data) || !Array.isArray(capability.migrationNames)
      || capability.migrationNames.length !== release.data.migrations.length
      || capability.migrationNames.some((name, index) => name !== platformCapabilityPrismaMigrationName(release.id, release.data.migrations[index].id)))
      throw new CoreAccessError("core_unavailable", "平台能力观察与锁定原链或原迁移名不一致");
    if (release.prerequisites.cores.some(core => targets.get(core.coreId) !== "platform"))
      throw new CoreAccessError("core_unavailable", "平台能力材料不能依赖独立 Core 数据目标");
  }
  return createObservationBySources({ ...input, coreTargets: targets, strictTargets: true });
}

/** 两个公开入口共用原收据解释；旧 L1 保留原语义，新入口另核每个目标的完整归属。 */
function createObservationBySources(input: ObservationPlans & {
  databases: ReadonlyMap<CoreDataTarget, Reader>;
  coreTargets: ReadonlyMap<string, CoreDataTarget>;
  strictTargets: boolean;
}): CoreDeploymentObservationSource {
  const plan = (value: CorePostgresDataPlan) => {
    const data = CoreDataContractSchema.parse(value.data), names = [...value.migrationNames];
    if (names.length !== data.migrations.length || new Set(names).size !== names.length
      || names.some(name => typeof name !== "string" || !name || name.length > 255 || /[\u0000-\u001f\u007f]/.test(name)))
      throw new CoreAccessError("core_unavailable", "模块迁移ID与原Prisma账名称未完整对应");
    return {
      data,
      names,
      ids: new Map(names.map((name, index) => [name, data.migrations[index].id])),
      checksums: new Map(data.migrations.map(migration => [migration.id, migration.sha256])),
      physical: value.readPhysical.bind(value),
    };
  };
  const platform = { ...plan(input.platform), owner: "platform", target: "platform" as const };
  const cores = input.cores.map(value => {
    const coreId = CoreIdSchema.parse(value.coreId);
    return { ...plan(value), coreId, owner: `core:${coreId}`, target: input.coreTargets.get(coreId)! };
  });
  const capabilities = (input.dataCapabilities ?? []).map(value => {
    const capabilityId = CoreIdSchema.parse(value.capabilityId);
    return { ...plan(value), capabilityId, owner: `platform-capability:${capabilityId}`, target: "platform" as const };
  });
  if (new Set(cores.map(core => core.coreId)).size !== cores.length)
    throw new CoreAccessError("core_unavailable", "实际数据观察不能重复登记Core");
  if (new Set(capabilities.map(capability => capability.capabilityId)).size !== capabilities.length)
    throw new CoreAccessError("core_unavailable", "实际数据观察不能重复登记能力");
  const namespaceOwner = (name: string): string | undefined => {
    const match = /^(core|platform-capability)\.([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.(.+)$/u.exec(name);
    return match && CoreIdSchema.safeParse(match[2]).success ? `${match[1]}:${match[2]}` : undefined;
  };
  const owners = new Map<string, string>();
  for (const module of [platform, ...cores, ...capabilities]) for (const name of module.names) {
    const namespace = namespaceOwner(name);
    if (owners.has(name) || namespace !== undefined && namespace !== module.owner)
      throw new CoreAccessError("core_unavailable", "原Prisma迁移名称跨模块冲突或违背正式命名空间归属");
    owners.set(name, module.owner);
  }
  // 旧名称保持显式映射；正式命名空间也能识别本版未声明的未来迁移。
  // 公共旧账没有统一前缀，剩余无法归属的记录不能当作无关账而略过。
  const receiptOwner = (name: string) => owners.get(name) ?? namespaceOwner(name) ?? "platform";
  const ownerTargets = new Map([platform, ...cores, ...capabilities].map(module => [module.owner, module.target]));
  const targets = new Set(ownerTargets.values()), databases = new Map<CoreDataTarget, Reader>();
  const seenReaders = new Set<Reader>();
  for (const [target, reader] of input.databases) {
    if (input.strictTargets && (!targets.has(target) || !reader || typeof reader.$queryRaw !== "function")) {
      if (target === "platform" || !targets.has(target)) throw new CoreAccessError("core_unavailable", "平台读取器或数据目标配置未核定");
      continue;
    }
    if (input.strictTargets && seenReaders.has(reader)) throw new CoreAccessError("core_unavailable", "独立数据目标不能复用同一读取器");
    seenReaders.add(reader);
    databases.set(target, { $queryRaw: reader.$queryRaw.bind(reader) });
  }
  if (!databases.has("platform")) throw new CoreAccessError("core_unavailable", "平台实际数据源尚未配置");
  const read = async (module: ReturnType<typeof plan> & { owner: string }, database: Reader,
    receipts: readonly Receipt[]): Promise<CoreDataObservation["platform"] | undefined> => {
    let observed: CorePhysicalDataObservation | undefined;
    try { observed = await module.physical(database); }
    catch {
      // 物理读取属于该模块：缺表/驱动失败与缺证据同样省略观察，不能牵连无依赖Core。
      // 平台缺观察仍由下方整体拒绝；所需能力和更新预检也各自拒绝缺失项，不补ready。
      return;
    }
    if (!observed) return;
    const parsed = CorePhysicalDataObservationSchema.safeParse(observed);
    if (!parsed.success) return;
    const physical = parsed.data;
    const appliedMigrations: CoreDataObservation["platform"]["appliedMigrations"] = [];
    const seen = new Set<string>();
    let execution: CoreMigrationExecution = { state: "ready" };
    for (const receipt of receipts) {
      if (receiptOwner(receipt.migrationName) !== module.owner) continue;
      const id = module.ids.get(receipt.migrationName);
      // 标记回退不等于撤销DDL/数据回填；旧实现仍须认识该所属迁移才能评估原链。
      if (!id) return;
      if (receipt.rolledBackAt !== null) {
        if (!(receipt.rolledBackAt instanceof Date) || !Number.isFinite(receipt.rolledBackAt.getTime())) return;
        continue; // 原回滚收据不计已应用，也不证明物理DDL已恢复。
      }
      // 损坏的是所属模块的迁移证据，不能据此关闭另一Core；省略后目标准入明确拒绝。
      if (seen.has(receipt.migrationName)) return;
      seen.add(receipt.migrationName);
      if (typeof receipt.checksum !== "string" || !/^[a-f0-9]{64}$/.test(receipt.checksum))
        return;
      if (input.strictTargets && receipt.checksum !== module.checksums.get(id)) return;
      if (receipt.finishedAt !== null) {
        if (!(receipt.finishedAt instanceof Date) || !Number.isFinite(receipt.finishedAt.getTime())) return;
        // 保留原账的执行顺序和摘要，不能按清单重排成看似匹配的已应用链。
        appliedMigrations.push({ id, sha256: receipt.checksum });
      }
      else if (execution.state === "ready") {
        // 未结束收据不能证明进程仍在运行，也不能把applied_steps_count当DDL已完成语句数。
        execution = { state: receipt.hasFailure === true || receipt.hasFailure === 1 || receipt.hasFailure === 1n ? "failed" : "unknown",
          migration: { id, sha256: receipt.checksum }, physicalState: { observedAt: physical.observedAt, sha256: physical.sha256 } };
      }
    }
    if (input.strictTargets && execution.state === "ready" && (physical.version !== module.data.version
      || appliedMigrations.length !== module.data.migrations.length
      || appliedMigrations.some((migration, index) => migration.id !== module.data.migrations[index].id
        || migration.sha256 !== module.data.migrations[index].sha256))) return;
    return { version: physical.version, appliedMigrations, execution };
  };
  return { async read(coreId) {
    const target = coreId === undefined ? undefined : CoreIdSchema.parse(coreId);
    const selected = target === undefined ? cores : cores.filter(core => core.coreId === target);
    if (coreId !== undefined && !selected.length) throw new CoreAccessError("core_unavailable", "目标Core没有登记实际数据观察");
    // 读取完整原账而不是只查本版清单。新增表/纯回填可能不改变旧表的物理摘要；
    // 完整所属链仍是拒绝旧实例的必要证据。查询失败和无法识别归属的坏行拒绝全部。
    const currentReceipts = new Map<CoreDataTarget, Promise<readonly Receipt[] | undefined>>();
    const receiptsFor = (target: CoreDataTarget) => {
      let pending = currentReceipts.get(target);
      if (!pending) {
        pending = (async () => {
          const database = databases.get(target);
          if (!database) return;
          try {
            const receipts = await database.$queryRaw<Receipt[]>(sql`
              SELECT migration_name AS "migrationName", checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt",
                (logs IS NOT NULL AND logs <> '') AS "hasFailure" FROM _prisma_migrations
              ORDER BY started_at, id`);
            if (!Array.isArray(receipts) || receipts.some(receipt => !receipt || typeof receipt.migrationName !== "string"
              || !receipt.migrationName || receipt.migrationName.length > 255 || /[\u0000-\u001f\u007f]/u.test(receipt.migrationName)))
              throw new CoreAccessError("core_unavailable", "原Prisma迁移账的模块归属不可核定");
            if (input.strictTargets && receipts.some(receipt => ownerTargets.get(receiptOwner(receipt.migrationName)) !== target))
              throw new CoreAccessError("core_unavailable", "原Prisma迁移账包含陌生或跨目标模块");
            return receipts;
          } catch (error) {
            if (input.strictTargets && target !== "platform") return;
            if (input.strictTargets) throw new CoreAccessError("core_unavailable", "平台原Prisma迁移账尚未核定");
            throw error;
          }
        })();
        currentReceipts.set(target, pending);
      }
      return pending;
    };
    const platformReceipts = (await receiptsFor("platform"))!, platformDatabase = databases.get("platform")!;
    const platformState = await read(platform, platformDatabase, platformReceipts);
    if (!platformState) throw new CoreAccessError("core_unavailable", "平台实际物理数据状态尚未核定");
    const coreStates = await Promise.all(selected.map(async core => {
      const receipts = await receiptsFor(core.target), database = databases.get(core.target);
      const state = receipts && database ? await read(core, database, receipts) : undefined;
      return state ? { ...state, coreId: core.coreId } : undefined;
    }));
    const capabilityStates = await Promise.all(capabilities.map(async capability => {
      const state = await read(capability, platformDatabase, platformReceipts);
      return state ? { ...state, capabilityId: capability.capabilityId } : undefined;
    }));
    return CoreDataObservationSchema.parse({ platform: platformState, cores: coreStates.filter(state => state !== undefined),
      ...(input.dataCapabilities ? { dataCapabilities: capabilityStates.filter(state => state !== undefined) } : {}) });
  } };
}
