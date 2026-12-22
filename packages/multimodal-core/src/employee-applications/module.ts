/** 员工申请复用原执行器、同事务企业成员和平台人员服务，无单独账号库。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { STAFF_HTTP } from "./http";
import { StaffController, STAFF_SERVICE } from "./nest";
import { createStaffServices, type StaffContext } from "./services";
export { createStaffServices, type StaffContext } from "./services";
type Services = ReturnType<typeof createStaffServices>;
export const staffApplicationModule = {
  id:"employee-applications",createServices:createStaffServices,http:STAFF_HTTP,serviceHttp:{},permissions:[],
  openApiSchema(schema: z.ZodTypeAny) {
    const response = STAFF_HTTP.staffDetail.response;
    if (schema === response) return { oneOf: response.options.map(option => coreOpenApiSchema(option)) };
  },
  controllers:[StaffController],
  providers:[{provide:STAFF_SERVICE,inject:[MULTIMODAL_HTTP_SERVICE],useFactory(service: Services) {
    if (!service.staffApplications) throw new Error("缺少员工开户服务");
    return service.staffApplications;
  }}],
  adminEntry:"admin/employee-applications.tsx",
  assets:["admin/employee-applications.tsx","admin/enterprise-accounts.tsx","admin/staff-names.ts","src/employee-applications/README.md",
    ...["contracts","http","module","services","registry","postgres","nest","platform","service","routes","assembly","host","member-change"].flatMap(name => [
      "src/employee-applications/"+name+".ts","dist/employee-applications/"+name+".js","dist/employee-applications/"+name+".d.ts"
    ])]
} as const satisfies SubdomainModuleContribution<StaffContext,Services,typeof STAFF_HTTP>;
