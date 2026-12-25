import { composeSelectedAutomationParticipants } from "./automation-participants";
import { createCrmPlatformData } from "./crm-platform-data";
/** 多Core协作的共享静态装配；行业包只在宿主相遇，公共底座不导入行业包。
 * 沿Rental唯一Auth/Guard/Client与绑定实例；构造只核固定包，不连接、迁移或自动发布规则。 */
import { type ExecutionContext } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { CoreDeploymentLockSchema, coreOpenApiSchema, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { WEBHOOK_RECEIVER_PATH } from "@rental-os/platform-contracts/external-webhooks";
import { PLATFORM_AUTH_DATA_STORE, PlatformAuthenticationRepository, SecretBox } from "@rental-os/platform-server";
import { createPlatformDiagnosticsRuntime, type PlatformDiagnosticRecorder } from "@rental-os/platform-server/diagnostics";
import { PLATFORM_COMMERCE, type PlatformCommerceRuntime } from "@rental-os/platform-server/commerce";
import { createPlatformServiceIdentities, PlatformServiceIdentitiesModule, PLATFORM_SERVICE_IDENTITIES,
  createServiceIdentitiesOpenApi, serviceIdentityCommerceAuthority, withServiceIdentityGuard, withServiceIdentityHttpAccess,
  type ServiceIdentityHttpApplication } from "@rental-os/platform-server/service-identities";
import { createPlatformWebhooks, PlatformWebhooksModule, createWebhooksOpenApi, withWebhookGuard, withWebhookHttpAccess,
  WEBHOOK_DIAGNOSTIC_OPERATIONS, type WebhookHttpRuntime } from "@rental-os/platform-server/external-webhooks";
import type { StaticIntegrationNetworkPolicy } from "@rental-os/platform-server/integration-http-transport";
import { createPlatformConnectors, createConnectorsOpenApi, PlatformConnectorsModule,
  SMTP_CONNECTOR, withConnectorsHttpAccess } from "@rental-os/platform-server/connectors";
import { createFederationSessionBridge, createPlatformFederation, PlatformFederationModule, FederationSessionAuthority,
  federationHttpRoute, withFederationGuard, withFederationHttpAccess, createPlatformFederationOpenApi } from "@rental-os/platform-server/federation";
import { PlatformCoreAccess } from "@rental-os/platform-core-host";
import { composePlatformClientCoreHttpAccess } from "@rental-os/platform-core-host/client-access";
import { PlatformClientAuthModule, PlatformClientAuthService, createPlatformClientAuthOpenApi, withPlatformClientGuard } from "@rental-os/platform-server/client-auth";
import { createPlatformAutomation, PlatformAutomationModule, createPlatformAutomationOpenApi,
  withPlatformAutomationHttpAccess, AUTOMATION_DIAGNOSTIC_OPERATIONS, type PlatformAutomationRuntime } from "@rental-os/platform-server/automation";
import { createPlatformCollaboration, createCollaborationRetention, PlatformCollaborationModule, createPlatformCollaborationOpenApi,
  withPlatformCollaborationHttpAccess, type PlatformCollaborationRuntime } from "@rental-os/platform-server/collaboration";
import type { composeRentalApplication, RentalHostAssembly } from "@rental-os/rental-api/assembly";
import type { RentalHostCoreContext, RentalHostCoreSetup } from "@rental-os/rental-api/additional-cores";
import type { createRentalHostModule, RentalAiHostModule } from "@rental-os/rental-api/app-module";
import type { createRentalHostHttpPolicy } from "@rental-os/rental-api/http-policy";
import type { createRentalHostOpenApi } from "@rental-os/rental-api/openapi";
import { createRentalServiceCompletion, RentalServiceCompletionReadSchema } from "@rental-os/rental-core/collaboration";
import { prepareSelectedCrmHost, type CrmBinding, type PrepareCrmHost } from "./crm-host-selection";
import { prepareSelectedMultimodalHost, type MultimodalBinding } from "./multimodal-host-selection";
import { createRentalAutomationParticipants } from "./rental-automation";

type Tx = Parameters<NonNullable<RentalHostCoreContext["deploymentForTransaction"]>>[0];
export type RentalCrmAdditionalBinding = CrmBinding | MultimodalBinding;

function selectCorePackages(value: CoreDeploymentLock) {
  const lock = CoreDeploymentLockSchema.parse(value), rental = lock.cores.find(pin => pin.manifest.id === "rental");
  if (!rental || lock.cores.length < 2 || lock.cores.some(pin => !["rental", "crm", "multimodal"].includes(pin.manifest.id)))
    throw new Error("协作宿主须选择Rental及至少一个已装配的CRM或多式联运固定包");
  return { lock, rental };
}

export interface RentalCrmExternalIntegrationsOptions {
  /** 只有受信源码能选择独占端点；HTTP、租户配置与环境变量不能放宽网络规则。 */
  network?: StaticIntegrationNetworkPolicy;
  diagnostics?: ConstructorParameters<typeof PlatformDiagnosticRecorder>[0]["policy"];
}
export interface RentalCrmModuleOptions {
  externalIntegrations?: RentalCrmExternalIntegrationsOptions;
  federation?: { publicOrigin: string; localBrowserOrigin?: string };
}

/** 只由静态宿主提供同一编译出口的一组工厂与令牌；不接受请求、环境或包清单中的代码。 */
export interface RentalCrmHostDriver<Binding> {
  readonly assemblyToken: symbol;
  readonly prepareCrm?: PrepareCrmHost;
  select(lock: CoreDeploymentLock): CoreDeploymentLock;
  compose(input: Omit<Parameters<typeof composeRentalApplication<Binding, RentalCrmAdditionalBinding>>[0],
    "aiMode" | "ai" | "legacy">): RentalHostAssembly<Binding, RentalCrmAdditionalBinding>;
  readonly createModule: typeof createRentalHostModule;
  readonly createPolicy: typeof createRentalHostHttpPolicy;
  readonly openApi: typeof createRentalHostOpenApi;
  readonly ai?: RentalAiHostModule<RentalHostAssembly<Binding, RentalCrmAdditionalBinding>>;
  readonly installationStatus?: boolean;
}

/** 固定包与原数据计划可在启用前核查；仅完整运行装配才提供绑定所需的真实参加者。 */
export function prepareRentalCrmCollaborationCores(value: CoreDeploymentLock, options: {
  handoff?: Parameters<typeof prepareSelectedCrmHost>[1];
  prepareCrm?: PrepareCrmHost;
} = {}) {
  const { lock } = selectCorePackages(value);
  const crmSetup = (options.prepareCrm ?? prepareSelectedCrmHost)(lock, options.handoff);
  const multimodalSetup = prepareSelectedMultimodalHost(lock, options.handoff);
  const setups = lock.cores.filter(pin => pin.manifest.id !== "rental").map((pin): RentalHostCoreSetup<RentalCrmAdditionalBinding> => {
    const setup = pin.manifest.id === "crm" ? crmSetup?.setup : multimodalSetup?.setup;
    if (!setup || setup.coreId !== pin.manifest.id) throw new Error("所选Core缺少同源宿主参加者");
    return setup;
  });
  return { crmSetup, multimodalSetup, setups };
}

/** 普通与AI入口共用完整业务图；选择只改变已核数据/AI参加者，不删其他Core和公共服务。 */
export function createRentalCrmCollaborationHost<Binding>(driver: RentalCrmHostDriver<Binding>) {
  const RENTAL_HOST_ASSEMBLY = driver.assemblyToken;
  const selection = (value: CoreDeploymentLock) => selectCorePackages(driver.select(value));
  function composeRentalCrmCollaboration(input: { database: RentalHostCoreContext["database"];
    configuration: ConfigService; lock: CoreDeploymentLock;
    /** 同根Webhook实例的原交接/保留参加者；缺省不创建连接或启动外发。 */
    outbound?: Parameters<typeof createPlatformAutomation<Tx>>[0]["outbound"];
    eventRetention?: Parameters<typeof createPlatformAutomation<Tx>>[0]["eventRetention"];
    diagnostics?: PlatformDiagnosticRecorder;
    externalHttp?: Parameters<typeof composeRentalApplication>[0]["externalHttp"];
    externalIntegrations?: boolean;
    federation?: { publicOrigin: string; localBrowserOrigin?: string; sessions: FederationSessionAuthority };
  }) {
    const { lock, rental: rentalPin } = selection(input.lock);
    if (lock.cores.some(pin => pin.manifest.id === "crm")) {
      const { bindCrmPlatformDataClient }: typeof import("@rental-os/crm-core/platform-host") = require("@rental-os/crm-core/platform-host");
      input = { ...input, database: bindCrmPlatformDataClient(input.database, createCrmPlatformData<Tx>()) };
    }
    let source: ReturnType<typeof createRentalServiceCompletion> | undefined;
    let automation: PlatformAutomationRuntime<Tx> | undefined;
    const requireHandoff = () => { if (!automation) throw new Error("原事件交接尚未装配"); return automation.handoff; };
    let collaboration: PlatformCollaborationRuntime<Tx> | undefined;
    const { crmSetup, multimodalSetup, setups } = prepareRentalCrmCollaborationCores(lock, {
      handoff: requireHandoff, prepareCrm: driver.prepareCrm });
    const host = driver.compose({ ...input, lock, additionalCores: setups,
      authSessionExtension: input.federation?.sessions,
      receiptCommitted: (tx, receipt) => {
        if (!source) throw new Error("原结算事件参加者尚未完成装配");
        return source.committed(tx, receipt);
      },
      extendCoreHttp: current => {
        const collaborationAccess = withConnectorsHttpAccess(withPlatformCollaborationHttpAccess(withPlatformAutomationHttpAccess(current)));
        const ordinary = input.federation ? withFederationHttpAccess(collaborationAccess) : collaborationAccess;
        return (input.externalIntegrations ?? Boolean(input.externalHttp)) ? withWebhookHttpAccess(withServiceIdentityHttpAccess(ordinary)) : ordinary;
      },
      extendRemoval: original => ({ async read(coreId) {
        const value = await original.read(coreId), blockers = [...value.blockers];
        if (!collaboration) return { ...value, complete: false, blockers: [...blockers,
          { kind: "unknown", code: "collaboration_reader_missing", message: "协作依赖观察未装配" }] };
        try {
          const counts = await input.database.$transaction(async tx => {
            const tenants = await tx.$queryRaw<Array<{ tenantId: string }>>`SELECT DISTINCT "tenantId" FROM "collaboration_runs"
              WHERE "sourceCoreId"=${coreId} OR "targetCoreId"=${coreId}
              UNION SELECT DISTINCT "tenantId" FROM "collaboration_mappings" WHERE "sourceCoreId"=${coreId} OR "targetCoreId"=${coreId}`;
            let mappings = 0, runs = 0;
            for (const row of tenants) { const result = await collaboration!.dependencies(tx, row.tenantId, coreId); mappings += result.mappings; runs += result.runs; }
            return { mappings, runs };
          }, { isolationLevel: "ReadCommitted" });
          if (counts.mappings || counts.runs) blockers.push({ kind: "history", code: "collaboration_references_retained",
            message: "存在显式映射或协作原执行引用，保留双方原结果读取器" });
          return { ...value, blockers };
        } catch { return { ...value, complete: false, blockers: [...blockers,
          { kind: "unknown", code: "collaboration_read_unavailable", message: "协作依赖无法核定，不能判作无在途" }] }; }
      } })
    });
    const crmBinding = host.additionalCores.get("crm");
    if (crmSetup && crmBinding?.coreId !== "crm") throw new Error("CRM缺少同宿主唯一绑定");
    const crm = crmBinding?.coreId === "crm" ? crmBinding.host : undefined;
    const multimodalBinding = host.additionalCores.get("multimodal");
    if (multimodalSetup && multimodalBinding?.coreId !== "multimodal") throw new Error("多式联运缺少同宿主唯一绑定");
    const multimodal = multimodalBinding?.coreId === "multimodal" ? multimodalBinding.host : undefined;
    source = createRentalServiceCompletion({ manifest: rentalPin.manifest, identities: host.rental.authSource,
      ...(crm ? { tenantPrincipals: crm.principals } : {}),
      workspacePrincipals: host.rental.authSource, access: new PlatformCoreAccess(host.coreReadSources.term, host.catalogue.availability,
        tx => host.coreReadSources.catalogueForTransaction(tx).availability), handoff: requireHandoff });
    const connection = crmSetup && crmBinding?.coreId === "crm" ? crmSetup.connect(crmBinding, {
      database: input.database, identities: host.rental.authSource, source
    }, driver.prepareCrm ? host.rental.secrets : undefined) : undefined;
    const rentalAutomation = connection?.cores ?? createRentalAutomationParticipants(source);
    const retention = createCollaborationRetention<Tx>();
    automation = createPlatformAutomation<Tx>({ database: input.database, identities: host.rental.authSource,
      principals: source.principals, cores: connection?.automation ? composeSelectedAutomationParticipants(
        lock.cores.map(pin => pin.manifest), [multimodal?.communications && multimodalSetup
          ? multimodalSetup.combineAutomation(rentalAutomation, multimodal.communications.cores) : rentalAutomation,
          ...connection.automation.participants])
        : multimodal?.communications && multimodalSetup ? multimodalSetup.combineAutomation(rentalAutomation, multimodal.communications.cores) : rentalAutomation,
      suggestions: connection?.ruleDefinitions({ title: "服务完成后回访", delayDays: 3,
        limits: { maxAttempts: 1, backoffSeconds: 30, maxBackoffSeconds: 3600, concurrency: 1, backlog: 100, maxDepth: 4, perMinute: 10 }
      }).map((definition, index) => ({ id: index === 0 ? "rental-crm.service-record" : "rental-crm.follow-up", version: 1, definition,
        description: index === 0
          ? "第1步：租赁完成后等待人工关联已有CRM客户，再登记服务记录。请同时配置第2步；选择建议不会自动启用规则。"
          : "第2步：服务记录完成后为原委托人创建跟进任务。先配置第1步，可修改回访标题和间隔天数。" })),
      diagnostics: input.diagnostics, outbound: [...input.outbound ?? [], ...multimodal?.communications ? [multimodal.communications.outbound] : []],
      executionRetention: [retention.execution, ...connection?.automation?.executions ?? []], eventRetention: [retention.event, ...connection?.automation?.events ?? [], ...input.eventRetention ?? [], ...multimodal?.communications ? [multimodal.communications.retention] : []] });
    collaboration = createPlatformCollaboration<Tx>({ database: input.database, principals: source.principals,
      automation, cores: connection?.collaboration });
    // 默认worker关闭，用户沿原受权advance推进；不建立第二计时器或后台管理员。
    const federation = input.federation ? createPlatformFederation({ database: input.database, authentication: host.rental.authSource,
      auth: host.rental.auth, secrets: host.rental.secrets, ...input.federation }) : undefined;
    const clientIdentity = multimodal ? { auth: new PlatformClientAuthService(host.rental.authSource, input.configuration, undefined, undefined, input.database),
      coreHttp: composePlatformClientCoreHttpAccess<Tx>({ database: input.database, users: { findUserById(id, tx) {
        if (!tx) throw new Error("客户准入必须使用原事务读取原账号");
        return host.rental.authSource.findUserByIdInPostgresTransaction(id, tx);
      } }, term: host.coreReadSources.term, catalogue: host.catalogue,
        deploymentForTransaction: tx => host.coreReadSources.catalogueForTransaction(tx).availability }) } : undefined;
    // 只有显式选择巡检的 AI 组合提供此生命周期，原静态规则和普通宿主独立运行。
    return { ...host, ...connection?.renewalWatch, crm, multimodal, clientIdentity, automation, collaboration, federation, renewalReads: connection?.renewalReads, ruleDefinitions: connection?.ruleDefinitions,
      serviceIntegration: { participants: { cores: [source.services.authority, ...connection ? [connection.services.authority] : []],
        operations: [...source.services.operations, ...connection?.services.operations ?? []] },
        connectors: [source.services.connector, ...connection ? [connection.services.connector] : []] } };
  }
  type Host = ReturnType<typeof composeRentalCrmCollaboration>;
  function rentalCrmCollaborationModule(value: CoreDeploymentLock,
    options: RentalCrmModuleOptions = {}) {
    const { lock } = selection(value);
    const { crmSetup, multimodalSetup } = prepareRentalCrmCollaborationCores(lock);
    const coreOpenApi = lock.cores.filter(pin => pin.manifest.id !== "rental").map(pin => {
      const selected = pin.manifest.id === "crm" ? crmSetup?.openapi : multimodalSetup?.openapi;
      if (!selected || selected.manifest.id !== pin.manifest.id) throw new Error("所选Core缺少正式OpenAPI贡献");
      return selected;
    });
    const external = options.externalIntegrations;
    const federated = options.federation;
    const sessions = federated ? createFederationSessionBridge({ allowWorkspaceSessions: true }) : undefined;
    const diagnostics = external ? createPlatformDiagnosticsRuntime({
      operations: [...AUTOMATION_DIAGNOSTIC_OPERATIONS, ...WEBHOOK_DIAGNOSTIC_OPERATIONS], policy: external.diagnostics
    }) : undefined;
    // 闭包只解开静态服务图的构造顺序；请求前由唯一Nest provider完成，缺件抛错。
    let services: ServiceIdentityHttpApplication<Tx> | undefined, webhooks: WebhookHttpRuntime<Tx> | undefined;
    const requireServices = () => { if (!services) throw new Error("双Core服务身份尚未装配"); return services; };
    const requireWebhooks = () => { if (!webhooks) throw new Error("双CoreWebhook尚未装配"); return webhooks; };
    const receiver = new RegExp(`^${WEBHOOK_RECEIVER_PATH}/[0-9a-f-]{36}$`, "u");
    const externalHttp = external || federated || multimodalSetup ? { registered: (method: string, path: string) =>
      Boolean(multimodalSetup?.clientRegistered(method, path)) || Boolean(federated && federationHttpRoute(method, path)) || Boolean(external && (requireServices().registered(method, path)
        || (method === "GET" || method === "POST") && receiver.test(path))) } : undefined;
    return driver.createModule<Host>({ lock, ai: driver.ai, installationStatus: driver.installationStatus,
      assemblyDependencies: { imports: [...diagnostics ? [diagnostics.runtime] : [], ...sessions ? [sessions.runtime] : []],
        inject: [...diagnostics ? [diagnostics.recorderToken] : [], ...sessions ? [sessions.token] : []] },
      assemble: (database, configuration, ...participants: Array<PlatformDiagnosticRecorder | FederationSessionAuthority>) =>
        composeRentalCrmCollaboration({ database, configuration, lock, externalHttp, externalIntegrations: Boolean(external),
        ...(federated ? { federation: { ...federated, sessions: participants[diagnostics ? 1 : 0] as FederationSessionAuthority } } : {}),
        ...(external ? { diagnostics: participants[0] as PlatformDiagnosticRecorder,
          outbound: [{ id: "external.webhook", append: (...args) => requireWebhooks().application.outbound.append(...args) }],
          eventRetention: [{ id: "external.webhook", retain: (...args) => requireWebhooks().application.retention.retain(...args) }] } : {}) }),
      ...(external || federated || multimodalSetup ? { platform: {
        ...(external ? { commerce: { allowSelfService: false, allowLocalHttp: false, serviceIdentityAuthorities: [serviceIdentityCommerceAuthority()] } } : {}),
        guardProvider: { provide: "crm.external-request-guard", inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: Host) => ({
          canActivate(context: ExecutionContext) {
            const request = context.switchToHttp().getRequest();
            // 与原middleware完全同源；员工路径及未登记方法不能进入服务/签名Guard。
            if (!host.platform.routesToPlatform(request)) return host.platform.guard.canActivate(context);
            const guard = external ? withServiceIdentityGuard(withWebhookGuard(host.platform.guard), requireServices()) : host.platform.guard;
            const ordinary = federated ? withFederationGuard(guard) : guard;
            return (host.clientIdentity ? withPlatformClientGuard(ordinary, host.clientIdentity.auth, host.clientIdentity.coreHttp) : ordinary).canActivate(context);
          }
        }) }
      } } : {}),
      createPolicy: driver.createPolicy,
      openApi: (current, policy) => {
        const ordinary = createConnectorsOpenApi(createPlatformCollaborationOpenApi(createPlatformAutomationOpenApi(driver.openApi(current, policy,
          coreOpenApi, { commerce: Boolean(external) }))));
        const federatedDocument = federated ? createPlatformFederationOpenApi(ordinary) : ordinary;
        const document = multimodalSetup ? createPlatformClientAuthOpenApi(federatedDocument) : federatedDocument;
        if (!external) return document;
        const result = createWebhooksOpenApi(createServiceIdentitiesOpenApi(document));
        for (const { coreId, operation, schema } of [{ coreId: "rental", operation: "order.settled", schema: coreOpenApiSchema(RentalServiceCompletionReadSchema) },
          ...crmSetup ? [crmSetup.serviceOpenapi] : []]) {
          const path = `/api/integrations/services/${coreId}/${operation}/v1`;
          if (result.paths[path]) throw new Error("双Core服务文档路径冲突");
          result.paths[path] = { post: { tags: ["ServiceIdentity"], security: [{ bearerAuth: [] }], "x-audience": "service",
            parameters: [{ name: "x-zelo-tenant", in: "header", required: true, schema: { type: "string", minLength: 1, maxLength: 191 } }],
            requestBody: { required: true, content: { "application/json": { schema } } },
            responses: { "201": { description: "原受权事实投影；不提交行业写操作" }, "401": { description: "原服务凭据无效" },
              "403": { description: "当前租户/Core/负责人/对象或字段不可用" } } } };
        }
        return result;
      },
      additionalHttp: (assembly, platform) => {
        const selected = external && diagnostics ? PlatformServiceIdentitiesModule.register<Tx>({ imports: [assembly, platform],
          provider: { provide: "crm.service-identities", inject: [RENTAL_HOST_ASSEMBLY, PLATFORM_AUTH_DATA_STORE, PlatformAuthenticationRepository, PLATFORM_COMMERCE],
            useFactory: (host: Host, database: RentalHostCoreContext["database"], authentication: PlatformAuthenticationRepository, commerce: PlatformCommerceRuntime) => {
              if (services || authentication !== host.rental.authSource) throw new Error("双Core服务身份须使用唯一原认证实例");
              return services = createPlatformServiceIdentities({ database, authentication, commerce, participants: host.serviceIntegration.participants });
            } } }) : undefined;
        const webhookModule = selected && diagnostics ? PlatformWebhooksModule.register<Tx>({ imports: [assembly, platform, selected, diagnostics.runtime],
          provider: { provide: "crm.webhooks", inject: [RENTAL_HOST_ASSEMBLY, PLATFORM_AUTH_DATA_STORE, PlatformAuthenticationRepository,
            PLATFORM_SERVICE_IDENTITIES, SecretBox, diagnostics.recorderToken],
            useFactory: (host: Host, database: RentalHostCoreContext["database"], authentication: PlatformAuthenticationRepository,
              current: ServiceIdentityHttpApplication<Tx>, secrets: SecretBox, recorder: PlatformDiagnosticRecorder) => {
              if (webhooks || current !== requireServices() || authentication !== host.rental.authSource || secrets !== host.platform.secrets)
                throw new Error("双CoreWebhook须复用同一认证、服务范围和密钥保险箱");
              return webhooks = createPlatformWebhooks({ database, authentication, services: current.management, secrets,
                connectors: host.serviceIntegration.connectors, diagnostics: recorder, network: external!.network });
            } } }) : undefined;
        const coreHttp = lock.cores.filter(pin => pin.manifest.id !== "rental").map(pin => {
          if (pin.manifest.id === "crm" && crmSetup) return crmSetup.registerHttp({ imports: [assembly], inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: Host) => {
            const binding = host.additionalCores.get("crm");
            if (binding?.coreId !== "crm") throw new Error("CRM HTTP缺少已核同宿主绑定");
            return binding;
          } });
          if (pin.manifest.id === "multimodal" && multimodalSetup) return multimodalSetup.registerHttp({ imports: [assembly], inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: Host) => {
            const binding = host.additionalCores.get("multimodal");
            if (binding?.coreId !== "multimodal") throw new Error("多式联运HTTP缺少已核同宿主绑定");
            return binding;
          } });
          throw new Error("所选Core缺少同源HTTP模块");
        });
        return [...coreHttp,
        // 发现复用同一个配置服务；不启动投递worker，不创建配置或外部连接。
        PlatformConnectorsModule.register({ imports: [assembly], provider: { provide: "crm.connectors", inject: [RENTAL_HOST_ASSEMBLY],
          useFactory: (host: Host) => createPlatformConnectors({ database: host.rental.database, authentication: host.rental.authSource,
            integrations: host.platform.integrations, declarations: [SMTP_CONNECTOR] }) } }),
        ...multimodalSetup ? [PlatformClientAuthModule.register({ imports: [assembly], provider: { inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: Host) => {
          if (!host.clientIdentity) throw new Error("多式联运客户身份缺少原同宿主认证实例");
          return host.clientIdentity.auth;
        } } })] : [],
        ...(federated ? [PlatformFederationModule.register({ imports: [assembly], provider: { provide: "crm.federation",
          inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: Host) => {
            if (!host.federation) throw new Error("双Core联邦登录缺少同宿主会话参加者");
            return host.federation;
          } } })] : []),
        PlatformAutomationModule.register<Tx>({ imports: [assembly], provider: { provide: "crm.automation", inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: Host) => host.automation } }),
        PlatformCollaborationModule.register<Tx>({ imports: [assembly], provider: { provide: "crm.collaboration", inject: [RENTAL_HOST_ASSEMBLY], useFactory: (host: Host) => host.collaboration } }),
        ...(selected && webhookModule ? [selected, webhookModule] : [])];
      }
    });
  }

  return { compose: composeRentalCrmCollaboration, module: rentalCrmCollaborationModule };
}
