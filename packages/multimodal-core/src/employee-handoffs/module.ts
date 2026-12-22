/** 同租户原岗位与原工单定位。在分页前排除已关闭、已接替和其他企业的责任。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { EMPLOYEE_HANDOFF_HTTP as HTTP } from "./http";
import { createEmployeeHandoffServices, type Setup } from "./services";
export { createEmployeeHandoffServices } from "./services";

export const EMPLOYEE_HANDOFF_SERVICE=Symbol("multimodal.employee-handoff");
const SERVICE=EMPLOYEE_HANDOFF_SERVICE;
@Controller("cores/multimodal")
export class EmployeeHandoffController {
  constructor(@Inject(SERVICE) private readonly service:Services["employeeHandoffs"],
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal:MultimodalHttpPrincipalSource) {}
  @Get(HTTP.employeeStationTasks.path) @Header("Cache-Control","no-store")
  tasks(@Param() params:unknown,@Query() query:Record<string,unknown>) {
    const {memberRevision}=query;
    return invokeMultimodalHttp(this.principal,p=>this.service.stationTasks(p,HTTP.employeeStationTasks.params.parse(params).enterpriseId,
      {...query,memberRevision:typeof memberRevision==="string" && /^[1-9][0-9]*$/.test(memberRevision)?Number(memberRevision):memberRevision}));
  }
  @Get(HTTP.employeeHandoffList.path) @Header("Cache-Control","no-store")
  list(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.page(p,HTTP.employeeHandoffList.params.parse(params).enterpriseId,query));
  }
  @Post(HTTP.employeeHandoff.path) @HttpCode(200) @Header("Cache-Control","no-store")
  transfer(@Param() params:unknown,@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.transfer(p,HTTP.employeeHandoff.params.parse(params).enterpriseId,input));
  }
  @Get(HTTP.employeeHandoffReceipt.path) @Header("Cache-Control","no-store")
  lookup(@Param() params:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      const {enterpriseId,operationId}=HTTP.employeeHandoffReceipt.params.parse(params);
      return this.service.lookup(p,enterpriseId,operationId);
    });
  }
}
type Services=ReturnType<typeof createEmployeeHandoffServices>;
export const employeeHandoffModule={
  id:"employee-handoffs",createServices:createEmployeeHandoffServices,http:HTTP,serviceHttp:{},permissions:[],
  openApiSchema:()=>undefined,controllers:[EmployeeHandoffController],
  providers:[{provide:SERVICE,inject:[MULTIMODAL_HTTP_SERVICE],useFactory(s:Services){
    if(!s.employeeHandoffs)throw new Error("尚未接入原企业工单移交");
    return s.employeeHandoffs;
  }}],
  adminEntry:"admin/employee-handoffs.tsx",
  assets:["admin/employee-handoffs.tsx","admin/member-stations.tsx","admin/member-queues.tsx","src/employee-handoffs/README.md",...["contracts","http","service","module","services","station","station-contracts"].flatMap(n=>[
    "src/employee-handoffs/"+n+".ts","dist/employee-handoffs/"+n+".js","dist/employee-handoffs/"+n+".d.ts"
  ])]
} as const satisfies SubdomainModuleContribution<Setup,Services,typeof HTTP>;
