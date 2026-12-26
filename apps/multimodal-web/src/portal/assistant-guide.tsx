/** 本人业务摘要与入口分流。查运任务复用原合同详情的读取、执行与恢复。 */
import { CustomerTaskContext } from "../transport/task-panel";
import { useContext, useState } from "react";
import { MyRecords, targets, type Workspace } from "./assistant-records";
import { Sparkles } from "lucide-react";
import { Button } from "@/registry/components/button/button";
import { Input } from "@/registry/components/input/input";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";

const topics = [
  ["对话发货","transport-draft",/发货|运输需求|托运|运送|下单|发运|从.+到|.{2,}到.{2,}.*\d/,"说出起讫地、货物和数量，核对后填入运输草稿。"],
  ["查运踪","transport-orders",/运踪|物流|到哪|在途|查单|交接|合同|订单|变更|取消|还箱|用箱/,"选择合同查看运单和货物进度。已开通查运任务的订单可继续查看任务结果。"],
  ["核对报价","transport-quotes",/报价|询价|运费|价格/,"查看物流企业的报价版本、条款与有效期。"],
  ["查订舱","transport-bookings",/订舱|舱位|班期|预订/,"查看订舱申请、改班和确认状态。"],
  ["对账开票","customer-finance",/账|票|付款|收款|退款|费用/,"从原账单核对费用、付款与发票记录。"],
  ["需求进度","transport-demands",/我的需求|草稿|受理|需求进度|派单/,"选择需求查看获派、询价和办理进度。"],
  ["签收与异常","transport-exception-orders",/签收|交付|到货|拒收|短少|异常|货损|破损|索赔|理赔|售后|评价/,"选定合同后核对交付批次、签收记录与异常处理。"],
  ["货主身份","profile-customer-relationships",/身份|授权|单位|成员|组织|企业合同|企业账/,"核对服务企业、货主和当前岗位，再打开该身份的合同或账票。"],
  ["投诉建议","customer-communications-support",/客服|售后|投诉|建议|工单|回访/,"从原服务入口提出问题，跟踪处理结果。"],
  ["合作进度","portal-cooperations",/合作|面谈|补件|实施/,"在原申请中查看补件要求和实施任务。"],
  ["查消息","customer-communications-inbox",/通知|消息|收件/,"查看通知及关联业务。"],
  ["地址簿","profile-address-books",/地址|收货人|联系人/,"管理发货与收货地址。"],
  ["订阅报告","customer-communications-subscriptions",/订阅|报告|提醒/,"按需订阅业务通知与周期报告。"],
  ["独立服务","service-draft",/仓储|保险|报关|装卸/,"单独提出仓储、保险、报关或装卸需求。"],
  ["开户进度","register",/开户|入驻|补件/,"按原申请身份查看进度和补件要求。"],
] as const;

export function AssistantGuide({ open, available, home=false, workspace }: {
  open:(name:string)=>void; available:(name:string)=>boolean; home?:boolean; workspace?:Workspace;
}) {
  const flow = useContext(CustomerTaskContext);
  const [expanded, expand] = useState(false);
  const [question,setQuestion] = useState("");
  const [selected,select]=useState("");
  function choose(route:string) {
    if(workspace && route==="transport-draft" && question.trim()) workspace.startDraft(question.trim());
    else if(workspace && targets[route]) select(current => current === route ? "" : route);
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
      {home ? <p>登录后可整理发货需求、核对报价和跟踪订单。开票、签收与合同确认均在本人有权办理的原记录中完成。</p>
        : <form onSubmit={event=>{event.preventDefault(); if(question.trim() && matches.length===1)choose(matches[0][1]);}}>
            <Input label="想办理什么业务？" placeholder="例如：我要发货、查运踪、核对运费或申请开票" value={question}
              maxLength={100} onChange={event=>{select("");setQuestion(event.target.value);}} />
          </form>}
      {!home && <p>本页按关键词定位业务，可核对本人或获授权单位的原记录。自由对话与自动代办暂未接通。{flow ? "查运任务需逐份核对合同权限。" : "查运任务未接通，可查看合同下的运踪。"}</p>}
      <div className="mm-guide-actions">
        {matches.slice(0,home?5:question.trim() || expanded?topics.length:7).map(([label,route])=>
          <Button key={route} size="sm" type="button" aria-pressed={workspace && targets[route] ? selected===route : undefined} variant={selected===route || (!selected && route==="transport-draft")?"primary":"secondary"}
            onClick={()=>choose(route)}>{label}</Button>)}
        {!home && !question.trim() && matches.length > 7 && <Button type="button" size="sm" variant="ghost" aria-expanded={expanded}
          onClick={() => { if (expanded) select(""); expand(!expanded); }}>{expanded ? "收起更多业务" : "更多业务"}</Button>}
        {!matches.length && <span>未找到对应入口，请尝试“发货”“查单”“账单”或“客服”。</span>}
      </div>
      {workspace && selected && <MyRecords key={selected} workspace={workspace} route={selected}/>}
      {!home && !selected && question.trim() && matches.length===1 && <p aria-live="polite">{matches[0][3]}</p>}
    </>}
  </section>;
}
