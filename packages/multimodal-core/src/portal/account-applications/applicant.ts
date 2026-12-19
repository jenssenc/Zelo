/** 已登录客户沿原 Auth、Core 准入和本人权限递件。提供申请权，不产生企业岗位或货主成员资格。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import { ApplicantAccess, ApplicantSubmission, SubmitAccountApplication } from "./contracts";
import type { IntakeRepository } from "./postgres";
import { carrierOpeningIn,customerOpeningIn } from "./opening";
import { InvalidApplicationInput, myApplicationsIn, readApplicationIn, readApplicantVersionIn, submitApplicationIn, type SiteIntake } from "./service";

const denied=()=>new MultimodalError("denied","请使用提交申请的本人账号");
export function applicantPartition(ref:string) {
  return createHash("sha256").update(JSON.stringify(["application-storage",ref])).digest("hex");
}
export function createApplicantService(execution:MultimodalExecution,
  repository:(store:MultimodalRepository,tenantId:string)=>IntakeRepository) {
  function run<T>(principal:CorePrincipal,action:"read"|"submit"|"check",
    work:(scope:SiteIntake,store:MultimodalRepository,manage:boolean)=>Promise<T>) {
    if(principal.audience!=="client")throw denied();
    const write=action==="submit",applicantId=PlatformId.parse(principal.subjectId),tenantId=PlatformId.parse(principal.tenantId);
    const visitorRef="client:"+createHash("sha256").update(JSON.stringify([tenantId,applicantId])).digest("hex");
    const manage=write || action==="check";
    return execution.run({principal,permission:manage?"profile:manage":"profile:read",
      purpose:"business",write,startsNewBusiness:manage},async(store,a)=>{
      async function assertCurrent(intent:"read"|"submit") {
        if(a.tenantId!==tenantId || a.userId!==applicantId || !a.profilePermissions?.includes("profile:read")
          || intent==="submit" && (!manage || !a.profilePermissions.includes("profile:manage")))throw denied();
        await a.revalidate?.();
      }
      await assertCurrent(manage?"submit":"read");
      const out=await work({tenantId,visitorRef,applicantId,repo:repository(store,tenantId),assertCurrent},
        store,!!a.profilePermissions?.includes("profile:manage"));
      await assertCurrent(manage?"submit":"read");
      return out;
    });
  }
  return {
    async access(p:CorePrincipal) {
      // 进度包含当前开通资料，始终要求当前业务读权。新业务未开放时仍可查原件。
      let submit=false;
      try {submit=await run(p,"check",async()=>true);} catch { /* 精确写授权缺失时仅显示查询。 */ }
      return run(p,"read",async(scope,_,manage)=>ApplicantAccess.parse({
        read:true,submit:submit && manage,partition:applicantPartition(scope.visitorRef)
      }));
    },
    page:(p:CorePrincipal,after?:string)=>run(p,"read",scope=>myApplicationsIn(scope,after)),
    submit:(p:CorePrincipal,input:unknown)=>run(p,"submit",async scope=>{
      const body=SubmitAccountApplication.parse(input);
      try {
        const value=await submitApplicationIn(scope,body);
        if("status" in value)return value;
        return ApplicantSubmission.parse({status:"recorded",operationId:body.operationId,value});
      } catch(e) {
        // 仅写入前已明确拒收的资料允许改正。其余异常回滚，客户端保留原号。
        if(e instanceof InvalidApplicationInput)return ApplicantSubmission.parse({status:"invalid"});
        throw e;
      }
    }),
    progress:(p:CorePrincipal,op:string)=>run(p,"read",(scope,store)=>
      readApplicationIn(scope,Id.parse(op),row=>carrierOpeningIn(store,row),row=>customerOpeningIn(store,row,p.subjectId))),
    version:(p:CorePrincipal,op:string,revision:number)=>run(p,"read",scope=>
      readApplicantVersionIn(scope,Id.parse(op),Revision.parse(revision)))
  };
}
