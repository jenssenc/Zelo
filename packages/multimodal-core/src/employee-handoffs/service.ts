/** 本企业管理员移交在岗或已离岗人员的客服责任。复用原工单、待接手、原操作、事件与审计。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { Id } from "../enterprise-contracts";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import type { MultimodalCommunicationService } from "../communications/service";
import { CommunicationReceipt, CommunicationReceiptLookup } from "../communications/contracts";
import { HandoffCommand, HandoffPage, HandoffQuery } from "./contracts";

const denied = () => new MultimodalError("denied","请核对本企业管理员岗位、员工管理与客服办理权限");
type Context = {store:MultimodalRepository;access:MultimodalAccess;principal:CorePrincipal};
type Candidates = (store:MultimodalRepository,tenant:string,enterprise:string,after?:string,activeMemberId?:string)=>Promise<string[]>;

export class EmployeeHandoffService {
  constructor(private readonly execution:MultimodalExecution,private readonly communications:MultimodalCommunicationService,
    private readonly candidates:Candidates) {}

  private run<T>(principal:CorePrincipal,enterpriseId:string,write:boolean,work:(ctx:Context)=>Promise<T>) {
    Id.parse(enterpriseId);
    if(principal.audience!=="operator")throw denied();
    return this.execution.run({principal,permission:"members:manage",purpose:"business",write},async(store,access)=>{
      if(access.tenantId!==principal.tenantId || access.userId!==principal.subjectId || access.supervisionRead
        || !access.membersRead || !access.enterpriseRead || !access.communicationPermissions.includes("support:read")
        || !access.communicationPermissions.includes("support:manage")) throw denied();
      const ent=await store.find(enterpriseId);
      if(!ent || ent.id!==enterpriseId || ent.tenantId!==access.tenantId || !["active","suspended"].includes(ent.state)
        || !(access.dataScope==="all" || access.dataScope==="organization" && access.organizationId && access.organizationId===ent.organizationId
          || access.dataScope==="own" && access.userId===ent.createdBy)) throw denied();
      const rows=await store.members(enterpriseId);
      if(!rows.some(m=>m.enterpriseId===enterpriseId && m.userId===access.userId && m.active && m.role==="administrator"))throw denied();
      const result=await work({store,access,principal});
      await access.revalidate?.();
      return result;
    });
  }

  page(p:CorePrincipal,enterpriseId:string,query:unknown) {
    const {after,activeMemberId}=HandoffQuery.parse(query);
    return this.run(p,enterpriseId,false,async c=>{
      const members=await c.store.members(enterpriseId);
      if(activeMemberId && !members.some(m=>m.enterpriseId===enterpriseId && m.userId===activeMemberId && m.active))throw denied();
      const ids=await this.candidates(c.store,c.access.tenantId,enterpriseId,after,activeMemberId);
      const rows=[],successors=[];
      for(const id of ids.slice(0,20)) {
        const v=await c.store.communications.support(Id.parse(id));
        if(!v || v.id!==id || v.enterpriseId!==enterpriseId || v.tenantId!==c.access.tenantId || v.state==="closed")throw denied();
        const at=v.pendingAssignment??v;
        if(activeMemberId && (v.pendingAssignment || at.assignedUserId!==activeMemberId))throw denied();
        const former=members.find(m=>m.enterpriseId===enterpriseId && m.userId===at.assignedUserId && m.active===!!activeMemberId);
        if(at.enterpriseId!==enterpriseId || !former)throw denied();
        try {
          if(await this.communications.assertSupport(c,v,true)!=="staff")continue;
        } catch(error) {
          if(error instanceof MultimodalError && ["not_found","denied"].includes(error.code))continue;
          throw error;
        }
        rows.push({caseId:id,expectedRevision:v.revision,title:v.title,dueAt:at.dueAt,
          departedId:former.userId,departedRevision:former.revision,pending:!!v.pendingAssignment});
      }
      if(rows.length) {
        const assignee=this.communications.sources.assignee;
        if(!assignee)throw new MultimodalError("state_conflict","尚未接入原客服账号核验");
        for(const m of members) {
          if(m.enterpriseId!==enterpriseId || !m.active || m.userId===activeMemberId || !["administrator","business","operations"].includes(m.role))continue;
          try { await assignee(c,enterpriseId,m.userId); }
          catch(error) {
            if(error instanceof MultimodalError && ["denied","not_found"].includes(error.code))continue;
            throw error;
          }
          successors.push({userId:m.userId,role:m.role,revision:m.revision});
        }
      }
      return HandoffPage.parse({enterpriseId,rows,successors,next:ids.length>20?ids[19]:null});
    });
  }

  private async original(c:Context,enterpriseId:string,operationId:string,fp?:string) {
    const result=await c.store.communications.operation(operationId);
    if(result.status==="absent")return;
    if(result.status!=="recorded" || result.receipt.enterpriseId!==enterpriseId || result.receipt.operationId!==operationId
      || result.receipt.communications.kind!=="support" || result.receipt.communications.action!=="assign"
      || fp && result.receipt.fingerprint!==fp)throw new MultimodalError("operation_conflict","请核对原移交操作号和办理内容");
    const r=result.receipt;
    await this.communications.assertReceipt(c,r);
    const original=await c.store.communications.supportVersion(r.communications.id,r.communications.revision);
    const previous=await c.store.communications.supportVersion(r.communications.id,r.communications.revision-1);
    if(!original || !previous || previous.enterpriseId!==enterpriseId || previous.tenantId!==c.access.tenantId
      || original.tenantId!==c.access.tenantId || original.pendingAssignment?.enterpriseId!==enterpriseId
      || original.pendingAssignment.requestedBy!==c.access.userId || !original.pendingAssignment.assignedUserId
      || original.pendingAssignment.dueAt!==(previous.pendingAssignment??previous).dueAt)throw denied();
    const {actorId,fingerprint,...receipt}=r;
    return CommunicationReceipt.parse(receipt);
  }

  lookup(p:CorePrincipal,enterpriseId:string,operationId:string) {
    return this.run(p,enterpriseId,false,async c=>{
      const receipt=await this.original(c,enterpriseId,Id.parse(operationId));
      return CommunicationReceiptLookup.parse(receipt?{status:"recorded",receipt}:{status:"unavailable"});
    });
  }
  transfer(p:CorePrincipal,enterpriseId:string,input:unknown) {
    const command=HandoffCommand.parse(input);
    const fp=requestFingerprint({action:"departed-member-support",tenantId:p.tenantId,actor:p.subjectId,enterpriseId,command});
    return this.run(p,enterpriseId,true,async c=>{
      const prior=await this.original(c,enterpriseId,command.operationId,fp);
      if(prior)return prior;
      const value=CommunicationReceipt.parse(await this.communications.handoffMemberIn(c,enterpriseId,command));
      await c.store.communications.saveReceipt({...value,actorId:c.access.userId,fingerprint:fp});
      return value;
    });
  }
}
