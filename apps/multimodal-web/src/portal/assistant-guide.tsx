/** 本人业务摘要与入口分流。查运任务复用原合同详情的读取、执行与恢复。 */
import { CustomerTaskContext, WorkspaceTracking } from "../transport/task-panel";
import { useContext, useEffect, useState } from "react";
import { clientScopeKey, type ClientItem, type ClientView, type ClientDestination } from "@rental-os/platform-client-contracts";
import { Sparkles } from "lucide-react";
import { Button } from "@/registry/components/button/button";
import { Input } from "@/registry/components/input/input";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";

const topics = [
  ["对话发货","transport-draft",/发货|运输需求|托运|运送|下单|发运|从.+到|.{2,}到.{2,}.*\d/,"说出起讫地、货物和数量，核对后填入运输草稿。"],
  ["查运踪","transport-orders",/运踪|物流|到哪|在途|查单|签收|合同|订单/,"选择合同查看运单和货物进度。已开通查运任务的订单可继续查看任务结果。"],
  ["核对报价","transport-quotes",/报价|询价|运费|价格/,"查看物流企业的报价版本、条款与有效期。"],
  ["查订舱","transport-bookings",/订舱|舱位|班期|预订/,"查看订舱申请、改班和确认状态。"],
  ["对账开票","customer-finance",/账|票|付款|收款|退款|费用/,"从原账单核对费用、付款与发票记录。"],
  ["需求进度","transport-demands",/我的需求|草稿|受理|需求进度|派单/,"选择需求查看获派、询价和办理进度。"],
  ["售后服务","customer-communications-support",/客服|售后|投诉|建议|货损|异常|理赔/,"从原服务入口提出问题，跟踪处理结果。"],
  ["查消息","customer-communications-inbox",/通知|消息|收件/,"查看通知及关联业务。"],
  ["地址簿","profile-address-books",/地址|收货人|联系人/,"管理发货与收货地址。"],
  ["订阅报告","customer-communications-subscriptions",/订阅|报告|提醒/,"按需订阅业务通知与周期报告。"],
  ["独立服务","service-draft",/仓储|保险|报关|装卸/,"单独提出仓储、保险、报关或装卸需求。"],
  ["开户进度","register",/开户|入驻|补件/,"按原申请身份查看进度和补件要求。"],
] as const;

const targets: Record<string,readonly string[]> = {
  "transport-orders":["transport-order"], "transport-quotes":["transport-quote"],
  "transport-bookings":["transport-booking"], "transport-demands":["transport-demand"],
  "customer-finance":["finance-business","finance-invoices"],
};
interface Workspace {
  view:ClientView;
  navigate:(destination:ClientDestination)=>void;
  startDraft:(prompt:string)=>void;
}

// 只有明确选择后才读取原列表。代次或客户范围改变即清除，详情仍走原页面的独立准入。
function MyRecords({workspace,route,open}:{workspace:Workspace;route:string;open:(route:string)=>void}) {
  const {view,navigate}=workspace;
  const flow=useContext(CustomerTaskContext);
  const [contract,chooseContract]=useState<string>();
  const tracking=route==="transport-orders";
  const {generation,session}=view.getSnapshot();
  const owner=session.status==="authenticated"?clientScopeKey(session.scope):"";
  const [attempt,retry]=useState(0);
  const [result,setResult]=useState<readonly ClientItem[] | null>();
  useEffect(()=>{
    const source=view.runtime.routes.find(r=>r.id==="multimodal."+route || r.id===route);
    if (!source || !owner) { setResult(null); return; }
    setResult(undefined);
    let active=true;
    const slot="shipper-guide:"+generation, request={params:{},search:""};
    const current=()=>{
      const now=view.getSnapshot();
      return active && now.generation===generation && !now.sessionBusy && now.session.status==="authenticated"
        && now.session.scope.principal.audience==="client" && clientScopeKey(now.session.scope)===owner;
    };
    const stop=view.subscribe(()=>{if(!current()){active=false;view.runtime.cancel(slot);setResult(null);}});
    void view.runtime.withAccess(source.id,"page",slot,async(scope,life)=>{
      const page=await source.load(request,scope,life);
      life.assertCurrent();
      return page.items.filter(item=>item.destination && targets[route].some(t=>item.destination!.routeId==="multimodal."+t || item.destination!.routeId===t)
        && view.runtime.routes.some(r=>r.id===item.destination!.routeId)).slice(0,route==="customer-finance"?4:3);
    },undefined,{request}).then(rows=>{if(current())setResult(rows);},()=>{if(current())setResult(null);});
    return ()=>{active=false;stop();view.runtime.cancel(slot);};
  },[view,owner,generation,route,attempt]);
  const selected=result?.find(row=>row.id===contract);
  return <div className="mm-guide-results" aria-live="polite">
    {result===undefined ? <p>正在查询…</p> : !result ? <div className="mm-guide-actions"><p>暂时无法读取。</p><Button size="sm" type="button" variant="secondary" onClick={()=>retry(n=>n+1)}>重新查询</Button></div> :
      result.length===0 ? <p>当前没有可查看的记录。</p> : result.map(item=>
        <div key={item.id} className="mm-guide-row">
          <div><strong>{item.title}</strong>{item.status && <span> · {item.status}</span>}
            {(route==="transport-quotes" || route==="transport-bookings") && item.detail && <p>{item.detail}</p>}</div>
          <div className="mm-guide-actions">
            {tracking && flow && <Button type="button" size="sm" aria-pressed={item.id===contract}
              onClick={()=>chooseContract(item.id===contract?undefined:item.id)}>{item.id===contract?"收起":"Agent 查运"}</Button>}
            <Button type="button" size="sm" variant="secondary" onClick={()=>navigate(item.destination!)}>查看详情</Button>
          </div>
        </div>)}
    {tracking && !flow && <p>本站暂未开通 Agent 查运，已有订单可从合同详情查看运输进度。</p>}
    {tracking && flow && selected && <div><strong>{selected.title}</strong>
      <WorkspaceTracking key={selected.id} item={selected} view={view}/></div>}
    <Button type="button" size="sm" variant="ghost" onClick={()=>open(route)}>进入{({ "transport-orders":"我的订单","transport-quotes":"我的报价","transport-bookings":"班期申请","transport-demands":"我的需求","customer-finance":"账务中心" } as Record<string,string>)[route]}</Button>
  </div>;
}

export function AssistantGuide({ open, available, home=false, workspace }: {
  open:(name:string)=>void; available:(name:string)=>boolean; home?:boolean; workspace?:Workspace;
}) {
  const [question,setQuestion]=useState("");
  const [selected,select]=useState("");
  function choose(route:string) {
    if(workspace && route==="transport-draft" && question.trim()) workspace.startDraft(question.trim());
    else if(workspace && targets[route]) select(route);
    else open(route);
  }
  const [role,setRole]=useState("customer");
  const matches=topics.filter(([,route,pattern])=>available(route) && (!question.trim() || pattern.test(question)));
  return <section className="mm-guide" aria-label={home?"AI 与 Agent 服务":"货主助手"}>
    <div className="mm-assistant-head">
      {home ? <h2>AI 与物流 Agent</h2> : <strong><Sparkles size={16} /> 货主助手</strong>}
      {home && <SegmentedControl label="使用角色" options={[{value:"customer",label:"货主"},{value:"operator",label:"物流企业"}]}
        value={role} onValueChange={setRole} />}
    </div>
    {role==="operator" ? <div className="mm-guide-copy">
      <p><b>辅助办理</b>　业务人员核对询价与报价，调度跟进运单和异常，财务核对账款与发票。</p>
      <p><b>授权自动办理</b>　已启用的周期任务可按订阅生成报告并发送提醒。报价发送、签约与付款仍按企业审批流程办理。</p>
      <small>物流企业人员请从管理后台进入本企业业务首页。</small>
    </div> : <>
      {home ? <p>从发货到开票，货主助手帮你整理需求、核对报价和跟踪订单。已开通的 AI 任务可解读项目、查询运输进度，结果保留在原业务详情中。</p>
        : <form onSubmit={event=>{event.preventDefault(); if(question.trim() && matches.length===1)choose(matches[0][1]);}}>
            <Input label="想办理什么业务？" placeholder="例如：我要发货、查运踪、核对运费或申请开票" value={question}
              maxLength={100} onChange={event=>{select("");setQuestion(event.target.value);}} />
          </form>}
      <div className="mm-guide-actions">
        {matches.slice(0,home?5:question.trim()?topics.length:6).map(([label,route])=>
          <Button key={route} size="sm" type="button" aria-pressed={workspace && targets[route] ? selected===route : undefined} variant={selected===route || (!selected && route==="transport-draft")?"primary":"secondary"}
            onClick={()=>choose(route)}>{label}</Button>)}
        {!matches.length && <span>未找到对应入口，请尝试“发货”“查单”“账单”或“客服”。</span>}
      </div>
      {workspace && selected && <MyRecords key={selected} workspace={workspace} route={selected} open={open}/>}
      {!home && !selected && question.trim() && matches.length===1 && <p aria-live="polite">{matches[0][3]}</p>}
    </>}
  </section>;
}
