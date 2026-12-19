/** 可选Webhook实例沿原Auth、服务身份、SecretBox和持久限流；不自行启worker、不另建数据库。 */
import { HttpException, HttpStatus } from "@nestjs/common";
import type { SecretBox } from "../../common/secret-box";
import type { PlatformAuthenticationRepository } from "../platform/platform-authentication.source";
import type { PlatformAuthTransaction } from "../platform/platform-auth-data-store";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { PlatformServiceIdentityManagement } from "../service-identities/authority";
import type { ServiceIdentitiesApplication } from "../service-identities/service";
import { clientAddress, consumeRateLimitBucket } from "../public-rate-limit/postgres-rate-limit";
import { PLATFORM_API_RATE_LIMIT_TABLE, type SqlRateLimitStore } from "../public-rate-limit/rate-limit.store";
import { IntegrationHttpTransport, type StaticIntegrationNetworkPolicy } from "./system-outbound";
import { WebhookApplication } from "./webhooks";
import type { WebhookConnector, WebhookDatabase, WebhookTransaction } from "./webhook-store";
import type { WebhookHttpRuntime } from "./webhook-http";
import type { PlatformDiagnosticRecorder } from "../../diagnostics/recorder";
export function createPlatformWebhooks<Tx extends WebhookTransaction & PlatformAuthTransaction>(options: {
  database: WebhookDatabase<Tx> & SqlRateLimitStore; authentication: PlatformAuthenticationRepository;
  services: ServiceIdentitiesApplication<Tx>; secrets: SecretBox; connectors: readonly WebhookConnector<Tx>[];
  network?: StaticIntegrationNetworkPolicy;
  diagnostics?: PlatformDiagnosticRecorder;
}): WebhookHttpRuntime<Tx> {
  const principals = new PlatformPrincipalAuthority<Tx>(options.authentication, Date.now,
    { read: (tx, input) => options.authentication.readCurrentIdentityInPostgresTransaction(tx, input) });
  const application = new WebhookApplication<Tx>(options.database, new PlatformServiceIdentityManagement(principals), options.services,
    options.secrets, new IntegrationHttpTransport(options.network), options.connectors, options.diagnostics);
  return { application, async limit(request) {
    const count = await consumeRateLimitBucket(options.database, { code: "external_webhook", windowSeconds: 60 },
      `ip:${clientAddress(request)}`, Date.now(), undefined, PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > 120) throw new HttpException("Webhook请求过于频繁，请稍后重试", HttpStatus.TOO_MANY_REQUESTS);
  } };
}
