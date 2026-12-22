/** 官网申请队列仅展示真实受理记录。资料核准不创建或激活正式账号。 */
import { useRef, useState, type ComponentType } from "react";
import type { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCorePageHost,
  useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { AccountBinding,AccountDetail,AccountLookup,AccountQueue,AccountReceipt,AccountReview,BindingChoices,ReviewVersion } from "../src/portal/account-applications/contracts";
import { Id } from "../src/enterprise-contracts";
import { RowAction, RowActions, columnRole } from "./list-ui";
import { CarrierRegistrationPage } from "./account-registration";
import { useMultimodalOriginalOperation, transportOperationFailure } from "./transport-resources/operation";

const path="/portal/account-applications";
const permissions=[{resource:"onboarding",action:"review"},{resource:"enterprise",action:"read"}];
const kindLabel={enterprise:"企业货主",individual:"个人货主",carrier:"物流企业"};
const stateLabel={submitted:"待审核",returned:"待补充",rejected:"已驳回",approved:"已核准，待开通",bound:"已核实绑定"};
const reasonLabel={identity:"主体信息",contact:"联系方式",business:"业务说明"};
const rejectLabel={identity:"主体信息未通过核验",contact:"无法核实联系人身份",business:"申请业务不符合入驻条件"};
const detail="portal-application-review";
const fields={entityName:"主体名称",registrationCode:"统一社会信用代码",serviceCode:"指定建档物流企业信用代码",
  authorizationBasis:"经办授权",qualificationBasis:"申报资质",contactName:"联系人",phone:"电话",email:"邮箱",businessSummary:"业务说明"};
type Row=z.infer<typeof AccountQueue>["rows"][number];
export function ApplicationQueue({kind}:{kind:"customer"|"carrier"}) {
  const {request,queryKey}=useCoreRequest(),host=useCorePageHost(),session=useCoreSession();
  const [offset,page]=useState(0),[state,filter]=useState<string|undefined>();
  const readable=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions);
  const query=useQuery({queryKey:[...queryKey,path,kind,state,offset],enabled:readable,refetchOnMount:"always",meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const data=AccountQueue.parse(await request(path,{signal,params:{kind,state,offset,limit:20}}));
      if(data.rows.some(v=>(kind==="carrier")!==(v.applicantType==="carrier"))) throw new Error("申请主体与当前列表不符");
      return data;
    }});
  const current=readable && query.isSuccess && !query.isFetching && !query.isPlaceholderData ? query.data:undefined;
  function open(v:Row) {
    const target=host.pages.get(corePageKey("multimodal",detail));
    if(!current?.rows.includes(v) || !target || !host.canAccess("multimodal",target.definition.permissions)) return;
    host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:detail,params:{applicationNo:v.applicationNo}}));
  }
  if(!readable) return <Alert type="warning" title="需要企业读取与入驻审核权限"/>;
  return <QueryState loading={query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
    <ListSection controls={<Select allowClear value={state} aria-label="审核进度" placeholder="全部进度"
      onChange={value=>{filter(value);page(0);}} options={Object.entries(stateLabel).map(([value,label])=>({value,label}))}/>}>
      <Table<Row> rowKey="applicationNo" caption="官网申请" refreshing={query.isFetching} dataSource={current?.rows??[]}
        onRefresh={()=>query.refetch({throwOnError:true})}
        pagination={{current:offset/20+1,total:current?.total??0,pageSize:20,showSizeChanger:false,onChange:n=>page((n-1)*20)}}
        columns={[
          {title:"主体",dataIndex:"entityName",...columnRole.primary(220)},
          {title:"申请类型",...columnRole.compact(120),render:(_,v)=>kindLabel[v.applicantType]},
          {title:"审核进度",...columnRole.status(144),render:(_,v)=>stateLabel[v.state]},
          {title:"更新时间",dataIndex:"updatedAt",render:time=>new Date(time).toLocaleString("zh-CN")},
          {title:"操作",...columnRole.actions(96),render:(_,v)=><RowActions><RowAction onClick={()=>open(v)}>核对原件</RowAction></RowActions>}
        ]}/>
    </ListSection>
  </QueryState>;
}
type FormValue={action?:z.infer<typeof AccountReview>["action"];evidence:string;reason?:"identity"|"contact"|"business";sourceOperationId?:string};
function ReviewPage(){
  const host=useCorePageHost(),{queryKey}=useCoreRequest();
  const id=Id.parse(host.params?.applicationNo);
  return <ReviewForm key={JSON.stringify([queryKey,id])} id={id}/>;
}
function ReviewForm({id}:{id:string}) {
  const host=useCorePageHost(),{request,queryKey}=useCoreRequest(),session=useCoreSession();
  const [form]=Form.useForm<FormValue>(),choice=Form.useWatch("action",form),base=path+"/"+id;
  const readable=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions);
  const live=useRef(readable);live.current=readable;
  const op=useMultimodalOriginalOperation<z.infer<typeof AccountReceipt>>({module:"portal-application",
    receipt(input){if(!live.current)throw new Error("当前审核权已变化");return AccountReceipt.parse(input);},
    identity:r=>({id:r.value.applicationNo,tenantId:r.tenantId,enterpriseId:null}),
    lookup:v=>AccountLookup.parse(v),recovery:{lookup:(read,key)=>read(base+"/operations/"+key)}},id,null);
  const query=useQuery({queryKey:[...queryKey,base],enabled:readable,gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const v=AccountDetail.parse(await request(base,{signal}));
      if(v.applicationNo!==id) throw new Error("申请编号不一致");
      return v;
    }});
  const v=readable && query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData?query.data:undefined;
  const initial=useRef<number|undefined>(undefined);
  if(v && !initial.current) initial.current=v.revision;
  const changed=v && initial.current!==v.revision;
  const done=readable?op.receipt?.value:undefined;
  const progress=done??v;
  const [past,readPast]=useState<number>();
  const canCompare=!!v && !changed && !done && !op.unknown && !op.busy;
  const history=useQuery({queryKey:[...queryKey,base,"versions",v?.revision,past],gcTime:0,retry:false,
    enabled:canCompare && !!past,meta:{liveRefresh:false},refetchOnWindowFocus:false,
    queryFn:async({signal})=>{
      const row=ReviewVersion.parse(await request(base+"/versions/"+past,{params:{currentRevision:v?.revision},signal}));
      if(!v || row.applicationNo!==id || row.revision!==past || row.currentRevision!==v.revision || row.applicantType!==v.applicantType
        || !session.isCurrent("multimodal") || !host.canAccess("multimodal",permissions))throw new Error("请重新核对当前申请和审核权限");
      return row;
    }});
  const old=canCompare && past && history.isSuccess && !history.isFetching && !history.isPlaceholderData
    && history.data.revision===past && history.data.currentRevision===v?.revision?history.data:undefined;
  const binding=v?.state==="approved", required=binding?[...permissions,{resource:"onboarding",action:"activate"}]:permissions;
  const canBind=binding && host.canAccess("multimodal",required);
  const [after,setAfter]=useState<string>();
  const source=useQuery({queryKey:[...queryKey,base,"binding-sources",v?.revision,after],
    enabled:!!canBind && !changed && !done && !op.unknown,gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const page=BindingChoices.parse(await request(base+"/binding-sources",{signal,params:{revision:v?.revision,after}}));
      if(!v || page.applicationNo!==id || page.revision!==v.revision || !session.isCurrent("multimodal")
        || !host.canAccess("multimodal",required))throw new Error("请核对当前申请与审核权限");
      return page;
    }});
  const options=canBind && source.isSuccess && !source.isFetching && !source.isPlaceholderData ? source.data:undefined;
  const locked=!v || !!past || v.state!=="submitted" && !canBind || !!changed || op.unknown || op.busy || !!done || !op.ready
    || binding && !options?.rows.length;
  const editor=useCoreForm({form,permissions:required,disabled:locked,onSave:async values=>{
    if(locked || !v || !live.current || !session.isCurrent("multimodal")) throw new Error("请核对当前版本");
    if(binding){
      if(!options?.rows.some(r=>r.sourceOperationId===values.sourceOperationId)) throw new Error("请从原开通记录选择本次核对的账号");
      const {operationId,...cmd}=AccountBinding.parse({sourceOperationId:values.sourceOperationId?.trim(),evidence:values.evidence,
        expectedRevision:v.revision,operationId:crypto.randomUUID()});
      return op.execute(base+"/binding",cmd);
    }
    const {operationId,...cmd}=AccountReview.parse({...values,reason:values.action==="approve"?undefined:values.reason,
      expectedRevision:v.revision,operationId:crypto.randomUUID()});
    return op.execute(base+"/review",cmd);
  }});
  const actions:CoreAdminPageAction<FormValue>[]=[{id:"back",kind:"navigate",slot:"navigation",label:"返回入驻审核",to:{coreId:"multimodal",pageId:"enterprises"}}];
  if(!op.unknown && !op.busy && v?.applicantType==="carrier" && (done?.state??v.state)==="approved") {
    actions.push({id:"registration",kind:"navigate",label:"核对或登记物流企业",
      to:{coreId:"multimodal",pageId:"portal-carrier-registration",params:{applicationNo:id}}});
  }
  if(op.unknown)actions.push({id:"recover",kind:"command",label:"核对原审核结果",disabled:!readable || op.busy,
    execute:async()=>{await op.reconcile();editor.markClean();}});
  else if(!done && (v?.state==="submitted" || canBind)) actions.push({id:"save",kind:"save",
    label:binding?"核实原开通结果":"确认审核意见",emphasis:"primary",form,disabled:locked,onSave:editor.submit});
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={op.unknown || editor.dirty} busy={op.busy || editor.busy}/>
    <CorePage<FormValue> actions={actions}>
      <QueryState loading={readable && query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>{null}</QueryState>
      {changed && !done && <Alert type="warning" title="原件已更新，请重新打开核对"/>}
      {op.unknown && <Alert type="warning" title="本次结果待核对" description={op.operationId}/>}
      {Boolean(op.failure || editor.error) && <Alert type="error" title="审核未完成" description={transportOperationFailure(op.failure || editor.error)}/>}
      {done && <Alert type="success" title={stateLabel[done.state]}/>}
      {progress?.reason && <Alert type="info" title="申请人可见的原因"
        description={progress.state==="rejected"?rejectLabel[progress.reason]:reasonLabel[progress.reason]}/>}
      {v && <RecordFacts items={[
        {key:"revision",label:"当前版本",value:"第 "+v.revision+" 版"},
        {key:"submitted",label:"最近递件",value:new Date(v.submittedAt).toLocaleString("zh-CN")},
        {key:"id",label:"申请编号",value:v.applicationNo},{key:"name",label:kindLabel[v.submitted.applicantType],value:v.submitted.entityName},
        {key:"code",label:"统一社会信用代码",value:v.submitted.registrationCode??"未提供"},
        ...(v.applicantType==="individual"?[]:[{key:"authority",label:"经办人授权依据",value:v.submitted.authorizationBasis??"原申请未提供"}]),
        ...(v.applicantType==="carrier"?[{key:"qualification",label:"申报资质依据",value:v.submitted.qualificationBasis??"原申请未提供"}]:[]),
        ...(v.applicantType==="carrier"?[]:[{key:"recipient",label:"指定建档物流企业信用代码",value:v.submitted.serviceCode??"未指定"}]),
        {key:"name2",label:"联系人",value:v.submitted.contactName},{key:"tel",label:"电话",value:v.submitted.phone},
        {key:"mail",label:"邮箱",value:v.submitted.email??"未提供"},{key:"info",label:"业务说明",value:v.submitted.businessSummary},
        {key:"state",label:"进度",value:stateLabel[done?.state??v.state]},{key:"evidence",label:"原审核记录",value:v.evidence??"尚无审核意见"}
      ]}/>}
      {v && canCompare && !past && v.revision>1 && <Button disabled={editor.busy} onClick={()=>readPast(v.revision-1)}>核对历次资料与审核意见</Button>}
      {v && canCompare && !!past && <ListSection title={"历史资料 · 第 "+past+" 版"}>
        <QueryState loading={history.isPending || history.isFetching} error={history.error} onRetry={()=>history.refetch({throwOnError:true})}>
          {old?<RecordFacts items={[
            {key:"origin",label:"递件来源",value:old.source==="site"?"本站核验申请人":"已登录客户"},
            {key:"time",label:"办理时间",value:new Date(old.updatedAt).toLocaleString("zh-CN")},
            {key:"status",label:"当时状态",value:stateLabel[old.state]},
            {key:"opinion",label:"当时审核意见",value:old.evidence??"申请人提交"},
            {key:"reason",label:"对外说明",value:old.reason?(old.state==="rejected"?rejectLabel:reasonLabel)[old.reason]:"无"},
            {key:"changes",label:"与当前资料不同的字段",value:old.changed.map(k=>fields[k]).join("、")||"与当前递件资料一致",wide:true},
            ...old.changed.map(k=>({key:k,label:"原"+fields[k],value:old.submitted[k]??"未提供",wide:true}))
          ]}/>:null}
        </QueryState>
        {past>1 && <Button onClick={()=>readPast(past-1)}>上一版</Button>}
        {past<v.revision-1 && <Button onClick={()=>readPast(past+1)}>下一版</Button>}
        <Button onClick={()=>readPast(undefined)}>返回当前版本办理</Button>
      </ListSection>}
      {!done && canBind && <FormSection title="核实已办理的开通结果">
        {v?.submitted.serviceCode && <Alert type="info" title="货主已指定服务企业"
          description="该企业可从新增客户页面选用核准资料。客户档案启用并核实本人及岗位后，才能在此确认开通。"/>}
        <QueryState loading={source.isFetching} error={source.error} onRetry={()=>source.refetch({throwOnError:true})}>{null}</QueryState>
        {options && !options.rows.length && <Alert type="info" title={options.next?"本页没有匹配的已生效记录，请继续查找":"未找到可选记录，请核实主体资料、账号状态、岗位与当前读取权限"}/>}
        <Form.Item name="sourceOperationId" label={v?.applicantType==="carrier"?"已开通物流企业与首位管理员":"已启用的客户成员"}
          rules={[{required:true}]}><Select disabled={locked} placeholder="核对企业、岗位及账号尾号后选择" options={options?.rows.map(row=>({
            value:row.sourceOperationId,label:[row.enterpriseName,
              ({administrator:"管理员",business:"业务",finance:"财务",viewer:"查看"})[row.role],
              "账号尾号 "+row.accountSuffix,"第 "+row.memberRevision+" 版",new Date(row.confirmedAt).toLocaleString("zh-CN")].join(" · ")
          }))}/></Form.Item>
        {options && (after || options.next) && <Button disabled={op.busy || editor.busy || op.unknown} onClick={()=>{
          form.resetFields(["sourceOperationId"]);setAfter(options.next??undefined);
        }}>{options.next?"继续查找":"返回首批"}</Button>}
        <Form.Item name="evidence" label="主体与实际账号核对依据" rules={[{required:true,max:1000}]}><Input.TextArea disabled={locked}/></Form.Item>
      </FormSection>}
      {!done && v?.state==="submitted" && <FormSection title="审核主体资料">
        <Form.Item name="action" label="审核意见" rules={[{required:true}]}><Select disabled={locked}
          onChange={()=>form.resetFields(["reason"])}
          options={[{value:"return",label:"退回补充"},{value:"approve",label:"资料核准，待办理开通"},{value:"reject",label:"驳回并结束本次申请"}]}/></Form.Item>
        {choice==="reject" && <Alert type="warning" title="驳回后不能再补充本次申请。资料可补齐时，请选择退回补充。"/>}
        {(choice==="return" || choice==="reject") && <Form.Item name="reason" label={choice==="reject"?"驳回原因（申请人可见）":"需补充的事项"} rules={[{required:true}]} preserve={false}>
          <Select disabled={locked} options={Object.entries(choice==="reject"?rejectLabel:reasonLabel).map(([value,label])=>({value,label}))}/>
        </Form.Item>}
        <Form.Item name="evidence" label="内部核验依据" rules={[{required:true,max:1000}]}><Input.TextArea disabled={locked}/></Form.Item>
      </FormSection>}
    </CorePage>
  </Form>;
}
export function accountApplicationPages():CoreAdminContribution<ComponentType>["pages"]{
  return [{id:detail,path:"/portal/account-applications/:applicationNo",parent:"enterprises",title:"审核开户资料",permissions,component:ReviewPage},
    {id:"portal-carrier-registration",path:"/portal/account-applications/:applicationNo/registration",
      parent:detail,title:"核对物流企业登记",permissions,component:CarrierRegistrationPage}];
}
