/** 只定位当前岗位。跨企业查询和企业经营仍由各业务原服务授权，切换经原导航保护。 */
import { Fragment, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, QueryState, Select, useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { WorkplaceScope, type Workplace } from "../src/enterprise-workspace/contracts";
import { EnterpriseMembersPage } from "./members";
import { OperationsEnterpriseSelect, ReportingOperationsPage } from "./reporting/operations";
import { BusinessOverview, PlatformOverview } from "./workplace-overview";

const permission = [{resource:"enterprise",action:"read"}];
const names = {administrator:"企业管理员",business:"业务",dispatch:"调度",operations:"运输作业",finance:"财务"};
const switchPage = "my-workplaces";
const menus = new Map([
  ["my-business","my-business"],
  ["assistant-carrier","assistant-carrier-enterprise"],
  ["customer-accounts","customer-accounts"],
  ["customer-address-books","customer-address-books"],
  ["billing","billing-charges"], ["benefits","benefits-enterprise"], ["settlements","settlements-enterprise"],
  ["invoices","invoices-enterprise"], ["reporting","reporting-workspace"], ["my-members","members"],
  ["orders","orders-enterprise"], ["transport-plans","transport-plans-enterprise"], ["waybills","waybills-enterprise"],
  ["handovers","handovers-enterprise"], ["containers","containers-enterprise"], ["exceptions","exceptions-enterprise"],
  ["plan-etas","plan-eta-list"], ["quote-negotiations","enterprise-quote-negotiations"],
  ["transport","transport-enterprise"], ["resource-safety","resource-safety-list"],
  ["payment-integrations","payment-merchants"], ["merchant-verification-home","merchant-verifications"],
  ["carrier-integrations","carrier-enterprise"], ["directory","accounts"], ["shipper-management","customers"],
  ["carrier-management","detail"], ["portal","portal"], ["portal-edit","portal-edit"]
]);
// 只记住当前登录会话中的主动选择，不写浏览器存储。新查询每次复核关系与修订。
const preferences = new WeakMap<object,Pick<Workplace,"enterpriseId"|"membershipRevision">>();
export function businessWorkplaces(scope:WorkplaceScope, pageId:string) {
  if(scope.platform) return [];
  return scope.rows.filter(({role})=>{
    if(pageId==="members") return role==="administrator";
    if(pageId==="customer-accounts") return role==="administrator" || role==="business";
    if(["settlements-enterprise","invoices-enterprise","accounts"].includes(pageId)) return role==="administrator" || role==="finance";
    if(pageId==="portal-edit") return role==="administrator" || role==="business";
    if(["billing-charges","benefits-enterprise"].includes(pageId)) return role==="administrator" || role==="finance" || role==="business";
    return true;
  });
}
export function currentWorkplace(rows:Workplace[], preferred?:Pick<Workplace,"enterpriseId"|"membershipRevision">) {
  if(!preferred && rows.length===1)return rows[0];
  return rows.find(r=>r.enterpriseId===preferred?.enterpriseId && r.membershipRevision===preferred.membershipRevision);
}
function WorkplaceEntry({pageId,render,children,switching=false}:{
  pageId:string; render:(id:string,workplace:Workplace)=>ReactNode; children:ReactNode; switching?:boolean;
}) {
  const host=useCorePageHost(), {request,queryKey}=useCoreRequest(), session=useCoreSession();
  const [chosen,setChosen]=useState<string>();
  const [entered,enter]=useState<Workplace>();
  const target=host.pages.get(corePageKey("multimodal",pageId));
  const allowed=session.isCurrent("multimodal") && !!target && host.canAccess("multimodal",target.definition.permissions)
    && session.canAccess("multimodal",permission);
  const scope=useQuery({queryKey:[...queryKey,"my-effective-workplaces",pageId],enabled:allowed,gcTime:0,
    refetchOnMount:"always",refetchOnWindowFocus:"always",refetchOnReconnect:"always",retry:false,meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const value=WorkplaceScope.parse(await request("/enterprise-workspaces",{signal}));
      if(value.tenantId!==session.data?.tenantId || value.userId!==session.data.subjectId || !session.isCurrent("multimodal")
        || new Set(value.rows.map(row=>row.enterpriseId)).size!==value.rows.length) throw new Error("企业范围已变化，请重新进入");
      return value;
    }});
  // 单岗直达后固定本页首次任职；重新取得权限时若换成另一企业，必须先确认，不能将当前页面静默转给新主体。
  useEffect(()=>{
    if(!allowed || !session.data || switching || entered || preferences.has(session.data)
      || !scope.isSuccess || !scope.isFetchedAfterMount || scope.isPlaceholderData || scope.data.platform)return;
    const rows=businessWorkplaces(scope.data,pageId);
    if(rows.length===1)enter(rows[0]);
  },[allowed,session.data,switching,entered,scope.isSuccess,scope.isFetchedAfterMount,scope.isPlaceholderData,scope.data,pageId]);
  if(!switching && session.data && session.isCurrent("multimodal") && !session.canAccess("multimodal",permission)) return <>{children}</>;
  if(!allowed || !session.data) return <CorePage><Alert type="warning" title="请核对当前企业及业务读取权限"/></CorePage>;
  if(!scope.isSuccess || scope.isPlaceholderData || !scope.isFetchedAfterMount) return <CorePage>
    <QueryState loading={!scope.error} error={scope.error} onRetry={()=>scope.refetch({throwOnError:true})}>{null}</QueryState></CorePage>;
  if(scope.data.platform) {
    if(!switching && pageId==="detail" && session.canAccess("multimodal",[{resource:"platform-operations",action:"read"}])
      && !["onboarding:review","onboarding:activate","onboarding:suspend","supervision:read"].some(key=>{
        const [resource,action]=key.split(":");
        return session.canAccess("multimodal",[{resource,action}]);
      })) return <ReportingOperationsPage/>;
    if(!switching && ["settlements-enterprise","invoices-enterprise","reporting-workspace"].includes(pageId)
      && session.canAccess("multimodal",[{resource:"platform-operations",action:"read"}])
      && !session.canAccess("multimodal",[{resource:"supervision",action:"read"}])) {
      return <CorePage><ListSection title="运营查询范围">
        <OperationsEnterpriseSelect value={chosen} onChange={setChosen} />
        <Button disabled={!chosen} onClick={()=>{
          if(!chosen || !target || !session.isCurrent("multimodal") || !host.canAccess("multimodal",target.definition.permissions))return;
          host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId,params:{enterpriseId:chosen}}));
        }}>查看企业业务</Button>
      </ListSection></CorePage>;
    }
    return <>{children}</>;
  }
  const rows=businessWorkplaces(scope.data,pageId);
  if(!rows.length && !switching && pageId==="detail")return <>{children}</>;
  if(!rows.length)return <CorePage actions={[{id:"profile",kind:"navigate",label:"查看登记资料",to:{coreId:"multimodal",pageId:"carrier-management"}}]}><Alert type="info" title="当前没有可用的企业岗位"
    description="请联系所属企业管理员核对成员绑定、岗位及组织数据范围。"/></CorePage>;
  const menu=switching?host.params?.menu:host.page.definition.id;
  const preferred=entered??preferences.get(session.data);
  const selected=currentWorkplace(rows,preferred);
  const locationFor=(id:string,params?:Record<string,string>)=>{
    const destination=host.pages.get(corePageKey("multimodal",id));
    if (!destination || !session.isCurrent("multimodal") || !host.canAccess("multimodal",destination.definition.permissions))
      throw new Error("当前业务页面不可用");
    return resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:id,params});
  };
  if(switching || !selected) {
    const pick=rows.find(r=>r.enterpriseId===(chosen??selected?.enterpriseId));
    return <CorePage title="进入任职企业"><ListSection title="当前有效岗位">
      {preferred && !selected && <Alert type="info" title="原岗位已变化或不适用于此业务，请确认本次办理企业"/>}
      <Select aria-label="任职企业" placeholder="按企业名称查找" showSearch optionFilterProp="label" value={pick?.enterpriseId}
        options={rows.map(r=>({value:r.enterpriseId,label:[r.legalName,names[r.role],r.state==="suspended"?"暂停新增业务":"已开通"].join(" · ")}))}
        onChange={(id:string)=>setChosen(id)}/>
      <Button disabled={!pick || scope.isFetching} onClick={()=>{
        if(!pick || !session.data || !session.isCurrent("multimodal") || scope.isFetching || !menu || menus.get(menu)!==pageId)return;
        // 官网只有新建时能切换企业。返回必须带已登记的 new 段，不能沿用其他企业的稿件编号。
        const destination=switching?locationFor(menu,menu==="portal-edit"?{id:"new"}:undefined):undefined;
        preferences.set(session.data,{enterpriseId:pick.enterpriseId,membershipRevision:pick.membershipRevision});
        if(destination)host.navigate(destination);
        else enter(pick);
      }}>进入企业</Button>
    </ListSection></CorePage>;
  }
  return <Fragment key={JSON.stringify([selected.enterpriseId,selected.membershipRevision,selected.role,selected.state])}>
    <RecordFacts items={[{key:"company",label:"当前企业",value:selected.legalName},
      {key:"role",label:"本人岗位",value:names[selected.role]},
      ...(selected.state==="suspended"?[{key:"state",label:"企业状态",value:"暂停新增业务，可查看历史业务"}]:[]),
      ...(rows.length>1 && menu && menus.get(menu)===pageId?[{key:"switch",label:"任职企业",value:
        <Button onClick={()=>host.navigate(locationFor(switchPage,{menu}))}>切换企业</Button>}]:[])]}/>
    {render(selected.enterpriseId,selected)}
  </Fragment>;
}
export function EnterpriseBusinessEntry(props:{pageId:string;render:(id:string,workplace:Workplace)=>ReactNode;children:ReactNode}) {
  const host=useCorePageHost();
  return <WorkplaceEntry key={host.lifetimeKey} {...props}/>;
}
function SwitchWorkplace() {
  const {params}=useCorePageHost(), pageId=menus.get(params?.menu??"");
  if(!pageId)return <CorePage><Alert type="warning" title="未登记的企业业务入口"/></CorePage>;
  return <WorkplaceEntry switching pageId={pageId} render={()=>null}>
    <CorePage><Alert type="info" title="平台账号请从原业务目录选择企业"/></CorePage>
  </WorkplaceEntry>;
}
export function enterpriseWorkspacePages():CoreAdminContribution<ComponentType>["pages"] {
  return [
    {id:"my-business",path:"/my-business",title:"业务首页",menu:{group:"订单管理",order:-10},permissions:permission,
      component:()=> <EnterpriseBusinessEntry pageId="my-business" render={(_,workplace)=><BusinessOverview workplace={workplace}/>}>
        <PlatformOverview/>
      </EnterpriseBusinessEntry>},
    {id:switchPage,path:"/my-workplaces/:menu",title:"切换任职企业",permissions:permission,component:SwitchWorkplace},
    {id:"my-members",path:"/my-members",title:"本企业员工",menu:{group:"客户与物流企业",order:215},
      permissions:[...permission,{resource:"members",action:"read"},{resource:"members",action:"manage"}],
      component:()=> <EnterpriseBusinessEntry pageId="members" render={id=><EnterpriseMembersPage direct={id}/>}>
        <CorePage actions={[{id:"companies",kind:"navigate",label:"查看物流企业",to:{coreId:"multimodal",pageId:"carrier-management"}}]}>
          <Alert type="info" title="从物流企业资料查看获权的成员关系"/>
        </CorePage>
      </EnterpriseBusinessEntry>}
  ];
}
