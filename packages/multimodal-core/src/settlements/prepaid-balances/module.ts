/** 余款子域静态贡献原服务、HTTP、后台及包资产；业务仍校验完整最终义务的跨字段合同。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { FinalPrepaidBasis } from "./contracts";
import { MULTIMODAL_PREPAID_BALANCE_HTTP } from "./module-http";
import { PrepaidBalanceController } from "./nest";
import { createPrepaidBalanceServices, type PrepaidBalanceModuleContext, type PrepaidBalanceModuleServices } from "./services";

function prepaidOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  // 只处理本域同源路由的schema，不能提前接管根统一收据或其他领域的跨字段投影。
  if (!Object.values(MULTIMODAL_PREPAID_BALANCE_HTTP).some(route => route.response === schema)) return undefined;
  const cache = new Map<z.ZodTypeAny, z.ZodTypeAny>();
  function project(value: z.ZodTypeAny): z.ZodTypeAny {
    const saved = cache.get(value); if (saved) return saved;
    let result = value;
    if (value === FinalPrepaidBasis) result = FinalPrepaidBasis.innerType().describe(
      "原费用与预付款集合均须唯一；完整最终义务须有确认时间和最终含税金额，租户、企业、客户及合同准确一致。运行时仍执行原跨字段校验。"
    );
    else if (value instanceof z.ZodObject) {
      const fields = Object.fromEntries(Object.entries(value.shape as Record<string, z.ZodTypeAny>).map(([key, child]) => [key, project(child)]));
      if (Object.entries(fields).some(([key, child]) => child !== value.shape[key])) result = value.extend(fields);
    } else if (value instanceof z.ZodArray) {
      const child = project(value.element); if (child !== value.element) result = new z.ZodArray({ ...value._def, type: child });
    } else if (value instanceof z.ZodOptional || value instanceof z.ZodNullable || value instanceof z.ZodDefault) {
      const child = project(value._def.innerType);
      if (child !== value._def.innerType) result = value instanceof z.ZodOptional ? new z.ZodOptional({ ...value._def, innerType: child })
        : value instanceof z.ZodNullable ? new z.ZodNullable({ ...value._def, innerType: child }) : new z.ZodDefault({ ...value._def, innerType: child });
    } else if (value instanceof z.ZodUnion) {
      const children = value.options.map(project);
      if (children.some((child: z.ZodTypeAny, index: number) => child !== value.options[index])) result = new z.ZodUnion({ ...value._def, options: children });
    } else if (value instanceof z.ZodDiscriminatedUnion) {
      const children = value.options.map(project);
      if (children.some((child: z.ZodTypeAny, index: number) => child !== value.options[index])) {
        const options = children as [z.ZodDiscriminatedUnionOption<string>, ...z.ZodDiscriminatedUnionOption<string>[]];
        const union = z.discriminatedUnion(value.discriminator, options);
        result = value.description ? union.describe(value.description) : union;
      }
    }
    // 未登记的effect保持原样，仍由公共转换器拒绝；此处只为已知最终义务提供文档投影。
    cache.set(value, result); return result;
  }
  const projected = project(schema);
  return projected === schema ? undefined : { ...coreOpenApiSchema(projected), "x-multimodal-final-prepaid-basis-consistency": true };
}
const modules = ["assessment", "authority", "client", "contracts", "customer-contracts", "funds", "http", "index", "integrity", "postgres",
  "operations", "ports", "refund", "service", "services", "module", "module-http", "nest"];
export const prepaidBalanceModule = {
  id: "finance-prepaid-balances", createServices: createPrepaidBalanceServices,
  http: MULTIMODAL_PREPAID_BALANCE_HTTP as typeof MULTIMODAL_PREPAID_BALANCE_HTTP, serviceHttp: {}, permissions: [], openApiSchema: prepaidOpenApiSchema,
  controllers: [PrepaidBalanceController], providers: [], adminEntry: "admin/settlements/prepaid-balances.tsx",
  assets: ["admin/settlements/prepaid-balances.tsx", "admin/settlements/prepaid-operation.ts", "src/settlements/prepaid-balances/README.md",
    ...modules.flatMap(name => [`src/settlements/prepaid-balances/${name}.ts`, `dist/settlements/prepaid-balances/${name}.js`, `dist/settlements/prepaid-balances/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<PrepaidBalanceModuleContext, PrepaidBalanceModuleServices, typeof MULTIMODAL_PREPAID_BALANCE_HTTP>;
