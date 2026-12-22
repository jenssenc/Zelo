/** 员工开户只写企业内申请及成员关系。邀请和分配各有自己的提交点，未知结果只查原键。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { EnterpriseMemberSchema, MultimodalError } from "../contracts";
import { Id, type Enterprise } from "../enterprise-contracts";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import { ApplyStaff, StaffDecision, StaffInvitationProgress, StaffLookup, StaffPage, StaffQuery, StaffReceipt, StaffRequest, StaffView } from "./contracts";
import type { StaffRepository } from "./postgres";
import { checkStaffUser, StaffPlatformAccess } from "./platform";
import { CheckStaffAccess, PrepareAdministrator, StaffAccess, StaffNames, StaffMatch, StaffMatchResult, StaffHistoryQuery, StaffHistory, staffReadAreas } from "./contracts";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import { OperationsRoster, OperationsRosterQuery } from "./contracts";

function roleReads(role: keyof typeof staffReadAreas, user: SystemUserRow) {
  return staffReadAreas[role].filter(k=>hasEffectivePermission(user.permissions,"multimodal:"+k+":read"));
}

export interface StaffDependencies {
  execution: MultimodalExecution;
  repository(store: MultimodalRepository, tenantId: string): StaffRepository;
  userIn(store: MultimodalRepository, id: string): Promise<SystemUserRow | undefined>;
  staffIn(store:MultimodalRepository,tenantId:string,ids:string[]|{organizationId:string;account:string;displayName:string}):Promise<Pick<SystemUserRow,
    "id"|"tenantId"|"displayName"|"isActive"|"mustChangePassword"|"isSaasAdmin">[]>;
  organizationEnabledIn(store:MultimodalRepository,tenant:string,id:string):Promise<boolean>;
  platform: StaffPlatformAccess;
}
type Context = { store: MultimodalRepository; repo: StaffRepository; access: MultimodalAccess; enterprise: Enterprise };
const denied = () => new MultimodalError("denied", "请核对企业、当前管理员和人员开通权限");
const conflict = (message: string) => new MultimodalError("state_conflict", message);
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
function view(value: StaffRequest, detail = false) {
  const { tenantId, organizationId, platformRoleId, approvalId, applicant, actorId, approver, operationId,
    invitationKey, enterpriseRevision, assignmentActor, targetUserId, boundUserId, existingAssignmentKey, sponsor, applicantMemberRevision, ...fields } = value;
  return StaffView.parse(detail ? fields : { ...fields, email: fields.email[0] + "***@" + fields.email.split("@")[1],
    phone: "***" + fields.phone.slice(-4), evidence: "请查看详情", reason: "请查看详情" });
}
const receipt = (v: StaffRequest) => StaffReceipt.parse({ operationId: v.operationId, tenantId: v.tenantId, value: view(v) });
function actor(p: CorePrincipal, a: MultimodalAccess, review: boolean) {
  if (p.audience !== "operator" || p.tenantId !== a.tenantId || p.subjectId !== a.userId || !a.enterpriseRead
    || (review ? !a.globalRead || a.dataScope !== "all" : !a.membersRead || a.supervisionRead)) throw denied();
}
async function administrator(store: MultimodalRepository, id: string, userId: string) {
  const matches=(await store.members(id)).filter(m=>m.enterpriseId===id && m.userId===userId);
  if(matches.length!==1 || !matches[0].active || matches[0].role!=="administrator")throw denied();
  return matches[0];
}
// 旧申请没有任职修订。只认首版或有原更新时间证明任职未变的关系，否则由现任管理员明确接任。
function sameAppointment(v:StaffRequest,m:ReturnType<typeof EnterpriseMemberSchema.parse>) {
  const revision=v.sponsor?.memberRevision??v.applicantMemberRevision;
  return revision!==undefined ? revision===m.revision : m.revision===1
    || !!m.updatedAt && Date.parse(m.updatedAt)<Date.parse(v.submittedAt);
}
function same(value: StaffRequest | undefined, ent: string, id?: string) {
  if (!value || value.enterpriseId !== ent || id && value.id !== id) throw new MultimodalError("not_found", "当前范围没有这份员工申请");
  return value;
}
export class StaffApplicationService {
  constructor(private readonly deps: StaffDependencies) {}
  private async run<T>(p: CorePrincipal, ent: string, review: boolean, write: boolean, work: (c: Context) => Promise<T>,
    options: { start?: boolean; target?: string } = {}) {
    Id.parse(ent);
    if (review) await this.deps.platform.manager(p);
    return this.deps.execution.run({ principal:p, permission:review ? "onboarding:activate" : "members:manage",
      purpose:"business", write, startsNewBusiness: options.start, administratorId: options.target, enablingMember: !!options.target },
    async (store, access) => {
      actor(p, access, review);
      const e = await store.find(ent);
      if (!e || e.tenantId !== access.tenantId || e.id !== ent) throw denied();
      if (!review) {
        if (!(access.dataScope === "all" || access.dataScope === "organization" && access.organizationId && access.organizationId === e.organizationId
          || access.dataScope === "own" && e.createdBy === access.userId)) throw denied();
        await administrator(store, ent, access.userId);
      }
      const repo = this.deps.repository(store, access.tenantId);
      return work({ store, repo, access, enterprise: e });
    });
  }
  /** 运营核对企业任职，不提供公共账号目录、成员凭据或经营写入。 */
  operationsRoster(p:CorePrincipal,enterpriseId:string,input:unknown) {
    const q=OperationsRosterQuery.parse(input);
    Id.parse(enterpriseId);
    if(p.audience!=="operator")throw denied();
    return this.deps.execution.run({principal:p,permission:"platform-operations:read",purpose:"business"},async(store,access)=>{
      const authorize=()=>{
        assertOperationsEnterprises(access,[enterpriseId]);
        if(access.tenantId!==p.tenantId || access.userId!==p.subjectId || !access.enterpriseRead || !access.membersRead
          || access.principal?.audience!=="operator" || access.principal.tenantId!==p.tenantId
          || access.principal.subjectId!==p.subjectId)throw denied();
      };
      authorize();
      const current=async()=>{
        const e=await store.find(enterpriseId);
        if(!e || e.tenantId!==p.tenantId || e.id!==enterpriseId || e.revision!==q.enterpriseRevision)throw denied();
        const all=await store.members(enterpriseId);
        if(all.some(m=>m.enterpriseId!==enterpriseId) || new Set(all.map(m=>m.userId)).size!==all.length)throw denied();
        return all.filter(m=>m.active===(q.active==="active")).sort((a,b)=>a.userId<b.userId?-1:a.userId>b.userId?1:0);
      };
      const members=await current(),visible=members.slice(q.offset,q.offset+q.limit);
      // 离岗仅展示原岗位和原时间，不能借旧任职查询该人的现账户。
      const ids=visible.filter(m=>m.active).map(m=>m.userId);
      const staff=ids.length?await this.deps.staffIn(store,p.tenantId,ids):[];
      const byId=new Map(staff.map(u=>[u.id,u]));
      if(byId.size!==staff.length || staff.some(u=>!ids.includes(u.id) || u.tenantId!==p.tenantId || u.isSaasAdmin))throw denied();
      const rows=visible.map(m=>{
        const user=byId.get(m.userId);
        return {role:m.role,memberRevision:m.revision,updatedAt:m.updatedAt,
          key:hash(p.tenantId,enterpriseId,m.userId,m.revision,m.updatedAt),name:user?.displayName.trim()||null,
          account:!user?"unavailable":!user.isActive?"disabled":user.mustChangePassword?"reset_required":"active"};
      });
      const latest=await current();
      if(latest.length!==members.length || visible.some((m,i)=>{
        const v=latest[q.offset+i];
        return v?.userId!==m.userId || v.revision!==m.revision || v.role!==m.role;
      }))throw conflict("企业任职已变化，请重新读取成员名单");
      await access.revalidate?.();
      authorize();
      return OperationsRoster.parse({...q,tenantId:p.tenantId,enterpriseId,total:members.length,rows});
    });
  }
  /** 只读定位已有原账号。先核本企业管理员，再由宿主锁定目标用户并核真实分配；不开放租户人员目录。 */
  async match(p:CorePrincipal,enterpriseId:string,input:unknown) {
    const q=StaffMatch.parse(input);
    const original=await this.run(p,enterpriseId,false,false,async c=>{
      const e=c.enterprise;
      if(e.state!=="active" || !e.organizationId || !await this.deps.organizationEnabledIn(c.store,e.tenantId,e.organizationId))throw denied();
      const candidates=await this.deps.staffIn(c.store,e.tenantId,{organizationId:e.organizationId,account:q.account,displayName:q.name});
      const target=candidates[0];
      if(candidates.length!==1 || !target || target.tenantId!==e.tenantId || !target.isActive || target.isSaasAdmin
        || target.mustChangePassword || target.id===p.subjectId || target.displayName!==q.name)throw denied();
      return {userId:target.id,revision:e.revision,organizationId:e.organizationId};
    });
    return this.run(p,enterpriseId,false,false,async c=>{
      const e=c.enterprise,scope=c.access.administratorScope;
      if(e.revision!==original.revision || e.organizationId!==original.organizationId || e.state!=="active"
        || c.access.authorizedAdministratorId!==original.userId || scope?.dataScope!=="organization"
        || scope.organizationId!==e.organizationId || !await this.deps.organizationEnabledIn(c.store,e.tenantId,e.organizationId))throw denied();
      const u=await this.deps.userIn(c.store,original.userId);
      if(!u || u.id!==original.userId || u.tenantId!==e.tenantId || u.account!==q.account || u.displayName!==q.name
        || !u.isActive || u.isPlatformAdmin || u.isSaasAdmin || u.mustChangePassword || u.dataScope!=="organization"
        || u.organizationId!==e.organizationId || u.locationScope?.mode==="selected"
        || !u.permissions.includes("multimodal:enterprise:read")
        || q.role==="administrator" && !["multimodal:members:read","multimodal:members:manage"].every(code=>u.permissions.includes(code)))
        throw denied();
      if((await c.store.members(enterpriseId)).some(m=>m.userId===u.id))
        throw conflict("本企业已有该账号的成员历史，请在原关系上办理");
      await c.access.revalidate?.();
      return StaffMatchResult.parse({enterpriseId,userId:u.id,name:u.displayName,role:q.role,reads:roleReads(q.role,u),
        basis:hash(p.tenantId,p.subjectId,enterpriseId,e.revision,original.organizationId,u.id,q,[...u.roleIds].sort(),[...u.permissions].sort())});
    },{target:original.userId});
  }
  async checkAccess(p:CorePrincipal,enterpriseId:string,input:unknown) {
    const q=CheckStaffAccess.parse(input);
    const memberIn=async(c:Context)=>{
      if(!["active","suspended"].includes(c.enterprise.state))throw denied();
      const members=(await c.store.members(enterpriseId)).filter(m=>m.enterpriseId===enterpriseId && m.userId===q.userId);
      if(members.length!==1 || !members[0].active || members[0].revision!==q.memberRevision)throw denied();
      return members[0];
    };
    // 管理员只能核查本企业仍在岗的员工。先确认归属，才允许平台校验目标账号和 Core 分配。
    const initial=await this.run(p,enterpriseId,false,false,async c=>({
      role:(await memberIn(c)).role,enterpriseRevision:c.enterprise.revision
    }));
    return this.run(p,enterpriseId,false,false,async c=>{
      const member=await memberIn(c),e=c.enterprise,scope=c.access.administratorScope;
      if(e.revision!==initial.enterpriseRevision || member.role!==initial.role || !scope
        || c.access.authorizedAdministratorId!==q.userId || !(scope.dataScope==="all"
        || scope.dataScope==="own" && e.createdBy===q.userId
        || scope.dataScope==="organization" && scope.organizationId && scope.organizationId===e.organizationId
          && await this.deps.organizationEnabledIn(c.store,e.tenantId,scope.organizationId)))throw denied();
      const u=await this.deps.userIn(c.store,q.userId);
      if(!u || u.id!==q.userId || u.tenantId!==e.tenantId || !u.isActive || u.isSaasAdmin || u.mustChangePassword
        || u.dataScope!==scope.dataScope || u.locationScope?.mode==="selected"
        || u.dataScope==="organization" && u.organizationId!==scope.organizationId
        || !hasEffectivePermission(u.permissions,"multimodal:enterprise:read"))throw denied();
      const reads=roleReads(member.role,u);
      await c.access.revalidate?.();
      return StaffAccess.parse({...q,enterpriseId,enterpriseState:e.state,role:member.role,
        scope:scope.dataScope,reads,checkedAt:new Date().toISOString()});
    },{target:q.userId});
  }
  names(p:CorePrincipal,enterpriseId:string) {
    return this.run(p,enterpriseId,false,false,async ({store,enterprise,access})=>{
      if(!["active","suspended"].includes(enterprise.state)) throw denied();
      // 查询集合只来自本企业原成员表，不接受客户端人员编号或账号目录搜索。
      const members=(await store.members(enterpriseId)).filter(m=>m.active);
      if(members.some(m=>m.enterpriseId!==enterpriseId) || new Set(members.map(m=>m.userId)).size!==members.length) throw denied();
      const rows=[];
      for(let i=0;i<members.length;i+=100) {
        const batch=members.slice(i,i+100),revisions=new Map(batch.map(m=>[m.userId,m.revision]));
        const identities=await this.deps.staffIn(store,enterprise.tenantId,[...revisions.keys()]);
        for(const user of identities) {
          const revision=revisions.get(user.id);
          if(!revision || user.tenantId!==enterprise.tenantId || user.isSaasAdmin) throw denied();
          revisions.delete(user.id);
          if(!user.displayName.trim()) continue;
          rows.push({userId:user.id,revision,name:user.displayName.trim(),
            status:!user.isActive?"disabled":user.mustChangePassword?"reset_required":"active"});
        }
      }
      const latest=await store.members(enterpriseId);
      const current=new Map(latest.filter(m=>m.active && m.enterpriseId===enterpriseId).map(m=>[m.userId,m]));
      if(current.get(access.userId)?.role!=="administrator" || current.size!==members.length
        || members.some(m=>current.get(m.userId)?.revision!==m.revision)) throw denied();
      await access.revalidate?.();
      return StaffNames.parse({tenantId:enterprise.tenantId,enterpriseId,rows});
    });
  }
  async page(p: CorePrincipal, enterpriseId: string | null, input: unknown) {
    const q = StaffQuery.parse(input);
    const read = async (repo: StaffRepository) => {
      const page = await repo.page(enterpriseId, q);
      return StaffPage.parse({ rows: page.rows.map(v => {
        if (v.tenantId !== p.tenantId || enterpriseId && v.enterpriseId !== enterpriseId) throw denied();
        return view(v);
      }), total: page.total });
    };
    if (enterpriseId !== null) return this.run(p, enterpriseId, false, false, c => read(c.repo));
    await this.deps.platform.manager(p);
    return this.deps.execution.run({ principal:p, permission:"onboarding:activate", purpose:"business" }, async (store, access) => {
      actor(p, access, true);
      return read(this.deps.repository(store, access.tenantId));
    });
  }
  detail(p: CorePrincipal, ent: string, id: string, review: boolean) {
    Id.parse(id);
    return this.run(p, ent, review, false, async c => {
      const v=same(await c.repo.current(id),ent,id);
      if(v.firstAdministrator && !review || v.tenantId!==p.tenantId)throw denied();
      const detail=view(v,true);
      return !review && await this.successor(c,v)?StaffView.parse({...detail,canTakeOver:true}):detail;
    });
  }
  history(p:CorePrincipal,ent:string,id:string,review:boolean,input:unknown) {
    Id.parse(id);
    const {revision,offset}=StaffHistoryQuery.parse(input);
    return this.run(p,ent,review,false,async c=>{
      const v=same(await c.repo.current(id),ent,id);
      if(v.tenantId!==p.tenantId || v.firstAdministrator && !review)throw denied();
      if(v.revision!==revision || offset>=revision)throw conflict("申请已更新，请重新读取当前进度");
      const versions=await c.repo.history(ent,id,revision,offset);
      if(versions.length!==Math.min(10,revision-offset))throw conflict("员工申请历史不完整，请核实原件");
      const rows=versions.map((entry,i)=>{
        if(entry.tenantId!==p.tenantId || entry.enterpriseId!==ent || entry.id!==id || entry.revision!==revision-offset-i
          || entry.firstAdministrator!==v.firstAdministrator || entry.applicant!==v.applicant || entry.role!==v.role
          || entry.organizationId!==v.organizationId || entry.submittedAt!==v.submittedAt
          || entry.applicantMemberRevision!==v.applicantMemberRevision
          || entry.name!==v.name || entry.email!==v.email || entry.phone!==v.phone
          || entry.revision===v.revision && entry.operationId!==v.operationId)throw denied();
        const takeover=entry.sponsor?.operationId===entry.operationId;
        if(takeover && entry.sponsor?.userId!==entry.actorId)throw denied();
        return {revision:entry.revision,state:entry.state,updatedAt:entry.updatedAt,reason:entry.reason,
          mine:entry.actorId===p.subjectId,takeover,actor:takeover?"successor":entry.firstAdministrator?"reviewer":
            entry.revision===1?"applicant":entry.state==="withdrawn"?"administrator":"reviewer"};
      });
      await c.access.revalidate?.();
      return StaffHistory.parse({enterpriseId:ent,requestId:id,revision,rows});
    });
  }
  lookup(p: CorePrincipal, ent: string, op: string, review: boolean) {
    Id.parse(op);
    return this.run(p, ent, review, false, async c => {
      const v = await c.repo.operation(op, p.subjectId);
      if(v?.firstAdministrator && !review)throw denied();
      return StaffLookup.parse(v ? {status:"recorded", receipt:receipt(same(v,ent))} : {status:"unavailable"});
    });
  }
  apply(p: CorePrincipal, ent: string, input: unknown) {
    const parsed = ApplyStaff.parse(input), cmd = {...parsed,email:parsed.email.toLowerCase()}, fp = hash(p.subjectId,ent,"apply",cmd);
    return this.run(p, ent, false, true, async ({repo,store,enterprise:e}) => {
      const prior = await repo.operation(cmd.operationId,p.subjectId,fp);
      if (prior) return receipt(same(prior,ent));
      if (e.state !== "active" || !e.organizationId || !await this.deps.organizationEnabledIn(store,e.tenantId,e.organizationId))
        throw conflict("请先启用企业并核准所属组织");
      if (await repo.hasOpen(ent,cmd.email,cmd.phone)) throw conflict("本企业已有同手机号或邮箱的在办申请，请查看原记录");
      const applicant=await administrator(store,ent,p.subjectId);
      const now = new Date().toISOString();
      const v = StaffRequest.parse({ ...cmd, tenantId:p.tenantId, enterpriseId:ent, enterpriseName:e.legalName, organizationId:e.organizationId,
        enterpriseRevision:e.revision, id:randomUUID(), revision:1, state:"pending", applicant:p.subjectId,
        applicantMemberRevision:applicant.revision,actorId:p.subjectId,
        submittedAt:now, updatedAt:now, reason:cmd.evidence, approvalId:null, approver:null, invitationKey:null,
        assignmentActor:null, platformRoleId:null, targetUserId:null, boundUserId:null });
      await repo.append(v,e,fp);
      return receipt(v);
    }, {start:true});
  }
  /** 企业尚无管理员时，仅获权开通人员能凭审核后的原主体和任职组织准备账号。
   * 初次分配与邀请共用原外部收据机制；不在此处写成员或激活企业。 */
  async prepareAdministrator(p:CorePrincipal,ent:string,input:unknown) {
    const parsed=PrepareAdministrator.parse(input);
    const {creditCode,organizationId,expectedRevision,action,...person}={...parsed,email:parsed.email.toLowerCase()};
    const fp=hash(p.subjectId,ent,"first-administrator",{...parsed,email:person.email});
    const check=async(c:Context)=>{
      const saved=await c.repo.operation(person.operationId,p.subjectId,fp);
      if(saved) {
        if(!saved.firstAdministrator || saved.tenantId!==p.tenantId)throw denied();
        return same(saved,ent);
      }
      const e=c.enterprise;
      if(e.state!=="approved" || e.administratorId || e.revision!==expectedRevision || e.creditCode!==creditCode
        || e.organizationId!==organizationId || !await this.deps.organizationEnabledIn(c.store,e.tenantId,organizationId)
        || (await c.store.members(ent)).length) throw conflict("请重新核实已审核的企业、组织和首位管理员状态");
      if(await c.repo.firstInProgress(ent))throw conflict("已有首位管理员正在开通，请在开户审核中继续原记录");
    };
    const first=await this.run(p,ent,true,false,async c=>({saved:await check(c),e:c.enterprise}));
    if(first.saved)return receipt(first.saved);
    const now=new Date().toISOString();
    const preparation=StaffRequest.parse({...person,firstAdministrator:true,role:"administrator",scope:"organization",
      id:randomUUID(),enterpriseId:ent,tenantId:p.tenantId,organizationId,enterpriseName:first.e.legalName,
      enterpriseRevision:expectedRevision,actorId:p.subjectId,applicant:p.subjectId,revision:1,state:"pending",
      submittedAt:now,updatedAt:now,reason:person.evidence,approvalId:null,approver:null,platformRoleId:null,
      assignmentActor:null,targetUserId:null,invitationKey:null,boundUserId:null});
    const target=action==="assign_existing"?await this.deps.platform.existing(p,preparation):undefined;
    if(target)await this.deps.platform.checkFirstAssignment(p,target.userId);
    const roleId=target?.roleId??await this.deps.platform.preflight(preparation);
    const value=StaffRequest.parse({...preparation,approvalId:person.operationId,approver:p.subjectId,platformRoleId:roleId,
      ...(target?{state:"assigning",existingAssignmentKey:randomUUID(),targetUserId:target.userId,assignmentActor:p.subjectId}
        :{state:"inviting",invitationKey:randomUUID()})});
    const prior=await this.run(p,ent,true,true,async c=>{
      const saved=await check(c);
      if(saved)return saved;
      if(c.enterprise.legalName!==value.enterpriseName)throw denied();
      if(target)await this.target(c,value,target.userId);
      await c.repo.append(value,c.enterprise,fp);
    },{start:true});
    if(prior)return receipt(prior);
    return this.dispatch(p,value,!target,!!target);
  }
  private async successor(c: Context, v: StaffRequest) {
    if(v.firstAdministrator || !["pending","inviting","assigning"].includes(v.state)
      || v.approver===c.access.userId || v.assignmentActor===c.access.userId || v.targetUserId===c.access.userId)return;
    const members=await c.store.members(v.enterpriseId);
    const active=(id:string)=>members.find(m=>m.enterpriseId===v.enterpriseId && m.userId===id && m.active && m.role==="administrator");
    const old=active(v.sponsor?.userId??v.applicant);
    if(old && sameAppointment(v,old))return;
    return active(c.access.userId);
  }
  private async valid(c: Context, v: StaffRequest) {
    const e = c.enterprise;
    if(v.firstAdministrator) {
      if(v.role!=="administrator" || e.state!=="approved" || e.administratorId || e.revision!==v.enterpriseRevision
        || v.enterpriseId!==e.id || e.tenantId!==v.tenantId || e.legalName!==v.enterpriseName
        || !e.organizationId || v.organizationId!==e.organizationId
        || !await this.deps.organizationEnabledIn(c.store,e.tenantId,e.organizationId)
        || (await c.store.members(e.id)).length)throw conflict("首位管理员的企业或任职组织已变化，请核实原开通记录");
      return;
    }
    if (v.tenantId !== e.tenantId || v.enterpriseId !== e.id || !e.organizationId || v.organizationId !== e.organizationId
      || e.state !== "active" || e.legalName !== v.enterpriseName
      || !await this.deps.organizationEnabledIn(c.store,e.tenantId,e.organizationId)) throw conflict("请核对企业启用状态、名称和原组织");
    const manager=await administrator(c.store,e.id,v.sponsor?.userId??v.applicant);
    if(!sameAppointment(v,manager))throw conflict("原经办人任职已变化，请由现任企业管理员接任原申请");
  }
  /** 外部核验不占用本域事务。前后都核原决定和当前岗位，观察本身不能产生分配。 */
  async invitationProgress(p:CorePrincipal,enterpriseId:string,requestId:string,approvalId:string) {
    Id.parse(requestId); Id.parse(approvalId);
    const current=()=>this.run(p,enterpriseId,true,false,async c=>{
      const approval=same(await c.repo.operation(approvalId,p.subjectId),enterpriseId,requestId);
      const v=same(await c.repo.current(requestId),enterpriseId,requestId);
      if(approval.state!=="inviting" || approval.approver!==p.subjectId || approval.approvalId!==approvalId
        || approval.operationId!==approvalId || !approval.invitationKey || approval.invitationKey!==v.invitationKey
        || v.approvalId!==approvalId || v.approver!==p.subjectId || !v.firstAdministrator && v.applicant===p.subjectId
        || v.revision<approval.revision || v.tenantId!==p.tenantId) throw denied();
      if(v.state==="inviting") {
        if(v.revision!==approval.revision || v.operationId!==approvalId) {
          if(!v.sponsor || v.sponsor.operationId!==v.operationId || v.actorId!==v.sponsor.userId || v.revision<=approval.revision)throw denied();
        }
        await this.valid(c,v);
      }
      return v;
    });
    const previous=await current();
    const invitation=previous.state==="inviting"?await this.deps.platform.observe(previous):undefined;
    const value=invitation?await current():previous;
    let state:"advanced"|"accepted"|"expired"|"delivery_failed"|"waiting"="advanced";
    if(invitation && value.state==="inviting") {
      if(invitation.status==="accepted") {
        if(!invitation.acceptedUserId || [p.subjectId,value.applicant].includes(invitation.acceptedUserId)) throw denied();
        state="accepted";
      } else if(invitation.status==="revoked" || invitation.status==="expired") state="expired";
      else if(invitation.status==="pending") state=invitation.deliveryStatus==="failed"?"delivery_failed":"waiting";
      else throw denied();
    }
    return StaffInvitationProgress.parse({enterpriseId,requestId,approvalId,revision:value.revision,state});
  }
  async decide(p: CorePrincipal, ent: string, id: string, input: unknown, review: boolean) {
    Id.parse(id);
    const cmd = StaffDecision.parse(input), fp = hash(p.subjectId,ent,id,cmd);
    if ((cmd.action === "withdraw" || cmd.action==="take_over") === review) throw denied();
    const begin = async (c: Context) => {
      const prior = await c.repo.operation(cmd.operationId,p.subjectId,fp);
      if (prior) return { prior:same(prior,ent,id) };
      const v = same(await c.repo.current(id),ent,id);
      if (v.revision !== cmd.expectedRevision) throw new MultimodalError("revision_conflict","申请已变化，请重新核对");
      if(v.tenantId!==p.tenantId || (v.firstAdministrator ? !review || cmd.action!=="sync"
        : review && (v.applicant===p.subjectId || v.sponsor?.userId===p.subjectId)))throw denied();
      if(cmd.action==="take_over") {
        const replacement=await this.successor(c,v);
        if(!replacement)throw conflict("请核实原管理员离岗和当前接任资格");
        const sponsor={userId:replacement.userId,memberRevision:replacement.revision,operationId:cmd.operationId,evidence:cmd.evidence};
        await this.valid(c,{...v,sponsor});
        return {current:v,sponsor};
      }
      if (cmd.action === "sync" ? !["inviting","assigning"].includes(v.state) : v.state !== "pending")
        throw conflict("当前状态不能办理此动作");
      if (cmd.action === "approve" || cmd.action === "bind_existing" || cmd.action === "assign_existing") await this.valid(c,v);
      return { current:v };
    };
    const first = await this.run(p,ent,review,false,begin);
    if (first.prior) return receipt(first.prior);
    const old = first.current;
    let update: Partial<StaffRequest> = {};
    let send = false, assign = false;
    switch (cmd.action) {
      case "take_over": break;
      case "withdraw": update.state = "withdrawn"; break;
      case "return": update.state = "returned"; break;
      case "assign_existing":
      case "bind_existing": {
        // 只由有权开通人员按原申请核验，企业端不能查询公共账号目录或提交目标人员编号。
        const {userId,roleId}=await this.deps.platform.existing(p,old);
        if(cmd.action==="assign_existing") {
          await this.deps.platform.checkFirstAssignment(p,userId);
          update={state:"assigning",approvalId:cmd.operationId,approver:p.subjectId,platformRoleId:roleId,
            existingAssignmentKey:randomUUID(),assignmentActor:p.subjectId,targetUserId:userId};
          assign=true;
          break;
        }
        update={state:"bound",approvalId:cmd.operationId,approver:p.subjectId,platformRoleId:roleId,
          targetUserId:userId,boundUserId:userId};
        break;
      }
      case "approve":
        update = { state:"inviting", platformRoleId:await this.deps.platform.preflight(old), invitationKey:randomUUID(),
          approvalId:cmd.operationId, approver:p.subjectId }; send = true; break;
      case "sync": {
        if(old.existingAssignmentKey) {
          if(old.state!=="assigning" || !old.targetUserId || old.invitationKey || old.approver!==p.subjectId)throw denied();
          await this.deps.platform.role(old);
          await this.deps.platform.assignment(p,old,false);
          update=old.firstAdministrator?{state:"prepared"}:{state:"bound",boundUserId:old.targetUserId};
          break;
        }
        const source = await this.deps.platform.observe(old);
        if (source.status === "expired" || source.status === "revoked") {
          if (old.state !== "inviting") throw denied();
          update.state = "expired"; break;
        }
        if (source.status !== "accepted" || !source.acceptedUserId)
          throw conflict(source.deliveryStatus === "failed" ? "邮件未送达，请在公共邀请中核对并撤回原邀请" : "尚未接受邀请，请保留原邀请继续核对");
        if ([p.subjectId, old.applicant,old.approver].includes(source.acceptedUserId)) throw denied();
        await this.deps.platform.role(old);
        if (old.state === "assigning") {
          if (old.targetUserId !== source.acceptedUserId) throw denied();
          await this.deps.platform.assignment(p,old,false);
          update = old.firstAdministrator?{state:"prepared"}:{state:"bound",boundUserId:source.acceptedUserId};
        } else {
          update = {state:"assigning",targetUserId:source.acceptedUserId,assignmentActor:p.subjectId}; assign = true;
        }
      }
    }
    const result = await this.run(p,ent,review,true,async c => {
      const checked = await begin(c);
      if (checked.prior) return {value:checked.prior, fresh:false};
      if(cmd.action==="take_over") {
        if(!checked.sponsor || checked.sponsor.memberRevision!==first.sponsor?.memberRevision)throw denied();
        update={sponsor:checked.sponsor};
      }
      // 清理已撤回或过期的邀请不创建岗位。即使原组织停用，也须能凭原邀请解除在办占用。
      if (cmd.action==="sync" && update.state!=="expired") await this.valid(c,checked.current);
      const v = StaffRequest.parse({...checked.current,...update,operationId:cmd.operationId,actorId:p.subjectId,revision:old.revision+1,
        reason:cmd.evidence,updatedAt:new Date().toISOString()});
      if (assign && v.targetUserId) await this.target(c,v,v.targetUserId);
      if(v.state==="prepared") {
        if(!v.firstAdministrator || !v.targetUserId || c.access.authorizedAdministratorId!==v.targetUserId
          || c.access.administratorScope?.dataScope!=="organization" || c.access.administratorScope.organizationId!==v.organizationId)
          throw denied();
        await this.target(c,v,v.targetUserId);
      }
      if (v.state === "bound") await this.bind(c,v);
      await c.repo.append(v,c.enterprise,fp);
      return {value:v,fresh:true};
    },{start:send || assign || update.state==="bound" || update.state==="prepared",
      target:update.state==="prepared"?old.targetUserId??undefined:update.boundUserId??undefined});
    const v = result.value;
    if (!result.fresh) return receipt(v);
    return this.dispatch(p,v,send,assign);
  }
  private async dispatch(p:CorePrincipal,v:StaffRequest,send:boolean,assign:boolean) {
    // 先落不可变决定，只有首次提交者能调用外部写入。超时后不发第二封、不换分配号。
    if (send || assign) {
      try {
        if (send) await this.deps.platform.invite(p,v);
        if (assign) await this.deps.platform.assignment(p,v,true);
      } catch { return receipt(v); }
      if (assign) {
        // 自动回写的独立修订不改变本次分配决定的原收据。
        await this.decide(p,v.enterpriseId,v.id,{action:"sync",expectedRevision:v.revision,operationId:randomUUID(),
          evidence:v.firstAdministrator?"已核实原账号分配，等待企业开通":"已核实原分配和企业岗位"},true)
          .catch(() => undefined);
      }
    }
    return receipt(v);
  }
  private async target(c: Context,v: StaffRequest,id: string) {
    const user=await this.deps.userIn(c.store,id);
    checkStaffUser(v,user);
    // 接受邀请时公共账号允许另填姓名且不采集电话。已有联系方式不能与核准原件冲突。
    if (user?.displayName !== v.name || (user.phone || !v.invitationKey) && user.phone !== v.phone)
      throw conflict("账号姓名或已登记手机号与原核准资料不符，请由人员管理方核实原账号后继续");
    if ((await c.store.members(v.enterpriseId)).some(m => m.userId === id)) throw conflict("已有成员历史，请由本企业核对原关系，不自动覆盖");
  }
  private async bind(c: Context,v: StaffRequest) {
    if(v.firstAdministrator)throw denied();
    const id = v.boundUserId, scope = c.access.administratorScope;
    if (!id || id !== v.targetUserId || c.access.authorizedAdministratorId !== id || scope?.dataScope !== "organization"
      || scope.organizationId !== c.enterprise.organizationId) throw denied();
    await this.target(c,v,id);
    await c.store.setMember(EnterpriseMemberSchema.parse({enterpriseId:v.enterpriseId,userId:id,revision:1,active:true,
      role:v.role,evidence:"员工开户申请 " + v.id + "，" + v.evidence,updatedAt:v.updatedAt}),0);
  }
}
