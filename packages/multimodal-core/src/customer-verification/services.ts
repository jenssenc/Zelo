/** 账户与附件共用同一审核服务，宿主在连接原文件时提供准确版本持有能力。 */
import type { CoreBusinessAuditInput } from "@rental-os/platform-core-host";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { multimodalNative, type MultimodalSqlTransaction } from "../postgres";
import { CustomerVerificationService, type VerificationDependencies } from "./service";
import { verificationRepository } from "./postgres";
export interface VerificationContext extends Pick<VerificationDependencies,"execution"|"files"> {
  userIn(tx:MultimodalSqlTransaction,id:string):Promise<SystemUserRow|undefined>;
  auditIn(tx:MultimodalSqlTransaction,event:CoreBusinessAuditInput):Promise<void>;
}
export function createVerificationServices(ctx:VerificationContext) {
  return {customerVerification:new CustomerVerificationService({
    execution:ctx.execution,native:multimodalNative,files:ctx.files,repository:verificationRepository,
    reviewerIn:async(tx,tenant,id)=>{
      const u=await ctx.userIn(tx,id);
      return !!u && u.tenantId===tenant && u.id===id && u.isActive && !u.isSaasAdmin && !u.mustChangePassword
        && u.dataScope==="all" && hasEffectivePermission(u.permissions,"multimodal:onboarding:review")
        && hasEffectivePermission(u.permissions,"multimodal:customer-verification:review");
    },
    auditIn:(tx,v,fingerprint)=>ctx.auditIn(tx,{tenantId:v.tenantId,userId:v.actorId,coreId:"multimodal",targetType:"customer_verification",
      targetId:v.partyId,revision:v.revision,operationId:v.operationId,state:v.state,fingerprint})
  })};
}
