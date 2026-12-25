/** 浏览器及 OpenAPI 只加载无宿主依赖的 HTTP 合同。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { OperationsEnterpriseProfile, SupervisionInbox, SupervisionInboxQuery, WorkplaceScope } from "./contracts";

export const WORKSPACE_HTTP = {
  supervisionInbox:{method:"GET",path:"enterprise-workspaces/supervision",
    permission:"reporting:read",purpose:"business",startsNewBusiness:false,audience:"operator",
    summary:"按监管范围、签发日及回复期限查询说明事项、轮次和待复核数量",query:SupervisionInboxQuery,response:SupervisionInbox},
  operationsEnterpriseProfile:{method:"GET",path:"enterprise-workspaces/profiles/:enterpriseId",
    permission:"platform-operations:read",purpose:"business",startsNewBusiness:false,audience:"operator",
    summary:"按独立运营范围查阅企业登记资料",params:z.object({enterpriseId:Id}).strict(),
    query:z.object({}).strict(),response:OperationsEnterpriseProfile},
  currentWorkplaces:{method:"GET",path:"enterprise-workspaces",permission:"enterprise:read",purpose:"business",
    startsNewBusiness:false,audience:"operator",summary:"读取本人当前有效企业岗位",query:z.object({}).strict(),response:WorkplaceScope}
} as const satisfies Record<string,SubdomainHttpRoute>;
