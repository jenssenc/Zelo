/** 本企业业务首页的只读助手。原查询提供统计与第一笔可办记录，所有写入都回到原业务或受控订阅。 */
import { EnterpriseReview } from "./enterprise-review";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { Alert, Button, Input, QueryState, useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ListSection, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import type { Workplace } from "../../src/enterprise-workspace/contracts";
import { OrdersPage } from "../../src/orders/contracts";
import { WaybillsPage } from "../../src/waybills/contracts";
import { InvoiceRequestPage } from "../../src/invoices/contracts";

const scenes = [
  { title:"获邀询价", pattern:/询价|报价|客户/, kind:"inquiry", state:"invited", path:"orders", page:"orders-detail", roles:["business"], note:"核对货物、线路和报价有效期" },
  { title:"已受理合同", pattern:/合同|接单|订单/, kind:"order", state:"received", path:"orders", page:"orders-detail", roles:["business","dispatch"], note:"核对合同版本、签署情况和配载条件" },
  { title:"在途运单", pattern:/在途|运单|运输|发运/, kind:"waybill", state:"departed", path:"transport-execution", page:"waybills-detail", roles:["dispatch","operations"], note:"核对发运、到达与异常记录" },
  { title:"已到达运单", pattern:/到达|到货|交接|签收/, kind:"waybill", state:"arrived", path:"transport-execution", page:"waybills-detail", roles:["dispatch","operations"], note:"核对交接、签收与货差" },
  { title:"开票申请", pattern:/票|财务|对账/, kind:"invoice", state:"", path:"invoices/requests", page:"invoices-enterprise", roles:["finance"], note:"按原合同核对购销方、金额和开票状态" },
];
type Scene = typeof scenes[number];
function AssistantRead({ scene, workplace }: { scene:Scene; workplace:Workplace }) {
  const host=useCorePageHost(), session=useCoreSession(), {request,queryKey}=useCoreRequest();
  const {enterpriseId,membershipRevision}=workplace;
  const query=useQuery({queryKey:[...queryKey,"enterprise-guide",enterpriseId,membershipRevision,scene.kind,scene.state],
    gcTime:0,refetchOnMount:"always",refetchOnWindowFocus:false,meta:{liveRefresh:false},retry:false,
    queryFn:async({signal})=>{
      const params=scene.kind==="invoice"?{limit:1,offset:0}:{limit:1,offset:0,kind:scene.kind,state:scene.state};
      const raw=await request("/enterprises/"+enterpriseId+"/"+scene.path,{params,signal});
      if (!session.data || !session.isCurrent("multimodal")) throw new Error("请重新核对企业范围");
      const page=scene.kind==="invoice"?InvoiceRequestPage.parse(raw):scene.kind==="waybill"?WaybillsPage.parse(raw):OrdersPage.parse(raw);
      const row=page.rows[0];
      if (page.rows.length!==Math.min(page.total,1)) throw new Error("未取得完整统计");
      if (!row) return {total:page.total};
      const value="value" in row?row.value:row;
      const member="value" in row && row.kind==="waybill" ? row.value.operatorEnterpriseId===enterpriseId ||
        (row.value.enterpriseId===enterpriseId && row.value.state!=="draft") : "enterpriseId" in value && value.enterpriseId===enterpriseId;
      if (!member || value.tenantId!==session.data.tenantId || ("value" in row && (row.kind!==scene.kind || !("state" in value) || value.state!==scene.state)))
        throw new Error("当前记录与企业或状态不符");
      return {total:page.total, id:value.id};
    }});
  const target=host.pages.get(corePageKey("multimodal",scene.page));
  const open=()=>{
    if(!query.data?.id || !target || !session.isCurrent("multimodal") || !host.canAccess("multimodal",target.definition.permissions))return;
    const params:Record<string,string>={enterpriseId};
    if(scene.kind!=="invoice")Object.assign(params,{kind:scene.kind,recordId:query.data.id});
    host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:scene.page,params}));
  };
  return <QueryState loading={query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
    {query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && <RecordFacts items={[
      {key:"count",label:scene.title,value:String(query.data.total)},
      {key:"next",label:"办理建议",value:query.data.total?scene.note:"当前没有符合条件的记录"},
      ...(query.data.id?[{key:"action",label:"业务入口",value:<Button type="link" onClick={open}>{scene.kind==="invoice"?"查看票据工作台":"核对首条记录"}</Button>}]:[])
    ]}/>}
  </QueryState>;
}

export function EnterpriseGuide({workplace}:{workplace:Workplace}) {
  const host=useCorePageHost(), session=useCoreSession();
  const [mode,setMode]=useState("assist"), [question,setQuestion]=useState(""),[chosen,setChosen]=useState("");
  function available(pageId:string){
    const page=host.pages.get(corePageKey("multimodal",pageId));
    return !!page && host.canAccess("multimodal",page.definition.permissions);
  }
  function enter(pageId:string) {
    if(session.isCurrent("multimodal") && available(pageId))host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId}));
  }
  const options=scenes.filter(s=>(workplace.role==="administrator" || s.roles.includes(workplace.role)) && available(s.page)
    && session.canAccess("multimodal",[{resource:s.kind==="waybill"?"waybills":s.kind==="invoice"?"invoices":"orders",action:"read"}]));
  const review=workplace.state==="active" && options.some(s=>s.kind==="inquiry") && options.some(s=>s.kind==="order");
  const matches=options.filter(scene=>!question.trim() || scene.pattern.test(question));
  const selected=matches.find(scene=>scene.title===chosen)??(matches.length===1?matches[0]:undefined);
  return <ListSection title="物流企业助手">
    <Tabs className="uxd-section-tabs" activeKey={mode} onChange={setMode} items={[{key:"assist",label:"辅助办理"},{key:"automation",label:"自动办理"}]}/>
    {mode==="assist" ? <>
      <Input placeholder="查询本岗位的询价、合同、运输或开票情况" aria-label="查询本企业业务" value={question} maxLength={100}
        onChange={e=>{setQuestion(e.target.value);setChosen("");}} />
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{matches.map(s=><Button key={s.title} onClick={()=>setChosen(s.title)}>{s.title}</Button>)}</div>
      {!matches.length && <Alert type="info" title="当前岗位没有匹配的查询入口"/>}
      {selected && <AssistantRead key={selected.title} scene={selected} workplace={workplace}/>}
    </> : <>
      {review && <>
        <RecordFacts items={[{key:"review",label:"Agent 业务核对",value:"开通任务服务后，一次查询本企业获邀询价和已受理合同数量。不会接单或发送报价。"}]}/>
        <EnterpriseReview key={JSON.stringify([session.data?.tenantId,session.data?.subjectId,workplace.enterpriseId,workplace.membershipRevision])} workplace={workplace}/>
      </>}
      {available("report-subscriptions") ? <>
      <RecordFacts items={[{key:"schedule",label:"周期报告",value:"按订阅范围和周期生成报告，投递到本人站内消息。可在订阅管理中暂停。"}]}/>
      {workplace.state==="active" && available("report-subscription-create") && <Button onClick={()=>enter("report-subscription-create")}>设置周期报告</Button>}
      <Button onClick={()=>enter("report-subscriptions")}>查看订阅与执行结果</Button>
    </> : <Alert type="info" title="当前岗位未开放周期报告"/>}
    </>}
  </ListSection>;
}
