/** 原订单、交付、装拆及用箱仓储由根在同一只读Native提供。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { CustomerContainerUsageService } from "./customer";
import { CUSTOMER_CONTAINER_USAGE_HTTP } from "./customer-http";
import { CUSTOMER_CONTAINER_USAGE_SERVICE, CustomerContainerUsageController } from "./customer-nest";

type Services = { customerContainerUsage: Pick<CustomerContainerUsageService,"read" | "readIn"> };
type Sources = ConstructorParameters<typeof CustomerContainerUsageService>;
const assets = ["customer-contracts", "customer", "customer-http", "customer-nest", "customer-module", "customer-client"];
const source = "handovers/container-usage";
export const customerContainerUsageModule: SubdomainModuleContribution<Sources, Services, typeof CUSTOMER_CONTAINER_USAGE_HTTP> = {
  id: "customer-container-usage", createServices: sources => ({ customerContainerUsage: new CustomerContainerUsageService(...sources) }),
  http: CUSTOMER_CONTAINER_USAGE_HTTP, permissions: [], openApiSchema: () => undefined, controllers: [CustomerContainerUsageController],
  providers: [{ provide: CUSTOMER_CONTAINER_USAGE_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE], useFactory(service: Services) {
    if (!service.customerContainerUsage) throw new Error("原本人用箱读取尚未装配"); return service.customerContainerUsage;
  } }],
  adminEntry: "admin/orders/index.tsx",
  assets: assets.flatMap(name => [`src/${source}/${name}.ts`, `dist/${source}/${name}.js`, `dist/${source}/${name}.d.ts`]),
};
