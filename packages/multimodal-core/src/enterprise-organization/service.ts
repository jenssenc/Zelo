/** 开通方显式核定组织，不继承代办人的任职。只改变企业当前归属，不写公共人员、角色或历史企业快照。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { OrganizationSummary, SystemUserRow } from "@rental-os/platform-contracts";
import { MultimodalError } from "../contracts";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { administratorAvailable } from "../employee-applications/member-change";
import { Id, type Enterprise } from "../enterprise-contracts";
import type { MultimodalExecution, MultimodalRepository } from "../service";
import { AdministratorCandidate, AdministratorSearch, ConfirmOrganization, OrganizationLookup, OrganizationOption,
  OrganizationOptions, OrganizationReceipt, type OrganizationRecord } from "./contracts";

export interface OrganizationRepository {
  operation(enterpriseId:string, operationId:string, actor:string, fingerprint?:string):Promise<OrganizationRecord|undefined>;
  pendingStaff(enterpriseId:string):Promise<boolean>;
  save(value:OrganizationRecord, enterprise:Enterprise, fingerprint:string):Promise<void>;
}
export interface OrganizationSources {
  execution:MultimodalExecution;
  manager():Promise<{tenantId:string;userId:string}>;
  directory:{
    listOrganizations(tenantId:string):Promise<OrganizationSummary[]>;
    listUsers(tenantId:string):Promise<SystemUserRow[]>;
  };
  userIn(store:MultimodalRepository,id:string):Promise<SystemUserRow|undefined>;
  organizationIn(store:MultimodalRepository,tenant:string,id:string):Promise<Pick<OrganizationSummary,"tenantId"|"id"|"name"|"code"|"status">|undefined>;
  repository(store:MultimodalRepository,tenant:string):OrganizationRepository;
}
const denied=()=>new MultimodalError("denied","请核对当前开通权限、所属组织及原账号");
const changed=()=>new MultimodalError("revision_conflict","企业或组织资料已变化，请重新核对");
const conflict=(message:string)=>new MultimodalError("state_conflict",message);
function publicReceipt({actorId,evidence,...value}:OrganizationRecord) {
  return OrganizationReceipt.parse(value);
}
function available(e:Enterprise) {
  if(e.state!=="approved" && e.state!=="active") throw conflict("仅已通过审核或已启用的企业可以核定任职组织");
}
function compatible(e:Enterprise,id:string,target:string,user?:SystemUserRow) {
  return user?.id===id && user.tenantId===e.tenantId && (user.dataScope==="all"
    || user.dataScope==="organization" && user.organizationId===target
    || user.dataScope==="own" && user.id===e.createdBy);
}
export class EnterpriseOrganizationService {
  constructor(private readonly deps:OrganizationSources) {}
  private async manager(p:CorePrincipal) {
    if(p.audience!=="operator") throw denied();
    const actor=await this.deps.manager();
    if(actor.userId!==p.subjectId || actor.tenantId!==p.tenantId) throw denied();
  }
  private async run<T>(p:CorePrincipal,id:string,work:(store:MultimodalRepository,e:Enterprise,repo:OrganizationRepository)=>Promise<T>,
    write=false, target?:string, nextOrganization?:string) {
    Id.parse(id);
    await this.manager(p);
    return this.deps.execution.run({principal:p,permission:"onboarding:activate",purpose:"business",
      write,startsNewBusiness:write,administratorId:target},async(store,access)=>{
      if(access.userId!==p.subjectId || access.tenantId!==p.tenantId || !access.globalRead || !access.enterpriseRead
        || access.dataScope!=="all") throw denied();
      const e=await store.find(id);
      if(!e || e.id!==id || e.tenantId!==p.tenantId) throw denied();
      if(target) {
        const scope=access.administratorScope;
        if(access.authorizedAdministratorId!==target || !scope)throw denied();
        if(nextOrganization) {
          // 目标登录和 Core 分配由原执行器同事务核定。这里核调整后的范围与管理员权限。
          if(!await administratorAvailable({...e,organizationId:nextOrganization},target,await this.deps.userIn(store,target),
            (u,key)=>hasEffectivePermission(u.permissions,"multimodal:"+key),
            async u=>u.id===access.authorizedAdministratorId && u.dataScope===scope.dataScope
              && (u.organizationId??null)===scope.organizationId))throw denied();
        } else if(scope.dataScope!=="organization" || !e.organizationId || scope.organizationId!==e.organizationId)throw denied();
      }
      return work(store,e,this.deps.repository(store,p.tenantId));
    });
  }
  private async optionsFor(p:CorePrincipal) {
    const rows=await this.deps.directory.listOrganizations(p.tenantId);
    const choices=rows.filter(r=>r.tenantId===p.tenantId && r.status==="enabled")
      .map(({id,code,name})=>OrganizationOption.parse({id,code,name}));
    if(new Set(choices.map(row=>row.id)).size!==choices.length) throw changed();
    return choices;
  }
  async options(p:CorePrincipal,id:string) {
    const enterprise=await this.run(p,id,async(_,e)=>{available(e);return e;});
    const options=await this.optionsFor(p);
    return this.run(p,id,async(_,e)=>{
      if(e.revision!==enterprise.revision) throw changed();
      const {tenantId,legalName,creditCode,state,revision,organizationId}=e;
      return OrganizationOptions.parse({enterprise:{id,tenantId,legalName,creditCode,state,revision,organizationId},options});
    });
  }
  lookup(p:CorePrincipal,id:string,op:string) {
    Id.parse(op);
    return this.run(p,id,async(_,e,repo)=>{
      const value=await repo.operation(e.id,op,p.subjectId);
      return OrganizationLookup.parse(value?{status:"recorded",receipt:publicReceipt(value)}:{status:"unavailable"});
    });
  }
  async confirm(p:CorePrincipal,id:string,input:unknown) {
    const cmd=ConfirmOrganization.parse(input);
    const fp=createHash("sha256").update(JSON.stringify(["enterprise-organization",p.tenantId,p.subjectId,id,cmd])).digest("hex");
    const initial=await this.run(p,id,async(store,e,repo)=>{
      const prior=await repo.operation(e.id,cmd.operationId,p.subjectId,fp);
      if(prior)return {prior};
      available(e);
      if(e.revision!==cmd.expectedRevision || e.creditCode!==cmd.creditCode)throw changed();
      const admins=e.state==="active"?(await store.members(id)).filter(m=>m.enterpriseId===id && m.active && m.role==="administrator"):[];
      return {active:e.state==="active",admins};
    });
    if(initial.prior)return publicReceipt(initial.prior);
    const choice=(await this.optionsFor(p)).find(r=>r.id===cmd.organization.id);
    if(!choice || choice.code!==cmd.organization.code || choice.name!==cmd.organization.name) throw changed();
    let keeper: {userId:string;revision:number}|undefined;
    if(initial.active) {
      // 仅在只读阶段找可继续任职的人员。写入不改用其他候选重试。
      for(const candidate of initial.admins) {
        try {
          await this.run(p,id,async(_,e)=>{if(e.revision!==cmd.expectedRevision)throw changed();},
            false,candidate.userId,choice.id);
          keeper={userId:candidate.userId,revision:candidate.revision};
          break;
        } catch(error) {
          if(!error || typeof error!=="object" || !("code" in error) || error.code!=="denied")throw error;
        }
      }
      if(!keeper)throw conflict("调整后须有可登录、已分配本业务且可管理成员的在岗管理员，请先核实接任人");
    }
    return this.run(p,id,async(store,e,repo)=>{
      const saved=await repo.operation(id,cmd.operationId,p.subjectId,fp);
      if(saved) return publicReceipt(saved);
      available(e);
      if(e.revision!==cmd.expectedRevision || e.creditCode!==cmd.creditCode || !Number.isSafeInteger(e.revision+1)) throw changed();
      const row=await this.deps.organizationIn(store,e.tenantId,choice.id);
      if(!row || row.tenantId!==e.tenantId || row.id!==choice.id || row.status!=="enabled"
        || row.name!==choice.name || row.code!==choice.code) throw changed();
      if(e.organizationId===row.id) throw conflict("企业已属于该组织，无须重复调整");
      if(await repo.pendingStaff(id)) throw conflict("请先办结当前企业的开户申请，再调整组织");
      if(e.state==="active") {
        const members=await store.members(id);
        if(!keeper || !members.some(m=>m.active && m.role==="administrator" && m.enterpriseId===id
          && m.userId===keeper?.userId && m.revision===keeper.revision)) throw changed();
        for(const m of members.filter(m=>m.active)) {
          if(m.enterpriseId!==id || !compatible(e,m.userId,row.id,await this.deps.userIn(store,m.userId)))
            throw conflict("调整后有在岗人员无法访问本企业，请先核对成员数据范围");
        }
      }
      const time=new Date().toISOString();
      const receipt:OrganizationRecord={tenantId:e.tenantId,enterpriseId:e.id,operationId:cmd.operationId,
        actorId:p.subjectId,previousOrganizationId:e.organizationId,organization:choice,revision:e.revision+1,
        evidence:cmd.evidence,confirmedAt:time};
      await repo.save(receipt,{...e,organizationId:choice.id,revision:receipt.revision,updatedAt:time},fp);
      return publicReceipt(receipt);
    },true,keeper?.userId,choice.id);
  }
  /** 只返回本次准确账号的候选。实名、原范围及 Core 分配均须在原账号租约下再次验证。 */
  async administrator(p:CorePrincipal,id:string,input:unknown) {
    const query=AdministratorSearch.parse(input);
    const org=await this.run(p,id,async(_,e)=>{
      if(e.revision!==query.expectedRevision) throw changed();
      if(e.state!=="approved" || !e.organizationId) throw conflict("请先核实已审企业的所属组织");
      return e.organizationId;
    });
    const matches=(await this.deps.directory.listUsers(p.tenantId)).filter(u=>
      u.tenantId===p.tenantId && u.account===query.account && u.organizationId===org);
    if(matches.length!==1) throw denied();
    const target=matches[0].id;
    return this.run(p,id,async(store,e)=>{
      if(e.revision!==query.expectedRevision || e.state!=="approved" || e.organizationId!==org) throw changed();
      const unit=await this.deps.organizationIn(store,e.tenantId,org);
      const user=await this.deps.userIn(store,target);
      if(!unit || unit.id!==org || unit.tenantId!==e.tenantId || unit.status!=="enabled"
        || !user || user.id!==target || user.tenantId!==p.tenantId || user.account!==query.account
        || !user.isActive || user.mustChangePassword || user.isSaasAdmin || user.isPlatformAdmin
        || user.organizationId!==org || user.dataScope!=="organization" || user.locationScope?.mode==="selected"
        || !["enterprise:read","members:read","members:manage"].every(k=>user.permissions.includes("multimodal:"+k))) throw denied();
      return AdministratorCandidate.parse({enterpriseId:id,revision:e.revision,userId:target,name:user.displayName,
        organization:{id:org,code:unit.code,name:unit.name}});
    },false,target);
  }
}
