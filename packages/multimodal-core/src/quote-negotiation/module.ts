/** 议价由正式多式联运宿主登记，并共用原订单和 Native。 */
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import type { MultimodalExecution } from "../service";
import type { MultimodalOrdersService } from "../orders/service";
import { QUOTE_NEGOTIATION_HTTP } from "./http";
import { QUOTE_NEGOTIATION_SERVICE, QuoteNegotiationController } from "./nest";
import { QuoteNegotiationService } from "./service";

type Context = { execution: MultimodalExecution; orders: MultimodalOrdersService };
type Services = { quoteNegotiation: QuoteNegotiationService };
export function createQuoteNegotiationServices(context: Context): Services {
  return { quoteNegotiation: new QuoteNegotiationService(context.execution, context.orders) };
}
const files = ["client", "contracts", "http", "module", "postgres", "nest", "service"];
export const quoteNegotiationModule = {
  id: "quote-negotiation", createServices: createQuoteNegotiationServices, http: QUOTE_NEGOTIATION_HTTP,
  permissions: [], openApiSchema: () => undefined,
  controllers: [QuoteNegotiationController], providers: [{ provide: QUOTE_NEGOTIATION_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: Services) { if (!service.quoteNegotiation) throw new Error("原报价议价未装配"); return service.quoteNegotiation; } }],
  adminEntry: "admin/quote-negotiation.tsx",
  assets: ["admin/quote-negotiation.tsx", "src/quote-negotiation/README.md",
    ...files.flatMap(name => [`src/quote-negotiation/${name}.ts`, `dist/quote-negotiation/${name}.js`, `dist/quote-negotiation/${name}.d.ts`])],
} as const satisfies SubdomainModuleContribution<Context, Services, typeof QUOTE_NEGOTIATION_HTTP>;
