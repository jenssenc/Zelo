/** 默认无Core的受控宿主装配，仅包含公共源码、公共数据库与公开设置。 */
import { Module, type DynamicModule, type ExecutionContext } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_INTERCEPTOR, ModuleRef } from "@nestjs/core";
import { isObservable, lastValueFrom } from "rxjs";
import { PlatformAuthGuard, PlatformAuthService, PlatformAuthenticationRepository, SecretBox, TenantIntegrationService,
  PlatformServerModule, createPlatformOpenApi, type RegisteredCoreHttpAccess } from "@rental-os/platform-server";
import { createPlatformCoreHttpAccess, createPlatformCoreOpenApi, createPlatformCorePackageAssemblyHttpAccess,
  createPlatformCorePackageOpenApi, type CoreHostHttpApplication, type CorePackageAssembly } from "@rental-os/platform-core-host";
import { PlatformDatabaseClient, PlatformDatabaseModule } from "./database";
import { CORE_HOST_APPLICATION, CORE_PACKAGE_ASSEMBLY, publicCoreModule, publicCorePackagesModule, publicIntegrationBusiness } from "./core-assembly";
import { PlatformApplicationLifecycle } from "./lifecycle";
import { createPlatformDiagnosticsOpenApi, withPlatformDiagnosticsHttpAccess,
  type PlatformHostDiagnostics } from "@rental-os/platform-server/diagnostics";
import { publicDiagnostics } from "./diagnostics";
import { createPlatformAutomation, PlatformAutomationModule, createPlatformAutomationOpenApi, withPlatformAutomationHttpAccess,
  AUTOMATION_DIAGNOSTIC_OPERATIONS, PLATFORM_AUTOMATION, type PlatformHostAutomation, type AutomationCoreParticipants } from "@rental-os/platform-server/automation";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { PlatformDiagnosticRecorder } from "@rental-os/platform-server/diagnostics";
import type { PublicDatabaseTransaction } from "./database";
import { createFederationSessionBridge, createPlatformFederation, createPlatformFederationOpenApi,
  PlatformFederationModule, withFederationGuard, withFederationHttpAccess, type FederationSessionAuthority } from "@rental-os/platform-server/federation";
import type { StaticIntegrationNetworkPolicy } from "@rental-os/platform-server/integration-http-transport";
import { PLATFORM_COMMERCE, type PlatformCommerceRuntime } from "@rental-os/platform-server/commerce";
import { createPlatformServiceIdentities, createServiceIdentitiesOpenApi, serviceIdentityCommerceAuthority,
  PlatformServiceIdentitiesModule, PLATFORM_SERVICE_IDENTITIES, withServiceIdentityGuard, withServiceIdentityHttpAccess,
  type ServiceIdentityParticipants, type ServiceIdentityHttpApplication } from "@rental-os/platform-server/service-identities";
import { createPlatformWebhooks, createWebhooksOpenApi, PlatformWebhooksModule, PLATFORM_WEBHOOKS, WEBHOOK_DIAGNOSTIC_OPERATIONS,
  withWebhookGuard, withWebhookHttpAccess, type WebhookConnector, type WebhookHttpRuntime } from "@rental-os/platform-server/external-webhooks";
import { createPlatformConnectors, createConnectorsOpenApi, createSmtpNetworkPolicyModule, PlatformConnectorsModule,
  SMTP_CONNECTOR, withConnectorsHttpAccess, type StaticSmtpNetworkPolicy } from "@rental-os/platform-server/connectors";
import type { ConnectorDeclaration } from "@rental-os/core-contracts/connectors";
import { createPlatformCollaboration, createCollaborationRetention, PlatformCollaborationModule, createPlatformCollaborationOpenApi,
  withPlatformCollaborationHttpAccess, type CollaborationCoreParticipants } from "@rental-os/platform-server/collaboration";
import type { PlatformAutomationRuntime } from "@rental-os/platform-server/automation";
import { PlatformClientAuthModule, PlatformClientAuthService, createPlatformClientAuthOpenApi, withPlatformClientGuard,
  type RegisteredClientCoreHttpAccess } from "@rental-os/platform-server/client-auth";
import { ExternalClientsModule, createExternalClientRuntime, createExternalClientsOpenApi, withExternalClientGuard,
  withExternalClientManagementAccess, createPublicCoreOpenApi, publicCoreEntries, PLATFORM_EXTERNAL_CLIENTS, type ExternalClientRuntime,
  type ExternalClientParticipants, type TrustedPublicSite } from "@rental-os/platform-server/external-clients";
import type { CorePublicPortalContribution } from "@rental-os/core-contracts/public-portal";
import { TenantIntegrationRuntimeService } from "@rental-os/platform-server/integration-sms";
import { requireExternalClientData } from "./external-client-data";

@Module({ imports: [PlatformDatabaseModule], providers: [{
  provide: PlatformApplicationLifecycle, inject: [PlatformDatabaseClient],
  useFactory: (database: PlatformDatabaseClient) => new PlatformApplicationLifecycle(database)
}], exports: [PlatformApplicationLifecycle] })
class PlatformLifecycleModule {}

const createOpenApi = () => createPlatformCollaborationOpenApi(createPlatformAutomationOpenApi(createPlatformDiagnosticsOpenApi(createPlatformCorePackageOpenApi(createPlatformCoreOpenApi(createPlatformOpenApi({ commerce: true }))))));

/** Optional modules extend the same public service instance, Guard, lifecycle and database. */
export interface PlatformHostContribution {
  /** 显式选装公共账号的独立客户会话；Core客户关系与数据由静态业务参加者核定。 */
  clientIdentity?: { coreHttp?: RegisteredClientCoreHttpAccess };
  externalClients?: { sites: readonly TrustedPublicSite[]; imports?: DynamicModule["imports"];
    /** 同一静态贡献同时生成公开API和运行登记，不从请求或模型补处理器。 */
    cores?: readonly CorePublicPortalContribution<PublicDatabaseTransaction>[];
    inject?: import("@nestjs/common").FactoryProvider["inject"];
    useFactory?: (...dependencies: any[]) => Omit<ExternalClientParticipants<PublicDatabaseTransaction>, "cores">;
    /** Core组合提供同一实际公共结构/迁移观察；默认只用于零Core公共基线。 */
    requireData?: (database: PlatformDatabaseClient) => Promise<void> };
  /** 受控宿主静态贡献；不来自请求/模型，不在运行时注册或替换Recorder。 */
  diagnosticOperations?: readonly string[];
  /** 明确选装租户成员SSO；固定origin和网络策略由受信宿主代码持有，不取租户输入。 */
  federation?: { publicOrigin: string; network?: StaticIntegrationNetworkPolicy };
  serviceIdentities?: { imports?: DynamicModule["imports"]; inject?: import("@nestjs/common").FactoryProvider["inject"];
    useFactory: (...dependencies: any[]) => ServiceIdentityParticipants<PublicDatabaseTransaction> };
  /** 依赖同一个服务身份实例；仅登记固定连接器和网络政策，不默认启外发worker。 */
  webhooks?: { imports?: DynamicModule["imports"]; inject?: import("@nestjs/common").FactoryProvider["inject"];
    useFactory: (...dependencies: any[]) => readonly WebhookConnector<PublicDatabaseTransaction>[]; network?: StaticIntegrationNetworkPolicy };
  /** 原公共SMTP实例始终为首例；额外声明须由同一宿主先装配相应真实适配。 */
  connectors?: { declarations?: readonly ConnectorDeclaration[]; smtpNetwork?: StaticSmtpNetworkPolicy };
  /** 受信静态Core参加者；默认仅定时站内通知、worker关闭，不从HTTP或env登记执行代码。 */
  automation?: {
    imports?: DynamicModule["imports"];
    inject?: import("@nestjs/common").FactoryProvider["inject"];
    useFactory: (...dependencies: any[]) => AutomationCoreParticipants<PublicDatabaseTransaction>;
    worker?: { enabled: boolean; intervalMs: number; onError(code: "automation_worker_unavailable"): void };
  };
  collaboration?: {
    imports?: DynamicModule["imports"];
    inject?: import("@nestjs/common").FactoryProvider["inject"];
    useFactory: (...dependencies: any[]) => CollaborationCoreParticipants<PublicDatabaseTransaction>;
  };
  extendHttp(access: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess;
  extendOpenApi(document: ReturnType<typeof createOpenApi>): ReturnType<typeof createOpenApi>;
  modules(platform: DynamicModule, diagnostics: PlatformHostDiagnostics, automation: PlatformHostAutomation,
    clients: { readonly externalClients?: DynamicModule }): readonly DynamicModule[];
}

function platformServer(contribution?: PlatformHostContribution, federationSessions?: ReturnType<typeof createFederationSessionBridge>) {
  const baseDocument = contribution?.federation ? createPlatformFederationOpenApi(createOpenApi()) : createOpenApi();
  const serviceDocument = contribution?.serviceIdentities ? createServiceIdentitiesOpenApi(baseDocument) : baseDocument;
  const webhookDocument = contribution?.webhooks ? createWebhooksOpenApi(serviceDocument) : serviceDocument;
  const connectorDocument = contribution?.connectors ? createConnectorsOpenApi(webhookDocument) : webhookDocument;
  const clientDocument = contribution?.clientIdentity || contribution?.externalClients ? createPlatformClientAuthOpenApi(connectorDocument) : connectorDocument;
  const document = contribution?.externalClients ? createPublicCoreOpenApi(createExternalClientsOpenApi(clientDocument),
    publicCoreEntries(contribution.externalClients.cores ?? []).map(({ coreId, operation, handler }) => ({ coreId, operation, input: handler.input, output: handler.output }))) : clientDocument;
  return PlatformServerModule.register({ imports: [PlatformDatabaseModule, publicCoreModule, publicCorePackagesModule, PlatformLifecycleModule,
    ...(federationSessions ? [federationSessions.runtime] : []),
    ...(contribution?.connectors ? [createSmtpNetworkPolicyModule(contribution.connectors.smtpNetwork)] : [])],
    inject: [PlatformDatabaseClient], useFactory: (database: PlatformDatabaseClient) => database,
    commerce: { allowSelfService: process.env.PLATFORM_COMMERCE_SELF_SERVICE === "true", allowLocalHttp: process.env.NODE_ENV !== "production", events: true,
      ...(contribution?.serviceIdentities ? { serviceIdentityAuthorities: [serviceIdentityCommerceAuthority()] } : {}) },
    integrationBusiness: publicIntegrationBusiness,
    ...(federationSessions ? { authSessionExtension: { provide: federationSessions.token, inject: [federationSessions.token],
      useFactory: (sessions: FederationSessionAuthority) => sessions } } : {}),
    guardProvider: { provide: "public.request-guard", inject: [PlatformAuthGuard, PlatformApplicationLifecycle, ModuleRef],
      useFactory: (guard: PlatformAuthGuard, lifecycle: PlatformApplicationLifecycle, modules: ModuleRef) => {
        const federated = contribution?.federation ? withFederationGuard(guard) : guard;
        const access = contribution?.webhooks ? withWebhookGuard(federated) : federated;
        return { canActivate: (context: ExecutionContext) => lifecycle.runRequest(async () => {
          const customers = contribution?.externalClients ? modules.get<ExternalClientRuntime>(PLATFORM_EXTERNAL_CLIENTS, { strict: false }) : undefined;
          const client = contribution?.clientIdentity || customers ? withPlatformClientGuard(access,
            modules.get(PlatformClientAuthService, { strict: false }), customers?.clientCoreHttp ?? contribution?.clientIdentity?.coreHttp) : access;
          const selected = customers ? withExternalClientGuard(client, customers) : client;
          // 同一应用图中的唯一静态模块；只在请求阶段取实例，避免装配循环，不从请求注册运行代码。
          const guarded = contribution?.serviceIdentities ? withServiceIdentityGuard(selected,
            modules.get<ServiceIdentityHttpApplication<PublicDatabaseTransaction>>(PLATFORM_SERVICE_IDENTITIES, { strict: false })) : selected;
          const result = guarded.canActivate(context);
          return isObservable(result) ? lastValueFrom(result) : result;
        }) };
      } },
    coreHttpProvider: { provide: "public.core-http", inject: [CORE_HOST_APPLICATION, CORE_PACKAGE_ASSEMBLY],
      useFactory: (application: CoreHostHttpApplication, packages: CorePackageAssembly) => {
        const base = withPlatformCollaborationHttpAccess(withPlatformAutomationHttpAccess(withPlatformDiagnosticsHttpAccess(createPlatformCorePackageAssemblyHttpAccess(packages, createPlatformCoreHttpAccess(application)))));
        const federated = contribution?.federation ? withFederationHttpAccess(base) : base;
        const services = contribution?.serviceIdentities ? withServiceIdentityHttpAccess(federated) : federated;
        const webhook = contribution?.webhooks ? withWebhookHttpAccess(services) : services;
        const connectors = contribution?.connectors ? withConnectorsHttpAccess(webhook) : webhook;
        const access = contribution?.externalClients ? withExternalClientManagementAccess(connectors) : connectors;
        return contribution ? contribution.extendHttp(access) : access;
      } },
    openApiDocument: contribution ? contribution.extendOpenApi(document) : document });
}

const lifecycle = { provide: APP_INTERCEPTOR, useExisting: PlatformApplicationLifecycle };
const diagnostics = publicDiagnostics(PlatformLifecycleModule, false, AUTOMATION_DIAGNOSTIC_OPERATIONS);
function automation(diagnosticBridge: PlatformHostDiagnostics, platform: DynamicModule, contribution?: PlatformHostContribution["automation"], webhooks?: DynamicModule) {
  return PlatformAutomationModule.register({ imports: [platform, PlatformDatabaseModule, diagnosticBridge.runtime, ...(contribution?.imports ?? []), ...(webhooks ? [webhooks] : [])],
    provider: { provide: "public.automation", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, diagnosticBridge.recorderToken, PLATFORM_COMMERCE, ...(contribution?.inject ?? []), ...(webhooks ? [PLATFORM_WEBHOOKS] : [])],
      useFactory: (database: PlatformDatabaseClient, identities: PlatformAuthenticationRepository, recorder: PlatformDiagnosticRecorder,
        commerce: PlatformCommerceRuntime, ...dependencies: unknown[]) => {
        const webhook = webhooks ? dependencies.pop() as WebhookHttpRuntime<PublicDatabaseTransaction> : undefined;
        const principals = new PlatformPrincipalAuthority<PublicDatabaseTransaction>(identities, Date.now,
          { read: (transaction, input) => identities.readCurrentIdentityInMysqlTransaction(transaction, input) });
        const retention = createCollaborationRetention<PublicDatabaseTransaction>();
        const runtime = createPlatformAutomation({ database, identities, principals, diagnostics: recorder,
          cores: contribution?.useFactory(...dependencies), platform: commerce.events.participants(), worker: contribution?.worker,
          eventRetention: [retention.event, ...(webhook ? [webhook.application.retention] : [])], executionRetention: [retention.execution],
          ...(webhook ? { outbound: [webhook.application.outbound] } : {}) });
        commerce.events.attach(runtime.handoff);
        return runtime;
      } } });
}

function collaboration(platform: DynamicModule, selectedAutomation: DynamicModule, contribution?: PlatformHostContribution["collaboration"]) {
  return PlatformCollaborationModule.register({ imports: [platform, PlatformDatabaseModule, selectedAutomation, ...(contribution?.imports ?? [])],
    provider: { provide: "public.collaboration", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, PLATFORM_AUTOMATION, ...(contribution?.inject ?? [])],
      useFactory: (database: PlatformDatabaseClient, identities: PlatformAuthenticationRepository,
        runtime: PlatformAutomationRuntime<PublicDatabaseTransaction>, ...dependencies: unknown[]) => {
        const principals = new PlatformPrincipalAuthority<PublicDatabaseTransaction>(identities, Date.now,
          { read: (transaction, input) => identities.readCurrentIdentityInMysqlTransaction(transaction, input) });
        return createPlatformCollaboration({ database, principals, automation: runtime, cores: contribution?.useFactory(...dependencies) });
      } } });
}
const defaultPlatform = platformServer();
const defaultAutomation = automation(diagnostics.bridge, defaultPlatform);
@Module({ imports: [PlatformLifecycleModule, defaultPlatform, diagnostics.runtime, diagnostics.http, defaultAutomation,
  collaboration(defaultPlatform, defaultAutomation)], providers: [lifecycle] })
export class PlatformAppModule {}

@Module({})
class SelectedPlatformAppModule {}

export function createSelectedPlatformAppModule(contribution: PlatformHostContribution): DynamicModule {
  if (contribution.webhooks && !contribution.serviceIdentities) throw new Error("webhooks_require_service_identities");
  const federationSessions = contribution.federation ? createFederationSessionBridge() : undefined;
  const platform = platformServer(contribution, federationSessions);
  const clientIdentity = contribution.clientIdentity && !contribution.externalClients ? PlatformClientAuthModule.register({ imports: [platform, PlatformDatabaseModule],
    provider: { inject: [PlatformAuthenticationRepository, ConfigService, PlatformDatabaseClient],
      useFactory: (authentication: PlatformAuthenticationRepository, config: ConfigService, database: PlatformDatabaseClient) =>
        new PlatformClientAuthService(authentication, config, undefined, undefined, database) } }) : undefined;
  const externalClients = contribution.externalClients ? ExternalClientsModule.register({ imports: [platform, PlatformDatabaseModule, ...(contribution.externalClients.imports ?? [])],
    publicCoreMethods: [...new Set(publicCoreEntries(contribution.externalClients.cores ?? []).map(({ operation }) => operation.method))],
    provider: { inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, ConfigService, TenantIntegrationRuntimeService, TenantIntegrationService, ...(contribution.externalClients.inject ?? [])],
      useFactory: (database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository, config: ConfigService,
        sms: TenantIntegrationRuntimeService, integrations: TenantIntegrationService, ...dependencies: unknown[]) => {
          const selected = contribution.externalClients!, participants = selected.useFactory?.(...dependencies);
          if (participants && "cores" in participants) throw new Error("公开Core须在宿主静态cores登记并与OpenAPI共用");
          return createExternalClientRuntime({ database, authentication, config, sms,
          fileStorage: { runtimeConfig: (tenantId, provider) => integrations.runtimeConfig("file", tenantId, provider),
            assertEnabled: (tx, tenantId, original) => integrations.assertEnabledInTransaction(tx, tenantId, "file", original.provider, { configRevision: original.revision }) },
          sites: selected.sites, participants: { ...participants, cores: selected.cores ?? [] },
          requireData: () => selected.requireData ? selected.requireData(database) : requireExternalClientData(database) });
      } } }) : undefined;
  const selectedDiagnostics = publicDiagnostics(PlatformLifecycleModule, true, [...AUTOMATION_DIAGNOSTIC_OPERATIONS,
    ...(contribution.webhooks ? WEBHOOK_DIAGNOSTIC_OPERATIONS : []), ...(contribution.diagnosticOperations ?? [])], platform);
  const federation = contribution.federation && federationSessions ? PlatformFederationModule.register({
    imports: [platform, PlatformDatabaseModule, federationSessions.runtime],
    provider: { provide: "public.federation", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, PlatformAuthService, SecretBox, federationSessions.token],
      useFactory: (database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository, auth: PlatformAuthService,
        secrets: SecretBox, sessions: FederationSessionAuthority) => createPlatformFederation({ database, authentication, auth, secrets, sessions,
          publicOrigin: contribution.federation!.publicOrigin, network: contribution.federation!.network }) } }) : undefined;
  const services = contribution.serviceIdentities ? PlatformServiceIdentitiesModule.register({
    imports: [platform, PlatformDatabaseModule, ...(contribution.serviceIdentities.imports ?? [])],
    provider: { provide: "public.service-identities", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, PLATFORM_COMMERCE,
      ...(contribution.serviceIdentities.inject ?? [])],
      useFactory: (database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository, commerce: PlatformCommerceRuntime, ...dependencies: unknown[]) =>
        createPlatformServiceIdentities({ database, authentication, commerce, participants: contribution.serviceIdentities!.useFactory(...dependencies) }) }
  }) : undefined;
  const webhooks = contribution.webhooks && services ? PlatformWebhooksModule.register({
    imports: [platform, PlatformDatabaseModule, services, selectedDiagnostics.bridge.runtime, ...(contribution.webhooks.imports ?? [])],
    provider: { provide: "public.webhooks", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, PLATFORM_SERVICE_IDENTITIES,
      SecretBox, selectedDiagnostics.bridge.recorderToken, ...(contribution.webhooks.inject ?? [])],
      useFactory: (database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository,
        identities: ServiceIdentityHttpApplication<PublicDatabaseTransaction>, secrets: SecretBox, diagnostics: PlatformDiagnosticRecorder, ...dependencies: unknown[]) =>
        createPlatformWebhooks({ database, authentication, services: identities.management, secrets, diagnostics,
          connectors: contribution.webhooks!.useFactory(...dependencies), network: contribution.webhooks!.network }) }
  }) : undefined;
  const selectedAutomation = automation(selectedDiagnostics.bridge, platform, contribution.automation, webhooks);
  const connectors = contribution.connectors ? PlatformConnectorsModule.register({ imports: [platform, PlatformDatabaseModule],
    provider: { provide: "public.connectors", inject: [PlatformDatabaseClient, PlatformAuthenticationRepository, TenantIntegrationService],
      useFactory: (database: PlatformDatabaseClient, authentication: PlatformAuthenticationRepository, integrations: TenantIntegrationService) =>
        createPlatformConnectors({ database, authentication, integrations, declarations: contribution.connectors!.declarations ?? [SMTP_CONNECTOR] }) }
  }) : undefined;
  return { module: SelectedPlatformAppModule, imports: [PlatformLifecycleModule, platform, selectedDiagnostics.runtime, selectedDiagnostics.http,
    selectedAutomation, collaboration(platform, selectedAutomation, contribution.collaboration),
    ...(clientIdentity ? [clientIdentity] : []), ...(externalClients ? [externalClients] : []), ...(federation ? [federation] : []), ...(services ? [services] : []), ...(webhooks ? [webhooks] : []), ...(connectors ? [connectors] : []),
    ...contribution.modules(platform, selectedDiagnostics.bridge, { runtime: selectedAutomation, token: PLATFORM_AUTOMATION }, { externalClients })],
    providers: [lifecycle] };
}
