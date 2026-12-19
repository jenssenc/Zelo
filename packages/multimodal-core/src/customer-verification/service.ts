/** 货主实名和证照只消费原客户关系、原冻结文件及当前运营审核权限，不开通登录账号或修改合同。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { Id } from "../enterprise-contracts";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import type { MultimodalSqlTransaction } from "../postgres";
import type { AttachmentFiles } from "../attachments/ports";
import type { AttachmentSceneAuthority } from "../attachments/authority";
import { attachmentTarget, currentAttachmentActor, frozenAttachmentProof, inspectAttachmentIn } from "../attachments/shared";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import type { VerificationRepository } from "./postgres";
import { Subject, Subjects, Summary, Detail, Verification, Submit, Review, Receipt, Lookup, Queue, requiredMaterials } from "./contracts";

type Native=MultimodalSqlTransaction;
export interface VerificationDependencies {
  execution:MultimodalExecution;
  native(store:MultimodalRepository):Native;
  repository(native:Native,tenantId:string):VerificationRepository;
  reviewerIn(native:Native,tenantId:string,userId:string):Promise<boolean>;
  auditIn(native:Native,v:Verification,fingerprint:string):Promise<void>;
  files?:AttachmentFiles<Native>;
}
type Context={store:MultimodalRepository;access:MultimodalAccess;native:Native;repo:VerificationRepository};
const denied=()=>new MultimodalError("denied","请核对客户主体、成员关系及材料权限");
const stale=()=>new MultimodalError("state_conflict","材料、客户资料或审核状态已变化，请重新核对");
const summary=(v:Verification)=>Summary.strip().parse(v);
const key=(s:Subject)=>({enterpriseId:s.enterpriseId,partyId:s.partyId});
const receipt=(v:Verification)=>Receipt.parse({tenantId:v.tenantId,userId:v.actorId,operationId:v.operationId,value:summary(v)});
const formats=["image/jpeg","image/png","application/pdf"];

async function subject(c:Context,s:Subject) {
  const e=await c.store.find(s.enterpriseId),party=await c.store.directory.party(s.enterpriseId,s.partyId);
  if(!e || e.id!==s.enterpriseId || e.tenantId!==c.access.tenantId || e.state!=="active"
    || !party || party.enterpriseId!==e.id || party.tenantId!==c.access.tenantId || party.id!==s.partyId
    || party.kind!=="customer" || party.state!=="active")return;
  const members=await c.store.directory.customerMembers(e.id,party.id);
  const owners=party.entityKind==="individual"?await c.repo.personalOwner(s,party.legalName):undefined;
  const active=members.filter(m=>m.enterpriseId===e.id && m.partyId===party.id && m.active
    && (owners?owners.get(m.userId)===m.revision:m.role==="administrator"));
  const allowed=(userId:string)=>owners && active.length!==1?undefined:active.find(m=>m.userId===userId);
  const matches=(v:Verification)=>v.tenantId===e.tenantId && v.enterpriseId===e.id && v.partyId===party.id
    && v.partyRevision===party.revision && v.kind===party.entityKind && v.customer===party.legalName
    && v.code===party.registrationCode && allowed(v.applicantId)?.revision===v.applicantRevision;
  return {e,party,allowed,matches,members};
}

/** 只供已逐企业核过客户档案与成员读权的目录使用，不返回申请人、材料、审核意见或内部依据。 */
export async function verificationStatusIn(store:MultimodalRepository,access:MultimodalAccess,native:Native,
  repo:VerificationRepository,s:Subject) {
  const scope=await subject({store,access,native,repo},s);
  if(!scope)return "unavailable" as const;
  const v=await repo.current(s);
  if(!v)return "not_submitted" as const;
  return scope.matches(v)?v.state:"changed" as const;
}

export class CustomerVerificationService {
  private files?:AttachmentFiles<Native>;
  constructor(private readonly deps:VerificationDependencies) {
    if(deps.files)this.connectFiles(deps.files);
  }
  connectFiles(files:AttachmentFiles<Native>) {
    if(this.files && this.files!==files)throw new MultimodalError("state_conflict","不能更换已接入的货主认证文件来源");
    this.files=files;
    return this.authority;
  }
  private fileSource() {
    if(!this.files?.holdActiveFileVersionIn)throw new MultimodalError("state_conflict","货主认证尚未接入原件版本核验");
    return this.files;
  }
  private async reviewer(c:Context,ids:string[]) {
    assertOperationsEnterprises(c.access,ids);
    if(!await this.deps.reviewerIn(c.native,c.access.tenantId,c.access.userId))throw denied();
  }
  private run<T>(p:CorePrincipal,review:boolean,action:"read"|"write"|"receipt",work:(c:Context)=>Promise<T>) {
    if(p.audience!==(review?"operator":"client"))throw denied();
    const write=action==="write";
    return this.deps.execution.run({principal:p,permission:review?"onboarding:review":write?"profile:manage":"profile:read",
      purpose:action==="receipt"?"original_receipt":"business",write,startsNewBusiness:write && !review},async(store,access)=>{
      if(access.tenantId!==p.tenantId || access.userId!==p.subjectId)throw denied();
      const native=this.deps.native(store),c={store,access,native,repo:this.deps.repository(native,access.tenantId)};
      if(review)await this.reviewer(c,[]);
      else if(!access.profilePermissions.includes("profile:read") || write && !access.profilePermissions.includes("profile:manage"))throw denied();
      const out=await work(c);
      await access.revalidate?.();
      return out;
    });
  }
  private async authorized(c:Context,s:Subject,review:boolean) {
    if(review)await this.reviewer(c,[s.enterpriseId]);
    const scope=await subject(c,s);
    if(!scope || !review && !scope.allowed(c.access.userId))throw denied();
    return scope;
  }
  private async open(c:Context,s:Subject) {
    this.fileSource();
    const scope=await this.authorized(c,s,false),v=await c.repo.current(s);
    if(v && scope.matches(v) && ["pending","approved"].includes(v.state))throw stale();
    if(scope.party.entityKind==="organization" && !scope.party.registrationCode)throw stale();
    return scope;
  }
  private async pending(c:Context,s:Subject) {
    const scope=await this.authorized(c,s,true),v=await c.repo.current(s);
    if(!v || v.state!=="pending" || v.applicantId===c.access.userId
      || scope.members.some(m=>m.active && m.userId===c.access.userId)
      || await c.store.hasMembership(s.enterpriseId,c.access.userId))throw denied();
    return {scope,v};
  }

  /** 通用文件服务仍核本人和业务对象。上传人只可观察上传，原件下载只给当前待审的独立审核人。 */
  readonly authority:AttachmentSceneAuthority<Native>={
    authorizeTargetIn:async(context,target,write)=>{
      currentAttachmentActor(context);
      if(target.scene!=="customer_verification" || !write || context.principal.audience!=="client")throw denied();
      const c=this.fileContext(context);
      if(!c.access.profilePermissions.includes("profile:manage") || !c.access.profilePermissions.includes("profile:read"))throw denied();
      await this.open(c,{enterpriseId:target.enterpriseId,partyId:target.id});
    },
    assertAssetIn:async(context,asset,operation)=>{
      currentAttachmentActor(context);
      const t=attachmentTarget(asset),c=this.fileContext(context);
      if(t.scene!=="customer_verification" || asset.tenantId!==context.tenantId || !formats.includes(asset.mimeType))throw denied();
      const s={enterpriseId:t.enterpriseId,partyId:t.id};
      if(context.principal.audience==="client") {
        if(operation==="download" || asset.uploadedBy!==c.access.userId)throw denied();
        if(operation==="complete")await this.authority.authorizeTargetIn(context,t,true);
        else {
          if(!c.access.profilePermissions.includes("profile:read"))throw denied();
          await this.authorized(c,s,false);
        }
        return;
      }
      if(context.principal.audience!=="operator" || operation==="complete")throw denied();
      const {scope,v}=await this.pending(c,s);
      if(!scope.matches(v) || asset.uploadedBy!==v.applicantId || !v.documents.some(d=>
        requestFingerprint(d.proof)===requestFingerprint(frozenAttachmentProof(asset))))throw denied();
    }
  };
  private fileContext(original:Parameters<AttachmentSceneAuthority<Native>["assertAssetIn"]>[0]):Context {
    const store=original.store as MultimodalRepository,access=original.access as MultimodalAccess;
    if(original.native!==this.deps.native(store))throw denied();
    return {native:original.native,repo:this.deps.repository(original.native,original.tenantId),store,access};
  }
  private async proof(c:Context,s:Subject,fileId:string,owner:string) {
    const {proof}=await inspectAttachmentIn(this.fileSource(),{native:c.native,tenantId:c.access.tenantId},fileId,async asset=>{
      const t=attachmentTarget(asset);
      if(t.scene!=="customer_verification" || t.id!==s.partyId || t.enterpriseId!==s.enterpriseId
        || asset.uploadedBy!==owner || !formats.includes(asset.mimeType))throw denied();
    },true);
    return proof;
  }

  mine(p:CorePrincipal) {
    return this.run(p,false,"read",async c=>{
      const rows=[];
      for(const s of await c.repo.subjects(p.subjectId)) {
        const scope=await subject(c,s);
        if(!scope?.allowed(p.subjectId))continue;
        const v=await c.repo.current(s),current=!!v && scope.matches(v);
        const own=v && (v.applicantId===p.subjectId || v.kind==="organization" && current);
        rows.push({...key(s),customer:scope.party.legalName,enterprise:scope.e.legalName,kind:scope.party.entityKind,
          partyRevision:scope.party.revision,latest:v?{revision:v.revision,state:v.state,updatedAt:v.updatedAt,message:own?v.message:null}:null,current,
          fileReady:!!this.files?.holdActiveFileVersionIn,
          canSubmit:!!this.files?.holdActiveFileVersionIn && c.access.profilePermissions.includes("profile:manage") && (scope.party.entityKind==="individual" || !!scope.party.registrationCode)
            && (!current || v?.state==="returned" || v?.state==="rejected")});
      }
      return Subjects.parse({tenantId:p.tenantId,userId:p.subjectId,rows});
    });
  }
  queue(p:CorePrincipal,after?:Subject) {
    return this.run(p,true,"read",async c=>{
      const rows=[];
      let cursor=after;
      for(;;) {
        const batch=await c.repo.pending(cursor);
        for(const v of batch) {
          if(c.access.operationsEnterpriseIds?.includes(v.enterpriseId) && v.applicantId!==p.subjectId) {
            const scope=await subject(c,v);
            if(scope && scope.matches(v) && !scope.members.some(m=>m.active && m.userId===p.subjectId)
              && !await c.store.hasMembership(v.enterpriseId,p.subjectId))rows.push(summary(v));
          }
          if(rows.length===21)break;
        }
        if(rows.length===21 || batch.length<100)break;
        cursor=key(batch[batch.length-1]);
      }
      return Queue.parse({rows:rows.slice(0,20),next:rows.length===21?key(rows[19]):null});
    });
  }
  detail(p:CorePrincipal,s:Subject) {
    return this.run(p,true,"read",async c=>{
      const {scope,v}=await this.pending(c,Subject.parse(s));
      if(!scope.matches(v))throw stale();
      return Detail.parse({...summary(v),code:v.code,documents:v.documents,submittedAt:v.submittedAt,current:true});
    });
  }
  private async replay(c:Context,v:Verification,review:boolean) {
    if(v.actorId!==c.access.userId || v.tenantId!==c.access.tenantId || (v.state==="pending")===review)throw denied();
    const scope=await this.authorized(c,v,review);
    if(review && (scope.members.some(m=>m.active && m.userId===c.access.userId)
      || await c.store.hasMembership(v.enterpriseId,c.access.userId)))throw denied();
    return receipt(v);
  }
  lookup(p:CorePrincipal,operationId:string,review:boolean) {
    return this.run(p,review,"receipt",async c=>{
      const v=await c.repo.original(Id.parse(operationId),p.subjectId);
      return Lookup.parse(v?{status:"recorded",receipt:await this.replay(c,v,review)}:{status:"unavailable"});
    });
  }
  submit(p:CorePrincipal,input:unknown) {
    const cmd=Submit.parse(input),fp=requestFingerprint(["customer_verification",p.tenantId,p.subjectId,cmd]);
    return this.run(p,false,"write",async c=>{
      const prior=await c.repo.original(cmd.operationId,p.subjectId,fp);
      if(prior)return this.replay(c,prior,false);
      const {e,party,allowed}=await this.open(c,cmd),old=await c.repo.current(cmd),actor=allowed(p.subjectId);
      if(!actor || (old?.revision??0)!==cmd.expectedRevision || party.revision!==cmd.partyRevision)throw stale();
      const kinds=requiredMaterials(party.entityKind);
      if(cmd.documents.length!==kinds.length || new Set(cmd.documents.map(d=>d.fileId)).size!==kinds.length)throw stale();
      const documents=[];
      for(const kind of kinds) {
        const item=cmd.documents.find(d=>d.kind===kind);
        if(!item)throw stale();
        documents.push({kind,proof:await this.proof(c,cmd,item.fileId,p.subjectId)});
      }
      if(new Set(documents.map(d=>d.proof.sha256)).size!==documents.length)throw stale();
      const now=new Date().toISOString();
      const v=Verification.parse({...key(cmd),tenantId:p.tenantId,applicantId:p.subjectId,applicantRevision:actor.revision,
        actorId:p.subjectId,operationId:cmd.operationId,kind:party.entityKind,code:party.registrationCode,customer:party.legalName,
        enterprise:e.legalName,partyRevision:party.revision,state:"pending",submittedAt:now,updatedAt:now,revision:cmd.expectedRevision+1,
        purpose:"customer_identity",reviewer:"platform_operations",evidence:null,message:null,documents});
      await c.repo.append(e,v,fp);
      await this.deps.auditIn(c.native,v,fp);
      return receipt(v);
    });
  }
  review(p:CorePrincipal,input:unknown) {
    const cmd=Review.parse(input),fp=requestFingerprint(["review_customer_verification",p.tenantId,p.subjectId,cmd]);
    return this.run(p,true,"write",async c=>{
      const prior=await c.repo.original(cmd.operationId,p.subjectId,fp);
      if(prior)return this.replay(c,prior,true);
      const {scope,v}=await this.pending(c,cmd);
      if(v.revision!==cmd.expectedRevision || !scope.matches(v))throw stale();
      for(const d of v.documents) {
        const proof=await this.proof(c,v,d.proof.fileId,v.applicantId);
        if(requestFingerprint(proof)!==requestFingerprint(d.proof))throw stale();
      }
      const result=Verification.parse({...v,operationId:cmd.operationId,actorId:p.subjectId,state:cmd.decision,
        evidence:cmd.evidence,message:cmd.message,revision:v.revision+1,updatedAt:new Date().toISOString()});
      await c.repo.append(scope.e,result,fp);
      await this.deps.auditIn(c.native,result,fp);
      return receipt(result);
    });
  }
}
