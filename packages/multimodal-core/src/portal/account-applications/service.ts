/** 官网受理、退补和开通跟踪。访客凭宿主的原站点范围办理，审核通过不等于账号开通。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { ActivateEnterprise, MultimodalError } from "../../contracts";
import { Id, PlatformId } from "../../enterprise-contracts";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../../service";
import { SetCustomerMember } from "../../directory-contracts";
import type { MultimodalDirectoryService } from "../../directory";
import { assertOperationsEnterprises } from "../../reporting/operations/access";
import { ApplicantProgress, ApplicantVersion, BindingChoices, CarrierRegistration, ExistingApplication, MyApplications, ReviewVersion } from "./contracts";
import type { carrierOpeningIn,customerOpeningIn } from "./opening";
import { AccountBinding, AccountDetail, AccountInput, AccountLookup, AccountProgress, AccountQuery, AccountQueue, AccountReceipt,
  AccountRecord, AccountReview, SubmitAccountApplication } from "./contracts";
import type { IntakeRepository } from "./postgres";
import type { LinkStore } from "./link-store";
import { organizationDecisionFingerprint } from "./organization-members";

const missing = () => new MultimodalError("not_found","没有查到当前范围的申请");
const denied = () => new MultimodalError("denied","请核对原站点、提交人和开通权限");
const conflict = (message:string) => new MultimodalError("state_conflict",message);
/** 仅用于访客提交在写入前已确定的资料错误，不能把存储或回执异常当作未提交。 */
export class InvalidApplicationInput extends MultimodalError {
  constructor(message:string){super("state_conflict",message);}
}
const progress = ({applicationNo,revision,state,reason,applicantType}:AccountRecord) =>
  AccountProgress.parse({applicationNo,revision,state,reason,applicantType});
const receipt = (v:AccountRecord) => AccountReceipt.parse({tenantId:v.tenantId,operationId:v.operationId,value:progress(v)});
export interface SiteIntake {
  /** 由宿主核准原站点、当前来访者及租户准入，不能使用请求参数构造。 */
  tenantId:string; visitorRef:string; applicantId?:string;
  repo:IntakeRepository;
  assertCurrent(action:"submit"|"read"):Promise<void>;
}
function mine(context:SiteIntake,v?:AccountRecord) {
  if(!v || v.tenantId!==context.tenantId || !context.visitorRef || v.visitorRef!==context.visitorRef
    || v.applicantId!==context.applicantId) throw missing();
  return v;
}
function ownSubmission(context:SiteIntake,pair:{current:AccountRecord;submitted:AccountRecord}) {
  const v=mine(context,pair.current),s=mine(context,pair.submitted);
  if(v.applicationNo!==s.applicationNo || v.applicantType!==s.applicantType || s.state!=="submitted"
    || s.reviewer!==null || s.revision>v.revision || v.submittedAt!==s.submittedAt
    || requestFingerprint(s.submitted)!==requestFingerprint(v.submitted))throw missing();
  return {operationId:s.operationId,value:progress(v)};
}
export async function myApplicationsIn(scope:SiteIntake,after?:string) {
  await scope.assertCurrent("read");
  const data=await scope.repo.mine(scope.applicantId??null,scope.visitorRef,Id.optional().parse(after));
  const rows=data.map(pair=>{
    const {operationId,value}=ownSubmission(scope,pair);
    return {...value,operationId,updatedAt:pair.current.updatedAt};
  });
  await scope.assertCurrent("read");
  return MyApplications.parse({rows:rows.slice(0,20),next:rows.length>20?rows[19].applicationNo:null});
}
export async function submitApplicationIn(context:SiteIntake,input:unknown) {
  const cmd=SubmitAccountApplication.parse(input), {operationId,previous,...fields}=cmd;
  const tenantId=PlatformId.parse(context.tenantId),visitorRef=PlatformId.parse(context.visitorRef);
  await context.assertCurrent("submit");
  const fp=requestFingerprint({tenantId,visitorRef,cmd});
  const prior=await context.repo.original(operationId,context.applicantId??null,fp,true);
  if(prior) {await context.assertCurrent("submit");return progress(mine(context,prior));}
  if(fields.applicantType!=="individual" && (!fields.registrationCode || !fields.authorizationBasis))
    throw new InvalidApplicationInput("单位申请须提供统一社会信用代码和经办人授权依据");
  if((fields.applicantType==="carrier")!==!!fields.qualificationBasis || fields.applicantType==="individual" && fields.authorizationBasis)
    throw new InvalidApplicationInput("请核对申请类型、经办人授权及物流企业资质依据");
  if(fields.applicantType==="individual" && fields.registrationCode) throw new InvalidApplicationInput("个人申请不能填写企业代码");
  if(fields.serviceCode && (fields.applicantType==="carrier" || fields.applicantType==="enterprise" && !fields.registrationCode))
    throw new InvalidApplicationInput("仅货主可指定建档企业，单位货主须核对本单位信用代码");
  const last=previous ? mine(context,await context.repo.current(previous.applicationNo)) : undefined;
  if(last && (last.applicationNo!==previous?.applicationNo || last.submitted.applicantType!==fields.applicantType))
    throw new InvalidApplicationInput("仅能在原退回申请上补充同一主体类型的资料");
  // 两个正式入口都已持有原租户写锁。新号不得以改名、改电话或另选服务企业绕过同主体在办申请。
  const amend=last?.state==="returned" && last.revision===previous?.revision;
  const hit=await context.repo.existing(context.applicantId??null,visitorRef,fields.applicantType,
    fields.registrationCode??null,amend?last.applicationNo:undefined);
  if(hit) {
    const {operationId:original,value}=ownSubmission(context,hit);
    if(value.state==="rejected" || value.applicantType!==fields.applicantType || amend && value.applicationNo===last.applicationNo
      || fields.applicantType!=="individual" && hit.current.submitted.registrationCode!==fields.registrationCode)throw missing();
    const source=mine(context,await context.repo.original(original,context.applicantId??null,undefined,true));
    if(requestFingerprint(source)!==requestFingerprint(hit.submitted))throw missing();
    await context.assertCurrent("submit");
    return ExistingApplication.parse({status:"existing",operationId:original,value});
  }
  if(last && !amend)throw new InvalidApplicationInput("原申请状态或版本已变化，请查询最新进度");
  const serviceEnterpriseId=fields.serviceCode?await context.repo.serviceEnterprise(fields.serviceCode):undefined;
  if(fields.serviceCode && !serviceEnterpriseId) throw new InvalidApplicationInput("请核对指定物流企业的信用代码和开通状态");
  const now=new Date().toISOString();
  const value=AccountRecord.parse({tenantId,visitorRef,operationId,...(serviceEnterpriseId?{serviceEnterpriseId}:{}),applicationNo:last?.applicationNo??randomUUID(),
    ...(context.applicantId?{applicantId:context.applicantId}:{}),
    revision:(last?.revision??0)+1,state:"submitted",applicantType:fields.applicantType,submitted:AccountInput.parse(fields),submittedAt:now,
    updatedAt:now,reviewer:null,reason:null,evidence:null});
  await context.assertCurrent("submit");
  await context.repo.append(value,fp);
  return progress(value);
}
async function originalApplication(context:SiteIntake,operationId:string) {
  await context.assertCurrent("read");
  const source=mine(context,await context.repo.original(Id.parse(operationId),context.applicantId??null,undefined,true));
  const row=mine(context,await context.repo.current(source.applicationNo));
  if(source.operationId!==operationId || source.state!=="submitted" || source.applicationNo!==row.applicationNo
    || row.applicantType!==source.applicantType || row.revision<source.revision)throw missing();
  return row;
}
export async function readApplicationIn(context:SiteIntake,operationId:string,
  openingIn?:(row:AccountRecord)=>ReturnType<typeof carrierOpeningIn>,
  membershipIn?:(row:AccountRecord)=>ReturnType<typeof customerOpeningIn>) {
  const row=await originalApplication(context,operationId);
  const opening=row.state==="bound" && row.applicantType==="carrier" && openingIn?await openingIn(row):undefined;
  const customerOpening=row.state==="bound" && row.applicantType!=="carrier" && context.applicantId && membershipIn
    ?await membershipIn(row):undefined;
  await context.assertCurrent("read");
  return ApplicantProgress.parse({...progress(row),...(opening?{opening}:{}),...(customerOpening?{customerOpening}:{})});
}
export async function readApplicantVersionIn(context:SiteIntake,operationId:string,revision:number) {
  const current=await originalApplication(context,operationId);
  if(!Number.isSafeInteger(revision) || revision<1 || revision>current.revision)throw missing();
  const row=revision===current.revision?current:mine(context,await context.repo.version(current.applicationNo,revision));
  if(row.applicationNo!==current.applicationNo || row.revision!==revision || row.applicantType!==current.applicantType
    || row.submitted.applicantType!==current.applicantType)throw missing();
  const version=ApplicantVersion.parse({...progress(row),submitted:row.submitted,submittedAt:row.submittedAt,
    updatedAt:row.updatedAt,currentRevision:current.revision});
  await context.assertCurrent("read");
  return version;
}

export class AccountReviewService {
  registeredParty?:(store:MultimodalRepository,tenant:string,applicationNo:string)=>Promise<string|undefined>;
  constructor(private readonly execution:MultimodalExecution,
    private readonly repository:(store:MultimodalRepository,tenantId:string)=>IntakeRepository,
    private readonly userIn:(store:MultimodalRepository,userId:string)=>Promise<SystemUserRow|undefined>,
    private readonly directory:Pick<MultimodalDirectoryService,"assertReceipt"|"assertReadIn">,
    private readonly linksIn?:(store:MultimodalRepository,tenant:string)=>Pick<LinkStore,"current">) {}
  private run<T>(p:CorePrincipal,write:boolean,work:(repo:IntakeRepository)=>Promise<T>) {
    return this.execution.run({principal:p,permission:"onboarding:review",purpose:"business",write},async (store,a)=>{
      if(p.audience!=="operator" || a.userId!==p.subjectId || a.tenantId!==p.tenantId || !a.globalRead || !a.enterpriseRead || a.dataScope!=="all") throw denied();
      return work(this.repository(store,a.tenantId));
    });
  }
  page(p:CorePrincipal,input:unknown) {
    const q=AccountQuery.parse(input);
    return this.run(p,false,async repo=>{
      const result=await repo.page(q);
      return AccountQueue.parse({total:result.total,rows:result.rows.map(v=>{
        const {applicantType,entityName}=v.submitted;
        if(v.tenantId!==p.tenantId || (applicantType==="carrier")!==(q.kind==="carrier") || q.state && q.state!==v.state) throw denied();
        return {...progress(v),applicantType,entityName,updatedAt:v.updatedAt};
      })});
    });
  }
  detail(p:CorePrincipal,id:string) {
    return this.run(p,false,async repo=>{
      const v=await repo.current(Id.parse(id));
      if(!v || v.tenantId!==p.tenantId || v.applicationNo!==id) throw missing();
      const {visitorRef,reviewer,operationId,tenantId,binding,applicantId,...detail}=v;
      return AccountDetail.parse(detail);
    });
  }
  version(p:CorePrincipal,id:string,revision:number,currentRevision:number) {
    Id.parse(id);
    return this.run(p,false,async repo=>{
      const latest=await repo.current(id);
      if(!latest || latest.applicationNo!==id || latest.tenantId!==p.tenantId)throw missing();
      if(latest.revision!==currentRevision)throw new MultimodalError("revision_conflict","原申请已更新，请重新读取");
      if(!Number.isSafeInteger(revision) || revision<1 || revision>currentRevision)throw missing();
      const v=revision===currentRevision?latest:await repo.version(id,revision);
      if(!v || v.tenantId!==p.tenantId || v.applicationNo!==id || v.revision!==revision
        || v.applicantType!==latest.applicantType || v.applicantId!==latest.applicantId || v.visitorRef!==latest.visitorRef)throw missing();
      const submission=v.state==="submitted";
      const original=await repo.original(v.operationId,submission?v.applicantId??null:v.reviewer,undefined,submission);
      if(!original || requestFingerprint(original)!==requestFingerprint(v))throw missing();
      const {visitorRef,reviewer,operationId,tenantId,binding,applicantId,...detail}=v;
      const fields=["entityName","registrationCode","serviceCode","authorizationBasis","qualificationBasis",
        "contactName","phone","email","businessSummary"] as const;
      return ReviewVersion.parse({...detail,currentRevision,source:applicantId?"client":"site",
        changed:fields.filter(field=>v.submitted[field]!==latest.submitted[field])});
    });
  }
  registration(p:CorePrincipal,id:string) {
    Id.parse(id);
    return this.execution.run({principal:p,permission:"onboarding:review",purpose:"business"},async(store,a)=>{
      if(p.audience!=="operator" || p.tenantId!==a.tenantId || p.subjectId!==a.userId
        || !a.globalRead || !a.enterpriseRead || a.dataScope!=="all") throw denied();
      const repo=this.repository(store,a.tenantId);
      const v=await repo.current(id);
      if(!v || v.tenantId!==a.tenantId || v.applicationNo!==id || v.applicantType!=="carrier"
        || v.submitted.applicantType!=="carrier" || !v.submitted.registrationCode) throw missing();
      if(v.state!=="approved" || !v.reviewer || !v.evidence || v.binding) throw conflict("请先核准物流企业入驻资料");
      const original=await repo.original(v.operationId,v.reviewer);
      if(!original || original.applicationNo!==id || original.tenantId!==a.tenantId || original.revision!==v.revision
        || original.operationId!==v.operationId || original.state!=="approved" || original.reviewer!==v.reviewer
        || requestFingerprint(original.submitted)!==requestFingerprint(v.submitted)) throw denied();
      const {entityName:legalName,registrationCode:creditCode,contactName,phone:contactPhone}=v.submitted;
      const e=await store.findByCreditCode(creditCode);
      if(e && (e.tenantId!==a.tenantId || e.creditCode!==creditCode)) throw denied();
      return CarrierRegistration.parse({applicationNo:id,revision:v.revision,tenantId:a.tenantId,
        fields:{legalName,creditCode,contactName,contactPhone},
        existing:e?{id:e.id,state:e.state,revision:e.revision,
          sameDetails:e.legalName===legalName && e.contactName===contactName && e.contactPhone===contactPhone}:null});
    });
  }
  review(p:CorePrincipal,id:string,input:unknown) {
    const cmd=AccountReview.parse(input),fp=requestFingerprint({id:Id.parse(id),cmd,actor:p.subjectId});
    if((cmd.action!=="approve")!==Boolean(cmd.reason)) throw conflict("退补或驳回须提供对外原因，核准时不能填写原因");
    return this.run(p,true,async repo=>{
      const prior=await repo.original(cmd.operationId,p.subjectId,fp);
      if(prior) {
        if(prior.tenantId!==p.tenantId || prior.applicationNo!==id) throw denied();
        return receipt(prior);
      }
      const v=await repo.current(id);
      if(!v || v.tenantId!==p.tenantId || v.applicationNo!==id) throw missing();
      if(v.revision!==cmd.expectedRevision || v.state!=="submitted") throw new MultimodalError("revision_conflict","申请已变化，请重新读取");
      if(v.applicantId===p.subjectId) throw denied();
      if(cmd.action==="approve" && v.applicantType!=="individual" && (!v.submitted.registrationCode
        || !v.submitted.authorizationBasis || v.applicantType==="carrier" && !v.submitted.qualificationBasis))
        throw conflict("原件缺少单位标识、经办授权或资质依据，请先退回补充");
      const next=AccountRecord.parse({...v,revision:v.revision+1,operationId:cmd.operationId,reviewer:p.subjectId,
        state:({approve:"approved",return:"returned",reject:"rejected"} as const)[cmd.action],
        updatedAt:new Date().toISOString(),evidence:cmd.evidence,reason:cmd.reason??null});
      await repo.append(next,fp);
      return receipt(next);
    });
  }
  private async source(p:CorePrincipal,store:MultimodalRepository,access:MultimodalAccess,v:AccountRecord,cmd:{sourceOperationId:string}) {
      const original=await store.receipt(cmd.sourceOperationId), data=v.submitted;
      if(!original || original.operationId!==cmd.sourceOperationId || original.enterprise.tenantId!==p.tenantId
        || v.tenantId!==p.tenantId || data.applicantType!==v.applicantType) throw missing();
      const ent=await store.find(original.enterprise.id);
      if(!ent || ent.tenantId!==p.tenantId || ent.id!==original.enterprise.id || ent.state!=="active") throw denied();
      if(data.applicantType==="carrier") {
        const uid=original.enterprise.administratorId;
        if(!uid || original.enterprise.state!=="active" || original.enterprise.revision<2 || ent.revision<original.enterprise.revision
          || original.enterprise.legalName!==data.entityName || original.enterprise.contactName!==data.contactName
          || original.enterprise.contactPhone!==data.phone || ent.administratorId!==uid || ent.creditCode!==data.registrationCode
          || original.enterprise.creditCode!==ent.creditCode || ent.legalName!==data.entityName
          || ent.contactName!==data.contactName || ent.contactPhone!==data.phone) throw denied();
        const member=(await store.members(ent.id)).find(m=>m.enterpriseId===ent.id && m.userId===uid && m.active && m.role==="administrator");
        if(!member || member.revision!==1) throw denied();
        const activation=ActivateEnterprise.parse({operationId:cmd.sourceOperationId,expectedRevision:original.enterprise.revision-1,
          administratorId:uid,evidence:member.evidence});
        const fingerprint=createHash("sha256").update(JSON.stringify([original.actorId,"onboarding:activate",ent.id,activation])).digest("hex");
        if(original.fingerprint!==fingerprint) throw denied();
        return {v,ent,userId:uid,partyId:null,memberRevision:member.revision,role:member.role,confirmedAt:original.enterprise.updatedAt};
      }
      const m=original.customerMember;
      if(v.serviceEnterpriseId) {
        if(v.serviceEnterpriseId!==ent.id || data.serviceCode!==ent.creditCode || !this.registeredParty)throw denied();
        const registered=await this.registeredParty(store,p.tenantId,v.applicationNo);
        if(registered && m?.partyId!==registered)throw denied();
      }
      if(!m || !m.active || m.enterpriseId!==ent.id || m.updatedBy!==original.actorId
        || v.applicantId && m.userId!==v.applicantId) throw denied();
      // 运营核对的是已生效的原件，不以任职代替运营范围，也不借开通权取得目录写权。
      if(access.operationsRead) {
        assertOperationsEnterprises(access,[ent.id]);
        if(!access.directoryPermissions?.includes("parties:read") || !access.directoryPermissions.includes("customer-members:read")) throw denied();
      } else {
        await this.directory.assertReadIn(store,access,ent.id,"parties:read");
        await this.directory.assertReceipt(store,access,original);
      }
      // 组织管理员与物流企业人员各自沿原授权写入同一成员账，不能互相套用操作指纹。
      let fingerprint:string;
      if(m.organizationDecision) {
        if(!m.link || m.userId===original.actorId || data.applicantType!=="enterprise"
          || m.organizationDecision.partyRevision!==m.link.partyRevision)throw denied();
        fingerprint=organizationDecisionFingerprint(p.tenantId,original.actorId,{
          operationId:cmd.sourceOperationId,basis:m.organizationDecision.basis,evidence:m.evidence,
          target:{action:"join",enterpriseId:ent.id,partyId:m.partyId,number:m.link.number}});
      } else {
        const change=SetCustomerMember.parse({operationId:cmd.sourceOperationId,userId:m.userId,active:true,
          role:m.role,evidence:m.evidence,expectedRevision:m.revision-1,...(m.link?{link:m.link}:{})});
        fingerprint=createHash("sha256").update(JSON.stringify([
          original.actorId,ent.id,"customer-members:manage","customer-member:"+m.partyId,change
        ])).digest("hex");
      }
      if(fingerprint!==original.fingerprint) throw denied();
      if(m.link) {
        const link=await this.linksIn?.(store,p.tenantId).current(m.link.number);
        if(!link || link.number!==m.link.number || link.state!=="bound" || link.tenantId!==p.tenantId
          || link.operationId!==original.operationId || link.fingerprint!==fingerprint || link.actorId!==original.actorId
          || link.userId!==m.userId || link.enterpriseId!==ent.id || link.carrierCode!==ent.creditCode
          || link.partyId!==m.partyId || link.role!==m.role || link.updatedAt!==m.updatedAt
          || link.customer!==data.entityName || link.registrationCode!==(data.registrationCode??null))throw denied();
      }
      const party=await store.directory.party(ent.id,m.partyId);
      if(!party || party.id!==m.partyId || party.tenantId!==p.tenantId || party.enterpriseId!==ent.id || party.kind!=="customer"
        || party.state!=="active" || party.entityKind!==(data.applicantType==="individual"?"individual":"organization")
        || party.legalName!==data.entityName || party.contactName!==data.contactName || party.contactPhone!==data.phone
        || data.registrationCode && data.registrationCode!==party.registrationCode) throw denied();
      const current=(await store.directory.customerMembers(ent.id,m.partyId)).find(r=>r.userId===m.userId && r.active);
      if(!current || current.partyId!==m.partyId || current.enterpriseId!==ent.id || current.revision!==m.revision || current.role!==m.role
        || current.updatedBy!==m.updatedBy || current.updatedAt!==m.updatedAt || current.evidence!==m.evidence
        || current.link?.number!==m.link?.number || current.link?.partyRevision!==m.link?.partyRevision
        || current.organizationDecision?.basis!==m.organizationDecision?.basis
        || current.organizationDecision?.administratorRevision!==m.organizationDecision?.administratorRevision
        || current.organizationDecision?.partyRevision!==m.organizationDecision?.partyRevision) throw denied();
      return {v,ent,userId:m.userId,partyId:m.partyId,memberRevision:m.revision,role:m.role,confirmedAt:m.updatedAt};
  }
  private async account(store:MultimodalRepository,userId:string,v:AccountRecord) {
    const user=await this.userIn(store,userId);
    if(!user || user.id!==userId || !user.isActive || user.tenantId!==v.tenantId || user.mustChangePassword || user.isSaasAdmin
      || !(user.phone===v.submitted.phone || v.submitted.email && user.account.toLowerCase()===v.submitted.email.toLowerCase())) throw denied();
    return user;
  }
  choices(p:CorePrincipal,id:string,revision:number,after?:string) {
    Id.parse(id);
    if(after)Id.parse(after);
    return this.execution.run({principal:p,permission:"onboarding:activate",purpose:"business"},async (store,a)=>{
      if(p.audience!=="operator" || a.tenantId!==p.tenantId || a.userId!==p.subjectId || !a.globalRead || a.dataScope!=="all" || !a.enterpriseRead) throw denied();
      const repo=this.repository(store,a.tenantId),v=await repo.current(id);
      if(!v || v.applicationNo!==id || v.tenantId!==a.tenantId)throw missing();
      if(v.state!=="approved" || v.revision!==revision)throw conflict("申请已变化，请核对当前版本");
      // 原件不一定在当前范围内。只用获权记录作为下一页游标，避免返回其他企业的操作号。
      const rows=[];
      let cursor=after;
      while(rows.length<=20) {
        const operations=await repo.sources(v,cursor);
        for(const sourceOperationId of operations) {
          if(cursor && sourceOperationId.toLowerCase()<=cursor.toLowerCase())throw conflict("开通记录顺序异常，请重新查询");
          cursor=Id.parse(sourceOperationId);
          try {
            const source=await this.source(p,store,a,v,{sourceOperationId});
            const user=await this.account(store,source.userId,v);
            rows.push({sourceOperationId,enterpriseName:source.ent.legalName,role:source.role,
              memberRevision:source.memberRevision,confirmedAt:source.confirmedAt,accountSuffix:user.id.slice(-4)});
            if(rows.length>20)break;
          } catch(e) {
            if (!(e instanceof MultimodalError && ["denied","not_found","operation_conflict"].includes(e.code)))throw e;
          }
        }
        if(operations.length<21)break;
      }
      await a.revalidate?.();
      return BindingChoices.parse({applicationNo:id,revision,rows:rows.slice(0,20),next:rows.length>20?rows[19].sourceOperationId:null});
    });
  }
  /** 只确认已由正式企业或客户成员动作建立的关系。两次读取之间可能撤回，故在目标账号锁内重取原件。 */
  async confirmBinding(p:CorePrincipal,id:string,input:unknown) {
    const cmd=AccountBinding.parse(input),fp=requestFingerprint({id:Id.parse(id),cmd,actor:p.subjectId,action:"confirm_binding"});
    const check=async (store:MultimodalRepository,repo:IntakeRepository,access:MultimodalAccess) => {
      const prior=await repo.original(cmd.operationId,p.subjectId,fp);
      if(prior) {
        if(prior.applicationNo!==id || prior.tenantId!==p.tenantId || prior.binding?.sourceOperationId!==cmd.sourceOperationId) throw denied();
        return {prior};
      }
      const v=await repo.current(id);
      if(!v || v.tenantId!==p.tenantId || v.applicationNo!==id) throw missing();
      if(v.revision!==cmd.expectedRevision || v.state!=="approved")
        throw new MultimodalError("revision_conflict","请先核准并重新查看当前申请");
      if(v.applicantId===p.subjectId)throw denied();
      return {target:await this.source(p,store,access,v,cmd)};
    };
    const first=await this.execution.run({principal:p,permission:"onboarding:activate",purpose:"business"},async (store,a)=>{
      if(p.audience!=="operator" || a.tenantId!==p.tenantId || a.userId!==p.subjectId || !a.globalRead || a.dataScope!=="all" || !a.enterpriseRead) throw denied();
      return check(store,this.repository(store,a.tenantId),a);
    });
    if(first.prior) return receipt(first.prior);
    const {target}=first;
    return this.execution.run({principal:p,permission:"onboarding:activate",purpose:"business",write:true,
      administratorId:target.userId,enablingMember:true,targetAudience:target.partyId?"client":"operator"},async (store,a)=>{
      if(a.tenantId!==p.tenantId || a.userId!==p.subjectId || !a.globalRead || a.dataScope!=="all" || !a.enterpriseRead
        || a.authorizedAdministratorId!==target.userId) throw denied();
      const repo=this.repository(store,a.tenantId), verified=await check(store,repo,a);
      if(verified.prior) return receipt(verified.prior);
      const {v,ent,userId,partyId,memberRevision}=verified.target;
      if(target.userId!==userId || target.partyId!==partyId || target.ent.id!==ent.id || memberRevision!==target.memberRevision) throw denied();
      await this.account(store,userId,v);
      const scope=a.administratorScope;
      if(!partyId && !(scope?.dataScope==="all" || scope?.dataScope==="own" && ent.createdBy===userId
        || scope?.dataScope==="organization" && scope.organizationId && scope.organizationId===ent.organizationId)) throw denied();
      const next=AccountRecord.parse({...v,state:"bound",revision:v.revision+1,reviewer:p.subjectId,operationId:cmd.operationId,
        updatedAt:new Date().toISOString(),evidence:cmd.evidence,binding:{enterpriseId:ent.id,userId,partyId,memberRevision,sourceOperationId:cmd.sourceOperationId}});
      await repo.append(next,fp);
      return receipt(next);
    });
  }
  lookup(p:CorePrincipal,id:string,op:string) {
    return this.run(p,false,async repo=>{
      const v=await repo.original(Id.parse(op),p.subjectId);
      if(v && (v.tenantId!==p.tenantId || v.applicationNo!==Id.parse(id))) throw denied();
      return AccountLookup.parse(v?{status:"recorded",receipt:receipt(v)}:{status:"unavailable"});
    });
  }
}
