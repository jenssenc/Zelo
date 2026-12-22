/** 与员工申请复用公共人员管理、原账号租约和当前事务。组织和人员查找不另建用户目录。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { ORGANIZATION_HTTP as HTTP } from "./http";
import type { EnterpriseOrganizationService } from "./service";
import { createOrganizationServices, type OrganizationContext } from "./services";
export { createOrganizationServices, type OrganizationContext } from "./services";
export const ENTERPRISE_ORGANIZATION_SERVICE=Symbol("multimodal.enterprise-organization");
const SERVICE=ENTERPRISE_ORGANIZATION_SERVICE;
@Controller("cores/multimodal")
export class OrganizationController {
  constructor(@Inject(SERVICE) private readonly service:EnterpriseOrganizationService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal:MultimodalHttpPrincipalSource) {}
  @Get(HTTP.organizationOptions.path) @Header("Cache-Control","no-store")
  options(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      HTTP.organizationOptions.query.parse(query);
      return this.service.options(p,HTTP.organizationOptions.params.parse(params).enterpriseId);
    });
  }
  @Post(HTTP.confirmOrganization.path) @HttpCode(200) @Header("Cache-Control","no-store")
  confirm(@Param() params:unknown,@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.confirm(p,HTTP.confirmOrganization.params.parse(params).enterpriseId,input));
  }
  @Get(HTTP.organizationReceipt.path) @Header("Cache-Control","no-store")
  receipt(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      HTTP.organizationReceipt.query.parse(query);
      const scope=HTTP.organizationReceipt.params.parse(params);
      return this.service.lookup(p,scope.enterpriseId,scope.operationId);
    });
  }
  @Post(HTTP.administratorCandidate.path) @HttpCode(200) @Header("Cache-Control","no-store")
  administrator(@Param() params:unknown,@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.administrator(p,HTTP.administratorCandidate.params.parse(params).enterpriseId,input));
  }
}
type Services=ReturnType<typeof createOrganizationServices>;
export const enterpriseOrganizationModule={
  id:"enterprise-organization",createServices:createOrganizationServices,http:HTTP,serviceHttp:{},permissions:[],
  openApiSchema:()=>undefined,controllers:[OrganizationController],
  providers:[{provide:SERVICE,inject:[MULTIMODAL_HTTP_SERVICE],useFactory(s:Services){
    if(!s.enterpriseOrganization) throw new Error("缺少企业组织核定服务");
    return s.enterpriseOrganization;
  }}],
  adminEntry:"admin/enterprise-organization.tsx",
  assets:["admin/enterprise-organization.tsx","src/enterprise-organization/README.md",
    ...["contracts","http","module","services","postgres","service"].flatMap(name=>[
      "src/enterprise-organization/"+name+".ts","dist/enterprise-organization/"+name+".js","dist/enterprise-organization/"+name+".d.ts"
    ])]
} as const satisfies SubdomainModuleContribution<OrganizationContext,Services,typeof HTTP>;
