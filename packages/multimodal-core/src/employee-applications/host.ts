/** 公共人员服务属于宿主。这里只适配已登记的租户角色和原事务，禁止回落根连接或以当前操作员替代受邀者。 */
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction, PlatformCoreUsers } from "@rental-os/platform-core-host";
import type { PlatformManagementService } from "@rental-os/platform-server/management";
import type { CoreAccessService } from "@rental-os/core-host";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import type { EnterpriseAccountContext } from "./assembly";
import type { StaffRole } from "./contracts";
import type { StaffPlatform } from "./platform";
import type { z } from "zod";

type AccountHost=Omit<EnterpriseAccountContext,"execution"|"communications"|"directory"|"handovers">;
type Transaction=PlatformCoreTransaction;
type OrganizationUnitProjection={tenantId:string;id:string;code:string;name:string;status:string};
type Dependencies<Tx extends Transaction>={
  /** 宿主用原生成客户端分别执行两个固定投影，不要求 Prisma 泛型 delegate 实现自定义重载。 */
  staff(tx:Tx,input:{
    where:{tenantId:string;isSaasAdmin:false} & ({id:{in:string[]}} | {account:string;displayName:string;organizationId:string;
      isActive:true;mustChangePassword:false;isPlatformAdmin:false});
    select:{tenantId:true;id:true;displayName:true;isActive:true;mustChangePassword:true;isSaasAdmin:true};
  }):PromiseLike<Awaited<ReturnType<AccountHost["staffIn"]>>>;
  customers(tx:Tx,input:{
    where:{tenantId:string;id:{in:string[]};isSaasAdmin:false};
    select:{tenantId:true;id:true;displayName:true;account:true;phone:true;createdAt:true;isActive:true;mustChangePassword:true;isSaasAdmin:true};
  }):PromiseLike<Awaited<ReturnType<AccountHost["customersIn"]>>>;
  /** 宿主在原事务内按窄投影核对启用组织，不让 Core 直接持有平台表委托。 */
  findOrganizationUnit(tx:Tx,input:{where:{id:string;tenantId:string}}):PromiseLike<OrganizationUnitProjection|null>;
  /** 必须返回传入 Native 本身，不能另开事务。 */
  transaction(native:MultimodalSqlTransaction):Tx;
  users:PlatformCoreUsers<Tx>;
  audit:Pick<PlatformCoreBusinessAudit<Tx>,"recordCoreBusinessReceipt">;
  auditSiteIn(tx:Tx,event:Parameters<AccountHost["auditSiteIn"]>[1]):Promise<void>;
  personnel():Pick<PlatformManagementService,"listRoles"|"listUsers"|"listOrganizations">;
  invitations():StaffPlatform["invitations"];
  management():Pick<CoreAccessService,"changeMemberAssignment"|"readMemberAssignmentOperation">;
  memberAssignment:StaffPlatform["core"]["memberAssignment"];
  roleId(tenant:string,role:z.infer<typeof StaffRole>):string|undefined;
};

export function createEnterpriseAccountHost<Tx extends Transaction>(input:Dependencies<Tx>):AccountHost {
  const transaction=(native:MultimodalSqlTransaction)=>{
    const tx=input.transaction(native);
    if(!Object.is(tx,native) || "$transaction" in tx) throw new MultimodalError("denied","账号核对须使用原业务事务");
    return tx;
  };
  return {
    userIn:(native,id)=>input.users.findUserById(id,transaction(native)),
    async customersIn(native,tenantId,ids) {
      if(!ids.length || ids.length>100) throw new MultimodalError("denied","仅可核对本企业已关联的客户账号");
      return input.customers(transaction(native),{where:{tenantId,id:{in:ids},isSaasAdmin:false},
        select:{tenantId:true,id:true,displayName:true,account:true,phone:true,createdAt:true,isActive:true,mustChangePassword:true,isSaasAdmin:true}});
    },
    async staffIn(native,tenantId,ids) {
      if(!Array.isArray(ids)){
        if(!ids.account.trim() || !ids.displayName.trim() || !ids.organizationId)
          throw new MultimodalError("denied","须核对本组织与原账号");
        return input.staff(transaction(native),{where:{tenantId,isSaasAdmin:false,isPlatformAdmin:false,isActive:true,
          mustChangePassword:false,organizationId:ids.organizationId,account:ids.account,displayName:ids.displayName},
          select:{tenantId:true,id:true,displayName:true,isActive:true,mustChangePassword:true,isSaasAdmin:true}});
      }
      if(!ids.length || ids.length>100) throw new MultimodalError("denied","仅可核对本企业在岗人员");
      return input.staff(transaction(native),{where:{tenantId,id:{in:ids},isSaasAdmin:false},
        select:{tenantId:true,id:true,displayName:true,isActive:true,mustChangePassword:true,isSaasAdmin:true}});
    },
    auditIn:(native,event)=>input.audit.recordCoreBusinessReceipt(transaction(native),event),
    auditSiteIn:(native,event)=>input.auditSiteIn(transaction(native),event),
    units(native) {
      const tx=transaction(native);
      return {async findFirst({where:{id,tenantId}}) {
        const unit=await input.findOrganizationUnit(tx,{where:{id,tenantId}});
        if(!unit || unit.status!=="enabled" || unit.tenantId!==tenantId || unit.id!==id) return null;
        return {tenantId,id,code:unit.code,name:unit.name,status:unit.status};
      }};
    },
    platform:{
      directory:{
        listOrganizations:tenant=>input.personnel().listOrganizations(tenant),
        listUsers:tenant=>input.personnel().listUsers(tenant)
      },
      roles:{listRoles:tenant=>input.personnel().listRoles(tenant)},
      roleId:(tenant,role)=>input.roleId(tenant,role),
      invitations:{
        currentInvitationManager:()=>input.invitations().currentInvitationManager(),
        checkEmail:email=>input.invitations().checkEmail(email),
        send:body=>input.invitations().send(body),
        readBindingByKey:key=>input.invitations().readBindingByKey(key)
      },
      core:{
        memberAssignment:query=>input.memberAssignment(query),
        changeMemberAssignment:(actor,body)=>input.management().changeMemberAssignment(actor,body),
        readMemberAssignmentOperation:(actor,query)=>input.management().readMemberAssignmentOperation(actor,query)
      }
    }
  };
}
