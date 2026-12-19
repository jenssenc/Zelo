/** 票据增量贡献复用已有服务、后台和客户页面；根层只静态聚合路由、资产及控制器。 */
import type { MultimodalService } from "../service";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { INVOICE_MAINTENANCE_HTTP } from "./customer-maintenance-module-http";
import { InvoiceCustomerMaintenanceController } from "./customer-maintenance-nest";
import { invoiceQuotaOpenApiSchema } from "./quota-openapi";

type Context = Pick<MultimodalService, "invoices">;
const files = ["customer-maintenance-module-http", "customer-maintenance-nest", "customer-maintenance-module", "quota-openapi", "request-maintenance-client", "quota-read", "quota-read-contracts"];
export const invoiceCustomerMaintenanceModule = {
  id: "invoices-customer-maintenance", createServices: (context: Context): Context => ({ invoices: context.invoices }),
  http: INVOICE_MAINTENANCE_HTTP, serviceHttp: {}, permissions: [], openApiSchema: invoiceQuotaOpenApiSchema,
  controllers: [InvoiceCustomerMaintenanceController], providers: [], adminEntry: "admin/invoices/index.tsx",
  assets: files.flatMap(name => [`src/invoices/${name}.ts`, `dist/invoices/${name}.js`, `dist/invoices/${name}.d.ts`])
} as const satisfies SubdomainModuleContribution<Context, Context, typeof INVOICE_MAINTENANCE_HTTP>;
