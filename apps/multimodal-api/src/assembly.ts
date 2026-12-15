/** 只选择多式联运Core的薄装配；标准包/固定锁、原公共数据观察与业务使用同一数据库事务。 */
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CoreDeploymentLockSchema, coreDeploymentHostVersions, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { requireCorePackagePin } from "@rental-os/core-contracts/install";
import { corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { createCoreDeployedCatalogueFactory, createCoreTransactionCatalogues, type CoreDeploymentAvailability } from "@rental-os/core-host";
import { createMysqlCoreDeploymentObservationFactory } from "@rental-os/core-host/mysql-deployment";
import { composePlatformCoreApplication, createMysqlPhysicalBatch } from "@rental-os/platform-core-host";
import { composePlatformClientCoreHttpAccess } from "@rental-os/platform-core-host/client-access";
import { createPublicCoreDependencies } from "@rental-os/platform-api/core-dependencies";
import { createPublicPlatformDataPlan } from "@rental-os/platform-api/data-plan";
import type { PlatformDatabaseClient, PublicDatabaseTransaction } from "@rental-os/platform-api/database";
import { createMultimodalHttpContribution } from "@rental-os/multimodal-core";
import { composeMultimodalPlatformHost } from "@rental-os/multimodal-core/platform-host";
import { readMultimodalPhysicalData } from "@rental-os/multimodal-core/data";
import { createPlatformAutomation, type PlatformAutomationRuntime } from "@rental-os/platform-server/automation";

export function composeMultimodalApplication(database: PlatformDatabaseClient, input: CoreDeploymentLock) {
  const lock = CoreDeploymentLockSchema.parse(input), pin = lock.cores[0];
  if (lock.cores.length !== 1 || pin.manifest.id !== "multimodal" || lock.dataCapabilities?.length)
    throw new Error("本宿主只装配已核多式联运标准包，未选装AI能力");
  const root = resolve(dirname(require.resolve("@rental-os/multimodal-core")), "..");
  const { manifest } = requireCorePackagePin(root, pin, coreDeploymentHostVersions(lock));
  const dependencies = createPublicCoreDependencies<PublicDatabaseTransaction>(database), platform = createPublicPlatformDataPlan();
  if (!isDeepStrictEqual(platform.data, lock.platform.data)) throw new Error("固定锁与公共数据基线不符");
  const http = createMultimodalHttpContribution();
  const observe = createMysqlCoreDeploymentObservationFactory({ platform, createPhysicalBatch: createMysqlPhysicalBatch,
    cores: [{ coreId: manifest.id, data: manifest.data, migrationNames: manifest.data.migrations.map(m => corePrismaMigrationName(manifest.id, m.id)),
      readPhysical: readMultimodalPhysicalData }] });
  const catalogueForTransaction = createCoreTransactionCatalogues((tx: PublicDatabaseTransaction) => bindCatalogue({ observations: observe(tx) }));
  const deploymentForTransaction = (tx: PublicDatabaseTransaction): CoreDeploymentAvailability => catalogueForTransaction(tx).availability;
  let automation: PlatformAutomationRuntime<PublicDatabaseTransaction> | undefined;
  const multimodal = composeMultimodalPlatformHost<PublicDatabaseTransaction>({ ...dependencies, deploymentForTransaction,
    communications: { manifest, handoff: () => { if (!automation) throw new Error("原事件交接尚未装配"); return automation.handoff; } }, deployment: {
    requireRegistered: coreId => catalogue.availability.requireRegistered(coreId),
    requireAvailable: (coreId, tenantId) => catalogue.availability.requireAvailable(coreId, tenantId)
  } });
  const bindCatalogue = createCoreDeployedCatalogueFactory({ lock, registrations: [{ manifest, server: multimodal.server }], http: [http] });
  const catalogue = bindCatalogue({ observations: observe(database) });
  if (!multimodal.communications) throw new Error("客服与消息原事件参加者未装配");
  automation = createPlatformAutomation({ database, principals: multimodal.principals, identities: {
    findUserById: (id, tx) => dependencies.users.findUserById(id, tx), findUserByIdInMysqlTransaction: (id, tx) => dependencies.users.findUserById(id, tx)
  }, cores: multimodal.communications.cores, outbound: [multimodal.communications.outbound], eventRetention: [multimodal.communications.retention] });
  return { multimodal, automation,
    clientHttp: composePlatformClientCoreHttpAccess<PublicDatabaseTransaction>({ ...dependencies, catalogue, deploymentForTransaction }),
    application: composePlatformCoreApplication<PublicDatabaseTransaction>({ ...dependencies, catalogue, deploymentForTransaction,
      principalObservation: { read: (tx, request) => dependencies.users.readCurrentIdentityInMysqlTransaction(tx, request) } }) };
}
