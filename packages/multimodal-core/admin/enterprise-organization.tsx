/** 企业归属与首位管理员分开确认。登录名只用于一次受控核对，不进入 URL、缓存键或原号恢复材料。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm,
  useCorePageHost, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { Id, type Enterprise } from "../src/enterprise-contracts";
import { AdministratorCandidate, AdministratorSearch, ConfirmOrganization, OrganizationLookup, OrganizationOptions,
  OrganizationReceipt } from "../src/enterprise-organization/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "./transport-resources/operation";

const permissions=[{resource:"enterprise",action:"read"},{resource:"onboarding",action:"activate"}];
const path=(id:string)=>"/enterprises/"+id+"/organization";
const route=(pageId:string,enterpriseId:string)=>({coreId:"multimodal",pageId,params:{enterpriseId}});
type Candidate=z.infer<typeof AdministratorCandidate>;
export async function checkAdministrator(request:ReturnType<typeof useCoreRequest>["request"],enterprise:Enterprise,account:string,signal?:AbortSignal) {
  const data=AdministratorSearch.parse({account,expectedRevision:enterprise.revision});
  const candidate=AdministratorCandidate.parse(await request(path(enterprise.id)+"/administrator",{
    method:"post",data,signal,retryAuthentication:false
  }));
  if(candidate.enterpriseId!==enterprise.id || candidate.revision!==enterprise.revision || candidate.organization.id!==enterprise.organizationId)
    throw new Error("企业或组织已变化，请重新核对");
  return candidate;
}
export type AdministratorSelection={enterpriseId:string; revision:number; userId:string; verify:()=>Promise<string>};
export function AdministratorPicker({enterprise,disabled,value,onChange,selection}:{
  enterprise:Enterprise;disabled:boolean;value?:string;onChange?:(id:string)=>void
  selection:{current:AdministratorSelection|undefined};
}) {
  const {request}=useCoreRequest(), session=useCoreSession();
  const [account,edit]=useState(""), [candidate,set]=useState<Candidate>(), [busy,wait]=useState(false), [failure,fail]=useState(false);
  const flight=useRef<AbortController|undefined>(undefined);
  const allowed=session.isCurrent("multimodal") && session.canAccess("multimodal",permissions)
    && enterprise.tenantId===session.data?.tenantId && enterprise.state==="approved" && !!enterprise.organizationId;
  useEffect(()=>()=>{flight.current?.abort();flight.current=undefined;selection.current=undefined;},[request,enterprise.id,enterprise.revision,selection]);
  const locked=disabled || !allowed || busy;
  async function find() {
    if(locked || !account.trim() || flight.current) return;
    const controller=flight.current=new AbortController();
    wait(true);set(undefined);fail(false);selection.current=undefined;onChange?.("");
    try {
      const row=await checkAdministrator(request,enterprise,account,controller.signal);
      if(!controller.signal.aborted && session.isCurrent("multimodal")) set(row);
    } catch {if(!controller.signal.aborted) fail(true);}
    finally {if(flight.current===controller){flight.current=undefined;wait(false);}}
  }
  return <>
    <Input aria-label="管理员登录账号" placeholder="输入完整登录账号" autoComplete="off" value={account} disabled={locked}
      onChange={event=>{edit(event.target.value);set(undefined);fail(false);selection.current=undefined;if(value)onChange?.("");}}/>
    <Button disabled={locked || !account.trim()} onClick={find}>{busy?"核对中":"核对账号"}</Button>
    {!enterprise.organizationId && <Alert type="warning" title="请先返回企业资料，核定任职组织"/>}
    {failure && <Alert type="warning" title="未核实到可用管理员" description="请核对登录账号、人员管理权限、组织归属、首次改密及本业务授权。"/>}
    {allowed && candidate && candidate.revision===enterprise.revision && candidate.enterpriseId===enterprise.id && <>
      <RecordFacts items={[{key:"user",label:"姓名",value:candidate.name},
        {key:"org",label:"任职组织",value:candidate.organization.name+" · "+candidate.organization.code}]}/>
      <Button disabled={locked || value===candidate.userId && !!selection.current} onClick={()=>{
        if(locked) return;
        const selected:AdministratorSelection={...candidate,async verify(){
          const original=await checkAdministrator(request,enterprise,account);
          if(selection.current!==selected || !session.isCurrent("multimodal") || original.userId!==candidate.userId
            || original.name!==candidate.name || original.organization.name!==candidate.organization.name
            || original.organization.code!==candidate.organization.code) throw new Error("管理员或组织已变化，请重新核对");
          return original.userId;
        }};
        selection.current=selected;
        onChange?.(candidate.userId);
      }}>
        {value===candidate.userId && selection.current?"已选为首位管理员":"选为首位管理员"}
      </Button>
    </>}
  </>;
}

type Values={organizationId:string;evidence:string};
function OrganizationForm({id}:{id:string}) {
  const host=useCorePageHost(), {request,queryKey}=useCoreRequest(), session=useCoreSession();
  const allowed=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions);
  const live=useRef(allowed);live.current=allowed;
  const [form]=Form.useForm<Values>();
  const op=useMultimodalOriginalOperation<OrganizationReceipt>({
    module:"enterprise-organization",receipt(input) {
      if(!live.current) throw new Error("开通权限已变化");
      return OrganizationReceipt.parse(input);
    },lookup:input=>OrganizationLookup.parse(input),
    identity:r=>({id:r.enterpriseId,enterpriseId:r.enterpriseId,tenantId:r.tenantId}),
    recovery:{lookup:(read,operationId)=>read(path(id)+"/operations/"+operationId)}
  },id,id);
  const query=useQuery({queryKey:[...queryKey,path(id)],enabled:allowed,gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const current=OrganizationOptions.parse(await request(path(id),{signal}));
      if(current.enterprise.id!==id || current.enterprise.tenantId!==session.data?.tenantId || !session.isCurrent("multimodal"))
        throw new Error("当前企业已变化，请重新进入");
      return current;
    }});
  const current=allowed && query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && !query.isFetching?query.data:undefined;
  const first=useRef<typeof current>(undefined);
  if(current && !first.current) first.current=current;
  const enterprise=current?.enterprise, changed=!!enterprise && enterprise.revision!==first.current?.enterprise.revision;
  const locked=!current || changed || !op.ready || op.unknown || op.busy || !!op.receipt;
  const editor=useCoreForm({form,permissions,disabled:locked,onSave:async (values:Values)=>{
    const org=first.current?.options.find(o=>o.id===values.organizationId);
    if(locked || !org || !live.current || !session.isCurrent("multimodal") || !enterprise || enterprise.organizationId===org.id
      || !current?.options.some(o=>o.id===org.id && o.name===org.name && o.code===org.code)) throw new Error("请重新核实企业及所选组织");
    const {operationId,...body}=ConfirmOrganization.parse({operationId:crypto.randomUUID(),expectedRevision:enterprise.revision,
      organization:org,creditCode:enterprise.creditCode,evidence:values.evidence});
    return op.execute(path(id),body);
  }});
  const actions:CoreAdminPageAction<Values>[]=[{id:"back",kind:"navigate",slot:"navigation",label:"返回企业资料",to:route("detail",id)}];
  if(op.unknown) actions.push({id:"lookup",kind:"command",label:"核对原提交",disabled:!allowed||op.busy,
    execute:async()=>{await op.reconcile();editor.markClean();}});
  else if(!op.receipt) actions.push({id:"confirm",kind:"save",intent:"confirm",label:"核定组织",form,onSave:editor.submit,
    emphasis:"primary",disabled:locked});
  else if(allowed && enterprise?.state==="approved") actions.push({id:"activate",kind:"navigate",label:"继续开通企业",to:route("activate",id)});
  if(allowed && !op.busy && !op.unknown && enterprise?.state==="approved" && (op.receipt || enterprise.organizationId))
    actions.push({id:"prepare",kind:"navigate",label:"准备首位管理员账号",to:route("first-administrator",id)});
  const original=current?.options.find(o=>o.id===enterprise?.organizationId);
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={op.unknown || editor.dirty} busy={op.busy || editor.busy}/>
    <CorePage<Values> actions={actions}>
      <QueryState loading={allowed && query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>{null}</QueryState>
      {!allowed && <Alert type="warning" title="当前没有企业开通权限"/>}
      {op.unknown && <Alert type="warning" title="结果待核对，请保留原操作号" description={op.operationId}/>}
      {allowed && !!(editor.error || op.failure) && <Alert type="error" title="未核实组织变更结果" description={transportOperationFailure(editor.error || op.failure)}/>}
      {allowed && op.receipt && <Alert type="success" title={"已核定组织 · "+op.receipt.organization.name} description="员工仍须完成账号和企业岗位绑定。"/>}
      {!op.receipt && changed && <Alert type="warning" title="企业资料已变化，请返回原企业重新核对"/>}
      {!op.receipt && enterprise && <RecordFacts items={[
        {key:"company",label:"物流企业",value:enterprise.legalName},{key:"credit",label:"统一社会信用代码",value:enterprise.creditCode},
        {key:"before",label:"登记组织",value:original?original.name+" · "+original.code:enterprise.organizationId?"原组织已停用或不可见":"尚未登记"}
      ]}/>}
      {!op.receipt && allowed && first.current && <FormSection title="按企业委托资料核对实际任职组织">
        <Form.Item name="organizationId" label="任职组织" rules={[{required:true}]}>
          <Select showSearch optionFilterProp="label" placeholder="按组织名称或编码查找" disabled={locked}
            options={first.current.options.map(o=>({value:o.id,label:o.name+" · "+o.code,disabled:o.id===first.current?.enterprise.organizationId}))}/>
        </Form.Item>
        <Form.Item name="evidence" label="核定依据" rules={[{required:true,max:1000}]}><Input.TextArea disabled={locked}/></Form.Item>
      </FormSection>}
    </CorePage>
  </Form>;
}
function OrganizationPage() {
  const host=useCorePageHost(), {queryKey}=useCoreRequest(), id=Id.parse(host.params?.enterpriseId);
  return <OrganizationForm key={JSON.stringify([queryKey,host.lifetimeKey,id])} id={id}/>;
}
export function organizationPages():CoreAdminContribution<ComponentType>["pages"] {
  return [{id:"enterprise-organization",title:"核定任职组织",path:"/enterprises/:enterpriseId/organization",
    parent:"carrier-management",permissions,component:OrganizationPage}];
}
