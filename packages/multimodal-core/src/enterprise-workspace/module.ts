/** 无调用方指定的用户、企业或租户参数。沿现有企业读取权限和登录事务，不创建新权限。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalExecution, MultimodalService } from "../service";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { WORKSPACE_HTTP } from "./http";
import { createWorkspaceServices, type EnterpriseWorkspaceService } from "./service";

export function currentWorkplaces(service: EnterpriseWorkspaceService, principal: CorePrincipal, input: unknown) {
  WORKSPACE_HTTP.currentWorkplaces.query.parse(input);
  return service.current(principal);
}
const SERVICE = Symbol("multimodal.workplaces");
@Controller("cores/multimodal")
export class EnterpriseWorkspaceController {
  constructor(@Inject(SERVICE) private readonly service: EnterpriseWorkspaceService,
    @Inject(MULTIMODAL_HTTP_SERVICE) private readonly root: Pick<MultimodalService,"reporting">,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(WORKSPACE_HTTP.supervisionInbox.path) @Header("Cache-Control","no-store")
  supervision(@Query() input: unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      const params={...(input as Record<string,unknown>)};
      for(const name of ["offset","limit"]) {
        const value=params[name];
        if(typeof value==="string" && /^(0|[1-9][0-9]*)$/.test(value))params[name]=Number(value);
      }
      return this.root.reporting.supervisionInbox(p,WORKSPACE_HTTP.supervisionInbox.query.parse(params));
    });
  }
  @Get(WORKSPACE_HTTP.currentWorkplaces.path) @Header("Cache-Control","no-store")
  current(@Query() input: unknown) {
    return invokeMultimodalHttp(this.principal,p=>currentWorkplaces(this.service,p,input));
  }
  @Get(WORKSPACE_HTTP.operationsEnterpriseProfile.path) @Header("Cache-Control","no-store")
  profile(@Param() params: unknown, @Query() input: unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      const route=WORKSPACE_HTTP.operationsEnterpriseProfile;
      route.query.parse(input);
      return this.service.profile(p,route.params.parse(params).enterpriseId);
    });
  }
}
type Services=ReturnType<typeof createWorkspaceServices>;
export const enterpriseWorkspaceModule = {
  id:"enterprise-workspace",createServices:createWorkspaceServices,http:WORKSPACE_HTTP,permissions:[],serviceHttp:{},
  openApiSchema:()=>undefined,controllers:[EnterpriseWorkspaceController],
  providers:[{provide:SERVICE,inject:[MULTIMODAL_HTTP_SERVICE],useFactory(s:Services){
    if(!s.enterpriseWorkspace) throw new Error("缺少当前企业岗位读取服务");
    return s.enterpriseWorkspace;
  }}],
  adminEntry:"admin/enterprise-workspace.tsx",
  assets:["admin/enterprise-workspace.tsx","admin/workplace-overview.tsx","src/enterprise-workspace/README.md",...["contracts","http","service","module"].flatMap(name=>[
    "src/enterprise-workspace/"+name+".ts","dist/enterprise-workspace/"+name+".js","dist/enterprise-workspace/"+name+".d.ts"
  ])]
} as const satisfies SubdomainModuleContribution<{execution:MultimodalExecution},Services,typeof WORKSPACE_HTTP>;
