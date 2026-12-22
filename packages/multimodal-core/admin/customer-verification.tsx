/** 独立运营审核人只处理当前获权在审材料。原件沿公共审计下载，原操作恢复不重复提交。 */
import { useRef, useState, type ComponentType } from "react";
import type { z } from "zod";
import { resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm,
  useCorePageHost, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { Detail, Lookup, Queue, Receipt, Review, Subject, materialNames, stateNames } from "../src/customer-verification/contracts";
import { RowAction, RowActions, columnRole } from "./list-ui";
import { useOriginalAttachmentConnection } from "./attachments/connection";
import { useAdminAttachmentBrowser } from "./attachments/runtime";
import { useMultimodalOriginalOperation, transportOperationFailure } from "./transport-resources/operation";

const permissions=[{resource:"platform-operations",action:"read"},{resource:"onboarding",action:"review"},
  {resource:"customer-verification",action:"review"}];
const base="/customer-verifications",home="customer-verifications",review="customer-verification-review";
type Values=Pick<z.infer<typeof Review>,"decision"|"message"|"evidence">;
type Row=z.infer<typeof Queue>["rows"][number];

function List() {
  const {queryKey,request}=useCoreRequest(),host=useCorePageHost(),session=useCoreSession();
  const [after,setAfter]=useState<Subject>();
  const allowed=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions);
  const q=useQuery({queryKey:[...queryKey,home,after],enabled:allowed,retry:false,gcTime:0,refetchOnMount:"always",
    meta:{liveRefresh:false},queryFn:async({signal})=>Queue.parse(await request(base,{signal,params:after}))});
  const data=allowed && q.isSuccess && !q.isFetching && !q.isPlaceholderData && q.isFetchedAfterMount?q.data:undefined;
  return <CorePage>{!allowed?<Alert type="warning" title="请核对当前运营范围及认证审核权限"/>:
    <QueryState loading={q.isPending} error={q.error} onRetry={()=>q.refetch({throwOnError:true})}>
      <ListSection controls={<>
        <Button disabled={!after || q.isFetching} onClick={()=>setAfter(undefined)}>回到首页</Button>
        <Button disabled={!data?.next} onClick={()=>{if(data?.next)setAfter(data.next);}}>下一页</Button>
      </>}>
        <Table<Row> caption="待审核的实名与企业证照" rowKey={r=>r.enterpriseId+"/"+r.partyId}
          refreshing={q.isFetching} onRefresh={()=>q.refetch({throwOnError:true})} dataSource={data?.rows??[]} pagination={false}
          columns={[
            {title:"货主",dataIndex:"customer",...columnRole.primary(200)},
            {title:"服务企业",dataIndex:"enterprise",...columnRole.text(180)},
            {title:"材料类型",...columnRole.compact(144),render:(_,r)=>r.kind==="individual"?"个人实名":"营业执照及授权"},
            {title:"提交时间",render:(_,r)=>new Date(r.updatedAt).toLocaleString("zh-CN")},
            {title:"操作",...columnRole.actions(96),render:(_,r)=><RowActions><RowAction onClick={()=>{
              if(!data?.rows.includes(r) || !session.isCurrent("multimodal") || !host.canAccess("multimodal",permissions))return;
              host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:review,
                params:{enterpriseId:r.enterpriseId,partyId:r.partyId}}));
            }}>审核材料</RowAction></RowActions>}
          ]}/>
      </ListSection>
    </QueryState>}</CorePage>;
}
function DetailPage() {
  const host=useCorePageHost(),{queryKey}=useCoreRequest();
  return <ReviewForm key={JSON.stringify([queryKey,host.lifetimeKey,host.params])} {...Subject.parse(host.params)}/>;
}
function ReviewForm({enterpriseId,partyId}:Subject) {
  const {queryKey,request}=useCoreRequest(),host=useCorePageHost(),session=useCoreSession();
  const [form]=Form.useForm<Values>(),path=base+"/subjects/"+enterpriseId+"/"+partyId;
  const allowed=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions);
  const live=useRef(allowed);live.current=allowed;
  const op=useMultimodalOriginalOperation<z.infer<typeof Receipt>>({module:"customer-verification",
    receipt(input){if(!live.current)throw new Error("审核权限已变化");return Receipt.parse(input);},
    identity:r=>({id:r.value.partyId,enterpriseId:r.value.enterpriseId,tenantId:r.tenantId,subjectId:r.userId}),
    lookup:v=>Lookup.parse(v),recovery:{lookup:(read,id)=>read(base+"/review/operations/"+id)}},partyId,enterpriseId);
  const q=useQuery({queryKey:[...queryKey,path],enabled:allowed && !op.receipt && !op.unknown,refetchOnMount:"always",
    meta:{liveRefresh:false},gcTime:0,retry:false,queryFn:async({signal})=>{
      const d=Detail.parse(await request(path,{signal}));
      if(d.partyId!==partyId || d.enterpriseId!==enterpriseId || d.state!=="pending" || !d.current)throw new Error("原材料已变化");
      return d;
    }});
  const v=allowed && !op.unknown && !op.receipt && q.isSuccess && q.isFetchedAfterMount && !q.isFetching && !q.isPlaceholderData?q.data:undefined;
  const revision=useRef<number|undefined>(undefined);
  if(v && !revision.current)revision.current=v.revision;
  const target={scene:"customer_verification" as const,enterpriseId,id:partyId};
  const connection=useOriginalAttachmentConnection(target),browser=useAdminAttachmentBrowser({target},connection);
  const changed=v && revision.current!==v.revision,locked=!v || !!changed || !op.ready || op.busy;
  const editor=useCoreForm({form,permissions,disabled:locked,onSave:async values=>{
    if(!v || locked || !live.current || !session.isCurrent("multimodal"))throw new Error("请重新核对原材料");
    const input=Review.omit({operationId:true,enterpriseId:true,partyId:true}).parse({...values,expectedRevision:v.revision});
    return op.execute(path,input);
  }});
  const actions:CoreAdminPageAction<Values>[]=[{id:"back",kind:"navigate",slot:"navigation",label:"返回待审列表",to:{coreId:"multimodal",pageId:home}}];
  if(op.unknown)actions.push({id:"recover",kind:"command",disabled:!allowed || op.busy,label:"核对原审核结果",execute:async()=>{await op.reconcile();editor.markClean();}});
  else if(!op.receipt)actions.push({id:"save",kind:"save",label:"提交审核结果",emphasis:"primary",disabled:locked,form,onSave:editor.submit});
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={op.unknown || editor.dirty} busy={op.busy || editor.busy}/>
    <CorePage<Values> actions={actions}>
      {!allowed?<Alert type="warning" title="审核权限已变化"/>:op.receipt?<Alert type="success" title={stateNames[op.receipt.value.state]}/>:
        op.unknown?<Alert type="warning" title="审核结果待核对" description={op.operationId}/>:
        <QueryState loading={q.isPending} error={q.error} onRetry={()=>q.refetch({throwOnError:true})}>{null}</QueryState>}
      {Boolean(op.failure || editor.error) && <Alert type="error" title="审核未完成" description={transportOperationFailure(op.failure || editor.error)}/>}
      {changed && <Alert type="warning" title="原件已更新，请返回待审列表重新核对"/>}
      {v && !changed && <>
        <RecordFacts items={[{key:"person",label:"客户主体",value:v.customer},{key:"service",label:"服务企业",value:v.enterprise},
          {key:"code",label:"主体类型",value:v.kind==="individual"?"个人实名":v.code??"证件待核"},
          {key:"time",label:"提交时间",value:new Date(v.submittedAt).toLocaleString("zh-CN")}]}/>
        <FormSection title="本次认证材料">
          {v.documents.map(d=><ActionButton key={d.kind} label={"查阅"+materialNames[d.kind]} successLabel="已交给文件服务"
            variant="secondary" disabled={locked || !browser.capabilities.download} onAction={async()=>{await browser.download(d.proof.fileId);}}/>)}
        </FormSection>
        <FormSection title="审核结论">
          <Form.Item label="办理结果" name="decision" rules={[{required:true}]}><Select disabled={locked}
            options={["approved","returned","rejected"].map(value=>({value,label:stateNames[value as keyof typeof stateNames]}))}/></Form.Item>
          <Form.Item label="申请人可见说明" name="message" extra="请说明结论或补件要求，勿填写证件号码。" rules={[{required:true,max:500}]}><Input.TextArea disabled={locked}/></Form.Item>
          <Form.Item label="内部核验依据" name="evidence" rules={[{required:true,max:2000}]}><Input.TextArea disabled={locked}/></Form.Item>
        </FormSection>
      </>}
    </CorePage>
  </Form>;
}
export function customerVerificationPages():CoreAdminContribution<ComponentType>["pages"] {
  return [{id:home,path:base,title:"货主认证审核",permissions,menu:{group:"客户与物流企业",order:217},component:List},
    {id:review,path:base+"/subjects/:enterpriseId/:partyId",title:"审核货主认证",parent:home,permissions,component:DetailPage}];
}
