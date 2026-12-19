/** 短信领域入口贡献只引用根已创建服务；缺实例、收据或当前来源由宿主处理，不创建事务或运行器。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import type { MultimodalSmsService } from "./service";
import { MULTIMODAL_SMS_DELIVERY_HTTP } from "./module-http";
import { SmsDeliveryController } from "./nest";

export interface SmsDeliveryModuleContext { readonly smsDelivery: MultimodalSmsService }
const modules = ["module-http", "nest", "module"];
export const smsDeliveryModule = {
  id: "communications-sms-delivery",
  createServices: (context: SmsDeliveryModuleContext): SmsDeliveryModuleContext => ({ smsDelivery: context.smsDelivery }),
  http: MULTIMODAL_SMS_DELIVERY_HTTP,
  serviceHttp: {},
  permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [SmsDeliveryController],
  providers: [],
  adminEntry: "admin/communications/delivery/index.tsx",
  assets: ["src/communications/delivery/README.md",
    ...modules.flatMap(name => [`src/communications/delivery/${name}.ts`, `dist/communications/delivery/${name}.js`, `dist/communications/delivery/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<SmsDeliveryModuleContext, SmsDeliveryModuleContext, typeof MULTIMODAL_SMS_DELIVERY_HTTP>;
