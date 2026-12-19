/** 原站点和后台服务共享收件仓储，访客范围仅由受控宿主提供。 */
import { z } from "zod";
import { createPostgresMultimodalRepository, lockMultimodalTenant, multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalExecution } from "../../service";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import type { MultimodalDirectoryService } from "../../directory";
import { base } from "./http";
import { createApplicantService } from "./applicant";
import { ApplicantAccess } from "./contracts";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { AccountProgress, ApplicantProgress, ApplicantVersion, ExistingApplication, MyApplications, SubmitAccountApplication } from "./contracts";
import { carrierOpeningIn } from "./opening";
import { accountRepository } from "./postgres";
import { MemberLinkService } from "./member-links";
import { linkStore } from "./link-store";
import { customerRegistrationQueue, registrationStore } from "./registration";
import { AccountReviewService, myApplicationsIn, readApplicantVersionIn, readApplicationIn, submitApplicationIn } from "./service";
import { customerAccountSources, customerAccounts, type ClientDirectoryIdentity } from "./customer-accounts";
import { OrganizationMemberService } from "./organization-members";
export interface ApplicationContext {
  linkAuditIn(tx:MultimodalSqlTransaction,event:{tenantId:string;userId:string;operationId:string;targetId:string;
    revision:number;state:string;fingerprint:string}):Promise<void>;
  customersIn(tx:MultimodalSqlTransaction,tenantId:string,ids:string[]):Promise<ClientDirectoryIdentity[]>;
  execution:MultimodalExecution;
  directory:Pick<MultimodalDirectoryService,"assertReceipt"|"assertReadIn"|"matchEnterprise">;
  userIn(tx:MultimodalSqlTransaction,id:string):Promise<SystemUserRow|undefined>;
  auditIn(tx:MultimodalSqlTransaction,event:{tenantId:string;operationId:string;actorId:string|null;applicationNo:string;
    revision:number;state:string;fingerprint:string}):Promise<void>;
}
function repository(ctx:ApplicationContext,tx:MultimodalSqlTransaction,tenantId:string) {
  return accountRepository(tx,tenantId,(v,fingerprint)=>ctx.auditIn(tx,{tenantId,fingerprint,actorId:v.reviewer??v.applicantId??null,
    operationId:v.operationId,applicationNo:v.applicationNo,revision:v.revision,state:v.state}));
}
export const SITE_APPLICATIONS = {
  access:{method:"GET",path:"public/"+base+"/access",response:ApplicantAccess},
  submit:{method:"POST",path:"public/"+base,body:SubmitAccountApplication,response:z.union([AccountProgress,ExistingApplication])},
  mine:{method:"GET",path:"public/"+base,query:z.object({after:Id.optional()}).strict(),response:MyApplications},
  version:{method:"GET",path:"public/"+base+"/operations/:operationId/versions/:revision",
    params:z.object({operationId:Id,revision:Revision}).strict(),response:ApplicantVersion},
  progress:{method:"GET",path:"public/"+base+"/operations/:operationId",params:z.object({operationId:Id}).strict(),response:ApplicantProgress}
} as const;
export type VerifiedSite={tenantId:string;visitorRef:string;tx:MultimodalSqlTransaction;assertCurrent(action:"read"|"submit"):Promise<void>};
export function createApplicationServices(ctx:ApplicationContext) {
  async function site(scope:VerifiedSite,action:"submit"|"read"){
    const tenantId=PlatformId.parse(scope.tenantId),visitorRef=PlatformId.parse(scope.visitorRef);
    await scope.assertCurrent(action);
    await lockMultimodalTenant(scope.tx,tenantId,action==="submit");
    return {tenantId,visitorRef,repo:repository(ctx,scope.tx,tenantId),assertCurrent:scope.assertCurrent.bind(scope)};
  }
  return {
    accountApplications:Object.assign(new AccountReviewService(ctx.execution,(store,tenant)=>repository(ctx,multimodalNative(store),tenant),
      (store,id)=>ctx.userIn(multimodalNative(store),id),ctx.directory,
      (store,tenant)=>linkStore(multimodalNative(store),tenant)),{
      applicant:createApplicantService(ctx.execution,(store,tenant)=>repository(ctx,multimodalNative(store),tenant)),
      matchEnterprise:ctx.directory.matchEnterprise.bind(ctx.directory),
      registrations:customerRegistrationQueue(ctx,(store,tenant)=>registrationStore(multimodalNative(store),tenant)),
      registeredParty:(store:Parameters<typeof multimodalNative>[0],tenant:string,id:string)=>
        registrationStore(multimodalNative(store),tenant).partyId(id),
      organizationMembers:new OrganizationMemberService(ctx.execution,(store,tenant)=>linkStore(multimodalNative(store),tenant),
        (store,id)=>ctx.userIn(multimodalNative(store),id)),
      links:new MemberLinkService(ctx.execution,(store,tenant)=>linkStore(multimodalNative(store),tenant),
        (store,id)=>ctx.userIn(multimodalNative(store),id),ctx.directory,
        (store,v)=>ctx.linkAuditIn(multimodalNative(store),{tenantId:v.tenantId,userId:v.userId,operationId:v.operationId,
          targetId:v.number,revision:v.state==="pending"?1:2,state:v.state,fingerprint:v.fingerprint})),
      customers:customerAccounts(ctx.execution,(store,tenant,enterprise)=>{
        const tx=multimodalNative(store);
        return customerAccountSources(tx,tenant,enterprise,ids=>ctx.customersIn(tx,tenant,ids));
      })
    }),
    siteAccountApplications:{
      async mineIn(scope:VerifiedSite,after?:string){return myApplicationsIn(await site(scope,"read"),after);},
      async versionIn(scope:VerifiedSite,params:unknown) {
        const q=SITE_APPLICATIONS.version.params.parse(params);
        return readApplicantVersionIn(await site(scope,"read"),q.operationId,q.revision);
      },
      async submitIn(scope:VerifiedSite,body:unknown){return submitApplicationIn(await site(scope,"submit"),body);},
      async progressIn(scope:VerifiedSite,params:unknown){
        const context=await site(scope,"read");
        return readApplicationIn(context,SITE_APPLICATIONS.progress.params.parse(params).operationId,
          v=>carrierOpeningIn(createPostgresMultimodalRepository(scope.tx,context.tenantId),v));
      }
    }
  };
}
