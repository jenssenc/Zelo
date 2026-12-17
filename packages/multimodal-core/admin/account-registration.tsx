/** 入驻审核只提供建档原件。提交沿企业登记、唯一信用代码和原操作收据，不能代替企业审核或开通。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, CorePage, Form, Input, QueryState, UnsavedChangesGuard, useCoreForm, useCorePageHost,
  useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { ReceiptLookup, ReceiptSchema, SubmitEnterprise, type Receipt } from "@rental-os/multimodal-core/contracts";
import { MULTIMODAL_HTTP } from "@rental-os/multimodal-core/http";
import { CarrierRegistration } from "../src/portal/account-applications/contracts";
import { Id } from "../src/enterprise-contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "./transport-resources/operation";

type Basis=z.infer<typeof CarrierRegistration>;
type Values={evidence:string};
const states={submitted:"待审核",approved:"待开通",active:"已开通",suspended:"暂停新增业务",rejected:"已退回"};
const write=[{resource:"enterprise",action:"submit"}];
const read=[{resource:"enterprise",action:"read"},{resource:"onboarding",action:"review"}];
const marker=(id:string)=>"官网物流企业入驻申请 "+id+" 原件版本 ";

export function registrationInput(first:Basis,current:Basis,evidence:string) {
  if(first.tenantId!==current.tenantId || first.applicationNo!==current.applicationNo || first.revision!==current.revision
    || first.existing || current.existing || JSON.stringify(first.fields)!==JSON.stringify(current.fields))
    throw new Error("企业已登记或申请原件有变化，请重新核对");
  const note=evidence.trim();
  if(!note) throw new Error("请填写企业登记依据");
  const {operationId,...body}=SubmitEnterprise.parse({...current.fields,operationId:crypto.randomUUID(),
    evidence:marker(current.applicationNo)+current.revision+"，"+note});
  return body;
}
export function CarrierRegistrationPage() {
  const host=useCorePageHost(), {queryKey}=useCoreRequest(), id=Id.parse(host.params?.applicationNo);
  return <RegistrationForm key={JSON.stringify([queryKey,id,host.lifetimeKey])} id={id}/>;
}
function RegistrationForm({id}:{id:string}) {
  const {request,queryKey}=useCoreRequest(), session=useCoreSession(),host=useCorePageHost();
  const [form]=Form.useForm<Values>();
  const path="/portal/account-applications/"+id+"/registration";
  const readable=session.isCurrent("multimodal") && host.canAccess("multimodal",read);
  const writable=readable && host.canAccess("multimodal",write);
  const current=useRef(readable);current.current=readable;
  const first=useRef<Basis|undefined>(undefined);
  const op=useMultimodalOriginalOperation<Receipt>({
    module:"portal-carrier-registration",
    receipt(input) {
      const row=ReceiptSchema.parse(input);
      if(!current.current || row.enterprise.state!=="submitted" || row.enterprise.revision!==1
        || row.enterprise.createdBy!==session.data?.subjectId || !row.enterprise.evidence.startsWith(marker(id)))
        throw new Error("原收据与企业登记来源不符");
      return row;
    },
    lookup:input=>ReceiptLookup.parse(input),
    identity:row=>({tenantId:row.enterprise.tenantId,enterpriseId:row.enterprise.id,id})
  },id);
  async function source(signal?:AbortSignal) {
    const v=CarrierRegistration.parse(await request(path,{signal}));
    if(!current.current || !session.isCurrent("multimodal") || v.applicationNo!==id || v.tenantId!==session.data?.tenantId)
      throw new Error("企业登记范围已变化");
    return v;
  }
  const query=useQuery({queryKey:[...queryKey,path],enabled:readable,refetchOnMount:"always",gcTime:0,
    meta:{liveRefresh:false},queryFn:({signal})=>source(signal)});
  const basis=readable && query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData?query.data:undefined;
  if(basis && !first.current) first.current=basis;
  const saved=readable?op.receipt?.enterprise:undefined;
  const existing=basis?.existing, locked=!writable || !basis || !!existing || !!saved || op.busy || op.unknown || !op.ready;
  const editor=useCoreForm({form,permissions:write,disabled:locked,onSave:async({evidence}:Values)=>{
    if(locked || !first.current) throw new Error("请核对当前企业及登记权限");
    const body=registrationInput(first.current,await source(),evidence);
    if(!host.canAccess("multimodal",write) || !current.current) throw new Error("登记权限已变化");
    return op.execute("/"+MULTIMODAL_HTTP.submit.path,body);
  }});
  const actions:CoreAdminPageAction<Values>[]=[{id:"back",kind:"navigate",label:"返回入驻原件",slot:"navigation",
    to:{coreId:"multimodal",pageId:"portal-application-review",params:{applicationNo:id}}}];
  if(op.unknown) actions.push({id:"recover",kind:"command",label:"核对原登记",disabled:!readable || op.busy,
    execute:async()=>{await op.reconcile();editor.markClean();}});
  else if(!saved && !existing && writable) actions.push({id:"submit",kind:"save",label:"提交企业登记",form,onSave:editor.submit,
    emphasis:"primary",disabled:locked});
  const enterpriseId=existing?.id ?? saved?.id;
  if(enterpriseId) actions.push({id:"enterprise",kind:"navigate",label:"查看企业资料",to:{coreId:"multimodal",pageId:"detail",params:{enterpriseId}}});
  if(enterpriseId && !op.unknown && existing?.sameDetails!==false && (existing?.state??saved?.state)==="submitted")
    actions.push({id:"review",kind:"navigate",label:"继续审核企业登记",permissions:read,to:{coreId:"multimodal",pageId:"review",params:{enterpriseId}}});
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty||op.unknown} busy={editor.busy||op.busy}/>
    <CorePage<Values> actions={actions}>
      <QueryState loading={readable && query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>{null}</QueryState>
      {op.unknown && <Alert type="warning" title="登记结果未知，请核对原操作" description={op.operationId}/>}
      {Boolean(op.failure || editor.error) && <Alert type="error" title="登记尚未核实" description={transportOperationFailure(op.failure||editor.error)}/>}
      {saved && <Alert type="success" title="企业登记已提交" description="须完成企业审核、核定任职组织及管理员开通，再回原申请核实绑定。"/>}
      {basis && <RecordFacts items={[
        {key:"company",label:"物流企业",value:basis.fields.legalName},{key:"code",label:"统一社会信用代码",value:basis.fields.creditCode},
        {key:"person",label:"联系人",value:basis.fields.contactName},{key:"phone",label:"电话",value:basis.fields.contactPhone},
        {key:"revision",label:"入驻原件版本",value:basis.revision}
      ]}/>}
      {existing && <Alert type={existing.sameDetails?"info":"warning"} title={"已有登记 · "+states[existing.state]}
        description={existing.sameDetails?"请沿原档案继续办理，无须重复登记。":"同信用代码的企业名称或联系人与原件不同，请核实原档案，不自动合并。"}/>}
      {!saved && !existing && basis && (writable?<FormSection title="根据已核准的官网原件登记">
        <Form.Item name="evidence" label="登记依据" rules={[{required:true,whitespace:true,max:1500}]}><Input.TextArea disabled={locked}/></Form.Item>
      </FormSection>:<Alert type="info" title="请由具有企业登记权限的人员提交"/> )}
    </CorePage>
  </Form>;
}
