/** 已登录货主只能表达本人意愿，企业侧必须另核组织授权。绑定与原成员、原收据同事务。 */
import { randomBytes } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { Id, type Enterprise } from "../../enterprise-contracts";
import type { CustomerMember, Party } from "../../directory-contracts";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { ApplicationContext } from "./services";
import type { LinkStore } from "./link-store";
import { LinkFields, LinkLookup, LinkNumber, LinkPreview, LinkReceipt, LinkRecord, MyLinks, SubmitLink, WithdrawLink } from "./link-contracts";

const denied=()=>new MultimodalError("denied","请核对当前客户、申请、组织授权及账号状态");
const conflict=()=>new MultimodalError("state_conflict","申请已处理或已变化，请重新核对");
const progress=({number,state,carrierCode,customer,registrationCode,role,updatedAt}:LinkRecord)=>
  ({number,state,carrierCode,customer,registrationCode,role,updatedAt});
const receipt=(v:LinkRecord)=>LinkReceipt.parse({tenantId:v.tenantId,userId:v.userId,operationId:v.operationId,value:progress(v)});
const mine=(v:LinkRecord,p:CorePrincipal)=>{
  if(v.tenantId!==p.tenantId || v.userId!==p.subjectId)throw denied();
  return v;
};
export async function pendingLink(repo:LinkStore,enterprise:Enterprise,party:Party,number:string) {
  const v=await repo.current(LinkNumber.parse(number));
  if(!v || v.number!==number || v.tenantId!==enterprise.tenantId || v.enterpriseId!==enterprise.id
    || v.state!=="pending" || v.userId!==v.actorId || v.partyId!==null || v.carrierCode!==enterprise.creditCode
    || enterprise.state!=="active" || party.tenantId!==enterprise.tenantId || party.enterpriseId!==enterprise.id
    || party.kind!=="customer" || party.state!=="active" || party.legalName!==v.customer
    || party.registrationCode!==v.registrationCode || party.entityKind!==(v.registrationCode?"organization":"individual"))throw denied();
  const original=await repo.original(v.operationId,v.userId,v.fingerprint);
  if(!original || requestFingerprint(original)!==requestFingerprint(v))throw denied();
  return v;
}
/** 只接受本次执行器提供的公共身份与 Core 准入核验。旧宿主缺少连接时拒绝新增授权。 */
export async function hasCustomerAccess(access:{tenantId:string;userId:string;customerAvailable?:(id:string)=>Promise<boolean>},id:string) {
  return typeof access.customerAvailable==="function" && await access.customerAvailable(id)===true;
}
/** 两种办理渠道都只认撤销后本人重新提交的意愿，不能用旧申请恢复权限。 */
export function linkPredecessor(members:readonly CustomerMember[],partyId:string,link:LinkRecord) {
  const matches=members.filter(m=>m.userId===link.userId);
  const previous=matches[0];
  if(matches.length>1 || previous && (previous.enterpriseId!==link.enterpriseId || previous.partyId!==partyId
    || previous.active || !(Date.parse(link.updatedAt)>Date.parse(previous.updatedAt))))
    throw new MultimodalError("state_conflict","请核对原成员关系。已撤销的成员须在撤销后重新提交关联申请");
  return previous;
}
export type LinkAudit=(store:MultimodalRepository,value:LinkRecord)=>Promise<void>;
export class MemberLinkService {
  constructor(private readonly execution:MultimodalExecution,
    private readonly repository:(store:MultimodalRepository,tenant:string)=>LinkStore,
    private readonly userIn:(store:MultimodalRepository,id:string)=>ReturnType<ApplicationContext["userIn"]>,
    private readonly directory:ApplicationContext["directory"],private readonly audit:LinkAudit) {}

  private client<T>(p:CorePrincipal,action:"page"|"lookup"|"submit"|"withdraw",
    work:(repo:LinkStore,store:MultimodalRepository)=>Promise<T>) {
    if(p.audience!=="client")throw denied();
    const write=action==="submit" || action==="withdraw";
    return this.execution.run({principal:p,permission:write?"profile:manage":"profile:read",
      purpose:action==="lookup"?"original_receipt":"business",write,startsNewBusiness:action==="submit"},async(store,a)=>{
      if(a.userId!==p.subjectId || a.tenantId!==p.tenantId || !a.profilePermissions?.includes("profile:read")
        || write && !a.profilePermissions.includes("profile:manage"))throw denied();
      const out=await work(this.repository(store,a.tenantId),store);
      await a.revalidate?.();
      return out;
    });
  }
  page(p:CorePrincipal,after?:string) {
    return this.client(p,"page",async repo=>{
      const rows=await repo.page(p.subjectId,LinkNumber.optional().parse(after));
      return MyLinks.parse({tenantId:p.tenantId,userId:p.subjectId,
        rows:rows.slice(0,20).map(v=>progress(mine(v,p))),next:rows.length>20?rows[19].number:null});
    });
  }
  lookup(p:CorePrincipal,operationId:string) {
    return this.client(p,"lookup",async repo=>{
      const v=await repo.original(Id.parse(operationId),p.subjectId);
      return LinkLookup.parse(v?{status:"recorded",receipt:receipt(mine(v,p))}:{status:"unavailable"});
    });
  }
  change(p:CorePrincipal,action:"submit"|"withdraw",input:unknown) {
    const cmd=action==="submit"?SubmitLink.parse(input):WithdrawLink.parse(input);
    const fingerprint=requestFingerprint({action,tenantId:p.tenantId,userId:p.subjectId,cmd});
    return this.client(p,action,async(repo,store)=>{
      const prior=await repo.original(cmd.operationId,p.subjectId,fingerprint);
      if(prior)return receipt(mine(prior,p));
      let data;
      if("number" in cmd) {
        const previous=await repo.current(cmd.number);
        if(!previous || previous.number!==cmd.number)throw denied();
        if(mine(previous,p).state!=="pending")throw conflict();
        data={...previous,state:"withdrawn"};
      } else {
        const e=await store.findByCreditCode(cmd.carrierCode);
        if(!e || e.tenantId!==p.tenantId || e.state!=="active" || e.creditCode!==cmd.carrierCode)throw denied();
        const open=await repo.pending(p.subjectId,e.id,cmd.role,cmd.registrationCode);
        if(open) {
          if(mine(open,p).state!=="pending" || open.enterpriseId!==e.id || open.role!==cmd.role
            || open.registrationCode!==cmd.registrationCode)throw denied();
          throw new MultimodalError("state_conflict","同一服务企业和客户主体已有该岗位的待核申请，请查原申请或撤回后更正");
        }
        const {operationId,...fields}=cmd;
        data={...LinkFields.parse(fields),tenantId:p.tenantId,userId:p.subjectId,enterpriseId:e.id,partyId:null,
          number:"KH"+randomBytes(8).toString("hex").toUpperCase(),state:"pending"};
      }
      const v=LinkRecord.parse({...data,operationId:cmd.operationId,updatedAt:new Date().toISOString(),actorId:p.subjectId,fingerprint});
      await repo.append(v);
      await this.audit(store,v);
      return receipt(v);
    });
  }
  preview(p:CorePrincipal,enterpriseId:string,partyId:string,number:string) {
    if(p.audience!=="operator")throw denied();
    Id.parse(enterpriseId);Id.parse(partyId);
    return this.execution.run({principal:p,permission:"customer-members:manage",purpose:"business"},async(store,a)=>{
      if(a.userId!==p.subjectId || a.tenantId!==p.tenantId || a.supervisionRead || !a.enterpriseRead
        || !a.directoryPermissions?.includes("customer-members:read") || !a.directoryPermissions.includes("customer-members:manage"))throw denied();
      await this.directory.assertReadIn(store,a,enterpriseId,"parties:read");
      if(!(await store.members(enterpriseId)).some(m=>m.active && m.enterpriseId===enterpriseId && m.userId===p.subjectId
        && (m.role==="administrator" || m.role==="business")))throw denied();
      const ent=await store.find(enterpriseId),party=await store.directory.party(enterpriseId,partyId);
      if(!ent || ent.id!==enterpriseId || ent.tenantId!==a.tenantId || !party || party.id!==partyId)throw denied();
      const v=await pendingLink(this.repository(store,a.tenantId),ent,party,number);
      const previous=linkPredecessor(await store.directory.customerMembers(enterpriseId,partyId),partyId,v);
      const user=await this.userIn(store,v.userId);
      if(!user || user.id!==v.userId || user.tenantId!==a.tenantId || !user.isActive || user.isSaasAdmin
        || user.mustChangePassword || !await hasCustomerAccess(a,user.id))throw denied();
      const phone=user.phone?.replace(/[+ ()-]/g,"");
      await a.revalidate?.();
      return LinkPreview.parse({enterpriseId,partyId,partyRevision:party.revision,number,role:v.role,userId:user.id,
        ...(previous?{previousRevision:previous.revision}:{}),
        displayName:user.displayName,phoneSuffix:phone && /^\d{5,}$/.test(phone)?phone.slice(-4):null,updatedAt:v.updatedAt});
    });
  }
}
