/** 员工申请复用原执行器、同事务企业成员和平台人员服务，无单独账号库。 */
import { multimodalNative, type MultimodalSqlTransaction } from "../postgres";
import type { MultimodalExecution } from "../service";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { OrganizationContext } from "../enterprise-organization/services";
import { staffRepository } from "./postgres";
import { StaffPlatformAccess, type StaffPlatform } from "./platform";
import { StaffApplicationService } from "./service";

export interface StaffContext {
  execution: MultimodalExecution;
  platform: StaffPlatform;
  staffIn(tx:MultimodalSqlTransaction,tenantId:string,ids:string[]|{organizationId:string;account:string;displayName:string}):Promise<Pick<SystemUserRow,
    "id"|"tenantId"|"displayName"|"isActive"|"mustChangePassword"|"isSaasAdmin">[]>;
  units: OrganizationContext["units"];
  userIn(tx: MultimodalSqlTransaction,id: string): Promise<SystemUserRow | undefined>;
  auditIn(tx: MultimodalSqlTransaction, data: { coreId:"multimodal";tenantId:string;userId:string;targetType:"staff_request";
    targetId:string;operationId:string;revision:number;fingerprint:string;state:string }): Promise<void>;
}
export function createStaffServices(context: StaffContext) {
  return { staffApplications: new StaffApplicationService({
    execution:context.execution, platform:new StaffPlatformAccess(context.platform),
    userIn:(store,id) => context.userIn(multimodalNative(store),id),
    staffIn:(store,tenantId,ids)=>context.staffIn(multimodalNative(store),tenantId,ids),
    async organizationEnabledIn(store,tenantId,id) {
      const unit=await context.units(multimodalNative(store)).findFirst({where:{tenantId,id,status:"enabled"},
        select:{tenantId:true,id:true,name:true,code:true,status:true}});
      return unit?.tenantId===tenantId && unit.id===id && unit.status==="enabled";
    },
    repository(store,tenantId) {
      const tx = multimodalNative(store);
      return staffRepository(tx,tenantId,(v,fingerprint) => context.auditIn(tx,{coreId:"multimodal",tenantId,userId:v.actorId,
        targetType:"staff_request",targetId:v.id,operationId:v.operationId,revision:v.revision,fingerprint,state:v.state}));
    }
  }) };
}
