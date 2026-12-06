/** 显式外部客户零Core宿主；原Auth/SMS/DB/排空共用，启动不开户、迁移或发送短信。 */
import { bootstrapPlatform } from "./main";
import { createSelectedPlatformAppModule } from "./app.module";
import type { TrustedPublicSite } from "@rental-os/platform-server/external-clients";
export function bootstrapExternalClients(sites: readonly TrustedPublicSite[]) {
  return bootstrapPlatform(async () => createSelectedPlatformAppModule({ externalClients: { sites },
    extendHttp: access => access, extendOpenApi: document => document, modules: () => [] }), { defaultPort: 3092, loopback: true });
}
if (require.main === module) void (async () => {
  const sites: unknown = JSON.parse(process.env.ZELO_EXTERNAL_CLIENT_SITES ?? "null");
  if (!Array.isArray(sites) || !sites.length) throw new Error("必须配置固定官网Host、origin及tenantCode的ZELO_EXTERNAL_CLIENT_SITES");
  await bootstrapExternalClients(sites);
})().catch(() => { console.error("外部客户宿主启动失败，请核固定来源、原认证密钥及已批准的公共迁移/物理结构。"); process.exitCode = 1; });
