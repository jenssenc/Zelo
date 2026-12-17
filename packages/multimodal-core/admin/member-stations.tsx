/** 按原成员修订读取本人未完作业。前往原作业页处理，成员编辑器不转移货物责任或覆盖排程。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { Alert, Button, useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { EnterpriseMember } from "@rental-os/multimodal-core/contracts";
import { StaffStationPage } from "../src/employee-handoffs/station-contracts";

const states={draft:"草稿",scheduled:"待接单",accepted:"已接单",running:"作业中",paused:"已暂停"};
const processes={unload:"卸货",sort:"分拣",pack:"包装",load:"装货",rework:"返工"};
export function MemberStations({member,dirty}:{member:EnterpriseMember;dirty:boolean}) {
  const host=useCorePageHost(),session=useCoreSession(),{request,queryKey}=useCoreRequest();
  const [after,setAfter]=useState<string>();
  const {enterpriseId,userId:memberId,revision:memberRevision}=member;
  const page=host.pages.get(corePageKey("multimodal","handovers-detail"));
  const allowed=!!page && host.canAccess("multimodal",page.definition.permissions)
    && host.canAccess("multimodal",[{resource:"members",action:"manage"},{resource:"handovers",action:"read"}])
    && session.isCurrent("multimodal");
  const query=useQuery({queryKey:[...queryKey,"staff-stations",enterpriseId,memberId,memberRevision,after],enabled:allowed,
    gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},retry:false,
    queryFn:async({signal})=>{
      const result=StaffStationPage.parse(await request("/enterprises/"+enterpriseId+"/employee-handoffs/station-tasks",
        {params:{memberId,memberRevision,after},signal}));
      if(result.enterpriseId!==enterpriseId || result.memberId!==memberId || result.memberRevision!==memberRevision
        || !session.isCurrent("multimodal"))throw new Error("原岗位已变化");
      return result;
    }});
  if(!allowed)return <Alert type="info" title="场站指派须由有交接读取权的企业管理员核对"/>;
  if(query.isError)return <Alert type="warning" title="场站指派未核实，仍可办理撤岗"
    description={<Button onClick={()=>void query.refetch()}>重新核对</Button>}/>;
  if(!query.isSuccess || query.isFetching || query.isPlaceholderData || !query.isFetchedAfterMount)
    return <Alert type="info" title="正在核对未完场站指派"/>;
  const {rows,next}=query.data;
  return <>
    <Alert type={rows.length?"warning":"info"} title={rows.length?"仍有未完场站指派":"当前范围未查到未完场站指派"}
      description={rows.length?"请在原作业核实排程和已完成量。撤岗不会自动取消任务或更换作业人。":undefined}/>
    {!!rows.length && <RecordFacts items={rows.map(v=>({key:v.id,label:processes[v.process]+" · "+states[v.state],
      value:<Button type="link" disabled={dirty} onClick={()=>{
        if(dirty || !session.isCurrent("multimodal") || !host.canAccess("multimodal",page.definition.permissions))return;
        host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:"handovers-detail",
          params:{enterpriseId,kind:"task",recordId:v.id}}));
      }}>{new Date(v.from).toLocaleString("zh-CN")} · {v.id.slice(-8)}</Button>}))}/>}
    {(next || after) && <Button onClick={()=>setAfter(next??undefined)}>{next?"下一批指派":"返回首批"}</Button>}
  </>;
}
