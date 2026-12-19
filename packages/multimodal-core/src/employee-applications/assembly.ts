/** 统一企业开户与员工办理的原服务实例，不创建会话、权限或跨域事务。站点访客和后台用户分别审计。 */
import type { CoreBusinessAuditInput } from "@rental-os/platform-core-host";
import type { MultimodalSqlTransaction } from "../postgres";
import type { MultimodalCommunicationService } from "../communications/service";
import { createOrganizationServices, type OrganizationContext } from "../enterprise-organization/services";
import { createApplicationServices, type ApplicationContext } from "../portal/account-applications/services";
import { createEmployeeHandoffServices, type Setup } from "../employee-handoffs/services";
import { createStaffServices, type StaffContext } from "./services";
import { createVerificationServices } from "../customer-verification/services";

export interface EnterpriseAccountContext extends Pick<StaffContext,"execution"|"userIn"|"staffIn"> {
  directory:ApplicationContext["directory"];
  customersIn:ApplicationContext["customersIn"];
  communications:MultimodalCommunicationService;
  handovers:Setup["handovers"];
  platform:StaffContext["platform"] & {directory:OrganizationContext["directory"]};
  units:OrganizationContext["units"];
  auditIn(tx:MultimodalSqlTransaction,event:CoreBusinessAuditInput):Promise<void>;
  /** 站点宿主只用已核验的访客范围记录申请，不生成虚拟后台 userId。 */
  auditSiteIn(tx:MultimodalSqlTransaction,event:Omit<Parameters<ApplicationContext["auditIn"]>[1],"actorId">):Promise<void>;
}

export function createEnterpriseAccountServices(ctx:EnterpriseAccountContext) {
  const {execution,platform}=ctx;
  const userIn:StaffContext["userIn"]=(tx,id)=>ctx.userIn(tx,id);
  const auditIn:EnterpriseAccountContext["auditIn"]=(tx,event)=>ctx.auditIn(tx,event);
  const common={execution,userIn,auditIn};
  return {
    ...createVerificationServices(common),
    ...createStaffServices({...common,platform,units:tx=>ctx.units(tx),staffIn:(tx,tenant,ids)=>ctx.staffIn(tx,tenant,ids)}),
    ...createOrganizationServices({...common,directory:platform.directory,
      manager:()=>platform.invitations.currentInvitationManager(),units:tx=>ctx.units(tx)}),
    ...createEmployeeHandoffServices({execution,communications:ctx.communications,handovers:ctx.handovers}),
    ...createApplicationServices({execution,userIn,directory:ctx.directory,customersIn:(tx,tenant,ids)=>ctx.customersIn(tx,tenant,ids),
      linkAuditIn:(tx,event)=>auditIn(tx,{...event,coreId:"multimodal",targetType:"customer_link"}),
      auditIn(tx,{actorId,...event}) {
        if(actorId===null) return ctx.auditSiteIn(tx,event);
        const {applicationNo,...fields}=event;
        return auditIn(tx,{...fields,coreId:"multimodal",targetId:applicationNo,targetType:"portal_application",userId:actorId});
      }
    })
  };
}
export type EnterpriseAccountServices=ReturnType<typeof createEnterpriseAccountServices>;
