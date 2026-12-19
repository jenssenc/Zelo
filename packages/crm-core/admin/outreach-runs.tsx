/** 有限触达正文沿底座Form、详情、Table与原动作生命周期；只持久化operationId，不新增外壳/主题/会话。 */
import { useEffect,useLayoutEffect,useRef,useState,type ComponentType } from "react";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { resolveCorePageLocation,type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage,useCorePageHost,useCoreRequest,useCoreForm,useLocale,UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { ActionButton,Alert,Button,ConfirmAction,Form,FormSection,Input,QueryState,RecordDetailLayout,RecordDetailStack,RecordFacts,SaveButton,Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference,readSettingsReference,retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID,CrmIdSchema,CrmOutreachTemplateDetailSchema,ScheduleCrmOutreachSchema,ControlCrmOutreachRunSchema,
  CrmOutreachRunPageSchema,CrmOutreachRunViewSchema,CrmOutreachRunReceiptSchema,CrmOutreachRunReceiptLookupSchema,
  CrmLeadOutreachTemplateDetailSchema,ScheduleCrmLeadOutreachSchema,ControlCrmLeadOutreachRunSchema,
  CrmLeadOutreachRunPageSchema,CrmLeadOutreachRunViewSchema,sameCrmOutreachRunScope,
  type CrmOutreachRunScope,type CrmOutreachRunReceipt,type CrmOutreachRunQuerySchema } from "@rental-os/crm-core/contracts";
import type { z } from "zod";
type Scope=CrmOutreachRunScope;
type RunView=z.infer<typeof CrmOutreachRunViewSchema>|z.infer<typeof CrmLeadOutreachRunViewSchema>;
type Reference={operationId:string};
const parseReference=(input:unknown):Reference|null=>{
  if(!input||typeof input!=="object"||Object.keys(input).length!==1||!("operationId" in input))return null;
  const value=CrmIdSchema.safeParse(input.operationId);return value.success?{operationId:value.data}:null;
};
const storage=()=>{try{return window.localStorage;}catch{return undefined;}};
const required=(scope:Scope)=>[{resource:"outreach-run",action:"read"},{resource:"outreach",action:"read"},{resource:"outreach-template",action:"read"},
  ...("leadId" in scope?[{resource:"lead",action:"read"},{resource:"lead-contact-point",action:"read"}]
    :[{resource:"customer",action:"read"},{resource:"contact-point",action:"read"},...(scope.contactId?[{resource:"contact",action:"read"}]:[])])];
const pageIds=(scope:Scope)=>"leadId" in scope?{templates:"lead-outreach-templates",runs:"lead-outreach-runs",detail:"lead-outreach-run-detail",intent:"lead-outreach-detail"}
  :scope.contactId?{templates:"contact-outreach-templates",runs:"contact-outreach-runs",detail:"contact-outreach-run-detail",intent:"contact-outreach-detail"}
    :{templates:"customer-outreach-templates",runs:"customer-outreach-runs",detail:"customer-outreach-run-detail",intent:"customer-outreach-detail"};
const states={running:["待执行","Queued"],waiting_approval:["待逐次审核","Awaiting review"],paused:["已暂停","Paused"],completed:["有限排期已结束","Schedule finished"],
  stopped:["已终止","Stopped"],failed:["确定未受理","Not accepted"],requires_review:["待核对原结果","Original result needs review"]} as const;
const notices={none:["—","—"],awaiting_approval:["请先审核当前原意图","Review the current original intent"],channel_unavailable:["实际通道不可用","Channel unavailable"],
  quiet_or_limited:["安静时段或共享额度暂不允许派发","Quiet hours or shared limits defer dispatch"],tenant_paused:["租户已停发，需明确继续","Tenant paused; explicit resumption required"],
  authorization_changed:["原授权或关系已变化","Authorization or relationship changed"],eligibility_changed:["原联系资格或内容已失效","Original eligibility or content no longer valid"],
  delegation_changed:["原成员、准入或执行资格已变化","Delegation, admission or execution eligibility changed"],interaction_recorded:["已有新手工沟通","A new manual interaction was recorded"],
  expired:["原有效期已结束","Original validity expired"],not_accepted:["通道确认未受理","Channel confirmed non-acceptance"],original_result_unknown:["原围栏已保存，不能重发","Original fence exists; do not resend"],
  manually_paused:["本人已暂停，继续须重新确认时间","Paused; confirm a new time to resume"],manually_stopped:["本人已终止原委托","Original delegation stopped"],
  reply_received:["原邮件已有受信回复，后继停止","Trusted reply received; successors stopped"],contact_unsubscribed:["原关系已退订，后继停止","Relationship unsubscribed; successors stopped"],
  destination_rejected:["原邮箱永久退信，联系已抑制","Mailbox permanently bounced; contact suppressed"],
  feedback_pending:["原报告待核，后继已冻结","Original report awaits verification; successors held"]} as const;
const worker={disabled:["未选装","Disabled"],stopped:["已停止","Stopped"],running:["正在运行","Running"]} as const;
const deliveryStates={dispatch_fenced:["等待原结果核对","Awaiting original result"],accepted:["通道已受理","Accepted by channel"],
  not_accepted:["通道确认未受理","Confirmed not accepted"],unknown:["结果未知，不能重发","Unknown; do not resend"]} as const;
function useRunOperation(scope:Scope,objectKey:string,runId?:string) {
  const host=useCorePageHost(),session=useAdminSession(),{request,queryKey}=useCoreRequest(),client=useQueryClient();
  const journalKey=JSON.stringify(["core-operation",session.tenant?.tenantId,session.user?.id,CRM_CORE_ID,"outreach-run",scope,objectKey]);
  const readJournal=()=>readSettingsReference(storage(),journalKey,parseReference);
  const [journal,setJournal]=useState(readJournal),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[denied,setDenied]=useState(false);
  const [confirmed,setConfirmed]=useState<CrmOutreachRunReceipt>(),alive=useRef(false),relation="leadId" in scope?{}:{contactId:scope.contactId};
  const base="leadId" in scope?`/leads/${encodeURIComponent(scope.leadId)}`:`/customers/${encodeURIComponent(scope.customerId)}`;
  useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{const changed=(event:StorageEvent)=>{if(event.key===null||event.key===journalKey)setJournal(readJournal());};window.addEventListener("storage",changed);
    return()=>window.removeEventListener("storage",changed);},[journalKey]);
  const can=(action:"read"|"schedule"|"control")=>session.user?.permissions?.includes(`crm:outreach-run:${action}`)===true
    &&host.canAccess(CRM_CORE_ID,[{resource:"outreach-run",action}]);
  const accept=async(original:Reference,receipt:CrmOutreachRunReceipt)=>{
    if(receipt.operationId!==original.operationId||runId&&receipt.runId!==runId)throw Error("CRM original run receipt mismatch");
    if(!alive.current)return;clearSettingsReference(storage(),journalKey,original);setJournal(readJournal());setConfirmed(receipt);
    await client.invalidateQueries({queryKey,refetchType:"none"});
  };
  const run=async<T,>(work:()=>Promise<T>)=>{
    if(!navigator.locks)throw Error("CRM safe run submission unavailable");setBusy(true);setFailed(false);
    try{return await navigator.locks.request(journalKey,{ifAvailable:true},async lock=>{if(!lock||!alive.current)throw Error("CRM original run operation unavailable");return work();});}
    catch(error){if(alive.current)setFailed(true);throw error;}finally{if(alive.current)setBusy(false);}
  };
  const dispatch=(action:"schedule"|"control",path:string,make:()=>{operationId:string})=>run(async()=>{
    const existing=readJournal();if(existing.pending||existing.blocked||denied||!can(action))throw Error("CRM run needs current access and original reconciliation");
    const command=make(),original={operationId:command.operationId};retainSettingsReference(storage(),journalKey,original);const stored=readJournal();setJournal(stored);
    if(stored.blocked||stored.pending?.operationId!==original.operationId)throw Error("CRM original run journal unavailable");
    let receipt:CrmOutreachRunReceipt;
    try{receipt=CrmOutreachRunReceiptSchema.parse(await request(path,{method:"post",data:command,retryAuthentication:false}));}
    catch(error){const response=(error as {response?:{status?:number;data?:{code?:string}}})?.response;
      if(alive.current&&(response?.status===400&&response.data?.code==="input_invalid"||response?.status===403&&response.data?.code==="denied"
        ||response?.status===409&&["revision_conflict","state_conflict"].includes(response.data?.code??""))){
        clearSettingsReference(storage(),journalKey,original);setJournal(readJournal());if(response?.status===403)setDenied(true);
      }throw error;
    }
    await accept(original,receipt);return receipt;
  });
  const reconcile=()=>run(async()=>{
    const current=readJournal();setJournal(current);if(!current.pending||current.blocked||!can("read"))throw Error("CRM original run reference unavailable");
    const result=CrmOutreachRunReceiptLookupSchema.parse(await request(`${base}/outreach-run-operations/${encodeURIComponent(current.pending.operationId)}/read`,
      {method:"post",data:relation,retryAuthentication:false}));if(result.status!=="recorded")throw Error("CRM original result remains unresolved");
    await accept(current.pending,result.receipt);return result;
  });
  return {host,request,queryKey,base,relation,journal,busy,failed,denied,confirmed,dispatch,reconcile,can,
    enabled:!denied&&host.canAccess(CRM_CORE_ID,required(scope)),
    reset:()=>{setConfirmed(undefined);setFailed(false);}};
}
function Feedback({operation}:{operation:ReturnType<typeof useRunOperation>}) {
  const {locale}=useLocale(),text=(zh:string,en:string)=>locale==="en-US"?en:zh;
  return <>
    {(!operation.enabled||operation.denied)&&<Alert type="warning" title={text("当前本人范围不可用","Current owned scope unavailable")} />}
    {operation.journal.blocked&&<Alert type="error" title={text("原操作引用不可恢复，请沿服务端原记录核对","Original reference unavailable; use original server records")} />}
    {operation.journal.pending&&<RecordDetailStack><Alert type="warning" title={text("原委托操作尚未核定","Original delegation operation unresolved")}
      description={text("此时不能换键提交。核对只读原收据，不会再次派发。","Do not submit a new key. Reconciliation only reads the original receipt.")} />
      <ActionButton label={text("核对原操作","Reconcile original operation")} disabled={operation.busy||!operation.can("read")} onAction={operation.reconcile} /></RecordDetailStack>}
    {operation.failed&&<Alert type="error" title={text("处理未完成，先核原结果或重新读取当前状态","Operation incomplete; reconcile or read current state")} />}
    {operation.confirmed&&<Alert type="success" title={text("原委托操作已确认","Original delegation operation confirmed")}
      description={text("这不表示邮件已送达，实际状态见原意图和派发记录。","This does not mean delivery. Read the original intent and dispatch evidence.")} />}
  </>;
}
const localTime=(at:Date)=>{const offset=at.getTimezoneOffset()*60_000;return new Date(at.getTime()-offset).toISOString().slice(0,16);};
const isoTime=(input:string)=>{const date=new Date(input);if(!Number.isFinite(date.getTime()))throw Error("CRM schedule time invalid");return date.toISOString();};
const integer=(input:string)=>{if(!/^[1-9][0-9]*$/u.test(input))throw Error("CRM schedule count invalid");return Number(input);};
function Schedule({scope,authorizationId}:{scope:Scope;authorizationId:string}) {
  const operation=useRunOperation(scope,`schedule:${authorizationId}`),{locale}=useLocale(),text=(zh:string,en:string)=>locale==="en-US"?en:zh;
  const label=(value:readonly[string,string])=>text(value[0],value[1]);
  const [form]=Form.useForm<{firstAt:string;occurrences:string;intervalHours:string;reason:string}>();
  const query=useQuery({queryKey:[...operation.queryKey,"outreach-run-template",scope,authorizationId],enabled:operation.enabled,retry:false,gcTime:0,refetchOnWindowFocus:false,
    meta:{liveRefresh:false},queryFn:async({signal})=>("leadId" in scope?CrmLeadOutreachTemplateDetailSchema:CrmOutreachTemplateDetailSchema).parse(await operation.request(`${operation.base}/outreach-templates/${encodeURIComponent(authorizationId)}/read`,
      {method:"post",data:operation.relation,signal,retryAuthentication:false}))});
  const ready=operation.enabled&&query.isSuccess&&!query.isFetching&&!query.error&&query.data?.authorization.id===authorizationId
    &&sameCrmOutreachRunScope(query.data.authorization.definition,scope);
  const editor=useCoreForm({form,permissions:[...required(scope),{resource:"outreach-run",action:"schedule"}],
    disabled:!ready||operation.busy||!operation.can("schedule")||Boolean(operation.journal.pending||operation.journal.blocked)||Boolean(operation.confirmed),
    onSave:values=>operation.dispatch("schedule",`${operation.base}/outreach-templates/${encodeURIComponent(authorizationId)}/schedule`,()=>{
      if(!ready||query.data?.eligibility!=="eligible")throw Error("CRM original template no longer eligible");
      return ("leadId" in scope?ScheduleCrmLeadOutreachSchema:ScheduleCrmOutreachSchema).parse({...operation.relation,operationId:crypto.randomUUID(),expectedAuthorizationRevision:query.data.authorization.revision,
        definitionHash:query.data.authorization.definitionHash,firstAt:isoTime(values.firstAt),occurrences:integer(values.occurrences),intervalHours:integer(values.intervalHours),reason:values.reason});
    })});
  const listId=pageIds(scope).templates,detailId=pageIds(scope).detail;
  const reload=async()=>{if(operation.journal.pending||operation.journal.blocked)throw Error("CRM original schedule unresolved");const result=await query.refetch();
    if(result.error||!result.data)throw result.error??Error("CRM schedule template read failed");return result.data;};
  return <Form form={form} layout="vertical" initialValues={{firstAt:localTime(new Date(Date.now()+600_000)),occurrences:"1",intervalHours:"24"}} {...editor.formProps}>
    <CorePage actions={[{id:"back",kind:"navigate",slot:"navigation",label:text("固定模板","Fixed templates"),to:{coreId:CRM_CORE_ID,pageId:listId,params:scope}}]}>
      <UnsavedChangesGuard dirty={editor.dirty||Boolean(operation.journal.pending)} busy={operation.busy||editor.busy} />
      <Feedback operation={operation} />
      {operation.confirmed&&<ActionButton label={text("查看原有限委托","View original bounded delegation")} onAction={async()=>operation.host.navigate(resolveCorePageLocation(operation.host.pages,
        {coreId:CRM_CORE_ID,pageId:detailId,params:{...scope,runId:operation.confirmed!.runId}}))} />}
      <QueryState loading={query.isPending||query.isFetching} error={query.error} onRetry={reload}>{ready&&query.data&&<>
        <RecordFacts items={[{key:"template",label:text("固定模板","Fixed template"),value:query.data.authorization.definition.name},
          {key:"mode",label:text("审核模式","Review mode"),value:query.data.authorization.definition.mode==="bounded_automatic"?text("原授权内自动执行","Automatic within original authorization"):text("逐次审核","Per-message review")},
          {key:"recipient",label:text("固定收件人","Fixed recipient"),value:query.data.authorization.definition.recipient},
          {key:"message",label:text("原正文","Original text"),value:query.data.message.text},
          {key:"expires",label:text("原有效至","Original expiry"),value:new Date(query.data.authorization.definition.expiresAt).toLocaleString(locale)},
          {key:"quota",label:text("剩余总意图额度","Remaining total intent quota"),value:query.data.authorization.definition.totalIntentLimit-query.data.consumedIntents},
          {key:"worker",label:text("持久消费","Persistent consumer"),value:query.data.persistentConsumer==="unavailable"?text("未接入","Unavailable"):label(worker[query.data.persistentConsumer])}]} />
        <Alert type="info" title={text("有限排期沿原授权与共享频控","Bounded schedule uses original authorization and shared controls")}
          description={text("暂停后必须确认新时间；未知发送只能核原结果。新手工沟通、授权撤回、受信回复和退订会停止后续；待核报告先冻结，真实通道由宿主明确接入。","Resume requires a new time; unknown sends can only be reconciled. Manual interaction, revocation, verified replies and unsubscribes stop successors; pending reports hold them. A real channel must be explicitly configured by the host.")} />
        <FormSection title={text("有限排期","Bounded schedule")}>
          <Form.Item name="firstAt" label={text("首次时间（本地时间）","First time (local time)")} rules={[{required:true}]}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="occurrences" label={text("最多次数（1～20）","Maximum occurrences (1–20)")} rules={[{required:true},{pattern:/^[1-9][0-9]*$/}]}><Input inputMode="numeric" /></Form.Item>
          <Form.Item name="intervalHours" label={text("间隔小时（24～720）","Interval hours (24–720)")} rules={[{required:true},{pattern:/^[1-9][0-9]*$/}]}><Input inputMode="numeric" /></Form.Item>
          <Form.Item name="reason" label={text("委托说明","Delegation reason")} rules={[{required:true},{max:240}]}><Input.TextArea maxLength={240} /></Form.Item>
          <SaveButton form={form} label={text("确认有限委托","Confirm bounded delegation")} disabled={!ready||query.data.eligibility!=="eligible"||!operation.can("schedule")
            ||operation.busy||Boolean(operation.journal.pending||operation.journal.blocked||operation.confirmed)} onSave={editor.submit} />
        </FormSection>
      </>}</QueryState>
    </CorePage>
  </Form>;
}
function Runs({scope,runId}:{scope:Scope;runId?:string}) {
  const operation=useRunOperation(scope,runId??"list",runId),{locale}=useLocale(),text=(zh:string,en:string)=>locale==="en-US"?en:zh;
  const label=(value:readonly[string,string])=>text(value[0],value[1]);
  const [before,setBefore]=useState<z.infer<typeof CrmOutreachRunQuerySchema>["before"]>(),[mode,setMode]=useState<"pause"|"resume"|"stop"|"reconcile">();
  const [form]=Form.useForm<{reason:string;firstAt?:string}>();
  const query=useQuery({queryKey:[...operation.queryKey,"outreach-runs",scope,runId,before],enabled:operation.enabled,retry:false,gcTime:0,refetchOnWindowFocus:false,
    meta:{liveRefresh:false},queryFn:async({signal})=>runId?{detail:("leadId" in scope?CrmLeadOutreachRunViewSchema:CrmOutreachRunViewSchema).parse(await operation.request(`${operation.base}/outreach-runs/${encodeURIComponent(runId)}/read`,
      {method:"post",data:operation.relation,signal,retryAuthentication:false}))}:{page:("leadId" in scope?CrmLeadOutreachRunPageSchema:CrmOutreachRunPageSchema).parse(await operation.request(`${operation.base}/outreach-runs/query`,
      {method:"post",data:{...operation.relation,before,limit:20},signal,retryAuthentication:false}))}});
  const ready=operation.enabled&&query.isSuccess&&!query.isFetching&&!query.error,detail=ready?query.data?.detail:undefined,page=ready?query.data?.page:undefined;
  const listId=pageIds(scope).runs,detailId=pageIds(scope).detail;
  const editor=useCoreForm({form,permissions:[...required(scope),{resource:"outreach-run",action:"control"}],disabled:!ready||!mode||operation.busy
    ||!operation.can("control")||Boolean(operation.journal.pending||operation.journal.blocked||operation.confirmed),onSave:values=>operation.dispatch("control",`${operation.base}/outreach-runs/${encodeURIComponent(runId!)}/${mode}`,()=>{
      if(!detail||!mode||detail.id!==runId)throw Error("CRM run needs current state");
      return ("leadId" in scope?ControlCrmLeadOutreachRunSchema:ControlCrmOutreachRunSchema).parse({...operation.relation,operationId:crypto.randomUUID(),expectedRevision:detail.revision,reason:values.reason,
        ...(mode==="resume"?{firstAt:isoTime(values.firstAt??"")}:{})});
    })});
  const reload=async()=>{if(operation.journal.pending||operation.journal.blocked)throw Error("CRM original run unresolved");const result=await query.refetch();
    if(result.error||!result.data)throw result.error??Error("CRM run read failed");operation.reset();setMode(undefined);form.resetFields();editor.markClean();return result.data;};
  const open=(id:string)=>operation.host.navigate(resolveCorePageLocation(operation.host.pages,{coreId:CRM_CORE_ID,pageId:detailId,params:{...scope,runId:id}}));
  const title=(action:NonNullable<typeof mode>)=>({pause:text("暂停","Pause"),resume:text("明确继续","Explicitly resume"),stop:text("终止","Stop"),reconcile:text("核定原派发","Reconcile original dispatch")})[action];
  const content=<Form form={form} layout="vertical" {...editor.formProps}><CorePage actions={[
    ...(runId?[{id:"back",kind:"navigate" as const,slot:"navigation" as const,label:text("有限触达委托","Bounded outreach delegations"),to:{coreId:CRM_CORE_ID,pageId:listId,params:scope}}]:[]),
    {id:"refresh",kind:"command",slot:"tools",label:text("重新读取","Read again"),execute:reload,disabled:operation.busy||Boolean(operation.journal.pending||operation.journal.blocked)}]}>
    <UnsavedChangesGuard dirty={editor.dirty||Boolean(operation.journal.pending)} busy={operation.busy||editor.busy} />
    <Feedback operation={operation} />
    <QueryState loading={query.isPending||query.isFetching} error={query.error} onRetry={reload}>
      {detail&&detail.id===runId&&sameCrmOutreachRunScope(detail,scope)&&<>
        <RecordFacts items={[{key:"state",label:text("状态","State"),value:label(states[detail.state])},{key:"notice",label:text("当前处理","Current handling"),value:label(notices[detail.notice])},
          {key:"confirmed",label:text("已确认受理／最多次数","Confirmed acceptance / maximum"),value:`${detail.confirmed} / ${detail.occurrences}`},
          {key:"next",label:text("下一时间","Next time"),value:detail.nextAt?new Date(detail.nextAt).toLocaleString(locale):"—"},
          {key:"expiry",label:text("原有效至","Original expiry"),value:new Date(detail.expiresAt).toLocaleString(locale)},
          {key:"worker",label:text("后台消费","Background consumer"),value:label(worker[detail.worker])},
          {key:"delivery",label:text("当前步骤派发状态","Current step dispatch state"),value:detail.currentDeliveryState?label(deliveryStates[detail.currentDeliveryState]):"—"}]} />
        {detail.currentIntentId&&<Button onClick={()=>operation.host.navigate(resolveCorePageLocation(operation.host.pages,{coreId:CRM_CORE_ID,
          pageId:pageIds(scope).intent,params:{...scope,intentId:detail.currentIntentId!}}))}>{text("查看当前原意图","View current original intent")}</Button>}
        {detail.source&&"customerId" in scope&&<Button onClick={()=>operation.host.navigate(resolveCorePageLocation(operation.host.pages,{coreId:CRM_CORE_ID,
          pageId:scope.contactId?"contact-outreach-rule-detail":"customer-outreach-rule-detail",params:{...scope,ruleId:detail.source!.ruleId}}))}>{text("查看原公共规则","View original public rule")}</Button>}
        {!mode&&operation.can("control")&&!operation.confirmed&&<RecordDetailStack>{([
          ...(["running","waiting_approval"].includes(detail.state)?["pause" as const]:[]),...(detail.state==="paused"?["resume" as const]:[]),
          ...((["requires_review","paused"].includes(detail.state)||detail.state==="stopped"&&detail.currentStepSequence===detail.confirmed+1)
            &&detail.currentDeliveryState?["reconcile" as const]:[]),
          ...(!["completed","stopped","failed"].includes(detail.state)?["stop" as const]:[])
        ]).map(action=><Button key={action} danger={action==="stop"} disabled={operation.busy||Boolean(operation.journal.pending||operation.journal.blocked)}
          onClick={()=>{setMode(action);form.resetFields();if(action==="resume")form.setFieldValue("firstAt",localTime(new Date(Date.now()+600_000)));editor.markClean();}}>{title(action)}</Button>)}</RecordDetailStack>}
        {mode&&<FormSection title={title(mode)}>
          {mode==="resume"&&<Form.Item name="firstAt" label={text("新的开始时间（本地时间）","New start time (local time)")} rules={[{required:true}]}><Input type="datetime-local" /></Form.Item>}
          <Form.Item name="reason" label={text("原因","Reason")} rules={[{required:true},{max:240}]}><Input.TextArea maxLength={240} /></Form.Item>
          <RecordDetailStack><ConfirmAction tone={mode==="stop"?"danger":"neutral"} label={title(mode)}
            disabled={operation.busy||!operation.can("control")||Boolean(operation.journal.pending||operation.journal.blocked||operation.confirmed)}
            prompt={mode==="resume"?text("按当前原资格与新时间继续？已过期内容与unknown不会换键补发。","Resume under current original eligibility and the new time? Expired or unknown messages are never resent under a new key.")
              :text("办理当前原委托？已跨派发点的消息保留原结果，不能承诺撤回。","Process the current original delegation? Messages past the dispatch point keep original evidence and cannot be recalled by this action.")}
            onConfirm={async()=>{const values=await form.validateFields();return editor.submit(values);}} />
            <Button disabled={operation.busy} onClick={()=>{setMode(undefined);form.resetFields();editor.markClean();}}>{text("取消处理","Cancel decision")}</Button></RecordDetailStack>
        </FormSection>}
      </>}
      {page&&<><Table<RunView> rowKey="id" dataSource={page.rows} pagination={false} columns={[
        {title:text("状态","State"),key:"state",render:(_value,row)=>label(states[row.state])},
        {title:text("已受理／最多次数","Accepted / maximum"),key:"counts",render:(_value,row)=>`${row.confirmed} / ${row.occurrences}`},
        {title:text("下一时间","Next time"),key:"nextAt",render:(_value,row)=>row.nextAt?new Date(row.nextAt).toLocaleString(locale):"—"},
        {title:text("当前处理","Current handling"),key:"notice",render:(_value,row)=>label(notices[row.notice])},
        {title:text("操作","Actions"),key:"actions",render:(_value,row)=><Button onClick={()=>open(row.id)}>{text("查看","View")}</Button>}
      ]} />
      <RecordDetailStack>{before&&<Button onClick={()=>setBefore(undefined)}>{text("回到首页","First page")}</Button>}
        {page.next&&<Button onClick={()=>setBefore(page.next!)}>{text("下一页","Next page")}</Button>}</RecordDetailStack></>}
    </QueryState>
  </CorePage></Form>;
  return runId?<RecordDetailLayout title={text("有限触达委托","Bounded outreach delegation")} header={<></>}
    onBack={()=>operation.host.navigate(resolveCorePageLocation(operation.host.pages,{coreId:CRM_CORE_ID,pageId:listId,params:scope}))}>{content}</RecordDetailLayout>:content;
}
function CrmOutreachRunPage() {
  const host=useCorePageHost(),customer=CrmIdSchema.optional().safeParse(host.params?.customerId),lead=CrmIdSchema.optional().safeParse(host.params?.leadId),contact=CrmIdSchema.optional().safeParse(host.params?.contactId),
    run=CrmIdSchema.optional().safeParse(host.params?.runId),authorization=CrmIdSchema.optional().safeParse(host.params?.authorizationId);
  if(!customer.success||!lead.success||!contact.success||!run.success||!authorization.success||Boolean(customer.data)===Boolean(lead.data)||lead.data&&contact.data)
    return <CorePage><Alert type="error" title="当前有限触达范围不可用" /></CorePage>;
  const scope:Scope=lead.data?{leadId:lead.data}:{customerId:customer.data!,...(contact.data?{contactId:contact.data}:{})},key=JSON.stringify([host.lifetimeKey,scope,run.data,authorization.data]);
  return authorization.data?<Schedule key={key} scope={scope} authorizationId={authorization.data} />:<Runs key={key} scope={scope} runId={run.data} />;
}
export function crmOutreachRunPages():CoreAdminContribution<ComponentType>["pages"] {
  const title={default:"有限触达委托",translations:{"en-US":"Bounded outreach delegations"}},schedule={default:"安排有限触达",translations:{"en-US":"Schedule bounded outreach"}};
  return [
    {id:"customer-outreach-runs",path:"/customers/:customerId/outreach-runs",title,parent:"customer-outreach",permissions:required({customerId:""}),component:CrmOutreachRunPage},
    {id:"customer-outreach-run-detail",path:"/customers/:customerId/outreach-runs/:runId",title,parent:"customer-outreach-runs",permissions:required({customerId:""}),component:CrmOutreachRunPage},
    {id:"customer-outreach-schedule",path:"/customers/:customerId/outreach-templates/:authorizationId/schedule",title:schedule,parent:"customer-outreach-template-detail",
      permissions:[...required({customerId:""}),{resource:"outreach-run",action:"schedule"}],component:CrmOutreachRunPage},
    {id:"contact-outreach-runs",path:"/customers/:customerId/contacts/:contactId/outreach-runs",title,parent:"contact-outreach",permissions:required({customerId:"",contactId:"contact"}),component:CrmOutreachRunPage},
    {id:"contact-outreach-run-detail",path:"/customers/:customerId/contacts/:contactId/outreach-runs/:runId",title,parent:"contact-outreach-runs",permissions:required({customerId:"",contactId:"contact"}),component:CrmOutreachRunPage},
    {id:"contact-outreach-schedule",path:"/customers/:customerId/contacts/:contactId/outreach-templates/:authorizationId/schedule",title:schedule,parent:"contact-outreach-template-detail",
      permissions:[...required({customerId:"",contactId:"contact"}),{resource:"outreach-run",action:"schedule"}],component:CrmOutreachRunPage},
    {id:"lead-outreach-runs",path:"/leads/:leadId/outreach-runs",title,parent:"lead-outreach",permissions:required({leadId:""}),component:CrmOutreachRunPage},
    {id:"lead-outreach-run-detail",path:"/leads/:leadId/outreach-runs/:runId",title,parent:"lead-outreach-runs",permissions:required({leadId:""}),component:CrmOutreachRunPage},
    {id:"lead-outreach-schedule",path:"/leads/:leadId/outreach-templates/:authorizationId/schedule",title:schedule,parent:"lead-outreach-template-detail",
      permissions:[...required({leadId:""}),{resource:"outreach-run",action:"schedule"}],component:CrmOutreachRunPage}
  ];
}
