/** 原受理凭据的静态子域贡献；服务工厂、纯HTTP、Nest及资产分开，普通详情沿既有订单页面。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import { OrderAcceptanceParams, OrderAcceptanceQuery, OrderAcceptanceView } from "./acceptance-contracts";
import { ORDER_ACCEPTANCE_HTTP } from "./acceptance-http";
import { ORDER_ACCEPTANCE_SERVICE, OrderAcceptanceController } from "./acceptance-nest";
import { createOrderAcceptanceServices, type OrderAcceptanceModuleContext, type OrderAcceptanceModuleServices } from "./acceptance-services";
export { createOrderAcceptanceServices, type OrderAcceptanceModuleContext, type OrderAcceptanceModuleServices } from "./acceptance-services";
const files = ["acceptance-contracts", "acceptance", "acceptance-http", "acceptance-services", "acceptance-nest", "acceptance-module"];
export const orderAcceptanceModule: SubdomainModuleContribution<OrderAcceptanceModuleContext, OrderAcceptanceModuleServices, typeof ORDER_ACCEPTANCE_HTTP> = {
  id: "order-acceptance", createServices: createOrderAcceptanceServices, http: ORDER_ACCEPTANCE_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: schema => [OrderAcceptanceParams, OrderAcceptanceQuery, OrderAcceptanceView].some(item => item === schema) ? coreOpenApiSchema(schema) : undefined,
  controllers: [OrderAcceptanceController], providers: [{ provide: ORDER_ACCEPTANCE_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(services: OrderAcceptanceModuleServices) { if (!services.orderAcceptance) throw new Error("原订单受理读取尚未装配"); return services.orderAcceptance; } }],
  adminEntry: "admin/orders/index.tsx",
  assets: [...files.flatMap(name => ["src/orders/" + name + ".ts", "dist/orders/" + name + ".js", "dist/orders/" + name + ".d.ts"]), "admin/orders/acceptance.tsx"]
};
