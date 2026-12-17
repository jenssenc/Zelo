/** 客户组织管理员在原成员账上授权。本人意愿、组织档案及办理岗位在同一租户写锁内重新核对。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { CustomerMemberSchema, type CustomerMember } from "../../directory-contracts";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository, StoredReceipt } from "../../service";
import type { ApplicationContext } from "./services";
import { hasCustomerAccess, linkPredecessor, pendingLink } from "./member-links";
import type { LinkStore } from "./link-store";
import { transferOptions } from "../../customer-profile/transfer-reference";
import { RelationshipRecords, RelationshipRecordsQuery } from "./organization-contracts";
import { MemberTarget, MyOrganizations, MyRelationships, MyTransferOptions, OrganizationPageQuery, OrganizationDecision, OrganizationKey, OrganizationLookup,
  OrganizationPreview, OrganizationResult, OrganizationRoster } from "./organization-contracts";

const denied=()=>new MultimodalError("denied","请核对当前客户组织、成员授权及本人申请");
const stale=()=>new MultimodalError("state_conflict","组织、申请或成员状态已变化，请重新核对");
const conflict=()=>new MultimodalError("operation_conflict","请核对原办理编号及结果");
type Context={store:MultimodalRepository;access:MultimodalAccess};
const identity=(a:MultimodalAccess)=>({tenantId:a.tenantId,userId:a.userId});
export function organizationDecisionFingerprint(tenantId:string,actorId:string,input:unknown) {
  return requestFingerprint(["customer-organization-member",tenantId,actorId,OrganizationDecision.parse(input)]);
}
const memberKey=(m:CustomerMember)=>requestFingerprint([m.enterpriseId,m.partyId,m.userId,m.revision,m.updatedAt]);

async function relationship({store,access}:Context,key:OrganizationKey) {
  const {enterpriseId,partyId}=key;
  const enterprise=await store.find(enterpriseId);
  if(!enterprise || enterprise.id!==enterpriseId || enterprise.tenantId!==access.tenantId
    || !["active","suspended"].includes(enterprise.state))return;
  const party=await store.directory.party(enterpriseId,partyId);
  if(!party || party.tenantId!==access.tenantId || party.enterpriseId!==enterpriseId || party.id!==partyId
    || party.kind!=="customer" || party.state==="deleted")return;
  const members=await store.directory.customerMembers(enterpriseId,partyId);
  if(members.some(m=>m.enterpriseId!==enterpriseId || m.partyId!==partyId)
    || new Set(members.map(m=>m.userId)).size!==members.length)throw stale();
  const actor=members.find(m=>m.userId===access.userId && m.active);
  if(!actor)return;
  return {enterprise,party,actor,members};
}
async function current(c:Context,key:OrganizationKey) {
  const value=await relationship(c,key);
  if(!value || value.party.entityKind!=="organization" || value.actor.role!=="administrator")return;
  const {enterprise,party}=value;
  return {...value,organization:{enterpriseId:key.enterpriseId,partyId:key.partyId,enterpriseName:enterprise.legalName,
    customer:party.legalName,registrationCode:party.registrationCode}};
}
async function authorized(c:Context,key:OrganizationKey) {
  const result=await current(c,key);
  if(!result)throw denied();
  return result;
}

export class OrganizationMemberService {
  constructor(private readonly execution:MultimodalExecution,
    private readonly repository:(store:MultimodalRepository,tenantId:string)=>LinkStore,
    private readonly userIn:(store:MultimodalRepository,id:string)=>ReturnType<ApplicationContext["userIn"]>) {}

  private run<T>(p:CorePrincipal,mode:"read"|"lookup"|"join"|"remove",work:(c:Context)=>Promise<T>) {
    if(p.audience!=="client")throw denied();
    const write=mode==="join" || mode==="remove";
    return this.execution.run({principal:p,permission:write?"profile:manage":"profile:read",write,
      purpose:mode==="lookup"?"original_receipt":"business",startsNewBusiness:mode==="join",targetAudience:"client"},
      async(store,access)=>{
        if(access.userId!==p.subjectId || access.tenantId!==p.tenantId || !access.profilePermissions.includes("profile:read")
          || write && !access.profilePermissions.includes("profile:manage")
          || !await hasCustomerAccess(access,access.userId))throw denied();
        const out=await work({store,access});
        await access.revalidate?.();
        return out;
      });
  }

  private async keys(c:Context,purpose:"members"|"transfers"|"relationships",input:unknown) {
    const {after}=OrganizationPageQuery.parse(input);
    const repo=c.store.customerProfile;
    if(!repo.organizationKeys)throw new MultimodalError("state_conflict","当前未接入组织分页查询");
    const cursor=after?OrganizationKey.parse({enterpriseId:after.slice(0,36),partyId:after.slice(37)}):undefined;
    if(after && after[36]!==":")throw stale();
    const keys=await repo.organizationKeys(c.access.userId,purpose,cursor);
    let last=after?.toLowerCase();
    if(keys.length>21)throw stale();
    for(const row of keys) {
      const key=OrganizationKey.parse(row),next=(key.enterpriseId+":"+key.partyId).toLowerCase();
      if(last && last>=next)throw stale();
      last=next;
    }
    const tail=keys[19];
    return {keys:keys.slice(0,20),next:keys.length>20?tail.enterpriseId+":"+tail.partyId:undefined};
  }
  relationships(p:CorePrincipal,input:unknown={}) {
    return this.run(p,"read",async c=>{
      const {keys,next}=await this.keys(c,"relationships",input),rows=[];
      for(const key of keys) {
        const value=await relationship(c,key);
        if(!value)throw denied();
        const {enterprise,party,actor}=value;
        // 只说明岗位与本人端权限的交集，具体合同仍须按原主体和业务状态逐笔授权。
        const level=(self:boolean,role:"business"|"finance")=>!self?"none":
          actor.role==="administrator" || actor.role===role?"handle":"read";
        rows.push({...key,enterpriseName:enterprise.legalName,enterpriseState:enterprise.state,
          customer:party.entityKind==="individual"?Array.from(party.legalName)[0]+"＊＊":party.legalName,
          entityKind:party.entityKind,customerState:party.state,role:actor.role,
          memberRevision:actor.revision,updatedAt:actor.updatedAt,
          orders:level(c.access.orderPermissions.includes("orders:self"),"business"),
          settlements:level(c.access.orderPermissions.includes("orders:self") && c.access.settlementPermissions.includes("settlements:self"),"finance"),
          invoices:level(c.access.orderPermissions.includes("orders:self") && c.access.invoicePermissions.includes("invoices:self"),"finance"),
          roster:party.entityKind==="organization" && actor.role==="administrator"});
      }
      return MyRelationships.parse({...identity(c.access),rows,next});
    });
  }
  organizations(p:CorePrincipal,input:unknown={}) {
    return this.run(p,"read",async c=>{
      const {keys,next}=await this.keys(c,"members",input);
      const rows=[];
      for(const key of keys) {
        rows.push((await authorized(c,key)).organization);
      }
      return MyOrganizations.parse({...identity(c.access),rows,next});
    });
  }
  transfers(p:CorePrincipal,input:unknown={}) {
    return this.run(p,"read",async c=>{
      if(!c.access.settlementPermissions.includes("settlements:self") || !c.store.customerProfile.transferReference)
        throw denied();
      const {keys,next}=await this.keys(c,"transfers",input),rows=[];
      for(const key of keys) {
        const items=await transferOptions({...c,principal:p},key);
        if(!items)throw denied();
        rows.push(...items);
      }
      return MyTransferOptions.parse({...identity(c.access),rows,next});
    });
  }
  private async person(c:Context,id:string,role:CustomerMember["role"],joining=false) {
    const user=await this.userIn(c.store,id);
    if(user && (user.id!==id || user.tenantId!==c.access.tenantId))throw denied();
    if(joining && (!user || !user.isActive || user.mustChangePassword || user.isSaasAdmin
      || !await hasCustomerAccess(c.access,id)))throw denied();
    const phone=user?.phone?.replace(/[+ ()-]/g,"");
    return {role,displayName:user?.displayName || "原账号资料不可用",
      phoneSuffix:phone && /^\d{5,}$/.test(phone)?phone.slice(-4):null};
  }
  records(p:CorePrincipal,input:unknown) {
    const query=RelationshipRecordsQuery.parse(input);
    return this.run(p,"read",async c=>{
      if(!c.access.orderPermissions.includes("orders:self"))throw denied();
      const match=await relationship(c,query);
      if(!match || String(match.actor.revision)!==query.memberRevision)throw denied();
      const {actor,party,enterprise}=match,{enterpriseId,partyId,kind,after}=query;
      const ids=await this.repository(c.store,c.access.tenantId).recordIds(actor.userId,enterpriseId,partyId,kind,after);
      if(ids.length>21)throw stale();
      let last=after?.toLowerCase();
      const rows=[];
      for(const id of ids) {
        const key=Id.parse(id).toLowerCase();
        if(last && key<=last)throw stale();
        last=key;
        if(rows.length===20)break;
        const v=await c.store.orders.get(kind,id);
        if(!v || v.id!==id || v.tenantId!==c.access.tenantId || v.enterpriseId!==enterpriseId
          || v.customerId!==partyId || v.customerUserId!==actor.userId)throw denied();
        const stamp={id,revision:v.revision,updatedAt:v.updatedAt};
        if("internalNumber" in v) {
          if(kind!=="order")throw denied();
          rows.push({...stamp,kind,number:v.internalNumber,service:v.kind,state:v.state});
        } else {
          if(kind!=="quote" || !v.releasedAt || !["approved","accepted","expired","superseded"].includes(v.state))throw denied();
          rows.push({...stamp,kind,version:v.version,validUntil:v.validUntil,state:v.state});
        }
      }
      const latest=await relationship(c,query);
      if(!latest || latest.actor.revision!==actor.revision || latest.actor.role!==actor.role
        || latest.enterprise.revision!==enterprise.revision || latest.party.revision!==party.revision)throw stale();
      return RelationshipRecords.parse({...identity(c.access),scope:query,enterpriseName:enterprise.legalName,
        settlements:kind==="order" && c.access.settlementPermissions.includes("settlements:self"),
        invoices:kind==="order" && c.access.invoicePermissions.includes("invoices:self"),
        customer:party.entityKind==="individual"?Array.from(party.legalName)[0]+"＊＊":party.legalName,
        rows,...(ids.length===21?{next:ids[19]}:{})});
    });
  }
  roster(p:CorePrincipal,input:unknown) {
    const key=OrganizationKey.parse(input);
    return this.run(p,"read",async c=>{
      const {members,organization}=await authorized(c,key);
      const rows=[];
      for(const m of members)if(m.active)rows.push({...await this.person(c,m.userId,m.role),
        key:memberKey(m),self:m.userId===c.access.userId});
      return OrganizationRoster.parse({...identity(c.access),organization,rows});
    });
  }
  private async review(c:Context,target:MemberTarget) {
    const {enterprise,party,members,actor,organization}=await authorized(c,target);
    const repo=this.repository(c.store,c.access.tenantId);
    const link=target.action==="join"?await pendingLink(repo,enterprise,party,target.number):undefined;
    const previous=target.action==="remove"?members.find(m=>m.active && memberKey(m)===target.key)
      :link && linkPredecessor(members,party.id,link);
    const userId=link?.userId??previous?.userId,role=link?.role??previous?.role;
    if(!userId || !role || userId===actor.userId)throw denied();
    const person=await this.person(c,userId,role,!!link);
    const basis=requestFingerprint([identity(c.access),target,organization,enterprise.revision,party.revision,actor.revision,
      userId,person,previous?.revision??0,link?.fingerprint??null]);
    return {repo,link,previous,enterprise,party,actor,userId,
      preview:OrganizationPreview.parse({...identity(c.access),target,organization,person,basis})};
  }
  preview(p:CorePrincipal,input:unknown) {
    const target=MemberTarget.parse(input);
    return this.run(p,"read",async c=>(await this.review(c,target)).preview);
  }

  private async result(c:Context,op:string,r:StoredReceipt) {
    const m=r.customerMember;
    if(!m?.organizationDecision || r.actorId!==c.access.userId || m.updatedBy!==c.access.userId
      || r.operationId!==op || r.enterprise.tenantId!==c.access.tenantId || r.enterprise.id!==m.enterpriseId
      || m.userId===r.actorId || m.active!==!!m.link)throw denied();
    await authorized(c,m);
    return OrganizationResult.parse({...identity(c.access),operationId:op,enterpriseId:m.enterpriseId,partyId:m.partyId,
      basis:m.organizationDecision.basis,action:m.active?"join":"remove",role:m.role,revision:m.revision,updatedAt:m.updatedAt});
  }
  lookup(p:CorePrincipal,operationId:string) {
    const op=Id.parse(operationId);
    return this.run(p,"lookup",async c=>{
      const r=await c.store.receipt(op);
      return OrganizationLookup.parse(r?{status:"recorded",receipt:await this.result(c,op,r)}:{status:"unavailable"});
    });
  }
  decide(p:CorePrincipal,input:unknown) {
    const cmd=OrganizationDecision.parse(input),op=cmd.operationId;
    const fingerprint=organizationDecisionFingerprint(p.tenantId,p.subjectId,cmd);
    return this.run(p,cmd.target.action,async c=>{
      const original=await c.store.receipt(op);
      if(original) {
        if(original.actorId!==p.subjectId || original.fingerprint!==fingerprint)throw conflict();
        return this.result(c,op,original);
      }
      const {repo,link,previous,enterprise,party,actor,userId,preview}=await this.review(c,cmd.target);
      if(preview.basis!==cmd.basis)throw stale();
      const revision=previous?.revision??0,updatedAt=new Date().toISOString();
      const customerMember=CustomerMemberSchema.parse({enterpriseId:enterprise.id,partyId:party.id,userId,
        role:preview.person.role,active:!!link,evidence:cmd.evidence,updatedAt,updatedBy:actor.userId,revision:revision+1,
        organizationDecision:{basis:cmd.basis,administratorRevision:actor.revision,partyRevision:party.revision},
        ...(link?{link:{number:link.number,partyRevision:party.revision}}:{})});
      // 当前管理员不可移除自己，因而移除其他管理员后至少仍有一名可登录的在岗管理员。
      await c.store.directory.saveCustomerMember(customerMember,revision);
      const stored={actorId:actor.userId,operationId:op,enterprise,customerMember,fingerprint};
      await c.store.saveReceipt(stored);
      if(link)await repo.append({...link,state:"bound",partyId:party.id,actorId:actor.userId,updatedAt,operationId:op,fingerprint});
      return this.result(c,op,stored);
    });
  }
}
