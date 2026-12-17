/** 同事务从原作业当前修订找本人尚未结束的指派，不把历史办理人等同于责任人。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import type { MultimodalExecution, MultimodalRepository } from "../service";
import type { MultimodalHandoversService } from "../handovers/service";
import { StaffStationPage, StaffStationQuery } from "./station-contracts";

export type AssignmentReader = (store:MultimodalRepository,tenant:string,enterprise:string,member:string,after?:string)=>Promise<string[]>;
const denied = () => new MultimodalError("denied","请核对本企业成员管理权、当前任职及原交接读取权限");
export function staffStationReader(execution:MultimodalExecution, handovers:()=>Pick<MultimodalHandoversService,"assertReadIn">,
  candidates:AssignmentReader) {
  return (principal:CorePrincipal,enterpriseId:string,input:unknown)=>{
    Id.parse(enterpriseId);
    const {memberId,memberRevision,after}=StaffStationQuery.parse(input);
    if(principal.audience!=="operator") throw denied();
    return execution.run({principal,permission:"members:manage",purpose:"business"},async(store,access)=>{
      if(access.tenantId!==principal.tenantId || access.userId!==principal.subjectId || access.supervisionRead
        || !access.enterpriseRead || !access.membersRead || !access.handoverPermissions.includes("handovers:read")) throw denied();
      const company=await store.find(enterpriseId);
      if(!company || company.id!==enterpriseId || company.tenantId!==access.tenantId || !["active","suspended"].includes(company.state)
        || !(access.dataScope==="all" || access.dataScope==="own" && company.createdBy===access.userId
          || access.dataScope==="organization" && access.organizationId && access.organizationId===company.organizationId)) throw denied();
      async function current() {
        const people=await store.members(enterpriseId);
        if(!people.some(m=>m.enterpriseId===enterpriseId && m.active && m.role==="administrator" && m.userId===access.userId)
          || !people.some(m=>m.enterpriseId===enterpriseId && m.userId===memberId && m.revision===memberRevision)) throw denied();
      }
      await current();
      const ids=await candidates(store,access.tenantId,enterpriseId,memberId,after);
      if(ids.length>21 || new Set(ids).size!==ids.length) throw denied();
      const rows=[];
      for (const key of ids.slice(0,20)) {
        const task=await store.handovers.get("task",Id.parse(key));
        if(!task || task.id!==key || task.tenantId!==access.tenantId || task.operatorEnterpriseId!==enterpriseId
          || !task.assignedUserIds.includes(memberId) || task.state==="cancelled" || task.state==="completed") throw denied();
        await handovers().assertReadIn({principal,store,access},{kind:"task",value:task},enterpriseId);
        const {id,revision,process,state,from,until}=task;
        rows.push({id,revision,process,state,from,until});
      }
      await current();
      await access.revalidate?.();
      return StaffStationPage.parse({enterpriseId,memberId,memberRevision,rows,next:ids.length>20?ids[19]:null});
    });
  };
}
