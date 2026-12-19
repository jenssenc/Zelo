import { createCrmPlatformData } from "./crm-platform-data";
import { bindCrmPlatformDataClient } from "@rental-os/crm-core/platform-host";
/** 只在组合层选择 CRM；公共平台保持零行业依赖。
 * 绑定 HTTP 与初始化解析器使用同一运行时，构造完成前不处理请求或查询数据库。 */
import { CoreDeploymentLockSchema, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { createCoreDeployedCatalogue, createCoreTransactionCatalogues, type CoreDeploymentAvailability } from "@rental-os/core-host";
import { createPostgresCoreDeploymentObservation } from "@rental-os/core-host/postgres-deployment";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import {
  composePlatformCoreAdmission, composePlatformCoreBindings, composePlatformCoreManagement,
  composePlatformCoreManagementReads, createPlatformCoreCatalogueReader, composePlatformCoreSessionReader,
  composePlatformCoreScopeReader, composePlatformCoreHttpAccess, composePlatformCorePackageAssembly, composePlatformCoreAiConfiguration,
  createPlatformCorePackageAudit, type CoreHostHttpApplication
} from "@rental-os/platform-core-host";
import type { PlatformDatabaseClient, PublicDatabaseTransaction } from "@rental-os/platform-api/database";
import { createPublicCoreDependencies } from "@rental-os/platform-api/core-dependencies";
import { createPublicPlatformDataPlan } from "@rental-os/platform-api/data-plan";
import { createCrmHttpContribution } from "@rental-os/crm-core";
import { composeCrmPlatformHost, createCrmAttachmentRuntime, createCrmImportRuntime, createCrmExportRuntime, createCrmSmtpOutreachChannel, type CrmFileAssetVerificationPort, type CrmImportFiles } from "@rental-os/crm-core/platform-host";
import { hasPendingFileUploads, listPendingFileUploadTargets, readStoredFileAsset, type PendingFileUploadReadPort } from "@rental-os/platform-server/files";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import { createPlatformAutomation } from "@rental-os/platform-server/automation";
import { readCrmPhysicalData } from "@rental-os/crm-core/postgres";
import { isDeepStrictEqual } from "node:util";
import { Logger } from "@nestjs/common";
import { CrmOutreachWorker } from "./outreach-worker";
import { CrmAcquisitionDiscoveryWorker } from "./acquisition-discovery-worker";
import type { CrmAcquisitionDiscoverySource } from "@rental-os/crm-core/platform-host";
import { requireCrmDeploymentPackage } from "./deployment-package";
import { selectCrmDeployment } from "./configuration";
import { composeSelectedAutomationParticipants } from "./automation-participants";

export type CrmCorePackageOptions = Pick<
  Parameters<typeof composePlatformCorePackageAssembly<PublicDatabaseTransaction>>[0],
  "storageDirectory" | "localArtifacts" | "deployment" | "materials" | "fetcher" | "now"
>;

export type CrmHostFileAssetPort = CrmFileAssetVerificationPort<PublicDatabaseTransaction> & PendingFileUploadReadPort<PublicDatabaseTransaction>;

export function composeCrmApplication(database: PlatformDatabaseClient, input: CoreDeploymentLock,
  packageOptions: CrmCorePackageOptions = {}, integrations?: () => TenantIntegrationService, reminderWorkerConfigured = false,
  importWorkerConfigured = false, automationWorkerConfigured = false, outreachSmtpConfigured = false, outreachWorkerConfigured = false, outreachFeedbackConfigured = false, acquisitionIngressConfigured = false,
  discovery: { sources?: readonly CrmAcquisitionDiscoverySource<PublicDatabaseTransaction>[]; workerEnabled?: boolean } = {},
  fileAssets?: CrmHostFileAssetPort) {
  const platformData = createCrmPlatformData<PublicDatabaseTransaction>();
  database = bindCrmPlatformDataClient(database, platformData);
  const lock = CoreDeploymentLockSchema.parse(input), pin = selectCrmDeployment(lock);
  const dependencies = createPublicCoreDependencies<PublicDatabaseTransaction>(database);
  const platformPlan = createPublicPlatformDataPlan();
  if (!isDeepStrictEqual(lock.platform.data, platformPlan.data))
    throw new Error("CRM 部署锁的公共数据基线与当前宿主不一致");
  const { manifest } = requireCrmDeploymentPackage(pin, lock.platform.versions);
  const http = createCrmHttpContribution();
  let catalogue: ReturnType<typeof createCoreDeployedCatalogue>;
  let bindings: ReturnType<typeof composePlatformCoreBindings<PublicDatabaseTransaction>>;
  let automation: ReturnType<typeof createPlatformAutomation<PublicDatabaseTransaction>>;
  let outreachWorker: CrmOutreachWorker | undefined;
  let acquisitionDiscoveryWorker: CrmAcquisitionDiscoveryWorker | undefined;
  const observation = (source: Pick<CoreHostSqlTransaction, "$queryRaw">) =>
    createPostgresCoreDeploymentObservation({ database: source, platform: platformPlan,
      cores: [{ coreId: manifest.id, data: manifest.data,
        migrationNames: manifest.data.migrations.map(migration => corePrismaMigrationName(manifest.id, migration.id)),
        readPhysical: readCrmPhysicalData }] });
  const transactionCatalogues = createCoreTransactionCatalogues((transaction: PublicDatabaseTransaction) =>
    createCoreDeployedCatalogue({ lock, registrations: [...catalogue.registrations.values()],
      http: [http], observations: observation(transaction) }));
  const deploymentForTransaction = (transaction: PublicDatabaseTransaction): CoreDeploymentAvailability =>
    transactionCatalogues(transaction).availability;
  const crm = composeCrmPlatformHost<PublicDatabaseTransaction>({ ...dependencies, platformData, deploymentForTransaction,
    outreachChannel: integrations && outreachSmtpConfigured ? createCrmSmtpOutreachChannel<PublicDatabaseTransaction>({ integrations }) : undefined,
    outreachFeedbackConfigured, acquisitionIngressConfigured,
    acquisitionDiscoverySources: discovery.sources,
    acquisitionDiscoveryWorkerState: () => acquisitionDiscoveryWorker?.state ?? "disabled",
    automationManifest: manifest,
    automationHandoff: () => {
      if (!automation) throw new Error("CRM公共自动化装配尚未完成"); return automation.handoff;
    },
    automationWorkerState: () => automation?.worker.state ?? "disabled",
    outreachWorkerState: () => outreachWorker?.state ?? "disabled",
    reminderWorkerConfigured,
    attachmentAssets: tx => ({
      findFirst: query => {
        const parsed = { tenantId: query.where.tenantId, id: query.where.id,
          ...("status" in query.where && query.where.status === "active" ? { status: "active" as const } : {}) };
        return fileAssets ? fileAssets.findAsset(tx, parsed) : readStoredFileAsset(tx, parsed);
      }
    }),
    pendingCustomerUploads: (tx, tenantId, customerIds) => fileAssets
      ? fileAssets.hasPendingUploads(tx, { tenantId, businessModule: "crm", businessType: "customer", businessIds: customerIds })
      : hasPendingFileUploads(tx, { tenantId, businessModule: "crm", businessType: "customer", businessIds: customerIds }),
    pendingRecordUploads: (tx, tenantId) => fileAssets
      ? fileAssets.listPendingUploadTargets(tx, { tenantId, businessModule: "crm", take: 501 })
      : listPendingFileUploadTargets(tx, { tenantId, businessModule: "crm", take: 501 }),
    deployment: {
      requireRegistered: coreId => catalogue.availability.requireRegistered(coreId),
      requireAvailable: (coreId, tenantId) => catalogue.availability.requireAvailable(coreId, tenantId)
    },
    resolveTransaction: (handle, scope) => {
      if (!bindings) throw new Error("CRM 绑定运行时尚未完成装配");
      return bindings.resolveTransaction(handle, scope);
    }
  });
  catalogue = createCoreDeployedCatalogue({ lock, registrations: [{ manifest, server: crm.server }],
    http: [http], observations: observation(database) });
  const shared = { ...dependencies, deployment: catalogue.availability, deploymentForTransaction };
  const selected = { ...dependencies, catalogue, deploymentForTransaction };
  bindings = composePlatformCoreBindings({ ...shared, registrations: catalogue.registrations });
  if (!crm.automation || !crm.outreachAutomation || !crm.segmentAutomation) throw new Error("CRM自动化参加者尚未完成装配");
  // 同一部署锁的全部参加者只登记一次；Worker由宿主生命周期显式选装，不提供全租户HTTP推进入口。
  const automationLog = new Logger("CrmAutomationWorker");
  automation = createPlatformAutomation({ database, identities: dependencies.users, principals: crm.principals,
    cores: composeSelectedAutomationParticipants([manifest], [crm.automation.cores, crm.outreachAutomation.cores, crm.segmentAutomation.cores]),
    eventRetention: [crm.automation.eventRetention], executionRetention: [crm.automation.executionRetention, crm.outreachAutomation.executionRetention, crm.segmentAutomation.executionRetention],
    worker: { enabled: automationWorkerConfigured, intervalMs: 5000, onError: code => automationLog.warn(code) } });
  outreachWorker = new CrmOutreachWorker(crm.outreachRuns, outreachWorkerConfigured);
  acquisitionDiscoveryWorker = new CrmAcquisitionDiscoveryWorker(crm.acquisitionDiscovery, discovery.workerEnabled === true);

  const aiConfiguration = composePlatformCoreAiConfiguration(selected);
  // 细粒度正式工厂避免再构造第二个绑定运行时；其句柄不能跨实例解析。
  const application: CoreHostHttpApplication = {
    aiConfiguration, aiCapabilities: aiConfiguration.members,
    management: {
      admission: composePlatformCoreAdmission(shared), management: composePlatformCoreManagement(shared),
      bindings, registered: createPlatformCoreCatalogueReader(selected), reads: composePlatformCoreManagementReads(shared)
    },
    session: composePlatformCoreSessionReader(selected),
    scope: composePlatformCoreScopeReader({ ...shared, catalogue }), http: catalogue.http,
    authorizeHttp: composePlatformCoreHttpAccess(selected)
  };
  const files: CrmImportFiles<PublicDatabaseTransaction> | undefined = integrations ? {
      store: database,
      transaction: work => database.$transaction(work, { isolationLevel: "ReadCommitted" }),
      runtimeConfig: (tenantId, provider, options) => {
        if (provider !== undefined && provider !== "s3_compatible" && provider !== "aliyun_oss" && provider !== "tencent_cos")
          return Promise.resolve(undefined);
        return integrations().runtimeConfig("file", tenantId, provider, options);
      },
      assertEnabled: (tx, tenantId, config) => integrations().assertEnabledInTransaction(tx, tenantId, "file", config.provider,
        { requireLiveTest: false, configRevision: config.revision }),
      isUniqueConflict: error => typeof error === "object" && error !== null && "code" in error && error.code === "P2002"
    } : undefined;
  const attachments = files && createCrmAttachmentRuntime<PublicDatabaseTransaction>({ authorize: crm.authorizeAttachment, audit: dependencies.audit, files, ...(fileAssets ? { fileAssets } : {}) });
  const imports = createCrmImportRuntime<PublicDatabaseTransaction>({ batches: crm.importBatches, files, ...(fileAssets ? { fileAssets } : {}),
    execution: crm.importExecution, workerConfigured: importWorkerConfigured });
  const exports = createCrmExportRuntime<PublicDatabaseTransaction>({ jobs: crm.exportJobs, files, ...(fileAssets ? { fileAssets } : {}) });
  return { crm: { ...crm, attachments, imports, exports }, automation, outreachWorker, acquisitionDiscoveryWorker, application, packages: composePlatformCorePackageAssembly<PublicDatabaseTransaction>({
    ...packageOptions, database: dependencies.database, users: dependencies.users, catalogue,
    audit: createPlatformCorePackageAudit<PublicDatabaseTransaction>()
  }) };
}
