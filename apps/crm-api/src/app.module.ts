import { composeCrmServiceAuthority } from "./service-participants";
/** 单 CRM Nest 装配：公共 Guard/ALS、数据库与权限目录复用原实例，CRM 提供业务入口。 */
import { Module, type ExecutionContext } from "@nestjs/common";
import { APP_INTERCEPTOR, ModuleRef } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { CoreDeploymentLockSchema, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { PlatformAuthGuard, PlatformServerModule, PlatformAuthenticationRepository, createPlatformOpenApi } from "@rental-os/platform-server";
import { PLATFORM_COMMERCE, type PlatformCommerceRuntime } from "@rental-os/platform-server/commerce";
import { PlatformServiceIdentitiesModule, createPlatformServiceIdentities, createServiceIdentitiesOpenApi,
  serviceIdentityCommerceAuthority, withServiceIdentityGuard, withServiceIdentityHttpAccess,
  type ServiceIdentityHttpApplication } from "@rental-os/platform-server/service-identities";
import { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import {
  CORE_HOST_APPLICATION, CORE_PACKAGE_ASSEMBLY, CoreHostModule, CorePackageAssemblyModule, CoreHostPermissionStartup,
  createPlatformCoreHttpAccess, createPlatformCoreOpenApi, createPlatformCorePackageAssemblyHttpAccess,
  createPlatformCorePackageOpenApi, type CoreHostHttpApplication, type CorePackageAssembly
} from "@rental-os/platform-core-host";
import { PlatformDatabaseClient, PlatformDatabaseModule, type PublicDatabaseTransaction } from "@rental-os/platform-api/database";
import { CrmHttpModule } from "@rental-os/crm-core/nest";
import { createCrmOpenApi } from "@rental-os/crm-core";
import { composeCrmApplication } from "./assembly";
import { selectCrmDeployment } from "./configuration";
import { CrmApplicationLifecycle } from "./lifecycle";
import { CrmTaskReminderWorker } from "./task-reminder-worker";
import { CrmImportWorker } from "./import-worker";
import { createCrmServiceFeedbackOpenApi } from "./service-feedback-openapi";
import type { CrmAcquisitionDiscoverySource } from "@rental-os/crm-core/platform-host";

export function crmApplicationModule(input: CoreDeploymentLock,
  discoverySourceFactory?: (identities: () => ServiceIdentityHttpApplication<PublicDatabaseTransaction>["management"]) => readonly CrmAcquisitionDiscoverySource<PublicDatabaseTransaction>[]) {
  const lock = CoreDeploymentLockSchema.parse(input), pin = selectCrmDeployment(lock);
  const reminderWorkerConfigured = process.env.CRM_TASK_REMINDERS_ENABLED === "true";
  const importWorkerConfigured = process.env.CRM_IMPORT_WORKER_ENABLED === "true";
  const automationWorkerConfigured = process.env.CRM_AUTOMATION_WORKER_ENABLED === "true";
  const outreachSmtpConfigured = process.env.CRM_OUTREACH_SMTP_ENABLED === "true";
  const outreachWorkerConfigured = process.env.CRM_OUTREACH_WORKER_ENABLED === "true";
  const outreachFeedbackConfigured = process.env.CRM_OUTREACH_FEEDBACK_ENABLED === "true";
  const acquisitionIngressConfigured = process.env.CRM_ACQUISITION_INGRESS_ENABLED === "true";
  const discoveryWorkerConfigured = process.env.CRM_ACQUISITION_DISCOVERY_WORKER_ENABLED === "true";
  let feedbackServices: ServiceIdentityHttpApplication<PublicDatabaseTransaction> | undefined;
  const requireFeedbackServices = () => {
    if (!feedbackServices) throw new Error("CRM反馈服务身份尚未完成装配"); return feedbackServices;
  };
  const discoverySources = discoverySourceFactory?.(() => requireFeedbackServices().management) ?? [];
  const serviceIdentityConfigured = outreachFeedbackConfigured || acquisitionIngressConfigured || discoverySources.length > 0;
  const assembledToken = Symbol("crm.host-assembly");
  type Assembly = ReturnType<typeof composeCrmApplication>;
  @Module({ imports: [PlatformDatabaseModule, ConfigModule], providers: [{
    provide: assembledToken, inject: [PlatformDatabaseClient, ConfigService, ModuleRef],
    useFactory: (database: PlatformDatabaseClient, config: ConfigService, modules: ModuleRef) => composeCrmApplication(database, lock, {
      storageDirectory: config.get<string>("CORE_PACKAGE_STORAGE_ROOT")
    }, () => modules.get(TenantIntegrationService, { strict: false }), reminderWorkerConfigured, importWorkerConfigured, automationWorkerConfigured, outreachSmtpConfigured, outreachWorkerConfigured, outreachFeedbackConfigured, acquisitionIngressConfigured,
      { sources: discoverySources, workerEnabled: discoveryWorkerConfigured })
  }], exports: [assembledToken] })
  class CrmDependenciesModule {}
  const coreModule = CoreHostModule.register({ imports: [CrmDependenciesModule], inject: [assembledToken],
    useFactory: (assembly: Assembly) => assembly.application,
    permissions: { inject: [assembledToken, PlatformDatabaseClient],
      useFactory: (_assembly: Assembly, database: PlatformDatabaseClient) => new CoreHostPermissionStartup({ database,
        manifests: [pin.manifest] }) } });
  @Module({ imports: [PlatformDatabaseModule, coreModule, CrmDependenciesModule], providers: [{
    provide: CrmApplicationLifecycle, inject: [PlatformDatabaseClient, CoreHostPermissionStartup, assembledToken],
    useFactory: (database: PlatformDatabaseClient, permissions: CoreHostPermissionStartup, assembly: Assembly) =>
      new CrmApplicationLifecycle(database, permissions, reminderWorkerConfigured
        ? new CrmTaskReminderWorker(assembly.crm.reminderGeneration) : undefined,
        importWorkerConfigured ? new CrmImportWorker(assembly.crm.imports) : undefined, assembly.automation.worker, assembly.outreachWorker, assembly.acquisitionDiscoveryWorker)
  }], exports: [CrmApplicationLifecycle] })
  class CrmLifecycleModule {}
  const businessModule = CrmHttpModule.registerFactory({ imports: [CrmDependenciesModule], inject: [assembledToken],
    useFactory: (assembly: Assembly) => assembly.crm });
  const packagesModule = CorePackageAssemblyModule.register({ imports: [CrmDependenciesModule], inject: [assembledToken],
    useFactory: (assembly: Assembly) => assembly.packages });
  const openApi = createPlatformCorePackageOpenApi(createPlatformCoreOpenApi(createPlatformOpenApi({ commerce: serviceIdentityConfigured }), [
    { manifest: pin.manifest, contribution: createCrmOpenApi() }
  ]));
  const platformModule = PlatformServerModule.register({
    imports: [PlatformDatabaseModule, coreModule, businessModule, packagesModule, CrmLifecycleModule],
    inject: [PlatformDatabaseClient], useFactory: (database: PlatformDatabaseClient) => database,
    guardProvider: { provide: "crm.request-guard", inject: [PlatformAuthGuard, CrmApplicationLifecycle],
      useFactory: (guard: PlatformAuthGuard, lifecycle: CrmApplicationLifecycle) => ({
        canActivate: (context: ExecutionContext) => lifecycle.runRequest(() => serviceIdentityConfigured
          ? withServiceIdentityGuard(guard, requireFeedbackServices()).canActivate(context) : guard.canActivate(context))
      }) },
    coreHttpProvider: { provide: "crm.core-http", inject: [CORE_HOST_APPLICATION, CORE_PACKAGE_ASSEMBLY],
      useFactory: (application: CoreHostHttpApplication, packages: CorePackageAssembly) => {
        const ordinary = createPlatformCorePackageAssemblyHttpAccess(packages, createPlatformCoreHttpAccess(application));
        return serviceIdentityConfigured ? withServiceIdentityHttpAccess(ordinary) : ordinary;
      } },
    ...(serviceIdentityConfigured ? { commerce: { allowSelfService: false, allowLocalHttp: false,
      serviceIdentityAuthorities: [serviceIdentityCommerceAuthority()] } } : {}),
    openApiDocument: serviceIdentityConfigured ? createCrmServiceFeedbackOpenApi(createServiceIdentitiesOpenApi(openApi), {
      outreachFeedback: outreachFeedbackConfigured, acquisition: acquisitionIngressConfigured
    }) : openApi
  });
  const feedbackModule = serviceIdentityConfigured ? PlatformServiceIdentitiesModule.register<PublicDatabaseTransaction>({
    imports: [CrmDependenciesModule, PlatformDatabaseModule, platformModule], provider: {
      provide: "crm.feedback-service-identities", inject: [assembledToken, PlatformDatabaseClient, PlatformAuthenticationRepository, PLATFORM_COMMERCE],
      useFactory: (assembly: Assembly, database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository, commerce: PlatformCommerceRuntime) => {
        if (feedbackServices) throw new Error("CRM反馈须使用唯一原服务身份运行时");
        const selected = [
          ...(outreachFeedbackConfigured ? [assembly.crm.outreachFeedback.services] : []),
          ...(acquisitionIngressConfigured || discoverySources.length > 0 ? [assembly.crm.acquisition.services] : [])
        ];
        return feedbackServices = createPlatformServiceIdentities({ database, authentication, commerce,
          participants: { cores: [composeCrmServiceAuthority(selected.map(source => source.authority))],
            operations: [...(outreachFeedbackConfigured ? assembly.crm.outreachFeedback.services.operations : []),
              ...(acquisitionIngressConfigured ? assembly.crm.acquisition.services.operations : [])] } });
      }
    }
  }) : undefined;
  @Module({ imports: [CrmLifecycleModule, platformModule, ...(feedbackModule ? [feedbackModule] : [])],
    providers: [{ provide: APP_INTERCEPTOR, useExisting: CrmApplicationLifecycle }] })
  class CrmApplicationModule {}
  return CrmApplicationModule;
}
