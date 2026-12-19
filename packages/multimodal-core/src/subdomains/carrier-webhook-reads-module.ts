/** Webhook核对及原客服受理的静态贡献；原业务实例、服务租约和数据库由唯一宿主装配。 */
import type { SubdomainModuleContribution } from "./contracts";
import type { CarrierWebhookReadApi } from "./carrier-webhook-reads-services";
import { CarrierWebhookReadsController } from "./carrier-webhook-reads-nest";
import { CARRIER_WEBHOOK_READ_HTTP, CARRIER_WEBHOOK_SUPPORT_HTTP } from "./carrier-webhook-reads-http";
import { carrierWebhookReadOpenApiSchema } from "./carrier-webhook-reads-openapi";

type Context = Readonly<{ carrierWebhookReads: CarrierWebhookReadApi }>;
const rootFiles = ["carrier-webhook-reads-services", "carrier-webhook-reads-http", "carrier-webhook-reads-nest",
  "carrier-webhook-reads-openapi", "carrier-webhook-reads-module", "carrier-webhook-support-services"];
const readFiles = ["webhook-read-contracts", "webhook-read-participants", "webhook-history", "webhook-history-operator",
  "webhook-source-receipt", "webhook-source-receipt-operator", "commission-response-original", "commission-response",
  "commission-response-lookup", "webhook-commission-response-evidence", "webhook-support-contracts", "webhook-support-intake", "webhook-support-materials"];
const adminFiles = ["webhook-entry.tsx", "webhook-page.tsx", "webhook-result.tsx", "webhook-presentation.ts",
  "webhook-history-view.tsx", "webhook-history-presentation.ts"];
const HTTP = { ...CARRIER_WEBHOOK_READ_HTTP, ...CARRIER_WEBHOOK_SUPPORT_HTTP } as const;
export const carrierWebhookReadsModule = {
  id: "carrier-webhook-reads", createServices: (context: Context): Context => context,
  http: HTTP, serviceHttp: {}, permissions: [], openApiSchema: carrierWebhookReadOpenApiSchema,
  controllers: [CarrierWebhookReadsController], providers: [], adminEntry: "admin/integrations/carriers/logistics/index.tsx",
  assets: [
    ...rootFiles.flatMap(file => [`src/subdomains/${file}.ts`, `dist/subdomains/${file}.js`, `dist/subdomains/${file}.d.ts`]),
    ...readFiles.flatMap(file => [`src/integrations/carrier-logistics/${file}.ts`, `dist/integrations/carrier-logistics/${file}.js`, `dist/integrations/carrier-logistics/${file}.d.ts`]),
    ...adminFiles.map(file => `admin/integrations/carriers/logistics/${file}`)
  ]
} as const satisfies SubdomainModuleContribution<Context, Context, typeof HTTP>;
