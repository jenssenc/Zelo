/** 复用公共Auth/Guard/管理和Core授权入口；本应用只选择Core贡献与单一生命周期。 */
import { Module, type DynamicModule, type ExecutionContext, type ModuleMetadata } from "@nestjs/common";
import { APP_INTERCEPTOR, ModuleRef } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { PlatformManagementService } from "@rental-os/platform-server/management";
import { TENANT_OPERATOR_INVITATIONS_HTTP_APPLICATION, type PlatformTenantOperatorInvitationsService } from "@rental-os/platform-server/messaging";
import { CoreDeploymentLockSchema, type CoreDeploymentLock, type CoreHttpRoute, type CoreOpenApiContribution, type PlatformOpenApiDocument } from "@rental-os/core-contracts";
import { PlatformAuthGuard, PlatformAuthenticationRepository, PlatformServerModule, SecretBox, createPlatformOpenApi, type RegisteredCoreHttpAccess } from "@rental-os/platform-server";
import { createPlatformWebhooks, createWebhooksOpenApi, PlatformWebhooksModule, PLATFORM_WEBHOOKS, withWebhookGuard,
  withWebhookHttpAccess, type WebhookHttpRuntime } from "@rental-os/platform-server/external-webhooks";
import { PlatformClientAuthModule, PlatformClientAuthService, createPlatformClientAuthOpenApi, withPlatformClientGuard } from "@rental-os/platform-server/client-auth";
import { PLATFORM_COMMERCE, type PlatformCommerceRuntime } from "@rental-os/platform-server/commerce";
import { createPlatformServiceIdentities, createServiceIdentitiesOpenApi, serviceIdentityCommerceAuthority,
  PlatformServiceIdentitiesModule, PLATFORM_SERVICE_IDENTITIES, withServiceIdentityGuard, withServiceIdentityHttpAccess,
  type ServiceIdentityHttpApplication } from "@rental-os/platform-server/service-identities";
import { CORE_HOST_APPLICATION, CoreHostModule, CoreHostPermissionStartup, createPlatformCoreHttpAccess,
  createPlatformCoreOpenApi, type CoreHostHttpApplication } from "@rental-os/platform-core-host";
import { PlatformDatabaseClient, PlatformDatabaseModule, type PublicDatabaseTransaction } from "@rental-os/platform-api/database";
import { MultimodalHttpModule, isWebsiteChannelRead } from "@rental-os/multimodal-core/nest";
import { createMultimodalOpenApi, createMultimodalServiceOpenApi } from "@rental-os/multimodal-core";
import { composeMultimodalApplication, type MultimodalClientAiData } from "./assembly";
import { MultimodalApplicationLifecycle } from "./lifecycle";
import { addWebsiteContentOpenApi, isWebsiteContentRead, WEBSITE_CONTENT, WebsiteContentController } from "./website-content";
import { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
export interface MultimodalClientTaskExtension {
  readonly routes: readonly CoreHttpRoute[];
  readonly openApi: CoreOpenApiContribution;
  operatorHttp?(original: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess;
  operatorOpenApi?(original: PlatformOpenApiDocument): PlatformOpenApiDocument;
  register(options: { imports: NonNullable<ModuleMetadata["imports"]>; assembly: symbol }): DynamicModule;
}
export function multimodalApplicationModule(input: CoreDeploymentLock, clientAi?: MultimodalClientAiData, clientTasks?: MultimodalClientTaskExtension) {
  if (clientTasks && !clientAi) throw new Error("货主任务须通过已核的选装数据入口登记");
  const lock = CoreDeploymentLockSchema.parse(input), token = Symbol("multimodal.host");
  type Assembly = ReturnType<typeof composeMultimodalApplication>;
  const automationWorkerEnabled = process.env.MULTIMODAL_AUTOMATION_WORKER_ENABLED === "true";
  // 现行底座公共受众合同落地前，单站适配仅用于开发联调和独占库验证。
  const site = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test"
    ? process.env.MULTIMODAL_WEB_TENANT_CODE?.trim() : undefined;
  @Module({ imports: [PlatformDatabaseModule], providers: [{ provide: token, inject: [PlatformDatabaseClient, ModuleRef],
    useFactory: (database: PlatformDatabaseClient, modules: ModuleRef) => composeMultimodalApplication(database, lock,
      () => modules.get<ServiceIdentityHttpApplication<PublicDatabaseTransaction>>(PLATFORM_SERVICE_IDENTITIES, { strict: false }),
      () => modules.get(TenantIntegrationService, { strict: false }),
      () => modules.get<WebhookHttpRuntime<PublicDatabaseTransaction>>(PLATFORM_WEBHOOKS, { strict: false }), clientAi, clientTasks?.routes, {
        personnel: () => modules.get(PlatformManagementService, { strict: false }),
        invitations: () => modules.get<PlatformTenantOperatorInvitationsService>(TENANT_OPERATOR_INVITATIONS_HTTP_APPLICATION, { strict: false }),
        roleId: (tenantId, role) => {
          const configured = modules.get(ConfigService, { strict: false }).get<string>("MULTIMODAL_STAFF_ROLE_IDS");
          if (!configured) return;
          const mapping = JSON.parse(configured);
          if (!mapping || !Object.hasOwn(mapping, tenantId)) return;
          const roles = mapping[tenantId];
          if (roles && Object.hasOwn(roles, role) && typeof roles[role] === "string") return roles[role].trim() || undefined;
        }
      }, automationWorkerEnabled) }], exports: [token] })
  class Dependencies {}
  const core = CoreHostModule.register({ imports: [Dependencies], inject: [token], useFactory: (value: Assembly) => value.application,
    permissions: { inject: [token, PlatformDatabaseClient], useFactory: (_value: Assembly, database: PlatformDatabaseClient) =>
      new CoreHostPermissionStartup({ database, manifests: lock.cores.map(pin => pin.manifest) }) } });
  @Module({ imports: [PlatformDatabaseModule, core, Dependencies], providers: [{ provide: MultimodalApplicationLifecycle,
    inject: [PlatformDatabaseClient, CoreHostPermissionStartup, token],
    useFactory: (database: PlatformDatabaseClient, permissions: CoreHostPermissionStartup, assembly: Assembly) =>
      new MultimodalApplicationLifecycle(database, permissions, assembly.automation.worker) }], exports: [MultimodalApplicationLifecycle] })
  class Lifecycle {}
  const openApi = createMultimodalOpenApi();
  if (clientTasks) {
    if (Object.keys(clientTasks.openApi.paths).some(path => Object.hasOwn(openApi.paths, path))
      || Object.keys(clientTasks.openApi.schemas).some(name => Object.hasOwn(openApi.schemas, name))) throw new Error("货主任务 OpenAPI 与普通入口重叠");
    Object.assign(openApi.paths, clientTasks.openApi.paths); Object.assign(openApi.schemas, clientTasks.openApi.schemas);
  }
  const publicDocument = createPlatformCoreOpenApi(createPlatformOpenApi(), [{ manifest: lock.cores[0].manifest, contribution: openApi }]);
  const operatorDocument = clientTasks?.operatorOpenApi?.(publicDocument) ?? publicDocument;
  if (site) addWebsiteContentOpenApi(operatorDocument);
  const platform = PlatformServerModule.register({ imports: [PlatformDatabaseModule, core, Lifecycle, Dependencies], inject: [PlatformDatabaseClient],
    useFactory: (database: PlatformDatabaseClient) => database,
    commerce: { allowSelfService: false, allowLocalHttp: false, serviceIdentityAuthorities: [serviceIdentityCommerceAuthority()] },
    guardProvider: { provide: "multimodal.guard", inject: [PlatformAuthGuard, MultimodalApplicationLifecycle, ModuleRef, token],
      useFactory: (guard: PlatformAuthGuard, lifecycle: MultimodalApplicationLifecycle, modules: ModuleRef, value: Assembly) => ({
        canActivate: (context: ExecutionContext) => lifecycle.runRequest(async () => {
          if (isWebsiteChannelRead(context) || site && isWebsiteContentRead(context)) return true;
          const ordinary = withPlatformClientGuard(guard, modules.get(PlatformClientAuthService, { strict: false }), value.clientHttp);
          return withWebhookGuard(withServiceIdentityGuard(ordinary,
            modules.get<ServiceIdentityHttpApplication<PublicDatabaseTransaction>>(PLATFORM_SERVICE_IDENTITIES, { strict: false }))).canActivate(context);
        }) }) },
    coreHttpProvider: { provide: "multimodal.http", inject: [CORE_HOST_APPLICATION], useFactory: (application: CoreHostHttpApplication) => {
      const original = withWebhookHttpAccess(withServiceIdentityHttpAccess(createPlatformCoreHttpAccess(application)));
      return clientTasks?.operatorHttp?.(original) ?? original;
    } },
    openApiDocument: createWebhooksOpenApi(createMultimodalServiceOpenApi(createServiceIdentitiesOpenApi(createPlatformClientAuthOpenApi(operatorDocument)))) });
  const clientIdentity = PlatformClientAuthModule.register({ imports: [platform, PlatformDatabaseModule],
    provider: { inject: [PlatformAuthenticationRepository, ConfigService, PlatformDatabaseClient],
      useFactory: (authentication: PlatformAuthenticationRepository, config: ConfigService, database: PlatformDatabaseClient) =>
        new PlatformClientAuthService(authentication, config, undefined, undefined, database) } });
  const business = MultimodalHttpModule.registerFactory({ imports: [Dependencies], inject: [token], useFactory: (value: Assembly) => value.multimodal });
  const serviceIdentity = PlatformServiceIdentitiesModule.register({ imports: [platform, PlatformDatabaseModule, Dependencies],
    provider: { provide: "multimodal.service-identities", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, PLATFORM_COMMERCE, token],
      useFactory: (database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository, commerce: PlatformCommerceRuntime, value: Assembly) =>
        createPlatformServiceIdentities({ database, authentication, commerce, participants: value.multimodal.carrierServiceIdentities }) } });
  const webhooks = PlatformWebhooksModule.register<PublicDatabaseTransaction>({ imports: [platform, PlatformDatabaseModule, Dependencies, serviceIdentity],
    provider: { provide: "multimodal.webhooks", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, PLATFORM_SERVICE_IDENTITIES, SecretBox, token],
      useFactory: (database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository,
        services: ServiceIdentityHttpApplication<PublicDatabaseTransaction>, secrets: SecretBox, value: Assembly) =>
        createPlatformWebhooks({ database, authentication, services: services.management, secrets,
          connectors: [value.multimodal.carrierWebhookConnector] }) } });
  const tasks = clientTasks ? [clientTasks.register({ imports: [PlatformDatabaseModule, platform, clientIdentity, Dependencies], assembly: token })] : [];
  @Module({ imports: [Lifecycle, platform, clientIdentity, serviceIdentity, webhooks, business, ...tasks, Dependencies],
    controllers: site ? [WebsiteContentController] : [],
    providers: [{ provide: APP_INTERCEPTOR, useExisting: MultimodalApplicationLifecycle },
      ...(site ? [{ provide: WEBSITE_CONTENT, inject: [token], useFactory: (value: Assembly) => ({
        code: site,
        read: value.multimodal.websiteContent,
        tracking: value.multimodal.websiteTracking,
        media: value.multimodal.websiteMedia
      }) }] : [])] })
  class MultimodalApplicationModule {}
  return MultimodalApplicationModule;
}
