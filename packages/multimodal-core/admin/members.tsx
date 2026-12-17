/** 企业关系使用原页面、表格及短编辑侧窗；角色不替代公共权限，未知写入只查原操作。 */
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { StaffAccess, StaffMatch, StaffMatchResult } from "../src/employee-applications/contracts";
import { corePageKey } from "@rental-os/core-contracts";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, User } from "lucide-react";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreForm, useCorePageHost, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ActionButton, App, CardBadge, CardFacts, CardSection, ListFilterItem, SearchField, Modal, SaveButton, useModalDismissal, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CardMetaList, CardMetaRow, CardStack, columnRole, RowAction, RowActions, ShortCode, StatusPill } from "./list-ui";
import { EnterpriseSchema, SetEnterpriseMember, type EnterpriseMember } from "@rental-os/multimodal-core/contracts";
import { MULTIMODAL_HTTP as HTTP } from "@rental-os/multimodal-core/http";
import { enterpriseOperationFailure, useEnterpriseOperation } from "./operations";
import { useStaffNames } from "./staff-names";
import { MemberStations } from "./member-stations";

const roles = { administrator: "企业管理员", business: "业务", dispatch: "调度", operations: "运输作业", finance: "财务" };
const areas={members:"成员",parties:"客户",orders:"订单",plans:"运输计划与受托任务",waybills:"运单",handovers:"交接",
  settlements:"结算",invoices:"发票",billing:"计费",reporting:"报表",accounts:"银行账户",transport:"线路与运力",
  "resource-safety":"安全维护",exceptions:"签收与异常",messages:"消息",support:"客服",qualifications:"经营资质"};
const readLabels=(reads:z.infer<typeof StaffAccess>["reads"])=>reads.map(k=>areas[k]).join("、") || "暂无";
type Values = { userId?: string; account?:string; name?:string; role: EnterpriseMember["role"]; active: boolean; evidence: string };
type Operation = ReturnType<typeof useEnterpriseOperation>;

export function EnterpriseMembersPage({ fromCarrierManagement = false, direct }: { fromCarrierManagement?: boolean; direct?: string } = {}) {
  const host = useCorePageHost(), id = direct ?? host.params?.enterpriseId;
  if (!id) throw new Error("企业成员页面缺少登记参数");
  const { queryKey } = useCoreRequest();
  return <EnterpriseRoster key={JSON.stringify([queryKey, id])} id={id} direct={direct} fromCarrierManagement={fromCarrierManagement} />;
}

function EnterpriseRoster({ id, direct, fromCarrierManagement }: { id: string; direct?: string; fromCarrierManagement: boolean }) {
  const host = useCorePageHost();
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), operation = useEnterpriseOperation(id);
  const [selected, setSelected] = useState<EnterpriseMember | null>();
  const canRead=session.isCurrent("multimodal") && host.canAccess("multimodal",
    [{resource:"enterprise",action:"read"},{resource:"members",action:"read"}]);
  const refreshPolicy={enabled:canRead,gcTime:0,retry:false,refetchOnMount:"always",refetchOnWindowFocus:"always",
    refetchOnReconnect:"always",meta:{liveRefresh:false}} as const;
  const enterprise = useQuery({ ...refreshPolicy,queryKey: [...queryKey, "roster-enterprise", id],queryFn: async ({ signal }) => {
    const value=EnterpriseSchema.parse(await request(`/enterprises/${id}`, { signal }));
    if(!session.isCurrent("multimodal") || value.id!==id || value.tenantId!==session.data?.tenantId)
      throw new Error("企业资料与当前会话不一致，请重新进入");
    return value;
  }});
  const query = useQuery({ ...refreshPolicy,queryKey: [...queryKey, "enterprise-members", id],queryFn: async ({ signal }) => {
    const list=HTTP.members.response.parse(await request(`/enterprises/${id}/members`, { signal }));
    if(!session.isCurrent("multimodal") || list.some(m=>m.enterpriseId!==id)
      || new Set(list.map(m=>m.userId)).size!==list.length)throw new Error("成员关系与当前企业不一致，请重新核对");
    return list;
  }});
  const [search, setSearch] = useState(""), [role, setRole] = useState<string>(), [relation, setRelation] = useState<string>();
  const keyword = search.trim().toLocaleLowerCase();
  const ready=canRead && query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData
    && enterprise.isSuccess && enterprise.isFetchedAfterMount && !enterprise.isPlaceholderData;
  const unavailable = !ready || query.isFetching || enterprise.isFetching;
  const canManage = ready && host.canAccess("multimodal", [{ resource: "members", action: "manage" }])
    && !!query.data?.some(member => member.enterpriseId === id && member.userId === session.data?.subjectId && member.active && member.role === "administrator");
  const names = useStaffNames(id, canManage && !unavailable && enterprise.data?.id === id, query.dataUpdatedAt);
  const name = (row: EnterpriseMember) => names.lookup(row)?.name ?? (row.active ? "姓名未核实" : "已离岗");
  const rows = (unavailable?[]:query.data??[]).filter(row => (!role || row.role === role) && (!relation || row.active === (relation === "active"))
    && (!keyword || [row.userId, row.evidence, names.lookup(row)?.name].some(value => value?.toLocaleLowerCase().includes(keyword))));
  useEffect(() => { if (canRead && operation.receipt) void query.refetch(); }, [operation.receipt,canRead]);
  useEffect(()=>{
    if(!canRead || query.isError || enterprise.isError || ready && !canManage)setSelected(undefined);
  },[canRead,query.isError,enterprise.isError,ready,canManage]);
  const disabled = unavailable || operation.busy || !operation.ready || operation.unknown;
  const begin = (member: EnterpriseMember | null) => {
    if (disabled || !canManage || selected !== undefined || member && !query.data?.includes(member)) return;
    operation.prepareNext(); setSelected(member);
  };
  const refresh = async () => { await Promise.all([query.refetch({ throwOnError: true }), enterprise.refetch({ throwOnError: true })]); };
  const actions: CoreAdminPageAction<unknown>[] = direct ? [] : [{ id: "back", kind: "navigate", label: fromCarrierManagement ? "返回物流企业管理" : "返回物流企业资料", slot: "navigation",
    to: fromCarrierManagement ? { coreId: "multimodal", pageId: "carrier-management" }
      : { coreId: "multimodal", pageId: "detail", params: { enterpriseId: id } } }];
  if (canManage) actions.push({ id: "associate", kind: "open", label: "关联已分配账号",
    permissions: [{ resource: "members", action: "manage" }], disabled: disabled || selected !== undefined, open: () => begin(null) });
  const staffPage = host.pages.get(corePageKey("multimodal", "staff-requests"));
  if (canManage && staffPage && host.canAccess("multimodal", staffPage.definition.permissions)) actions.push({ id: "staff-requests", kind: "navigate", label: "申请开户或关联已有账号", emphasis: "primary",
    permissions: [{ resource: "members", action: "manage" }], disabled: disabled || selected !== undefined,
    to: { coreId: "multimodal", pageId: "staff-requests", params: { enterpriseId: id } } });
  const handoff = host.pages.get(corePageKey("multimodal", "employee-handoffs"));
  const queues = host.pages.get(corePageKey("multimodal", "member-queues"));
  if (canManage && queues && host.canAccess("multimodal", queues.definition.permissions)) actions.push({
    id: "member-queues", kind: "navigate", label: "核对岗位未完业务", disabled: disabled || selected !== undefined,
    to: { coreId: "multimodal", pageId: "member-queues", params: { enterpriseId: id } }
  });
  if (canManage && handoff && host.canAccess("multimodal", handoff.definition.permissions)) actions.push({
    id: "employee-handoffs", kind: "navigate", label: "调岗与离岗工单移交", disabled: disabled || selected !== undefined,
    to: { coreId: "multimodal", pageId: "employee-handoffs", params: { enterpriseId: id } }
  });
  if (operation.unknown && selected === undefined) actions.push({ id: "reconcile", kind: "command", intent: "review", label: "核对原提交", disabled: operation.busy,
    execute: operation.reconcile });
  const memberCardView: ListCard<EnterpriseMember> & { defaultView: "list" } = {
    defaultView: "list",
    title: member => canManage ? name(member) : member.userId,
    subtitle: member => canManage ? member.userId : roles[member.role],
    status: member => <>
      <StatusPill tone={member.active ? "success" : "neutral"}>{member.active ? "启用" : "已撤销"}</StatusPill>
      <CardBadge>{roles[member.role]}</CardBadge>
    </>,
    body: member => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={User}>账号：{member.userId}</CardMetaRow>
          {canManage && member.active && <CardMetaRow icon={ShieldCheck}>公共账号：{names.lookup(member)?.state ?? "未核实"}</CardMetaRow>}
          <CardMetaRow icon={ShieldCheck} muted>{member.evidence || "未填委托依据"}</CardMetaRow>
        </CardMetaList>
      </CardStack>
    ),
    details: member => (
      <CardSection title="成员关系信息">
        <CardFacts items={[
          { label: "账号编号", value: member.userId },
          { label: "企业角色", value: roles[member.role] },
          { label: "成员关系", value: member.active ? "启用" : "已撤销" },
          { label: "委托依据", value: member.evidence || "未提供" },
        ]} />
      </CardSection>
    ),
    actions: canManage ? (member, afterClose) => (
      <NativeButton variant="secondary" size="sm" disabled={disabled || selected !== undefined} onClick={() => afterClose(() => begin(member))}>编辑成员</NativeButton>
    ) : undefined,
  };
  if(!canRead)return <CorePage><Alert type="warning" title="当前没有企业成员读取权限"/></CorePage>;
  return <CorePage actions={actions} summary={ready?enterprise.data?.legalName:undefined}>
    {operation.unknown && selected === undefined && <><UnsavedChangesGuard dirty busy={operation.busy} />
      <Alert type="warning" title="提交结果待核对" description={`请保留原操作号：${operation.operationId}`} />
      {Boolean(operation.failure) && <Alert type="error" title="尚未取得原操作结果，请保留操作号稍后核对" />}</>}
    {operation.receipt && selected === undefined && <Alert type="success" title="成员关系已保存" />}
    <QueryState loading={query.isPending || enterprise.isPending} error={query.error || enterprise.error} onRetry={refresh}>
      {names.failed && <Alert type="warning" title="姓名和公共账号状态未核实" description="可按原账号编号办理撤销，刷新名单可重新核对。" />}
      <ListSection controls={<>
        <SearchField label="搜索企业成员" placeholder={canManage ? "姓名、账号编号或依据" : "账号编号或依据"} value={search} onValueChange={setSearch} />
        <ListFilterItem label="企业角色" active={Boolean(role)}><Select allowClear aria-label="筛选企业角色" placeholder="全部角色" value={role}
          options={Object.entries(roles).map(([value, label]) => ({ value, label }))} onChange={setRole} /></ListFilterItem>
        <ListFilterItem label="成员关系" active={Boolean(relation)}><Select allowClear aria-label="筛选成员关系" placeholder="全部关系" value={relation}
          options={[{ value: "active", label: "启用" }, { value: "revoked", label: "已撤销" }]} onChange={setRelation} /></ListFilterItem>
      </>}>
        <Table<EnterpriseMember> rowKey="userId" dataSource={rows} pagination={{ pageSize: 20 }} refreshing={query.isFetching}
          onRefresh={refresh} caption="企业成员" cardView={memberCardView} columns={[
            ...(canManage ? [
              { title: "成员姓名", ...columnRole.compact(144), render: (_: unknown, row: EnterpriseMember) => name(row) },
              { title: "公共账号", ...columnRole.status(100), render: (_: unknown, row: EnterpriseMember) => row.active ? names.lookup(row)?.state ?? "未核实" : "—" }
            ] : []),
            { title: "账号编号", dataIndex: "userId", ...columnRole.code(180), render: value => <ShortCode value={value} /> },
            { title: "企业角色", dataIndex: "role", ...columnRole.compact(112), render: (role: EnterpriseMember["role"]) => roles[role] },
            { title: "成员关系", dataIndex: "active", ...columnRole.status(96), render: (active: boolean) => <StatusPill tone={active ? "success" : "neutral"}>{active ? "启用" : "已撤销"}</StatusPill> },
            { title: "委托依据", dataIndex: "evidence", ...columnRole.primary(240) },
            ...(canManage ? [{ title: "操作", ...columnRole.actions(84), render: (_: unknown, member: EnterpriseMember) => <RowActions><RowAction disabled={disabled || selected !== undefined} onClick={() => begin(member)}>编辑</RowAction></RowActions> }] : [])
          ]} />
      </ListSection>
    </QueryState>
    {canManage && selected !== undefined && <MemberEditor enterpriseId={id} member={selected} operation={operation}
      identity={selected && canManage ? names.lookup(selected)?.name : undefined}
      disabled={unavailable || !canManage || !!selected && !query.data?.some(m => m.userId === selected.userId && m.revision === selected.revision)}
      onClosed={() => setSelected(undefined)} />}
  </CorePage>;
}

/** 只展示已保存的岗位。核对失败不能妨碍管理员立即撤销当前关系。 */
function CurrentStaffAccess({member}:{member:EnterpriseMember}) {
  const session=useCoreSession(),{queryKey,request}=useCoreRequest();
  const {enterpriseId,userId,revision}=member;
  const allowed=session.isCurrent("multimodal") && session.canAccess("multimodal",
    [{resource:"members",action:"manage"},{resource:"members",action:"read"}]);
  const query=useQuery({queryKey:[...queryKey,"staff-access",enterpriseId,userId,revision],enabled:allowed,
    gcTime:0,retry:false,refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      const result=StaffAccess.parse(await request("/enterprises/"+enterpriseId+"/staff-access",{
        method:"post",data:{userId,memberRevision:revision},signal,retryAuthentication:false}));
      if(!session.isCurrent("multimodal") || result.enterpriseId!==enterpriseId || result.userId!==userId
        || result.memberRevision!==revision || result.role!==member.role)throw new Error("在岗关系已变化");
      return result;
    }});
  if(!allowed)return null;
  if(query.isError)return <Alert type="warning" title="暂未核实本业务使用权"
    description="请核对公共账号、业务分配和企业数据范围。仍可撤销本企业关系。"
    action={<Button onClick={()=>void query.refetch()}>重新核对</Button>}/>;
  if(!query.isSuccess || query.isFetching || !query.isFetchedAfterMount || query.isPlaceholderData)
    return <QueryState loading>{null}</QueryState>;
  const {scope,reads,role,enterpriseState}=query.data;
  const range={organization:"所属组织",own:"本人范围",all:"租户范围"}[scope];
  return <Alert type={reads.length?"info":"warning"} title={"已核实多式联运使用权 · "+range}
    description={"当前"+roles[role]+"岗位的主要读取权限为"+readLabels(reads)
      +"。"+(enterpriseState==="suspended"?"企业已暂停新增业务。":"")+"实际办理仍须逐项授权。调整岗位不会修改公共账号权限。"}/>;
}

/** 打开期间固定原成员修订；刷新不覆盖输入，侧窗退出后释放表单与失败状态。 */
function MemberEditor({ enterpriseId, member, operation, disabled, onClosed, identity }: {
  identity?: string;
  enterpriseId: string; member: EnterpriseMember | null; operation: Operation; disabled: boolean; onClosed: () => void;
}) {
  const [form] = Form.useForm<Values>(), { modal } = App.useApp();
  const host = useCorePageHost(),session=useCoreSession(),{request}=useCoreRequest();
  const [confirmed,setConfirmed]=useState<z.infer<typeof StaffMatchResult>>();
  const [checking,setChecking]=useState(false),[notice,setNotice]=useState("");
  const alive=useRef(false),generation=useRef(0);
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;generation.current++;};},[]);
  const resetMatch=()=>{generation.current++;setConfirmed(undefined);setNotice("");};
  async function match() {
    const current=()=>alive.current && session.isCurrent("multimodal") && host.canAccess("multimodal",[{resource:"members",action:"manage"}]);
    if(!current())throw new Error("当前成员办理权已变化");
    const data=StaffMatch.parse({name:form.getFieldValue("name"),account:form.getFieldValue("account"),role:form.getFieldValue("role")});
    const version=generation.current;
    const v=StaffMatchResult.parse(await request("/enterprises/"+enterpriseId+"/staff-match",{method:"post",data,retryAuthentication:false}));
    if(!current() || version!==generation.current || v.enterpriseId!==enterpriseId || v.name!==data.name || v.role!==data.role)
      throw new Error("核对目标已变化");
    return v;
  }
  const revoking = Form.useWatch("active", form) === false;
  const dismissal = useModalDismissal(true, onClosed);
  const editor = useCoreForm({ form, permissions: [{ resource: "members", action: "manage" }],
    disabled: disabled || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt),
    onSave: async (values: Values) => {
      if (member && (member.userId !== values.userId || !values.active && (!member.active || member.role !== values.role
        || member.evidence.trim() === values.evidence.trim()))) throw new Error("请核对原岗位，并单独填写本次撤销原因");
      if(!member) {
        if(!confirmed)throw new Error("请先核对已有账号");
        const latest=await match();
        if(latest.basis!==confirmed.basis || latest.userId!==confirmed.userId || values.role!==latest.role || !values.active) {
          resetMatch();throw new Error("账号或岗位已变化，请重新核对");
        }
      }
      const { operationId: _id, ...body } = SetEnterpriseMember.parse({ userId:member?.userId??confirmed?.userId,
        active:values.active,role:values.role,evidence:values.evidence,
        expectedRevision: member?.revision ?? 0, operationId: crypto.randomUUID() });
      return operation.execute(`/enterprises/${enterpriseId}/members`, body);
    } });
  const busy = editor.busy || operation.busy || checking, locked = disabled || busy || operation.unknown || Boolean(operation.receipt);
  const close = () => {
    if (busy || operation.unknown) return;
    if (!editor.dirty || operation.receipt) { dismissal.dismiss(); return; }
    modal.confirm({ title: "放弃未保存的成员修改？", content: "关闭后将丢失尚未保存的输入。", okText: "放弃修改", cancelText: "继续编辑",
      onOk: dismissal.dismiss });
  };
  return <>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={busy} />
    <Modal presentation="side" title={member ? "编辑企业成员" : "关联企业账号"} open={dismissal.visible} destroyOnHidden
      afterClose={dismissal.afterClose} onCancel={close} closable={!busy && !operation.unknown} keyboard={!busy && !operation.unknown}
      maskClosable={!busy && !operation.unknown} footer={<>
        <Button disabled={busy || operation.unknown} onClick={close}>{operation.receipt ? "完成" : "取消"}</Button>
        {operation.unknown ? <ActionButton label="核对原提交" pending={operation.busy}
          onAction={async () => { const result = await operation.reconcile(); editor.markClean(); return result; }} />
          : !operation.receipt && <SaveButton label="保存成员" form={form} disabled={locked || !member && !confirmed} onSave={editor.submit} pending={busy} />}
      </>}>
      <Form form={form} layout="vertical" initialValues={{ userId: member?.userId ?? "", role: member?.role ?? "business", active: member?.active ?? true, evidence: "" }} {...editor.formProps}>
        {member && <Alert type="info" title={(identity ?? member.userId) + " · " + roles[member.role]} description={"原依据：" + member.evidence} />}
        {member?.active && !locked && <CurrentStaffAccess member={member}/>}
        {member && !locked && host.pages.has(corePageKey("multimodal", "employee-handoffs")) &&
          <MemberStations member={member} dirty={editor.dirty} />}
        {operation.receipt && <Alert type="success" title="成员关系已保存" description={operation.receipt.member?.active ? "成员已启用，按其获权范围办理业务。" : "成员关系已撤销，原行为记录保留。"} />}
        {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`请保留原操作号：${operation.operationId}`} />}
        {operation.unknown && Boolean(operation.failure) && <Alert type="error" title="尚未取得原操作结果，请稍后核对" />}
        {!operation.receipt && !operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="成员关系未保存"
          description={enterpriseOperationFailure(operation.failure || editor.error)} />}
        {member?<Form.Item name="userId" label="原账号编号"><Input disabled/></Form.Item>:<>
          <Form.Item name="account" label="完整登录名" extra="限本组织已分配多式联运业务的员工。尚未分配请走员工开户申请。"
            rules={[{required:true,whitespace:true,max:191}]}><Input disabled={locked} onChange={resetMatch}/></Form.Item>
          <Form.Item name="name" label="账号登记姓名" rules={[{required:true,whitespace:true,max:191}]}>
            <Input disabled={locked} onChange={resetMatch}/>
          </Form.Item>
        </>}
        <Form.Item name="active" label="关系状态" rules={[{ required: true }]}><Select disabled={locked}
          onChange={(active: boolean) => { if (!active && member) form.setFieldValue("role", member.role); }}
          options={member ? [{ value: true, label: "启用" }, { value: false, label: "撤销" }] : [{ value: true, label: "启用" }]} /></Form.Item>
        <Form.Item name="role" label="企业角色" rules={[{ required: true }]}><Select onChange={resetMatch} disabled={locked || revoking} options={Object.entries(roles).map(([value, label]) => ({ value, label }))} /></Form.Item>
        {!member && !operation.receipt && <>
          <Button disabled={locked} onClick={async()=>{
            if(locked)return;
            resetMatch();setChecking(true);
            try {const v=await match();if(alive.current)setConfirmed(v);}
            catch {if(alive.current)setNotice("未取得可关联的账号，请核对登录名、姓名、任职组织、原分配和已有成员关系。");}
            finally {if(alive.current)setChecking(false);}
          }}>{checking?"正在核对":"核对原账号"}</Button>
          {confirmed && <Alert type={confirmed.reads.length?"info":"warning"} title={confirmed.name+" · "+roles[confirmed.role]}
            description={confirmed.reads.length
              ? "已核实同组织账号及业务分配。拟任岗位可读范围为"+readLabels(confirmed.reads)+"。具体业务仍须逐项授权。"
              : "账号已分配，但没有该岗位的主要业务读取权。保存任职不会增加权限，请核对岗位或联系开通人员。"}/>}
          {notice && <Alert type="warning" title={notice}/>}
        </>}
        <Form.Item name="evidence" label={revoking ? "本次撤销原因" : "本次委托或变更依据"} rules={[{ required: true, whitespace: true }, { max: 2000 }]}><Input.TextArea disabled={locked} /></Form.Item>
      </Form>
    </Modal>
  </>;
}
