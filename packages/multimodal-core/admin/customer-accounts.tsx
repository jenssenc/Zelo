/** 企业客户成员与原登录身份分列。搜索条件只随本页只读请求提交，不写入导航或持久缓存。 */
import { useState, type ComponentType } from "react";
import { stateNames } from "../src/customer-verification/contracts";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, ListSection, QueryState, Table,
  useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { SearchField } from "@rental-os/platform-admin/ui";
import { CustomerAccountPage } from "../src/portal/account-applications/customer-contracts";
import { EnterpriseBusinessEntry } from "./enterprise-workspace";
import { EnterprisePickerList } from "./transport-resources/shared";
import { OperationsEnterpriseSelect } from "./reporting/operations";
import { RowAction, RowActions, columnRole, shortAt } from "./list-ui";

type Row=CustomerAccountPage["rows"][number];
const permissions=[{resource:"enterprise",action:"read"},{resource:"parties",action:"read"},{resource:"customer-members",action:"read"}];
const roles={administrator:"客户管理员",business:"业务",finance:"财务",viewer:"查看"};
const states={active:"正常",disabled:"已停用",reset_required:"待改密"};
const partyStates={draft:"草稿",active:"有效",inactive:"停用"};
const operations=[{resource:"platform-operations",action:"read"}];
const home="customer-accounts";

function CustomerAccounts(){
  const [selected,choose]=useState<string>();
  const host=useCorePageHost(),session=useCoreSession();
  const op=session.canAccess("multimodal",operations);
  if(!op && session.canAccess("multimodal",[{resource:"supervision",action:"read"}]))
    return <CorePage><Alert type="info" title="监管岗位请从统计与监管查看授权指标，客户账号由所属企业及获权运营人员核对。"/></CorePage>;
  return <EnterpriseBusinessEntry pageId={home} render={id=><Directory key={id} enterpriseId={id}/>}>
    {op?<><ListSection title="服务企业"><OperationsEnterpriseSelect value={selected} onChange={choose}/></ListSection>
      <Directory key={selected??"all"} enterpriseId={selected??null}/></>:
      selected?<Directory key={selected} enterpriseId={selected} back={()=>choose(undefined)}/>:
        <CorePage><EnterprisePickerList label="服务企业" contact={false}
          actions={e=><RowAction onClick={()=>{if(host.canAccess("multimodal",permissions))choose(e.id);}}>查看客户账号</RowAction>}/>
        </CorePage>}
  </EnterpriseBusinessEntry>;
}
function Directory({enterpriseId,back}:{enterpriseId:string|null;back?:()=>void}){
  const {queryKey,request}=useCoreRequest(),session=useCoreSession(),host=useCorePageHost();
  const [text,setText]=useState(""),[filter,apply]=useState({search:"",offset:0,generation:0});
  const {offset,generation,search}=filter,limit=20;
  const allowed=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions)
    && (enterpriseId!==null || session.canAccess("multimodal",operations));
  const query=useQuery({queryKey:[...queryKey,home,enterpriseId,generation,offset],gcTime:0,enabled:allowed,
    refetchOnMount:"always",retry:false,meta:{liveRefresh:false},queryFn:async({signal})=>{
      const raw=await request(enterpriseId===null?"/operations/customer-accounts/search":"/enterprises/"+enterpriseId+"/customer-accounts/search",{
        method:"post",data:{search,offset,limit},signal,retryAuthentication:false});
      const result=CustomerAccountPage.parse(raw);
      if(!session.isCurrent("multimodal") || result.tenantId!==session.data?.tenantId || result.enterpriseId!==enterpriseId
        || enterpriseId!==null && result.rows.some(r=>r.enterpriseId!==enterpriseId)
        || result.rows.length!==Math.max(0,Math.min(limit,result.total-offset)))throw new Error("客户账号范围已变化");
      return result;
    }});
  const data=allowed && query.isSuccess && !query.isFetching && !query.isPlaceholderData && query.isFetchedAfterMount?query.data:undefined;
  const members=host.pages.get(corePageKey("multimodal","customer-members"));
  const canDetail=members && host.canAccess("multimodal",members.definition.permissions) && !session.canAccess("multimodal",operations);
  const searchNow=()=>apply({search:text.trim(),offset:0,generation:generation+1});
  return <CorePage summary={data?.enterpriseName} actions={back?[{id:"back",kind:"command",label:"切换服务企业",execute:async()=>back()}]:[]}>
    {!allowed?<Alert type="warning" title="请核对当前客户档案和成员读取权限"/>:
      <ListSection controls={<>
        <SearchField label="客户账号" placeholder="客户、联系人、成员姓名、完整登录名或手机号" value={text} onValueChange={v=>setText(v.slice(0,191))}/>
        <Button disabled={query.isFetching} onClick={searchNow}>查询</Button>
        <Button onClick={()=>{setText("");apply({search:"",offset:0,generation:generation+1});}}>重置</Button>
      </>}>
        <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
          {data && <Table<Row> caption="客户账号及服务企业关系" rowKey={r=>JSON.stringify([r.enterpriseId,r.partyId,r.member?.userId])} dataSource={data.rows}
            pagination={{current:offset/limit+1,pageSize:limit,showSizeChanger:false,total:data.total,onChange:p=>apply({...filter,offset:(p-1)*limit})}}
            columns={[
              ...(enterpriseId===null?[{title:"服务企业",...columnRole.text(180),render:(_:unknown,r:Row)=>r.enterpriseName}]:[]),
              {title:"客户档案",...columnRole.primary(200),render:(_,r)=><DataTableText primary={r.customer} secondary={partyStates[r.customerState]+" · "+(r.source==="application"?"申请核准建档":"人工建档")+" · "+r.partyId.slice(-8)}/>},
              {title:"业务联系人",...columnRole.text(148),render:(_,r)=><DataTableText primary={r.contactName} secondary={r.contactPhone??"号码待核"}/>},
              {title:"成员",...columnRole.primary(160),render:(_,r)=><DataTableText primary={r.identity?.displayName??(!r.member?"未绑定":r.member.active?"身份待核":"已撤销")}
                secondary={[r.identity?.accountLabel,r.identity?.maskedPhone].filter((value,i,all)=>value && all.indexOf(value)===i).join(" · ")||undefined}/>},
              {title:"账号状态",...columnRole.compact(110),render:(_,r)=>r.identity?states[r.identity.status]:"—"},
              {title:"货主认证",...columnRole.compact(126),render:(_,r)=>({
                ...stateNames,not_submitted:"未提交",changed:"需重新核验",unavailable:"暂不可核"
              })[r.verification]},
              {title:"账号注册时间",...columnRole.compact(170),render:(_,r)=>r.identity?.registeredAt?shortAt(r.identity.registeredAt):r.member?.active?"来源缺失":"—"},
              {title:"客户关系",...columnRole.compact(144),render:(_,r)=>r.member?roles[r.member.role]+(r.member.active?" · 有效":" · 撤销"):"未绑定"},
              {title:"首次绑定时间",...columnRole.compact(170),render:(_,r)=>r.member?.firstBoundAt?shortAt(r.member.firstBoundAt):r.member?"来源缺失":"—"},
              {title:"关系更新时间",...columnRole.compact(170),render:(_,r)=>r.member?shortAt(r.member.updatedAt):"—"},
              ...(canDetail?[{title:"操作",...columnRole.actions(96),render:(_:unknown,r:Row)=><RowActions><RowAction onClick={()=>{
                if(!enterpriseId || r.enterpriseId!==enterpriseId || !session.isCurrent("multimodal") || !host.canAccess("multimodal",permissions) || !data.rows.includes(r))return;
                host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:"customer-members",params:{enterpriseId,subjectId:r.partyId}}));
              }}>客户成员</RowAction></RowActions>}]:[])
            ]}/>}
        </QueryState>
      </ListSection>}
  </CorePage>;
}
export function customerAccountPages():CoreAdminContribution<ComponentType>["pages"]{
  return [{id:home,title:"客户账号",path:"/customer-accounts",menu:{group:"客户与物流企业",order:216},permissions,component:CustomerAccounts}];
}
