/** 企业申请与开通队列分开复权。页面不缓存个人资料，结果未知只按当前原号读取。 */
import { useEffect, useState, useRef, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCorePageHost,
  useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { StaffInvitationProgress, StaffLookup, StaffReceipt, StaffView, StaffPage, StaffDecision, ApplyStaff, PrepareAdministrator } from "../src/employee-applications/contracts";
import { OrganizationOptions } from "../src/enterprise-organization/contracts";
import { Id } from "../src/enterprise-contracts";
import { StaffHistory } from "../src/employee-applications/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "./transport-resources/operation";
import { RowAction, RowActions, columnRole } from "./list-ui";
type Item = z.infer<typeof StaffView>;
const roles = { administrator:"企业管理员", business:"业务", dispatch:"调度", operations:"运输作业", finance:"财务" };
const states = { pending:"待核准", returned:"已退回", inviting:"待核对邀请", assigning:"待核对分配", prepared:"已核实账号分配", bound:"已完成绑定", withdrawn:"已撤回", expired:"邀请已失效" };
const permissions = (review:boolean) => [{resource:"enterprise",action:"read"},...(review
  ? [{resource:"onboarding",action:"activate"}] : [{resource:"members",action:"read"},{resource:"members",action:"manage"}])];
const route = (pageId:string, params?:Record<string,string>) => ({coreId:"multimodal",pageId,params});
const base = (id:string, review:boolean) => (review ? "/staff-review/" : "/enterprises/") + id + "/staff-requests";
function Queue({review}:{review:boolean}) {
  const host = useCorePageHost(), {request,queryKey} = useCoreRequest(), session = useCoreSession();
  const ent = review ? undefined : Id.parse(host.params?.enterpriseId), path = ent ? base(ent,false) : "/staff-review";
  const [offset,page] = useState(0), [state,filter] = useState<string | undefined>();
  const allowed = session.isCurrent("multimodal") && host.canAccess("multimodal",permissions(review));
  const query = useQuery({queryKey:[...queryKey,path,offset,state],enabled:allowed,gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},
    queryFn:async ({signal}) => {
      const result = StaffPage.parse(await request(path,{signal,params:{offset,limit:20,state}}));
      if (ent && result.rows.some(row => row.enterpriseId !== ent)) throw new Error("申请与当前企业不一致");
      return result;
    }});
  const current = allowed && query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && !query.isFetching ? query.data : undefined;
  const actions: CoreAdminPageAction<unknown>[] = [];
  if (ent) actions.push({id:"back",kind:"navigate",label:"返回企业成员",slot:"navigation",to:route("members",{enterpriseId:ent})},
    {id:"new",kind:"navigate",label:"申请员工开户",emphasis:"primary",disabled:!current,to:route("staff-new",{enterpriseId:ent})});
  function open(row:Item) {
    const dest = route(review?"staff-decision":"staff-detail",{enterpriseId:row.enterpriseId,requestId:row.id});
    const target = host.pages.get(corePageKey("multimodal",dest.pageId));
    if (!current?.rows.includes(row) || !target || !host.canAccess("multimodal",target.definition.permissions)) return;
    host.navigate(resolveCorePageLocation(host.pages,dest));
  }
  return <CorePage actions={actions}>
    <QueryState loading={allowed && query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
      <ListSection controls={<Select aria-label="申请状态" allowClear placeholder="全部状态" value={state}
        options={Object.entries(states).map(([value,label])=>({value,label}))} onChange={v=>{page(0);filter(v);}} />}>
        <Table<Item> caption="员工开户申请" rowKey="id" dataSource={current?.rows ?? []} refreshing={query.isFetching}
          onRefresh={()=>query.refetch({throwOnError:true})}
          pagination={{current:1+offset/20,pageSize:20,total:current?.total ?? 0,showSizeChanger:false,onChange:v=>page((v-1)*20)}}
          columns={[
            {title:"员工",dataIndex:"name",...columnRole.primary(140)},
            {title:"所属企业",dataIndex:"enterpriseName",...columnRole.primary(210)},
            {title:"手机号",dataIndex:"phone",...columnRole.compact(112)},
            {title:"拟任岗位",...columnRole.compact(116),render:(_,v)=>v.firstAdministrator?"首位管理员":roles[v.role]},
            {title:"申请状态",...columnRole.status(124),render:(_,v)=>states[v.state]},
            {title:"操作",...columnRole.actions(96),render:(_,v)=><RowActions><RowAction onClick={()=>open(v)}>查看办理</RowAction></RowActions>}
          ]}/>
      </ListSection>
    </QueryState>
  </CorePage>;
}

type Values = {name?:string;phone?:string;email?:string;role?:Item["role"];evidence:string;action?:"invite"|"approve"|"bind_existing"|"assign_existing"|"return"|"withdraw"|"sync"|"take_over"};
type HistoryRow=z.infer<typeof StaffHistory>["rows"][number];
function ApplicationHistory({record,review}:{record:Item;review:boolean}) {
  const [offset,setOffset]=useState(0), {request,queryKey}=useCoreRequest(),session=useCoreSession(),host=useCorePageHost();
  const path=base(record.enterpriseId,review)+"/"+record.id+"/history";
  const allowed=session.isCurrent("multimodal") && host.canAccess("multimodal",permissions(review));
  const query=useQuery({queryKey:[...queryKey,path,record.revision,offset],enabled:allowed,gcTime:0,retry:false,
    refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      const data=StaffHistory.parse(await request(path,{signal,params:{revision:record.revision,offset}}));
      if(!session.isCurrent("multimodal") || data.enterpriseId!==record.enterpriseId || data.requestId!==record.id
        || data.revision!==record.revision || data.rows.some((r,i)=>r.revision!==record.revision-offset-i))
        throw new Error("请重新查看申请及办理记录");
      return data;
    }});
  if(!allowed)return null;
  const actors={applicant:"申请人",successor:"接任管理员",reviewer:"开通人员",administrator:"企业管理员"};
  const rows=query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && !query.isFetching?query.data.rows:[];
  return <QueryState loading={query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
    <Table<HistoryRow> caption="办理记录" rowKey="revision" dataSource={rows} refreshing={query.isFetching}
      onRefresh={()=>query.refetch({throwOnError:true})}
      pagination={{current:1+offset/10,pageSize:10,total:record.revision,showSizeChanger:false,onChange:v=>setOffset((v-1)*10)}}
      columns={[
        {title:"时间",...columnRole.compact(166),render:(_,v)=>new Date(v.updatedAt).toLocaleString("zh-CN",{hour12:false})},
        {title:"经办身份",...columnRole.compact(124),render:(_,v)=>actors[v.actor]+(v.mine?"（本人）":"")},
        {title:"办理结果",...columnRole.status(140),render:(_,v)=>v.takeover?"已接任 · "+states[v.state]:states[v.state]},
        {title:"办理说明",...columnRole.text(240),dataIndex:"reason"}
      ]}/>
  </QueryState>;
}
function Editor({review,create=false}:{review:boolean;create?:boolean}) {
  const host = useCorePageHost(), {queryKey} = useCoreRequest();
  return <RequestForm key={JSON.stringify([queryKey,host.lifetimeKey,host.params,review,create])} review={review} create={create}/>;
}
function RequestForm({review,create}:{review:boolean;create:boolean}) {
  const host = useCorePageHost(), {request,queryKey} = useCoreRequest(), session = useCoreSession();
  const ent = Id.parse(host.params?.enterpriseId), id = create ? undefined : Id.parse(host.params?.requestId);
  const path = base(ent,review), [form] = Form.useForm<Values>();
  const first=review && create;
  const allowed = session.isCurrent("multimodal") && host.canAccess("multimodal",permissions(review));
  const live = useRef(allowed); live.current = allowed;
  const [watch,setWatch]=useState<{operationId:string;revision:number}>();
  const attempted=useRef<string|undefined>(undefined);
  const operation = useMultimodalOriginalOperation<z.infer<typeof StaffReceipt>>({
    module:first?"first-administrator":review?"staff-review":"staff-apply", receipt(input) {
      if (!live.current) throw new Error("当前权限已变化");
      const receipt=StaffReceipt.parse(input);
      if(first && !receipt.value.firstAdministrator)throw new Error("请核对首位管理员原操作");
      return receipt;
    },lookup:input=>StaffLookup.parse(input),
    identity:r=>({id:r.value.id,enterpriseId:r.value.enterpriseId,tenantId:r.tenantId}),
    recovery:{lookup:(read,op)=>read(path+"/operations/"+op)}
  },id,ent);
  const identity=useQuery({queryKey:[...queryKey,"first-administrator",ent],enabled:first && allowed,gcTime:0,
    refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      const {enterprise,options}=OrganizationOptions.parse(await request("/enterprises/"+ent+"/organization",{signal}));
      const unit=options.find(o=>o.id===enterprise.organizationId);
      if(!unit || enterprise.tenantId!==session.data?.tenantId || enterprise.id!==ent || enterprise.state!=="approved"
        || !session.isCurrent("multimodal"))throw new Error("请先核准企业并确认启用的任职组织");
      return {enterprise,unit};
    }});
  const basis=first && allowed && identity.isSuccess && !identity.isPlaceholderData && !identity.isFetching
    && identity.isFetchedAfterMount?identity.data:undefined;
  const baseline=useRef<typeof basis>(undefined);
  if(basis && !baseline.current)baseline.current=basis;
  const stale=first && !!basis && (basis.enterprise.revision!==baseline.current?.enterprise.revision
    || basis.unit.id!==baseline.current.unit.id || basis.unit.code!==baseline.current.unit.code || basis.unit.name!==baseline.current.unit.name);
  const query = useQuery({queryKey:[...queryKey,path,id],enabled:allowed && !!id,gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const v = StaffView.parse(await request(path+"/"+id,{signal}));
      if (v.id !== id || v.enterpriseId !== ent) throw new Error("申请与企业不一致");
      return v;
    }});
  const current = allowed && query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && !query.isFetching ? query.data : undefined;
  const watching=!!(allowed && review && watch && id && operation.ready && !operation.busy && !operation.unknown
    && operation.receipt?.operationId===watch.operationId && operation.receipt.value.state==="inviting");
  const observation=useQuery<z.infer<typeof StaffInvitationProgress>>({
    queryKey:[...queryKey,"staff-invitation",ent,id,watch?.operationId],enabled:watching,
    gcTime:0,retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false,meta:{liveRefresh:false},
    refetchInterval:q=>q.state.status==="success" && q.state.data?.state==="waiting"?15000:false,
    queryFn:async({signal})=>{
      if(!watch || !id || !live.current) throw new Error("请重新核对原邀请");
      const status=StaffInvitationProgress.parse(await request(path+"/"+id+"/invitations/"+watch.operationId,{signal}));
      if(!session.isCurrent("multimodal") || status.enterpriseId!==ent || status.requestId!==id
        || status.approvalId!==watch.operationId || status.revision<watch.revision) throw new Error("邀请与原核准不一致");
      return status;
    }
  });
  const progress=watching && observation.isSuccess && !observation.isPlaceholderData && !observation.isFetching
    && observation.isFetchedAfterMount?observation.data:undefined;
  const refresh=query.refetch;
  const savedId=operation.receipt?.operationId;
  useEffect(()=>{
    if(savedId && id && allowed) void refresh();
  },[savedId,id,allowed,refresh]);
  useEffect(()=>{
    if(progress?.state==="advanced") void refresh();
  },[progress?.state,refresh]);
  // 只续办当前页面刚明确核准的这一单。重进、原号恢复、未知、重复渲染均不自动触发写入。
  useEffect(()=>{
    if(!allowed) { setWatch(undefined);return; }
    if(!watch || !watching || !progress || !id || !current || current.state!=="inviting"
      || current.revision!==watch.revision || progress.revision!==watch.revision
      || progress.approvalId!==watch.operationId || attempted.current===watch.operationId
      || !["accepted","expired"].includes(progress.state) || !session.isCurrent("multimodal")
      || !host.canAccess("multimodal",permissions(true))) return;
    attempted.current=watch.operationId;
    setWatch(undefined);
    operation.prepareNext();
    void operation.execute(path+"/"+id+"/decision",{action:"sync",expectedRevision:watch.revision,
      evidence:progress.state==="accepted"?"按原核准核实邀请接受人并分配企业岗位":"核对已失效的原邀请"})
      .catch(()=>{ void refresh(); });
  },[allowed,watch,watching,progress,id,current,session,operation,path,refresh,host]);
  const initial = useRef<number | undefined>(undefined);
  if (current && !initial.current) initial.current = current.revision;
  const changed = current && current.revision !== initial.current;
  const takeover=!review && current?.canTakeOver?[{value:"take_over",label:"接任原申请，继续原办理流程"}]:[];
  const actionsForState = current?.state === "pending" ? (review ? [{value:"approve",label:"核准并邀请，接受后自动绑定"},
        {value:"bind_existing",label:"核实并绑定已分配的原账号"},
        {value:"assign_existing",label:"为原账号首次分配多式联运并绑定岗位"},{value:"return",label:"退回补充"}]
    : [...takeover,{value:"withdraw",label:"撤回申请"}]) : review && current && ["inviting","assigning"].includes(current.state)
      ? [{value:"sync",label:current.firstAdministrator?"核对首位管理员邀请及账号分配"
        :current.state==="assigning"?"核对原分配，完成企业绑定":"核对原邀请及分配，完成企业绑定"}] : takeover;
  const locked = !allowed || operation.unknown || operation.busy || !operation.ready || !!operation.receipt
    || first && (!basis || stale)
    || !create && (!current || !!changed || !actionsForState.length);
  const editor = useCoreForm({form,permissions:permissions(review),disabled:locked,onSave:async values=>{
    if (locked || !live.current || !session.isCurrent("multimodal")) throw new Error("请重新读取申请");
    if(first) {
      if(!basis || !baseline.current || stale)throw new Error("请重新核对企业及任职组织");
      const {operationId,...body}=PrepareAdministrator.parse({...values,operationId:crypto.randomUUID(),
        expectedRevision:basis.enterprise.revision,creditCode:basis.enterprise.creditCode,organizationId:basis.unit.id});
      return operation.execute("/staff-review/"+ent+"/first-administrator",body);
    }
    if (create) {
      const {operationId,...body} = ApplyStaff.parse({...values,scope:"organization",operationId:crypto.randomUUID()});
      return operation.execute(path,body);
    }
    if (!current || !actionsForState.some(a=>a.value===values.action)) throw new Error("请核对当前办理动作");
    const {operationId,...body} = StaffDecision.parse({...values,expectedRevision:current.revision,operationId:crypto.randomUUID()});
    const result=await operation.execute(path+"/"+id+"/decision",body);
    if(review && values.action==="approve" && result.value.state==="inviting" && live.current)
      setWatch({operationId:result.operationId,revision:result.value.revision});
    return result;
  }});
  const actions:CoreAdminPageAction<Values>[] = [{id:"back",kind:"navigate",label:"返回开户申请",slot:"navigation",
    to:review?route("staff-queue"):route("staff-requests",{enterpriseId:ent})}];
  if (operation.unknown) actions.push({id:"recover",kind:"command",label:"核对原提交",disabled:!allowed||operation.busy,
    execute:async()=>{await operation.reconcile();editor.markClean();}});
  else if (!operation.receipt && (create || actionsForState.length)) actions.push({id:"save",kind:"save",label:first?"确认准备账号":create?"提交申请":"确认办理",
    form,onSave:editor.submit,disabled:locked,emphasis:"primary"});
  const done = allowed ? operation.receipt?.value : undefined;
  if(first && done)actions.push({id:"continue",kind:"navigate",label:"核对当前办理进度",emphasis:"primary",
    to:route("staff-decision",{enterpriseId:ent,requestId:done.id})});
  if(review && current?.firstAdministrator && current.state==="prepared")
    actions.push({id:"activate",kind:"navigate",label:"核实首位管理员并开通企业",to:route("activate",{enterpriseId:ent})});
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={operation.busy || editor.busy}/>
    <CorePage<Values> actions={actions}>
      {first && !done && <QueryState loading={allowed && (identity.isPending || identity.isFetching)}
        error={identity.error} onRetry={()=>identity.refetch({throwOnError:true})}>
        {basis?<RecordFacts items={[
          {key:"name",label:"已审核物流企业",value:basis.enterprise.legalName},
          {key:"code",label:"统一社会信用代码",value:basis.enterprise.creditCode},
          {key:"unit",label:"任职组织",value:basis.unit.name+" · "+basis.unit.code},
          {key:"role",label:"预备岗位",value:"首位企业管理员"}]}/>:null}
      </QueryState>}
      {stale && <Alert type="warning" title="企业或组织有变化，请返回企业资料重新核对"/>}
      {(first || current?.firstAdministrator) && <Alert type="info" title="准备账号与企业开通分开办理"
        description="新账号须本人接受邀请后回本单核对。已有账号首次分配后请核对原结果。核实分配后，仍须在企业开通页确认该账号和授权依据。"/>}
      {!create && <QueryState loading={allowed && query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>{null}</QueryState>}
      {operation.unknown && <Alert type="warning" title="提交结果尚未确认" description={"请用原操作号核对："+operation.operationId}/>}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="办理未完成" description={transportOperationFailure(editor.error || operation.failure)}/>}
      {changed && !done && <Alert type="warning" title="申请已更新，请返回列表重新核对"/>}
      {done && <Alert type={current?.state==="bound" || done.state==="bound"?"success":"info"}
        title={"本次记录已保存 · "+states[done.state]}
        description={current && current.revision>=done.revision?"当前申请 · "+states[current.state]:"请以最新申请状态核对绑定结果。"}/>}
      {watching && progress?.state==="waiting" && <Alert type="info" title="等待员工接受邀请"
        description="保留本页将自动核对并继续分配。离开后可从员工开户审核继续原申请。"/>}
      {watching && progress?.state==="delivery_failed" && <Alert type="warning" title="邀请未送达"
        description="请从公共邀请中核对原记录，撤回后再从本申请核对状态。"/>}
      {watching && observation.isError && <Alert type="warning" title="未取得原邀请结果" description="请保留原申请，从审核列表核对，不要重复邀请。"/>}
      {current && <RecordFacts items={[
        {key:"enterprise",label:"所属企业",value:current.enterpriseName},{key:"name",label:"姓名",value:current.name},
        {key:"phone",label:"申请手机号",value:current.phone},{key:"email",label:"登录邮箱",value:current.email},
        {key:"role",label:"岗位",value:roles[current.role]},{key:"scope",label:"数据范围",value:"本企业所属组织"},
        {key:"state",label:"申请状态",value:states[current.state]},{key:"basis",label:"申请依据",value:current.evidence},
        {key:"reason",label:"上次办理说明",value:current.reason}
      ]}/>}
      {current && (!done || current.revision>=done.revision) &&
        <ApplicationHistory key={current.id+":"+current.revision} record={current} review={review}/>}
      {review && (current?.state==="inviting" || current?.state==="assigning") &&
        <Alert type="info" title="请核对原账号的姓名和联系方式"
          description="姓名或已登记手机号不符时暂停绑定。请由公共人员管理方核实原账号，再从本申请继续。邮件邀请不验证手机号。"/>}
      {!done && review && current?.state==="pending" && <Alert type="info" title="已有账号须先核对人员资料"
        description="请核对姓名、手机号、登录邮箱、所属组织和岗位权限。已有分配可直接绑定，从未分配可选择首次分配。曾撤销授权须由公共人员管理方处理。新邀请须等本人接受后才能绑定。"/>}
      {!done && (create || actionsForState.length > 0) && <FormSection title={first?"核对首位管理员授权资料":create?"申请本企业组织范围内的岗位":"办理意见"}>
        {create?<><Form.Item label="姓名" name="name" rules={[{required:true}]}><Input disabled={locked}/></Form.Item>
          <Form.Item label="手机号" name="phone" rules={[{required:true}]}><Input disabled={locked}/></Form.Item>
          <Form.Item label="登录邮箱" extra="已有账号请填写原登录邮箱、登记姓名和手机号。核实后直接关联，无须再次邀请。" name="email" rules={[{required:true,type:"email"}]}><Input disabled={locked}/></Form.Item>
          {first?<Form.Item label="账号办理方式" name="action" rules={[{required:true}]}><Select disabled={locked}
            options={[{value:"invite",label:"邀请新账号"},{value:"assign_existing",label:"已有账号，首次分配本业务"}]}/></Form.Item>
            :<Form.Item label="拟任岗位" name="role" rules={[{required:true}]}><Select disabled={locked} options={Object.entries(roles).map(([value,label])=>({value,label}))}/></Form.Item>}</>
          :<Form.Item label="办理动作" name="action" rules={[{required:true}]}><Select disabled={locked} options={actionsForState}/></Form.Item>}
        {takeover.length>0 && <Alert type="info" title="原经办管理员任职已变化" description="接任前请核对员工、岗位和交接依据。接任沿用原申请，邀请和分配不会重发，后续由开通人员继续核对。"/>}
        <Form.Item label={create?"申请依据":"办理说明"} name="evidence" rules={[{required:true,max:500}]}><Input.TextArea disabled={locked}/></Form.Item>
      </FormSection>}
    </CorePage>
  </Form>;
}

export function employeeApplicationPages():CoreAdminContribution<ComponentType>["pages"] {
  return [
    {id:"first-administrator",title:"准备首位管理员账号",path:"/staff-review/:enterpriseId/first-administrator",parent:"detail",
      permissions:permissions(true),component:()=><Editor review create/>},
    {id:"staff-requests",title:"员工开户申请",path:"/enterprises/:enterpriseId/staff-requests",parent:"members",permissions:permissions(false),component:()=><Queue review={false}/>},
    {id:"staff-new",title:"申请员工开户",path:"/enterprises/:enterpriseId/staff-requests/new",parent:"staff-requests",permissions:permissions(false),component:()=><Editor review={false} create/>},
    {id:"staff-detail",title:"员工开户详情",path:"/enterprises/:enterpriseId/staff-requests/record/:requestId",parent:"staff-requests",permissions:permissions(false),component:()=><Editor review={false}/>},
    {id:"staff-queue",title:"员工开户审核",path:"/staff-review",menu:{},permissions:permissions(true),component:()=><Queue review/>},
    {id:"staff-decision",title:"核对员工开户",path:"/staff-review/:enterpriseId/record/:requestId",parent:"staff-queue",permissions:permissions(true),component:()=><Editor review/>}
  ];
}
