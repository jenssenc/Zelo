/** 原企业岗位共享的未完对象。历史经办人不等同于当前责任人，不复制原单或替人确认。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, QueryState, Select, Table, useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ListSection } from "@rental-os/platform-admin/ui";
import { OrdersPage } from "../src/orders/contracts";
import { WaybillsPage } from "../src/waybills/contracts";
import { HandoversPage } from "../src/handovers/contracts";
import { StatementPage } from "../src/settlements/contracts";
import { Id } from "../src/enterprise-contracts";
import { WorkplaceScope } from "../src/enterprise-workspace/contracts";
import { columnRole, RowAction, RowActions, ShortCode } from "./list-ui";

const queues=[
  ["报价草稿","orders","orders","quote","draft","orders-detail"],
  ["报价待审核","orders","orders","quote","under_review","orders-detail"],
  ["已计划运单","waybills","transport-execution","waybill","planned","waybills-detail"],
  ["已装货运单","waybills","transport-execution","waybill","loaded","waybills-detail"],
  ["交接待确认","handovers","handovers","handover","submitted","handovers-detail"],
  ["交接更正申请","handovers","handovers","handover","correction_requested","handovers-detail"],
  ["账单待确认","settlements","settlements/statements","statements","pending","settlement-detail"],
  ["账单异议","settlements","settlements/statements","statements","disputed","settlement-detail"]
] as const;
type Queue=typeof queues[number];
type Row={id:string;revision:number;label:string;relation:string};
const mismatch=()=>new Error("业务范围或状态已变化，请重新读取");
const key=(q:Queue)=>q[3]+"-"+q[4];

export function queuePage(input:unknown,enterpriseId:string,tenantId:string,q:Queue,offset:number,limit:number) {
  const [,resource,,kind,state]=q;
  const page=resource==="orders"?OrdersPage.parse(input):resource==="waybills"?WaybillsPage.parse(input)
    :resource==="handovers"?HandoversPage.parse(input):StatementPage.parse(input);
  if(page.rows.length!==Math.max(0,Math.min(limit,page.total-offset)))throw mismatch();
  const rows:Row[]=[];
  for(const entry of page.rows) {
    if("value" in entry && entry.kind!==kind) throw mismatch();
    const value="value" in entry?entry.value:entry;
    if(value.tenantId!==tenantId || value.state!==state)throw mismatch();
    let relation="本企业";
    if("value" in entry && entry.kind==="handover") {
      const v=entry.value;
      if(v.operatorEnterpriseId===enterpriseId)relation="交出方";
      else if(v.receiverEnterpriseId===enterpriseId)relation="接收方";
      else if(v.enterpriseId===enterpriseId)relation="合同方";
      else throw mismatch();
    } else if("value" in entry && entry.kind==="waybill") {
      if(entry.value.operatorEnterpriseId===enterpriseId)relation="执行方";
      else if(entry.value.enterpriseId===enterpriseId)relation="合同方";
      else throw mismatch();
    } else if(!("enterpriseId" in value) || value.enterpriseId!==enterpriseId) throw mismatch();
    const label="value" in entry?entry.kind==="quote"?entry.value.customer.legalName:entry.kind==="waybill"?entry.value.number:
      entry.kind==="handover"?entry.value.receiverLegalName:"":entry.seller.legalName+" / "+entry.buyer.legalName;
    rows.push({id:value.id,revision:value.revision,label,relation});
  }
  return {rows,total:page.total};
}

export function MemberQueues() {
  const host=useCorePageHost(),{queryKey}=useCoreRequest();
  const id=Id.parse(host.params?.enterpriseId);
  return <QueueList key={JSON.stringify([queryKey,id])} enterpriseId={id}/>;
}
function QueueList({enterpriseId}:{enterpriseId:string}) {
  const host=useCorePageHost(),session=useCoreSession(),{queryKey,request}=useCoreRequest();
  const [choice,choose]=useState<string>(),[offset,move]=useState(0);
  const available=queues.filter(q=>{
    const dest=host.pages.get(corePageKey("multimodal",q[5]));
    return dest && host.canAccess("multimodal",dest.definition.permissions)
      && session.canAccess("multimodal",[{resource:q[1],action:"read"}]);
  });
  const q=choice?available.find(v=>key(v)===choice):available[0],limit=20;
  const allowed=session.isCurrent("multimodal") && host.canAccess("multimodal",host.page.definition.permissions);
  const workplace=useQuery({queryKey:[...queryKey,"queues-workplace",enterpriseId],enabled:allowed,
    gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      const scope=WorkplaceScope.parse(await request("/enterprise-workspaces",{signal}));
      const member=scope.rows.find(r=>r.enterpriseId===enterpriseId && r.role==="administrator");
      if(!member || scope.platform || !session.isCurrent("multimodal") || scope.tenantId!==session.data?.tenantId
        || scope.userId!==session.data.subjectId)throw mismatch();
      return member;
    }});
  const canRead=!!q && allowed && workplace.isSuccess && !workplace.isFetching && !workplace.isPlaceholderData && workplace.isFetchedAfterMount;
  const query=useQuery({queryKey:[...queryKey,"enterprise-queues",enterpriseId,workplace.data?.membershipRevision,q&&key(q),offset],enabled:canRead,
    gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      if(!q)throw mismatch();
      const [,resource,path,kind,state]=q;
      const data=await request("/enterprises/"+enterpriseId+"/"+path,{signal,params:{offset,limit,
        ...(resource==="settlements"?{statementState:state}:{kind,state})}});
      if(!session.isCurrent("multimodal") || !session.data || !host.canAccess("multimodal",host.page.definition.permissions))throw mismatch();
      return queuePage(data,enterpriseId,session.data.tenantId,q,offset,limit);
    }});
  const result=canRead && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.isFetchedAfterMount?query.data:undefined;
  const open=(row:Row)=>{
    if(!q || !result?.rows.includes(row) || !session.isCurrent("multimodal"))return;
    const page=host.pages.get(corePageKey("multimodal",q[5]));
    if(!page || !host.canAccess("multimodal",page.definition.permissions))return;
    host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:q[5],params:{enterpriseId,kind:q[3],recordId:row.id}}));
  };
  return <CorePage actions={[{id:"members",kind:"navigate",label:"返回企业成员",slot:"navigation",to:{coreId:"multimodal",pageId:"members",params:{enterpriseId}}}]}>
    <QueryState loading={allowed && (workplace.isPending || workplace.isFetching)} error={workplace.error} onRetry={()=>workplace.refetch({throwOnError:true})}>{null}</QueryState>
    <Alert type="info" title={canRead?workplace.data.legalName:"岗位未完业务"} description="这里只列当前有权读取的原业务，不代表某个人的待办。请由接任岗位在原单办理。个人工单和场站指派另行核对。"/>
    <ListSection controls={<Select aria-label="业务状态" value={q&&key(q)} placeholder="选择业务状态"
      options={available.map(v=>({value:key(v),label:v[0]}))} onChange={(v:string)=>{move(0);choose(v);}}/>}>
      {!canRead?(allowed && (workplace.isPending || workplace.isFetching || workplace.isError)?null:<Alert type="warning" title="当前没有可读取的业务范围"/>):
        <QueryState loading={query.isFetching || query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
          {result && <Table<Row> rowKey="id" dataSource={result.rows} caption={q[0]}
            pagination={{current:offset/limit+1,pageSize:limit,total:result.total,showSizeChanger:false,onChange:p=>move((p-1)*limit)}}
            columns={[
              {title:"原单编号",...columnRole.code(160),render:(_,row)=><ShortCode value={row.id}/>},
              {title:"客户、运单或相关主体",dataIndex:"label",...columnRole.primary(220)},
              {title:"本企业身份",dataIndex:"relation",...columnRole.compact(110)},
              {title:"版本",dataIndex:"revision",...columnRole.compact(78)},
              {title:"操作",...columnRole.actions(98),render:(_,row)=><RowActions><RowAction onClick={()=>open(row)}>查看原单</RowAction></RowActions>}
            ]}/>}
        </QueryState>}
    </ListSection>
  </CorePage>;
}
