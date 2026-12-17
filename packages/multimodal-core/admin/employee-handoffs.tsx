/** 可先交接再撤岗，也可先撤岗再补办。接收方仍从原工单确认或拒接。 */
import { useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCorePageHost,
  useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { CommunicationReceipt, CommunicationReceiptLookup } from "../src/communications/contracts";
import { HandoffPage } from "../src/employee-handoffs/contracts";
import { Id } from "../src/enterprise-contracts";
import { EnterpriseMembers } from "@rental-os/multimodal-core/contracts";
import { useStaffNames } from "./staff-names";
import { MemberQueues } from "./member-queues";
import { useMultimodalOriginalOperation, transportOperationFailure } from "./transport-resources/operation";

const permissions=[{resource:"enterprise",action:"read"},{resource:"members",action:"read"},{resource:"members",action:"manage"},
  {resource:"support",action:"read"},{resource:"support",action:"manage"}];
const roles={administrator:"企业管理员",business:"业务",operations:"运输作业"};
type Values={item:string;successor:string};
const itemKey=(v:HandoffPage["rows"][number])=>JSON.stringify([v.caseId,v.expectedRevision,v.departedId,v.departedRevision]);
const memberKey=(v:HandoffPage["successors"][number])=>JSON.stringify([v.userId,v.revision]);

function HandoffPageEntry() {
  const {params}=useCorePageHost(),{queryKey}=useCoreRequest();
  const id=Id.parse(params?.enterpriseId);
  return <HandoffForm key={JSON.stringify([queryKey,id])} enterpriseId={id}/>;
}
function HandoffForm({enterpriseId}:{enterpriseId:string}) {
  const host=useCorePageHost(),{request,queryKey}=useCoreRequest(),session=useCoreSession();
  const [form]=Form.useForm<Values>(),item=Form.useWatch("item",form),successor=Form.useWatch("successor",form);
  const [after,setAfter]=useState<string>(),[cycle,setCycle]=useState(0);
  const [selected,setSelected]=useState<string>();
  const allowed=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions);
  const path="/enterprises/"+enterpriseId+"/employee-handoffs";
  const live=useRef(allowed);live.current=allowed;
  const activeCase=useRef<string|undefined>(undefined);
  const op=useMultimodalOriginalOperation<CommunicationReceipt>({
    module:"employee-handoffs",
    receipt(input){
      const r=CommunicationReceipt.parse(input);
      if(!live.current || r.communications.kind!=="support" || r.communications.action!=="assign"
        || r.communications.actorAudience!=="operator" || activeCase.current && r.communications.id!==activeCase.current)
        throw new Error("请核对原移交结果");
      return r;
    },
    identity:r=>({id:r.communications.id,tenantId:r.tenantId,enterpriseId:r.enterpriseId}),
    lookup:input=>CommunicationReceiptLookup.parse(input),recovery:{lookup:(read,key)=>read(path+"/operations/"+key)}
  },undefined,enterpriseId);
  const done=allowed?op.receipt:undefined;
  const browsing=allowed && op.ready && !op.unknown && !done;
  const members=useQuery({queryKey:[...queryKey,path,"members",cycle],enabled:browsing,
    gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      const values=EnterpriseMembers.parse(await request("/enterprises/"+enterpriseId+"/members",{signal}));
      if(!live.current || !session.isCurrent("multimodal") || values.some(v=>v.enterpriseId!==enterpriseId))
        throw new Error("当前企业或权限已变化");
      return values.filter(v=>v.active);
    }});
  const active=browsing && members.isSuccess && members.isFetchedAfterMount && !members.isFetching && !members.isPlaceholderData
    ? members.data : [];
  const source=active.find(v=>JSON.stringify([v.userId,v.revision])===selected);
  const ready=browsing && (!selected || !!source);
  const query=useQuery({queryKey:[...queryKey,path,after,cycle,selected],enabled:ready,
    gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const result=HandoffPage.parse(await request(path,{params:{after,activeMemberId:source?.userId},signal}));
      if(result.enterpriseId!==enterpriseId || !session.isCurrent("multimodal") || !live.current
        || source && result.rows.some(v=>v.departedId!==source.userId || v.departedRevision!==source.revision || v.pending))
        throw new Error("当前企业或权限已变化");
      return result;
    }});
  const data=ready && query.isSuccess && !query.isFetching && !query.isPlaceholderData && query.isFetchedAfterMount
    && !op.unknown && !done ? query.data : undefined;
  const row=data?.rows.find(v=>itemKey(v)===item);
  const names=useStaffNames(enterpriseId,!!active.length,members.dataUpdatedAt);
  const eligible=(v:HandoffPage["successors"][number])=>names.lookup(v)?.enabled!==false;
  const locked=!data || op.unknown || op.busy || !op.ready || !!done;
  const editor=useCoreForm({form,permissions,disabled:locked,onSave:async values=>{
    const original=data?.rows.find(v=>itemKey(v)===values.item);
    const target=data?.successors.find(v=>memberKey(v)===values.successor);
    if(locked || !original || !target || !eligible(target) || !live.current || !session.isCurrent("multimodal"))throw new Error("请重新核对当前工单及接手岗位");
    const {caseId,expectedRevision,departedId,departedRevision}=original;
    activeCase.current=caseId;
    return op.execute(path,{caseId,expectedRevision,departedId,departedRevision,successorId:target.userId,
      successorRevision:target.revision,...(source?{preDeparture:true}:{})});
  }});
  const actions:CoreAdminPageAction<Values>[]=[{id:"back",kind:"navigate",slot:"navigation",label:"返回企业成员",
    to:{coreId:"multimodal",pageId:"members",params:{enterpriseId}}}];
  if(op.unknown)actions.push({id:"recover",kind:"command",label:"核对原移交",disabled:!allowed || op.busy,
    execute:async()=>{await op.reconcile();editor.markClean();}});
  else if(done)actions.push({id:"continue",kind:"command",label:"继续办理",execute:async()=>{
    op.prepareNext();activeCase.current=undefined;form.resetFields();editor.markClean();setAfter(undefined);setCycle(n=>n+1);
  }});
  else if(data?.rows.length)actions.push({id:"transfer",kind:"save",form,label:"提交移交",emphasis:"primary",
    disabled:locked || !row || !data.successors.some(v=>memberKey(v)===successor && eligible(v)),onSave:editor.submit});
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || op.unknown} busy={op.busy || editor.busy}/>
    <CorePage<Values> actions={actions}>
      {!allowed && <Alert type="warning" title="请核对企业成员管理及客服办理权限"/>}
      {op.unknown && <Alert type="warning" title="请核对原移交，暂勿重复提交" description={op.operationId}/>}
      {Boolean(op.failure || editor.error) && <Alert type="error" title="工单未完成移交" description={transportOperationFailure(op.failure || editor.error)}/>}
      {done && <Alert type="success" title="移交已登记，等待接手人确认" description={"工单 "+done.communications.id+" · 第 "+done.communications.revision+" 版。接手前保留原责任与响应期限。"}/>}
      {browsing && <FormSection title="交接范围">
        <Form.Item label="原负责人" extra="可选择在岗人员提前交接。清除选择后，可补办已撤销岗位的工单。交接不会撤销岗位。">
          <Select allowClear showSearch optionFilterProp="label" aria-label="原负责人" placeholder="已撤销岗位的工单"
            value={source?selected:undefined} disabled={op.busy || editor.busy || editor.dirty}
            onChange={(key?:string)=>{setSelected(key);setAfter(undefined);form.resetFields();editor.markClean();}}
            options={active.map(v=>({value:JSON.stringify([v.userId,v.revision]),label:(names.lookup(v)?.name??"姓名未核实")+" · "+v.userId}))}/>
        </Form.Item>
        {members.isError && <Alert type="warning" title="在岗名单读取失败，可继续办理离岗移交"/>}
        {selected && !source && !members.isFetching && <Alert type="warning" title="原岗位已变化，请重新选择"/>}
        {selected && !source && !members.isFetching && <Button disabled={op.busy || editor.busy}
          onClick={()=>{setSelected(undefined);setAfter(undefined);form.resetFields();editor.markClean();}}>清除原岗位和工单选择</Button>}
      </FormSection>}
      {ready && <QueryState loading={query.isFetching || !op.ready} error={query.error}
        onRetry={()=>query.refetch({throwOnError:true})}>{null}</QueryState>}
      {data && <FormSection title={source?"在岗交接 · 未转交的客服工单":"已撤销岗位的客服工单"}>
        {!data.rows.length && <Alert type="info" title={data.next?"本批没有可办理工单，请继续查看":"当前范围未查到待移交的客服工单"}/>}
        {!!data.rows.length && <>
          <Form.Item name="item" label="原工单" rules={[{required:true}]}><Select disabled={locked} showSearch optionFilterProp="label"
            onChange={()=>form.resetFields(["successor"])} placeholder="按工单标题或原负责人查找"
            options={data.rows.map(v=>({value:itemKey(v),label:v.title+" · "+v.departedId+" · "+v.caseId.slice(-8)}))}/></Form.Item>
          {row && <RecordFacts items={[
            {key:"original",label:row.pending?"原待接手人":"原负责人",value:source?(names.lookup(source)?.name??"姓名未核实")+" · "+row.departedId:row.departedId},
            {key:"revision",label:"工单版本",value:String(row.expectedRevision)},
            {key:"due",label:"保留原期限",value:row.dueAt?new Date(row.dueAt).toLocaleString("zh-CN"):"原单未限定"}
          ]}/>}
          {!data.successors.length && <Alert type="warning" title="暂无具备当前客服办理权的接手人员"/>}
          <Form.Item name="successor" label="本企业接手人" rules={[{required:true}]}>
            <Select disabled={locked || !row} placeholder="请选择当前在岗人员" showSearch optionFilterProp="label"
              options={data.successors.map(v=>{
                const account=names.lookup(v);
                return {value:memberKey(v),disabled:!eligible(v),
                  label:[account?.name??"姓名未核实",roles[v.role],v.userId,account?.state].filter(Boolean).join(" · ")};
              })}/>
          </Form.Item>
          {item && !row && <Alert type="warning" title="原工单或离岗关系有变化，请重新选择"/>}
          <Button disabled={locked || editor.busy} onClick={()=>{form.resetFields();editor.markClean();}}>清除选择</Button>
        </>}
        {(after || data.next) && <Button disabled={locked || editor.busy || editor.dirty}
          onClick={()=>setAfter(data.next??undefined)}>{data.next?"查看下一批":"返回首批"}</Button>}
      </FormSection>}
    </CorePage>
  </Form>;
}
export function employeeHandoffPages():CoreAdminContribution<ComponentType>["pages"] {
  return [{id:"employee-handoffs",title:"调岗与离岗工单移交",parent:"members",path:"/enterprises/:enterpriseId/employee-handoffs",
    permissions,component:HandoffPageEntry},
    {id:"member-queues",title:"岗位未完业务",parent:"members",path:"/enterprises/:enterpriseId/member-queues",
      permissions:[{resource:"enterprise",action:"read"},{resource:"members",action:"read"},{resource:"members",action:"manage"}],
      component:MemberQueues}];
}
