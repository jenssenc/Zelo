/** 评价的静态客户子域贡献。根供给同一已绑定实例；未接数据版本/审计不开放保存。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { CUSTOMER_EVALUATION_HTTP } from "./evaluation-http";
import { CustomerEvaluationController } from "./evaluation-nest";
import type { CustomerEvaluationService } from "./evaluation-service";

export interface CustomerEvaluationModuleContext { readonly customerEvaluations: CustomerEvaluationService }
const files = ["evaluation-contracts", "evaluation-ports", "evaluation-source", "evaluation-service", "evaluation-mysql", "evaluation-services",
  "evaluation-http", "evaluation-nest", "evaluation-module", "evaluation-client"];
export const customerEvaluationModule = {
  id: "communications-customer-evaluations",
  createServices: (context: CustomerEvaluationModuleContext): CustomerEvaluationModuleContext => ({ customerEvaluations: context.customerEvaluations }),
  http: CUSTOMER_EVALUATION_HTTP, permissions: [], controllers: [CustomerEvaluationController], providers: [],
  openApiSchema: () => undefined,
  adminEntry: "admin/communications/index.tsx",
  assets: ["src/communications/customer/README.md", "src/communications/customer/evaluation-schema.sql",
    ...files.flatMap(name => [`src/communications/customer/${name}.ts`, `dist/communications/customer/${name}.js`, `dist/communications/customer/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<CustomerEvaluationModuleContext, CustomerEvaluationModuleContext, typeof CUSTOMER_EVALUATION_HTTP>;
