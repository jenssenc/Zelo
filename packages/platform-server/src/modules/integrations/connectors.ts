/** 静态连接器发现复用原配置/SecretBox/连接检查和结果权威，不重建传输或业务账。
 * 宿主先装配真实适配再登记声明；HTTP无动态插件加载、任意动作或任意URL入口。 */
import { Controller, Get, Inject, Module, UnauthorizedException,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { ConnectorDeclarationSchema, type ConnectorDeclaration } from "@rental-os/core-contracts/connectors";
import { CONNECTORS_PATH, type ConnectorDiscovery } from "@rental-os/platform-contracts/connectors";
import { SERVICE_IDENTITIES_PERMISSION } from "@rental-os/platform-contracts/service-identities";
import { findTenantIntegrationProvider, type TenantIntegrationProvider } from "@rental-os/platform-contracts/tenant-integrations";
import type { PlatformAuthenticationRepository } from "../platform/platform-authentication.source";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { PlatformServiceIdentityManagement } from "../service-identities/authority";
import type { ServiceIdentityDatabase, ServiceIdentityTransaction } from "../service-identities/store";
import type { PlatformAuthTransaction } from "../platform/platform-auth-data-store";
import type { TenantIntegrationService } from "./tenant-integration.service";
import { SMTP_NETWORK_POLICY } from "./tenant-email.runtime.service";
import { freezeSmtpNetworkPolicy, type StaticSmtpNetworkPolicy } from "./smtp-transport";
import { normalizeHttpReadMethod } from "../../common/http-operation-index";
import { getRequestIdentity } from "../../common/request-identity";
import { hasEffectivePermission } from "../../permission-match";
import type { RegisteredCoreHttpAccess } from "../../platform-auth.guard";
import { coreOpenApiSchema } from "@rental-os/core-contracts";

export const SMTP_CONNECTOR: Readonly<ConnectorDeclaration> = Object.freeze(ConnectorDeclarationSchema.parse({
  format: "zelo-connector-1", id: "message.smtp", version: 1, title: "SMTP 邮箱", capability: "email", provider: "smtp",
  configurationAuthority: "tenant-integration-v1", operations: ["message_send", "message_result"], transport: "smtp_tls",
  resultAuthority: "original_notification", check: { kind: "original_connection_test", cooldownSeconds: 30, sendsBusinessData: false },
  unknown: "read_original_result_no_automatic_resend"
}));
export const PLATFORM_CONNECTORS = Symbol("platform.connectors.runtime");
export interface PlatformConnectors { catalog(): Promise<{ items: ConnectorDiscovery<ConnectorDeclaration>[] }> }

export function createPlatformConnectors<Tx extends ServiceIdentityTransaction & PlatformAuthTransaction>(options: {
  database: ServiceIdentityDatabase<Tx>; authentication: PlatformAuthenticationRepository; integrations: TenantIntegrationService;
  declarations: readonly ConnectorDeclaration[];
}): PlatformConnectors {
  if (options.declarations.length > 32) throw new Error("connector_registration_limit");
  const declarations = options.declarations.map(value => ConnectorDeclarationSchema.parse(value));
  if (new Set(declarations.map(value => value.id)).size !== declarations.length
    || new Set(declarations.map(value => `${value.capability}:${value.provider}`)).size !== declarations.length)
    throw new Error("connector_registration_duplicate");
  for (const value of declarations) if (!findTenantIntegrationProvider(value.capability, value.provider as TenantIntegrationProvider))
    throw new Error("connector_configuration_provider_not_registered");
  const principals = new PlatformPrincipalAuthority<Tx>(options.authentication, Date.now,
    { read: (tx, input) => options.authentication.readCurrentIdentityInPostgresTransaction(tx, input) });
  const management = new PlatformServiceIdentityManagement(principals);
  return { async catalog() {
    const actor = await options.database.$transaction(tx => management.withCurrent(tx, async user => ({ id: user.id, tenantId: user.tenantId })));
    // 原catalog持有自身根读取；不占外层连接再开根查询，末次同一原身份复权后才返回摘要。
    const original = await options.integrations.catalog(actor.tenantId);
    return options.database.$transaction(tx => management.withCurrent(tx, async user => {
      if (user.id !== actor.id || user.tenantId !== actor.tenantId) throw new UnauthorizedException("连接器读取期间原身份变化");
      const items = declarations.flatMap(declaration => {
        const provider = original.providers.find(value => value.capability === declaration.capability && value.provider === declaration.provider);
        if (!provider) return [];
        const configuration = original.configs.find(value => value.capability === declaration.capability && value.provider === declaration.provider) ?? null;
        const state: ConnectorDiscovery["state"] = !configuration ? "missing_configuration" : !configuration.enabled ? "disabled"
          : configuration.lastTestMode !== "live" ? "configured_unverified" : configuration.lastTestStatus === "passed" ? "last_check_passed"
          : configuration.lastTestStatus === "failed" ? "last_check_failed" : "configured_unverified";
        return [{ declaration: structuredClone(declaration), configuration, fields: structuredClone(provider.fields), state,
          configurationRevision: configuration?.updatedAt ?? null, configurationEntry: "tenant_integrations" as const,
          resultEntry: declaration.resultAuthority === "original_notification" ? "tenant_dispatch" as const : declaration.resultAuthority }];
      });
      return { items };
    }));
  } };
}
@Module({})
class SmtpNetworkPolicyModule {}
/** 放入持有原TenantEmailRuntimeService的PlatformServerModule.imports；一实例共用配置测试与实际发信。 */
export function createSmtpNetworkPolicyModule(policy: StaticSmtpNetworkPolicy = {}): DynamicModule {
  return { module: SmtpNetworkPolicyModule, providers: [{ provide: SMTP_NETWORK_POLICY, useValue: freezeSmtpNetworkPolicy(policy) }], exports: [SMTP_NETWORK_POLICY] };
}
@Controller(CONNECTORS_PATH)
export class ConnectorsController {
  constructor(@Inject(PLATFORM_CONNECTORS) private readonly runtime: PlatformConnectors) {}
  @Get() list() { return this.runtime.catalog(); }
}
@Module({})
export class PlatformConnectorsModule {
  static register(options: { imports?: ModuleMetadata["imports"]; provider: FactoryProvider<PlatformConnectors> }): DynamicModule {
    return { module: PlatformConnectorsModule, imports: options.imports, controllers: [ConnectorsController],
      providers: [{ ...options.provider, provide: PLATFORM_CONNECTORS }], exports: [PLATFORM_CONNECTORS] };
  }
}
export function withConnectorsHttpAccess(previous: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess {
  const matches = (method: string, path: string) => normalizeHttpReadMethod(method) === "GET" && path === CONNECTORS_PATH;
  return { registered(method, path, audience) { return matches(method, path) && audience === "operator" || previous.registered(method, path, audience); },
    async authorize(method, path) {
      if (!matches(method, path)) return previous.authorize(method, path);
      const identity = getRequestIdentity();
      if (identity?.audience !== "operator" || !identity.userId || identity.isSaasAdmin
        || !hasEffectivePermission(identity.permissions ?? [], SERVICE_IDENTITIES_PERMISSION)) throw new UnauthorizedException("需要本租户原集成管理会话");
    } };
}
export function createConnectorsOpenApi<T extends { paths: Record<string, Record<string, unknown>>; components: { schemas: Record<string, unknown> } }>(document: T): T {
  const result = structuredClone(document), path = `/api${CONNECTORS_PATH}`;
  if (result.paths[path] || result.components.schemas["Connector.Declaration"]) throw new Error("connector_openapi_conflict");
  result.components.schemas["Connector.Declaration"] = coreOpenApiSchema(ConnectorDeclarationSchema);
  result.paths[path] = { get: { tags: ["Connectors"], security: [{ bearerAuth: [] }], "x-audience": "operator", "x-permissions": [SERVICE_IDENTITIES_PERMISSION],
    description: "从原第三方目录发现静态适配、字段和脱敏配置。保存和30秒CAS连接检查沿原/platform/integrations路径；原结果沿消息/文件/支付权威。",
    responses: { "200": { description: "原响应信封；last_check_passed仅为原配置上次实测结果，不保证下一次外部调用成功" },
      "401": { description: "原会话无效" }, "403": { description: "当前管理读取权限不足" } } } };
  return result;
}
export type { StaticSmtpNetworkPolicy } from "./smtp-transport";
