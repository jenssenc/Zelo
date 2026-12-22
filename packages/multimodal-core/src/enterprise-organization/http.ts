/** 浏览器使用无宿主依赖的合同。精确账号只在请求体中传递。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { OrganizationLookup, OrganizationOptions, ConfirmOrganization, OrganizationReceipt,
  AdministratorSearch, AdministratorCandidate } from "./contracts";

const params=z.object({enterpriseId:Id}).strict();
const base={permission:"onboarding:activate",purpose:"business",startsNewBusiness:false,audience:"operator",params} as const;
const path="enterprises/:enterpriseId/organization";
export const ORGANIZATION_HTTP={
  organizationOptions:{...base,method:"GET",path,summary:"核对物流企业和授权组织",query:z.object({}).strict(),response:OrganizationOptions},
  confirmOrganization:{...base,method:"POST",path,summary:"核定企业任职组织",startsNewBusiness:true,body:ConfirmOrganization,response:OrganizationReceipt},
  organizationReceipt:{...base,method:"GET",path:path+"/operations/:operationId",summary:"读取原企业组织核定结果",
    params:params.extend({operationId:Id}),query:z.object({}).strict(),response:OrganizationLookup},
  administratorCandidate:{...base,method:"POST",path:path+"/administrator",summary:"根据准确登录账号核对首位管理员",
    body:AdministratorSearch,response:AdministratorCandidate}
} as const satisfies Record<string,SubdomainHttpRoute>;
