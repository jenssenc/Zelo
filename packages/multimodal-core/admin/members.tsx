/** 企业关系使用原页面、表格及短编辑侧窗；角色不替代公共权限，未知写入只查原操作。 */
import { useEffect, useState } from "react";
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

const roles = { administrator: "企业管理员", business: "业务", dispatch: "调度", operations: "运输作业", finance: "财务" };
type Values = { userId: string; role: EnterpriseMember["role"]; active: boolean; evidence: string };
type Operation = ReturnType<typeof useEnterpriseOperation>;

export function EnterpriseMembersPage({ fromCarrierManagement = false, direct }: { fromCarrierManagement?: boolean; direct?: string } = {}) {
  const host = useCorePageHost(), id = direct ?? host.params?.enterpriseId;
  if (!id) throw new Error("企业成员页面缺少登记参数");
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), operation = useEnterpriseOperation(id);
  const [selected, setSelected] = useState<EnterpriseMember | null>();
  const enterprise = useQuery({ queryKey: [...queryKey, "enterprise", id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => EnterpriseSchema.parse(await request(`/enterprises/${id}`, { signal })) });
  const query = useQuery({ queryKey: [...queryKey, "enterprise-members", id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => HTTP.members.response.parse(await request(`/enterprises/${id}/members`, { signal })) });
  const [search, setSearch] = useState(""), [role, setRole] = useState<string>(), [relation, setRelation] = useState<string>();
  const keyword = search.trim().toLocaleLowerCase();
  const rows = query.data?.filter(row => (!role || row.role === role) && (!relation || row.active === (relation === "active"))
    && (!keyword || [row.userId, row.evidence].some(value => value?.toLocaleLowerCase().includes(keyword))));
  const unavailable = !query.data || query.isFetching || Boolean(query.error) || !enterprise.data || enterprise.isFetching || Boolean(enterprise.error);
  const canManage = host.canAccess("multimodal", [{ resource: "members", action: "manage" }])
    && query.data?.some(member => member.userId === session.data?.subjectId && member.active && member.role === "administrator");
  useEffect(() => { if (operation.receipt) void query.refetch(); }, [operation.receipt]);
  const disabled = unavailable || operation.busy || !operation.ready || operation.unknown;
  const begin = (member: EnterpriseMember | null) => {
    if (disabled || !canManage || selected !== undefined || member && !query.data?.includes(member)) return;
    operation.prepareNext(); setSelected(member);
  };
  const refresh = async () => { await Promise.all([query.refetch({ throwOnError: true }), enterprise.refetch({ throwOnError: true })]); };
  const actions: CoreAdminPageAction<unknown>[] = direct ? [] : [{ id: "back", kind: "navigate", label: fromCarrierManagement ? "返回物流企业管理" : "返回物流企业资料", slot: "navigation",
    to: fromCarrierManagement ? { coreId: "multimodal", pageId: "carrier-management" }
      : { coreId: "multimodal", pageId: "detail", params: { enterpriseId: id } } }];
  if (canManage) actions.push({ id: "associate", kind: "open", label: "关联账号", emphasis: "primary",
    permissions: [{ resource: "members", action: "manage" }], disabled: disabled || selected !== undefined, open: () => begin(null) });
  if (operation.unknown && selected === undefined) actions.push({ id: "reconcile", kind: "command", intent: "review", label: "核对原提交", disabled: operation.busy,
    execute: operation.reconcile });
  const memberCardView: ListCard<EnterpriseMember> & { defaultView: "list" } = {
    defaultView: "list",
    title: member => member.userId,
    subtitle: member => roles[member.role],
    status: member => <>
      <StatusPill tone={member.active ? "success" : "neutral"}>{member.active ? "启用" : "已撤销"}</StatusPill>
      <CardBadge>{roles[member.role]}</CardBadge>
    </>,
    body: member => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={User}>账号：{member.userId}</CardMetaRow>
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
  return <CorePage actions={actions} summary={enterprise.data?.legalName}>
    {operation.unknown && selected === undefined && <><UnsavedChangesGuard dirty busy={operation.busy} />
      <Alert type="warning" title="提交结果待核对" description={`请保留原操作号：${operation.operationId}`} />
      {Boolean(operation.failure) && <Alert type="error" title="尚未取得原操作结果，请保留操作号稍后核对" />}</>}
    {operation.receipt && selected === undefined && <Alert type="success" title="成员关系已保存" />}
    <QueryState loading={query.isPending || enterprise.isPending} error={query.error || enterprise.error} onRetry={refresh}>
      <ListSection controls={<>
        <SearchField label="搜索企业成员" placeholder="账号编号或委托依据" value={search} onValueChange={setSearch} />
        <ListFilterItem label="企业角色" active={Boolean(role)}><Select allowClear aria-label="筛选企业角色" placeholder="全部角色" value={role}
          options={Object.entries(roles).map(([value, label]) => ({ value, label }))} onChange={setRole} /></ListFilterItem>
        <ListFilterItem label="成员关系" active={Boolean(relation)}><Select allowClear aria-label="筛选成员关系" placeholder="全部关系" value={relation}
          options={[{ value: "active", label: "启用" }, { value: "revoked", label: "已撤销" }]} onChange={setRelation} /></ListFilterItem>
      </>}>
        <Table<EnterpriseMember> rowKey="userId" dataSource={rows} pagination={{ pageSize: 20 }} refreshing={query.isFetching}
          onRefresh={refresh} caption="企业成员" cardView={memberCardView} columns={[
            { title: "账号编号", dataIndex: "userId", ...columnRole.code(180), render: value => <ShortCode value={value} /> },
            { title: "企业角色", dataIndex: "role", ...columnRole.compact(112), render: (role: EnterpriseMember["role"]) => roles[role] },
            { title: "成员关系", dataIndex: "active", ...columnRole.status(96), render: (active: boolean) => <StatusPill tone={active ? "success" : "neutral"}>{active ? "启用" : "已撤销"}</StatusPill> },
            { title: "委托依据", dataIndex: "evidence", ...columnRole.primary(240) },
            ...(canManage ? [{ title: "操作", ...columnRole.actions(84), render: (_: unknown, member: EnterpriseMember) => <RowActions><RowAction disabled={disabled || selected !== undefined} onClick={() => begin(member)}>编辑</RowAction></RowActions> }] : [])
          ]} />
      </ListSection>
    </QueryState>
    {selected !== undefined && <MemberEditor enterpriseId={id} member={selected} operation={operation}
      disabled={unavailable || !canManage} onClosed={() => setSelected(undefined)} />}
  </CorePage>;
}

/** 打开期间固定原成员修订；刷新不覆盖输入，侧窗退出后释放表单与失败状态。 */
function MemberEditor({ enterpriseId, member, operation, disabled, onClosed }: {
  enterpriseId: string; member: EnterpriseMember | null; operation: Operation; disabled: boolean; onClosed: () => void;
}) {
  const [form] = Form.useForm<Values>(), { modal } = App.useApp();
  const dismissal = useModalDismissal(true, onClosed);
  const editor = useCoreForm({ form, permissions: [{ resource: "members", action: "manage" }],
    disabled: disabled || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt),
    onSave: async (values: Values) => {
      const { operationId: _id, ...body } = SetEnterpriseMember.parse({ ...values,
        expectedRevision: member?.revision ?? 0, operationId: crypto.randomUUID() });
      return operation.execute(`/enterprises/${enterpriseId}/members`, body);
    } });
  const busy = editor.busy || operation.busy, locked = disabled || busy || operation.unknown || Boolean(operation.receipt);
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
          : !operation.receipt && <SaveButton label="保存成员" form={form} disabled={locked} onSave={editor.submit} pending={busy} />}
      </>}>
      <Form form={form} layout="vertical" initialValues={member ?? { userId: "", role: "business", active: true, evidence: "" }} {...editor.formProps}>
        {operation.receipt && <Alert type="success" title="成员关系已保存" description={operation.receipt.member?.active ? "成员已启用，按其获权范围办理业务。" : "成员关系已撤销，原行为记录保留。"} />}
        {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`请保留原操作号：${operation.operationId}`} />}
        {operation.unknown && Boolean(operation.failure) && <Alert type="error" title="尚未取得原操作结果，请稍后核对" />}
        {!operation.receipt && !operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="成员关系未保存"
          description={enterpriseOperationFailure(operation.failure || editor.error)} />}
        <Form.Item name="userId" label="账号编号" extra={member ? undefined : "填写已完成账号准备及企业委托的账号编号；联系人不会自动成为成员。"}
          rules={[{ required: true }, { max: 191 }]}><Input disabled={locked || Boolean(member)} /></Form.Item>
        <Form.Item name="role" label="企业角色" rules={[{ required: true }]}><Select disabled={locked} options={Object.entries(roles).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="active" label="关系状态" rules={[{ required: true }]}><Select disabled={locked} options={member ? [{ value: true, label: "启用" }, { value: false, label: "撤销" }] : [{ value: true, label: "启用" }]} /></Form.Item>
        <Form.Item name="evidence" label="委托或变更依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} /></Form.Item>
      </Form>
    </Modal>
  </>;
}
