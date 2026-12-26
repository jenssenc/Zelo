import { withMultimodalPlatformFacts } from "./platform-facts";
/** 只选择多式联运Core的薄装配；标准包/固定锁、原公共数据观察与业务使用同一数据库事务。 */
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Logger } from "@nestjs/common";
import { CoreDeploymentLockSchema, coreDeploymentHostVersions, type CoreDeploymentLock, type CoreHttpRoute } from "@rental-os/core-contracts";
import { requireCorePackagePin } from "@rental-os/core-contracts/install";
import { corePrismaMigrationName } from "@rental-os/core-contracts/deployment";
import { createCoreDeployedCatalogueFactory, createCoreTransactionCatalogues } from "@rental-os/core-host";
import { createPostgresCoreDeploymentObservation, type CorePostgresDataPlan } from "@rental-os/core-host/postgres-deployment";
import { composePlatformCoreApplication } from "@rental-os/platform-core-host";
import { composePlatformClientCoreHttpAccess } from "@rental-os/platform-core-host/client-access";
import { createPublicCoreDependencies } from "@rental-os/platform-api/core-dependencies";
import { createPublicPlatformDataPlan } from "@rental-os/platform-api/data-plan";
import type { PlatformDatabaseClient, PublicDatabaseTransaction } from "@rental-os/platform-api/database";
import { createMultimodalHttpContribution } from "@rental-os/multimodal-core";
import { PlatformOperationLogService } from "@rental-os/platform-server";
import { composeMultimodalPlatformHost, createEnterpriseAccountHost, createMultimodalFileHost, type MultimodalServiceIdentityHost } from "@rental-os/multimodal-core/platform-host";
import type { TenantIntegrationReadPort } from "@rental-os/platform-server/integration-store";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import { TenantAppearanceProfileService } from "@rental-os/platform-server/tenant-appearance";
import { readMultimodalPhysicalData } from "@rental-os/multimodal-core/data";
import { createPlatformAutomation, type PlatformAutomationRuntime } from "@rental-os/platform-server/automation";
import type { WebhookHttpRuntime } from "@rental-os/platform-server/external-webhooks";

/** 只由选装宿主从已核归档构造；普通入口不加载公共 AI SDK。 */
export interface MultimodalClientAiData extends CorePostgresDataPlan {
  readonly capabilityId: "ai-native";
  readonly packageSha256: string;
  assertSelectedClient(database: object): void;
}

type AccountSources = Parameters<typeof createEnterpriseAccountHost<PublicDatabaseTransaction>>[0];
/** 分库宿主可注入独立的平台来源；缺省沿本地同一事务。 */
export interface MultimodalHostPlatformPorts {
  websiteAppearanceIn?: (tx: PublicDatabaseTransaction, tenantId: string) => Promise<Awaited<ReturnType<TenantAppearanceProfileService["getBranding"]>>>;
  files?: ReturnType<typeof createMultimodalFileHost>;
  accounts?: ReturnType<typeof createEnterpriseAccountHost>;
  personnel?: AccountSources["personnel"];
  invitations?: AccountSources["invitations"];
  roleId?: AccountSources["roleId"];
  integrationReader?: TenantIntegrationReadPort<PublicDatabaseTransaction>;
}

export function composeMultimodalApplication(database: PlatformDatabaseClient, input: CoreDeploymentLock,
  serviceIdentityHttp?: () => MultimodalServiceIdentityHost<PublicDatabaseTransaction>,
  integrations?: () => TenantIntegrationService,
  webhooks?: () => WebhookHttpRuntime<PublicDatabaseTransaction>,
  clientAi?: MultimodalClientAiData, clientTaskRoutes: readonly CoreHttpRoute[] = [],
  platformPorts?: MultimodalHostPlatformPorts, automationWorkerEnabled = false) {
  const originalDatabase = database;
  const lock = CoreDeploymentLockSchema.parse(input), pin = lock.cores[0], selected = lock.dataCapabilities?.[0];
  if (lock.cores.length !== 1 || pin.manifest.id !== "multimodal" || !clientAi && clientTaskRoutes.length
    || (lock.dataCapabilities?.length ?? 0) !== (clientAi ? 1 : 0)
    || (clientAi && (selected?.id !== clientAi.capabilityId || selected.sha256 !== clientAi.packageSha256
      || !isDeepStrictEqual(selected.data, clientAi.data))))
    throw new Error("本宿主须使用同一多式联运标准包与显式选择的公共 AI 数据包");
  clientAi?.assertSelectedClient(database);
  database = withMultimodalPlatformFacts(database);
  const root = resolve(dirname(require.resolve("@rental-os/multimodal-core")), "..");
  const { manifest } = requireCorePackagePin(root, pin, coreDeploymentHostVersions(lock));
  const dependencies = createPublicCoreDependencies<PublicDatabaseTransaction>(database), platform = createPublicPlatformDataPlan();
  if (!isDeepStrictEqual(platform.data, lock.platform.data)) throw new Error("固定锁与公共数据基线不符");
  const http = createMultimodalHttpContribution();
  http.routes.push(...clientTaskRoutes);
  const cores = [{ coreId: manifest.id, data: manifest.data, migrationNames: manifest.data.migrations.map(m => corePrismaMigrationName(manifest.id, m.id)),
    readPhysical: readMultimodalPhysicalData }];
  const observe = (source: Pick<PublicDatabaseTransaction, "$queryRaw">) => {
    const ordinary = createPostgresCoreDeploymentObservation({ database: source, platform, cores });
    if (!clientAi) return ordinary;
    const complete = createPostgresCoreDeploymentObservation({ database: source, platform, cores, dataCapabilities: [clientAi] });
    // 普通业务没有声明 AI 数据依赖时，物理观察只读它实际需要的原表。
    return { read: (coreId?: string) => coreId === undefined ? complete.read() : ordinary.read(coreId) };
  };
  let bindCatalogue: ReturnType<typeof createCoreDeployedCatalogueFactory>;
  let catalogue: ReturnType<typeof bindCatalogue>;
  const catalogueForTransaction = createCoreTransactionCatalogues((tx: PublicDatabaseTransaction) => bindCatalogue({ observations: observe(tx) }));
  const deploymentForTransaction = (tx: PublicDatabaseTransaction) => catalogueForTransaction(tx).availability;
  let automation: PlatformAutomationRuntime<PublicDatabaseTransaction> | undefined;
  // 管理权与 Core 使用权由同一宿主核定。Core 不接收公共表委托，也不按岗位名称猜测角色。
  const accounts = platformPorts?.accounts ?? createEnterpriseAccountHost<PublicDatabaseTransaction>({
    users: dependencies.users, audit: dependencies.audit, transaction: native => native as PublicDatabaseTransaction,
    personnel: platformPorts?.personnel ?? (() => { throw new Error("未装配人员目录"); }),
    invitations: platformPorts?.invitations ?? (() => { throw new Error("未装配人员邀请"); }),
    roleId: (tenantId, role) => platformPorts?.roleId?.(tenantId, role),
    management: () => application.management.management.service,
    memberAssignment: query => application.management.reads.memberAssignment(query),
    auditSiteIn: (tx, { tenantId, applicationNo, ...metadata }) => new PlatformOperationLogService(tx).record({
      tenantId, action: "core.multimodal.changed", operator: "官网申请人", targetType: "portal_application",
      targetId: applicationNo, metadata, requireSuccess: true })
  });
  const multimodal = composeMultimodalPlatformHost<PublicDatabaseTransaction>({ ...dependencies, accounts, deploymentForTransaction, serviceIdentityHttp,
    websiteAppearanceIn: platformPorts?.websiteAppearanceIn ?? ((tx, tenantId) => new TenantAppearanceProfileService(tx).getBranding(tenantId)),
    ...(integrations ? {
      integrations: {
        service: { assertEnabledInTransaction: (...args) => integrations().assertEnabledInTransaction(...args) },
        transaction: (tx: PublicDatabaseTransaction) => tx,
        ...(platformPorts?.integrationReader ? { reader: platformPorts.integrationReader } : {})
      },
      files: platformPorts?.files ?? createMultimodalFileHost<PublicDatabaseTransaction>(database, integrations)
    } : {}),
    communications: { manifest, handoff: () => { if (!automation) throw new Error("原事件交接尚未装配"); return automation.handoff; } }, deployment: {
    requireRegistered: coreId => catalogue.availability.requireRegistered(coreId),
    requireAvailable: (coreId, tenantId) => catalogue.availability.requireAvailable(coreId, tenantId)
  } });
  bindCatalogue = createCoreDeployedCatalogueFactory({ lock, registrations: [{ manifest, server: multimodal.server }], http: [http] });
  catalogue = bindCatalogue({ observations: observe(database) });
  if (!multimodal.communications) throw new Error("客服与消息原事件参加者未装配");
  const automationLog = new Logger("MultimodalAutomationWorker");
  automation = createPlatformAutomation({ database, principals: multimodal.principals, identities: {
    findUserById: (id, tx) => dependencies.users.findUserById(id, tx), findUserByIdInPostgresTransaction: (id, tx) => dependencies.users.findUserById(id, tx)
  }, cores: multimodal.communications.cores, outbound: [multimodal.communications.outbound,
    ...webhooks ? [{ id: "external.webhook", append: (...args: Parameters<WebhookHttpRuntime<PublicDatabaseTransaction>["application"]["outbound"]["append"]>) => webhooks().application.outbound.append(...args) }] : []],
    eventRetention: [multimodal.communications.retention, multimodal.carrierResultRetention.event,
      ...webhooks ? [{ id: "external.webhook", retain: (...args: Parameters<WebhookHttpRuntime<PublicDatabaseTransaction>["application"]["retention"]["retain"]>) => webhooks().application.retention.retain(...args) }] : []],
    executionRetention: [multimodal.carrierResultRetention.execution],
    worker: { enabled: automationWorkerEnabled, intervalMs: 5000, onError: code => automationLog.warn(code) } });
  const clientAiData = clientAi && Object.freeze({ async assertAvailableIn(tx: Pick<PublicDatabaseTransaction, "$queryRaw">) {
    if (tx === database || tx === originalDatabase) throw new Error("货主任务的数据核验须在原业务事务内");
    // 单次观察同时含平台、Core 和能力；只在本次调用复用，不缓存就绪状态。
    const observed = await observe(tx).read();
    const current = bindCatalogue({ observations: { read: async () => observed } });
    await current.availability.requireAvailable(manifest.id, "");
    await current.requireDataCapabilityAvailable(clientAi.capabilityId);
  } });
  const application = composePlatformCoreApplication<PublicDatabaseTransaction>({ ...dependencies, catalogue, deploymentForTransaction });
  return { multimodal, automation, clientAiData,
    clientHttp: composePlatformClientCoreHttpAccess<PublicDatabaseTransaction>({ ...dependencies, catalogue, deploymentForTransaction }),
    application };
}
