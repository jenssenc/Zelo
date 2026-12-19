/** 与员工申请复用公共人员管理、原账号租约和当前事务。组织和人员查找不另建用户目录。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { multimodalNative, type MultimodalSqlTransaction } from "../postgres";
import { organizationRepository } from "./postgres";
import { EnterpriseOrganizationService, type OrganizationSources } from "./service";

type Unit={id:string;tenantId:string;code:string;name:string;status:string};
export interface OrganizationContext extends Pick<OrganizationSources,"execution"|"directory"|"manager"> {
  userIn(tx:MultimodalSqlTransaction,id:string):Promise<SystemUserRow|undefined>;
  units(tx:MultimodalSqlTransaction):{
    findFirst(input:{where:{id:string;tenantId:string;status:"enabled"};select:{id:true;tenantId:true;code:true;name:true;status:true}}):Promise<Unit|null>
  };
  auditIn(tx:MultimodalSqlTransaction,data:{tenantId:string;userId:string;coreId:"multimodal";targetType:"enterprise_organization";
    targetId:string;operationId:string;revision:number;fingerprint:string;state:"confirmed"}):Promise<void>;
}
export function createOrganizationServices(ctx:OrganizationContext) {
  return {enterpriseOrganization:new EnterpriseOrganizationService({
    execution:ctx.execution,directory:ctx.directory,manager:()=>ctx.manager(),
    userIn:(store,id)=>ctx.userIn(multimodalNative(store),id),
    async organizationIn(store,tenantId,id) {
      const unit=await ctx.units(multimodalNative(store)).findFirst({where:{id,tenantId,status:"enabled"},
        select:{id:true,tenantId:true,code:true,name:true,status:true}});
      return unit?.status==="enabled"?{...unit,status:"enabled"}:undefined;
    },
    repository(store,tenantId) {
      const tx=multimodalNative(store);
      return organizationRepository(tx,tenantId,(v,fingerprint)=>ctx.auditIn(tx,{
        tenantId,userId:v.actorId,coreId:"multimodal",targetType:"enterprise_organization",targetId:v.enterpriseId,
        operationId:v.operationId,revision:v.revision,fingerprint,state:"confirmed"
      }));
    }
  })};
}
