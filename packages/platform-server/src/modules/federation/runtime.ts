/** 显式宿主的一次性联邦装配：同一个原Auth、会话参加者、SecretBox与持久限流桶。
 * 不读取env、不创建数据库或JWT签发器，不替代原Guard和维护者恢复权威。 */
import { HttpException, HttpStatus, Module, type DynamicModule } from "@nestjs/common";
import type { SecretBox } from "../../common/secret-box";
import type { PlatformAuthenticationRepository } from "../platform/platform-authentication.source";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { PlatformServiceIdentityManagement } from "../service-identities/authority";
import { clientAddress, consumeRateLimitBucket } from "../public-rate-limit/postgres-rate-limit";
import { PLATFORM_API_RATE_LIMIT_TABLE, type SqlRateLimitStore } from "../public-rate-limit/rate-limit.store";
import { IntegrationHttpTransport, type StaticIntegrationNetworkPolicy } from "../integrations/system-outbound";
import { FederationApplication } from "./application";
import { FederationProtocols } from "./protocols";
import { FederationSessionAuthority } from "./sessions";
import type { FederationDatabase, FederationTransaction } from "./store";
import type { FederationHttpRuntime } from "./http";

export const PLATFORM_FEDERATION_SESSIONS = Symbol("platform.federation.sessions");
@Module({})
class FederationSessionModule {}
/** 在应用根只调用一次；返回模块同时交原PlatformServerModule和联邦HTTP模块导入。 */
export function createFederationSessionBridge(options: { allowWorkspaceSessions?: boolean } = {}) {
  const runtime: DynamicModule = { module: FederationSessionModule,
    providers: [{ provide: PLATFORM_FEDERATION_SESSIONS, useFactory: () => new FederationSessionAuthority(options) }],
    exports: [PLATFORM_FEDERATION_SESSIONS] };
  return { runtime, token: PLATFORM_FEDERATION_SESSIONS };
}

export function createPlatformFederation(options: {
  database: FederationDatabase & SqlRateLimitStore;
  authentication: PlatformAuthenticationRepository;
  auth: FederationHttpRuntime["auth"];
  sessions: FederationSessionAuthority;
  secrets: SecretBox;
  publicOrigin: string;
  /** 仅本机开发宿主静态提供，不能放宽协议出站网络。 */
  localBrowserOrigin?: string;
  network?: StaticIntegrationNetworkPolicy;
}): FederationHttpRuntime {
  const transport = new IntegrationHttpTransport(options.network);
  const principals = new PlatformPrincipalAuthority<FederationTransaction>(options.authentication, Date.now,
    { read: (tx, input) => options.authentication.readCurrentIdentityInPostgresTransaction(tx, input) });
  const protocols = new FederationProtocols(options.database, options.secrets, transport, options.publicOrigin, options.localBrowserOrigin);
  const application = new FederationApplication(options.database, new PlatformServiceIdentityManagement(principals),
    principals, options.secrets, protocols, options.sessions);
  return { application, sessions: options.sessions, auth: options.auth, publicOrigin: options.publicOrigin,
    async limit(request, operation) {
      const limits = { start: 20, callback: 30, exchange: 20, recovery: 5 } as const;
      const rule = { code: `federation_${operation}`, windowSeconds: 60 };
      const count = await consumeRateLimitBucket(options.database, rule, `ip:${clientAddress(request)}`,
        Date.now(), undefined, PLATFORM_API_RATE_LIMIT_TABLE);
      if (count > limits[operation]) throw new HttpException("企业登录请求过于频繁，请稍后重试", HttpStatus.TOO_MANY_REQUESTS);
    } };
}
