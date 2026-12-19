/** 示例宿主只选择工单Core，公共实现通过正式出口复用；实际版本/来源由显式部署锁提供。 */
import { CoreDeploymentLockSchema, coreDeploymentHostVersions, type CoreDeploymentLock, type CoreHttpContribution } from "@rental-os/core-contracts";
import { createCoreDeployedCatalogue, createCoreTransactionCatalogues, type CoreDeploymentAvailability } from "@rental-os/core-host";
import { createPostgresCoreDeploymentObservation, type CorePostgresDataPlan } from "@rental-os/core-host/postgres-deployment";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import {
  composePlatformCoreApplication, composePlatformCorePackageAssembly, createPlatformCorePackageAudit
} from "@rental-os/platform-core-host";
import type { PlatformDatabaseClient, PublicDatabaseTransaction } from "@rental-os/platform-api/database";
import { createPublicCoreDependencies } from "@rental-os/platform-api/core-dependencies";
import { createPublicPlatformDataPlan } from "@rental-os/platform-api/data-plan";
import type { PlatformIdentityRepository } from "@rental-os/platform-server/identity";
import { createTicketsHttpContribution } from "@rental-os/example-tickets-core";
import { composeTicketsPlatformHost } from "@rental-os/example-tickets-core/platform-host";
import { readTicketsPhysicalData } from "@rental-os/example-tickets-core/postgres";
import { isDeepStrictEqual } from "node:util";
import { requireTicketsDeploymentPackage } from "./deployment-package";
import { createTicketsCorePackageSources } from "./core-package-sources";
import { corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { createTicketsPhysicalPlans } from "./physical-observation";

export type TicketsCorePackageOptions = Pick<
  Parameters<typeof composePlatformCorePackageAssembly<PublicDatabaseTransaction>>[0],
  "storageDirectory" | "localArtifacts" | "deployment" | "materials" | "fetcher" | "now"
> & { platformReference?: string };

/** 仅受控启动源码提供可选贡献；包或请求字段不能指定实现。 */
export interface TicketsOptionalCapabilities {
  http: CoreHttpContribution;
  data: readonly (CorePostgresDataPlan & { capabilityId: string })[];
  files: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
  composeRuntimeSchema?(platformSchema: string): string;
  /** 本Core选装数据的完整观察，不能替换清单或略过原迁移。 */
  coreData?: CorePostgresDataPlan;
}

export function composeTicketsApplication(database: PlatformDatabaseClient, input: CoreDeploymentLock,
  packageOptions: TicketsCorePackageOptions = {}, selected?: TicketsOptionalCapabilities) {
  const lock = CoreDeploymentLockSchema.parse(input);
  const pin = lock.cores.find(core => core.manifest.id === "example-tickets");
  if (!pin || lock.cores.length !== 1 || (lock.dataCapabilities?.length ?? 0) !== (selected?.data.length ?? 0)
    || (selected?.data ?? []).some(plan => !lock.dataCapabilities?.some(release => release.id === plan.capabilityId && isDeepStrictEqual(release.data, plan.data))))
    throw new Error("本示范宿主须选择同一工单包及显式装配的数据能力");
  const dependencies = createPublicCoreDependencies<PublicDatabaseTransaction>(database), platformPlan = createPublicPlatformDataPlan();
  if (!isDeepStrictEqual(lock.platform.data, platformPlan.data)) throw new Error("部署锁的公共数据基线与当前宿主不一致");
  const { manifest } = requireTicketsDeploymentPackage(pin, coreDeploymentHostVersions(lock));
  if (selected?.coreData && (!isDeepStrictEqual(selected.coreData.data, manifest.data)
    || !isDeepStrictEqual(selected.coreData.migrationNames, manifest.data.migrations.map(m => corePrismaMigrationName(manifest.id, m.id)))))
    throw new Error("工单选装数据观察须完整对应已核包中的原迁移链");
  let catalogue: ReturnType<typeof createCoreDeployedCatalogue>;
  const http = selected?.http ?? createTicketsHttpContribution();
  const corePlan = { coreId: manifest.id, ...(selected?.coreData ?? { data: manifest.data,
    migrationNames: manifest.data.migrations.map(migration => corePrismaMigrationName(manifest.id, migration.id)),
    readPhysical: readTicketsPhysicalData }) };
  const requiredData = selected?.data.filter(plan => manifest.requires.some(requirement => requirement.capability === plan.capabilityId));
  const physicalPlan = createTicketsPhysicalPlans(database);
  const observation = (source: Pick<CoreHostSqlTransaction, "$queryRaw">) => {
    const platform = physicalPlan(platformPlan, source), cores = [physicalPlan(corePlan, source)];
    const complete = createPostgresCoreDeploymentObservation({ database: source, platform,
      cores, ...(selected ? { dataCapabilities: selected.data.map(plan => physicalPlan(plan, source)) } : {}) });
    // 普通工单准入只观察其正式依赖；选装AI有自己的同事务完整准入。
    // 避免每次工单复权再扫描无依赖的AI物理表；每次读取仍重新查原账与所需结构，不缓存就绪。
    const business = selected && requiredData!.length !== selected.data.length
      ? createPostgresCoreDeploymentObservation({ database: source, platform, cores,
        dataCapabilities: requiredData!.map(plan => physicalPlan(plan, source)) }) : complete;
    return { read: (coreId?: string) => (coreId === undefined ? complete : business).read(coreId) };
  };
  const catalogueForTransaction = createCoreTransactionCatalogues((transaction: Pick<CoreHostSqlTransaction, "$queryRaw">) =>
    createCoreDeployedCatalogue({ lock, registrations: [...catalogue.registrations.values()],
      http: [http], observations: observation(transaction) }));
  // 能力独立准入只需要平台、所选能力及其声明的Core数据前置。
  // 工单业务仍在自己的原事务参加者核完整工单数据，不在每次AI数据复核中重复扫描无依赖工单表。
  const capabilityCores = lock.dataCapabilities?.some(release => release.prerequisites.cores.some(core => core.coreId === manifest.id))
    ? [corePlan] : [];
  const capabilityCatalogueForTransaction = createCoreTransactionCatalogues((transaction: Pick<CoreHostSqlTransaction, "$queryRaw">) =>
    createCoreDeployedCatalogue({ lock, registrations: [...catalogue.registrations.values()], http: [http],
      observations: createPostgresCoreDeploymentObservation({ database: transaction, platform: physicalPlan(platformPlan, transaction),
        cores: capabilityCores.map(plan => physicalPlan(plan, transaction)),
        dataCapabilities: selected?.data.map(plan => physicalPlan(plan, transaction)) ?? [] }) }));
  const deploymentForTransaction = (transaction: PublicDatabaseTransaction): CoreDeploymentAvailability =>
    catalogueForTransaction(transaction).availability;
  // 选装AI/MCP的高频复权显式使用原仓储的PostgreSQL关系读口；每次仍重读完整当前身份。
  // 普通工单、公共管理及根Auth保持原ORM路径；进入Native后失败不能回退根读。
  const users = selected ? { findUserById: (id: string, transaction?: PublicDatabaseTransaction) => transaction
    ? dependencies.users.findUserByIdInPostgresTransaction(id, transaction) : dependencies.users.findUserById(id) } : dependencies.users;
  const tickets = composeTicketsPlatformHost<PublicDatabaseTransaction>({ ...dependencies, users, deploymentForTransaction,
    ...(selected ? { memberRead: "postgres_with_tenant_lock" as const, principalObservation: { read: (transaction: PublicDatabaseTransaction,
      request: Parameters<PlatformIdentityRepository["readCurrentIdentityInPostgresTransaction"]>[1]) =>
      dependencies.users.readCurrentIdentityInPostgresTransaction(transaction, request) } } : {}), deployment: {
    requireRegistered: coreId => catalogue.availability.requireRegistered(coreId),
    requireAvailable: (coreId, tenantId) => catalogue.availability.requireAvailable(coreId, tenantId)
  } });
  const observations = observation(database);
  catalogue = createCoreDeployedCatalogue({ lock, registrations: [{ manifest, server: tickets.server }],
    http: [http], observations });
  const { platformReference, ...options } = packageOptions;
  const sources = createTicketsCorePackageSources({ lock, storageDirectory: options.storageDirectory,
    platformReference, dataCapabilities: selected?.files, composeRuntimeSchema: selected?.composeRuntimeSchema, observe: () => observations.read(),
    observeInTransaction: transaction => observation(transaction).read() });
  return {
    tickets,
    // 此处固定为createCoreDeployedCatalogue的数据库级观察，第二参数不参与它的数据检查；不构造业务主体。
    requireCoreDataAvailable: (transaction: Pick<CoreHostSqlTransaction, "$queryRaw">) =>
      catalogueForTransaction(transaction).availability.requireAvailable(manifest.id, ""),
    requireDataCapabilityAvailable: (capabilityId: string, transaction: Pick<CoreHostSqlTransaction, "$queryRaw">) =>
      capabilityCatalogueForTransaction(transaction).requireDataCapabilityAvailable(capabilityId),
    application: composePlatformCoreApplication<PublicDatabaseTransaction>({ ...dependencies, catalogue, deploymentForTransaction }),
    packages: composePlatformCorePackageAssembly<PublicDatabaseTransaction>({
      ...options, deployment: options.deployment ?? sources.deployment, materials: options.materials ?? sources.materials,
      database: dependencies.database, users: dependencies.users, catalogue,
      audit: createPlatformCorePackageAudit<PublicDatabaseTransaction>()
    })
  };
}
