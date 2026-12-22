import { DataTableStatus, DataTableText, ListFilters, useListFilter } from "../../components/ui";
import { DeleteOutlined, EditOutlined, KeyOutlined, PlusOutlined } from "../../components/ui/icons";
import type { OrganizationSummary, SaveOrganizationRequest, SaveSystemRoleRequest, SaveSystemUserRequest, SystemRoleRow, SystemUserRow } from "@rental-os/platform-contracts";
import { Col, Row, Space, Typography } from "antd";
import { ListSection, App } from "../../components/ui";
import { Form } from "../../components/ui";
import { Table } from "../../components/ui";
import { Switch } from "../../components/ui";
import { Input } from "../../components/ui";
import { Select } from "../../components/ui";
import { Button, ConfirmAction, CopyButton, Drawer, SaveButton, Tabs } from "../../components/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { usePlatformConsoleApi } from "./platform-console-client";
import { PageHeader } from "./PlatformPageHeader";
import { QueryState } from "../../components/QueryState";
import { useLocale } from "../../app/locale";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { canManagePublicResource } from "../../application-access";
import { Result } from "../../components/ui";

type EditorKind = "organization" | "user" | "role" | undefined;
const staffTones = [undefined, "violet", "jade", "warning", "success"] as const;
function staffTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return staffTones[hash % staffTones.length];
}
const DATA_SCOPE_LABEL: Record<string, string> = { all: "全部", organization: "所属组织", store: "所属门店", own: "仅本人" };
const ORG_TYPE_LABEL: Record<string, string> = { operator: "营运中心", car_shop: "业务公司", store: "门店", station: "履约点" };

const accountFields = (row: SystemUserRow) => [row.account, row.displayName, row.phone];
const accountStatus = (row: SystemUserRow) => row.isActive ? "active" : "disabled";
const nameAndCode = (row: OrganizationSummary | SystemRoleRow) => [row.name, row.code];

/** SaaS 账号、组织、角色和审计入口，复用公共客户端及当前会话权限。 */
export function PlatformPage() {
  const runtime = useAdminRuntime();
  const { user, sessionVerified } = useAdminSession();
  if (!sessionVerified || !canManagePublicResource(user, "saas", "system:user:manage")) return <Result status="403" title="403" />;
  return <PlatformWorkspace key={runtime.currentSessionEpoch()} />;
}

function PlatformWorkspace() {
  const { api, epoch, isCurrent } = usePlatformConsoleApi();
  const { message, modal } = App.useApp();
  const { t } = useLocale();
  const queryClient = useQueryClient();
  const { tenant, user } = useAdminSession();
  const operator = user?.displayName ?? t("租户管理员");
  const [activeKey, setActiveKey] = useState("users");
  const [editor, setEditor] = useState<EditorKind>();
  const [editingOrganization, setEditingOrganization] = useState<OrganizationSummary>();
  const [editingUser, setEditingUser] = useState<SystemUserRow>();
  const [editingRole, setEditingRole] = useState<SystemRoleRow>();
  const [organizationForm] = Form.useForm<SaveOrganizationRequest>();
  const [userForm] = Form.useForm<SaveSystemUserRequest>();
  const [roleForm] = Form.useForm<SaveSystemRoleRequest>();

  const organizations = useQuery({ queryKey: ["platform-organizations", epoch], queryFn: ({ signal }) => api.organizations(signal) });
  const users = useQuery({ queryKey: ["platform-users", epoch], queryFn: ({ signal }) => api.users(signal) });
  const roles = useQuery({ queryKey: ["platform-roles", epoch], queryFn: ({ signal }) => api.roles(signal) });
  const userFilter = useListFilter(users.data, { fields: accountFields, status: accountStatus });
  const organizationFilter = useListFilter(organizations.data, { fields: nameAndCode });
  const roleFilter = useListFilter(roles.data, { fields: nameAndCode });
  const permissions = useQuery({ queryKey: ["platform-permissions", epoch], queryFn: ({ signal }) => api.permissionTree(signal) });
  const audit = useQuery({ queryKey: ["platform-audit", epoch], queryFn: ({ signal }) => api.auditLogs(signal) });

  const refreshPlatform = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["platform-organizations", epoch] }),
    queryClient.invalidateQueries({ queryKey: ["platform-users", epoch] }),
    queryClient.invalidateQueries({ queryKey: ["platform-roles", epoch] }),
    queryClient.invalidateQueries({ queryKey: ["platform-audit", epoch] })
  ]);

  const saveOrganization = useMutation({ mutationFn: api.saveOrganization, onSuccess: async () => { if (!isCurrent()) return;  await refreshPlatform(); if (!isCurrent()) return; closeEditor(); message.success(t("组织已保存")); }, onError: () => { if (!isCurrent()) return; message.error(t("组织保存失败，请检查编码和层级")); } });
  const toggleOrganization = useMutation({ mutationFn: ({ id, status }: { id: string; status: OrganizationSummary["status"] }) => api.setOrganizationStatus(id, status, operator), onSuccess: async () => { if (!isCurrent()) return;  await refreshPlatform(); if (!isCurrent()) return; message.success(t("组织状态已更新")); }, onError: () => { if (!isCurrent()) return; message.error(t("组织状态更新失败，请检查下级组织和关联账号")); } });
  const saveUser = useMutation({ mutationFn: (payload: SaveSystemUserRequest) => api.saveUser(payload), onSuccess: async () => { if (!isCurrent()) return;  await refreshPlatform(); if (!isCurrent()) return; closeEditor(); message.success(t("账号已保存")); }, onError: () => { if (!isCurrent()) return; message.error(t("账号保存失败，请检查账号唯一性、组织和角色")); } });
  const toggleUser = useMutation({ mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api.setUserStatus(id, isActive), onSuccess: async () => { if (!isCurrent()) return;  await refreshPlatform(); if (!isCurrent()) return; message.success(t("账号状态已更新")); }, onError: () => { if (!isCurrent()) return; message.error(t("账号状态更新失败")); } });
  const resetPassword = useMutation({ mutationFn: (id: string) => api.resetUserPassword(id), onSuccess: (result) => { if (!isCurrent()) return; modal.success({ title: t("密码已重置"), content: <><Typography.Paragraph>{result.message}</Typography.Paragraph><Typography.Text code>{result.temporaryPassword}</Typography.Text><CopyButton value={result.temporaryPassword} /></> }); }, onError: () => { if (!isCurrent()) return; message.error(t("密码重置失败")); } });
  const saveRole = useMutation({ mutationFn: (payload: SaveSystemRoleRequest) => api.saveRole(payload), onSuccess: async () => { if (!isCurrent()) return;  await refreshPlatform(); if (!isCurrent()) return; closeEditor(); message.success(t("角色已保存")); }, onError: () => { if (!isCurrent()) return; message.error(t("角色保存失败，请检查角色编码和权限")); } });
  const deleteRole = useMutation({ mutationFn: (id: string) => api.deleteRole(id), onSuccess: async () => { if (!isCurrent()) return;  await refreshPlatform(); if (!isCurrent()) return; message.success(t("角色已删除")); }, onError: () => { if (!isCurrent()) return; message.error(t("角色无法删除，可能是预设角色或仍被账号使用")); } });

  const permissionOptions = useMemo(() => (permissions.data ?? []).flatMap((module) => module.children.map((item) => ({ value: item.code, label: `${module.name} · ${item.name}` }))), [permissions.data]);
  const roleOptions = useMemo(() => (roles.data ?? []).filter(role => role.isActive)
    .map(role => ({ value: role.id, label: role.name })), [roles.data]);
  const organizationOptions = useMemo(() => (organizations.data ?? []).filter(item => item.status === "enabled")
    .map(item => ({ value: item.id, label: `${item.name} · ${item.code}` })), [organizations.data]);
  const parentNames = useMemo(() => new Map(organizations.data?.map(item => [item.id, item.name])), [organizations.data]);
  const parentOptions = useMemo(() => (organizations.data ?? []).filter(item => item.id !== editingOrganization?.id)
    .map(item => ({ value: item.id, label: item.name })), [organizations.data, editingOrganization?.id]);
  const loading = organizations.isLoading || users.isLoading || roles.isLoading || audit.isLoading;
  const error = organizations.error ?? users.error ?? roles.error ?? audit.error;

  function closeEditor() {
    setEditor(undefined);
    setEditingOrganization(undefined);
    setEditingUser(undefined);
    setEditingRole(undefined);
    organizationForm.resetFields();
    userForm.resetFields();
    roleForm.resetFields();
  }

  function openOrganization(record?: OrganizationSummary) {
    setEditingOrganization(record);
    organizationForm.setFieldsValue(record ?? { tenantId: tenant?.tenantId ?? user?.tenantId ?? "", type: "store" as SaveOrganizationRequest["type"], code: "", name: "", status: "enabled", operator });
    setEditor("organization");
  }

  function openUser(record?: SystemUserRow) {
    setEditingUser(record);
    userForm.setFieldsValue(record ? { id: record.id, tenantId: record.tenantId, account: record.account, displayName: record.displayName, phone: record.phone, organizationId: record.organizationId, roleIds: record.roleIds, isPlatformAdmin: record.isPlatformAdmin, isActive: record.isActive } : { tenantId: tenant?.tenantId ?? user?.tenantId ?? "", account: "", displayName: "", roleIds: [], isPlatformAdmin: false, isActive: true });
    setEditor("user");
  }

  function openRole(record?: SystemRoleRow) {
    setEditingRole(record);
    roleForm.setFieldsValue(record ? { id: record.id, code: record.code, name: record.name, description: record.description, scope: record.scope, enabledBusinessScopes: record.enabledBusinessScopes, permissions: record.permissions.filter((item) => item !== "*"), buttonPermissions: record.buttonPermissions.filter((item) => item !== "*"), dataScope: record.dataScope, isActive: record.isActive } : { code: "", name: "", scope: "operator" as SaveSystemRoleRequest["scope"], enabledBusinessScopes: ["STORE_STANDARD"], permissions: [], buttonPermissions: [], dataScope: "organization", isActive: true });
    setEditor("role");
  }

  function confirmReset(record: SystemUserRow) {
    modal.confirm({ title: `${t("重置账号密码")} ${record.account}?`, content: t("重置后会生成临时密码，请通过安全渠道交付给账号持有人，并要求首次登录后修改。"), okText: t("确认重置"), onOk: () => resetPassword.mutateAsync(record.id) });
  }

  return (
    <>
      <PageHeader title={t("平台配置")} extra={
        activeKey === "users" ? <Button type="primary" icon={<PlusOutlined />} onClick={() => openUser()}>{t("新增账号")}</Button>
          : activeKey === "organizations" ? <Button type="primary" icon={<PlusOutlined />} onClick={() => openOrganization()}>{t("新增组织")}</Button>
            : activeKey === "roles" ? <Button type="primary" icon={<PlusOutlined />} onClick={() => openRole()}>{t("新增角色")}</Button>
              : undefined
      } />
      <QueryState loading={loading} error={error}>
        <ListSection>
          <Tabs className="uxd-section-tabs" activeKey={activeKey} onChange={setActiveKey} items={[
            {
              key: "users",
              label: `${t("账号")} (${users.data?.length ?? 0})`,
              children: <><Table<SystemUserRow> toolbar={<><ListFilters filter={userFilter} placeholder="账号、姓名或手机号" options={[{ value: "active", label: "已启用" }, { value: "disabled", label: "已停用" }]} /></>} rowKey="id" onRefresh={() => users.refetch()} loading={users.isLoading} refreshing={users.isFetching} dataSource={userFilter.rows} pagination={userFilter.pagination} scroll={{ x: 1080 }} columns={[
                { title: t("账号"), render: (_, record) => <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <span className="uxd-symbol" data-shape="circle" data-tone={record.isActive ? staffTone(record.displayName || record.account) : "neutral"} aria-hidden="true">
                    {(record.displayName || record.account || "?").slice(0, 1)}
                  </span>
                  <DataTableText primary={record.displayName || record.account} secondary={record.account} />
                </div> },
                { title: t("组织"), dataIndex: "organizationName", render: (value) => value ?? t("未分配") },
                { title: t("角色"), dataIndex: "roleNames", render: (values: string[]) => values.join("、") || t("未分配") },
                { title: t("数据范围"), dataIndex: "dataScope", render: (value) => t(DATA_SCOPE_LABEL[String(value)] ?? String(value)) },
                { title: t("租户管理员"), dataIndex: "isPlatformAdmin", render: (value) => value ? <DataTableStatus variant="soft" tone="info">{t("是")}</DataTableStatus> : <span className="text-meta">{t("否")}</span> },
                { title: t("启用"), render: (_, record) => <Switch checked={record.isActive} loading={toggleUser.isPending} disabled={record.id === user?.id} onChange={(checked) => toggleUser.mutate({ id: record.id, isActive: checked })} /> },
                { title: t("操作"), fixed: "right", render: (_, record) => <Space size={0}><Button type="link" icon={<EditOutlined />} onClick={() => openUser(record)}>{t("编辑")}</Button><Button type="link" icon={<KeyOutlined />} onClick={() => confirmReset(record)}>{t("重置密码")}</Button></Space> }
              ]} /></>
            },
            {
              key: "organizations",
              label: `${t("组织")} (${organizations.data?.length ?? 0})`,
              children: <><Table<OrganizationSummary> toolbar={<><ListFilters filter={organizationFilter} placeholder="组织名称或编码" /></>} rowKey="id" onRefresh={() => organizations.refetch()} loading={organizations.isLoading} refreshing={organizations.isFetching} dataSource={organizationFilter.rows} pagination={organizationFilter.pagination} columns={[
                { title: t("组织"), render: (_, record) => <DataTableText primary={record.name} secondary={record.code} /> },
                { title: t("类型"), dataIndex: "type", render: (value) => <DataTableStatus variant="soft" tone="neutral">{t(ORG_TYPE_LABEL[String(value)] ?? String(value))}</DataTableStatus> },
                { title: t("上级组织"), dataIndex: "parentId", render: value => parentNames.get(value) ?? t("根组织") },
                { title: t("状态"), render: (_, record) => <Switch checked={record.status === "enabled"} loading={toggleOrganization.isPending} onChange={(checked) => toggleOrganization.mutate({ id: record.id, status: checked ? "enabled" : "disabled" })} /> },
                { title: t("操作"), render: (_, record) => <Button type="link" icon={<EditOutlined />} onClick={() => openOrganization(record)}>{t("编辑")}</Button> }
              ]} /></>
            },
            {
              key: "roles",
              label: `${t("角色权限")} (${roles.data?.length ?? 0})`,
              children: <><Table<SystemRoleRow> toolbar={<><ListFilters filter={roleFilter} placeholder="角色名称或编码" /></>} rowKey="id" onRefresh={() => roles.refetch()} loading={roles.isLoading} refreshing={roles.isFetching} dataSource={roleFilter.rows} pagination={roleFilter.pagination} scroll={{ x: 1080 }} columns={[
                { title: t("角色"), render: (_, record) => <DataTableText primary={record.name} secondary={record.code} /> },
                { title: t("作用域"), dataIndex: "scope", render: (value) => <DataTableStatus variant="soft" tone="neutral">{t(ORG_TYPE_LABEL[String(value)] ?? String(value))}</DataTableStatus> },
                { title: t("数据范围"), dataIndex: "dataScope", render: (value) => <DataTableStatus variant="soft" tone="info">{t(DATA_SCOPE_LABEL[String(value)] ?? String(value))}</DataTableStatus> },
                { title: t("权限数"), render: (_, record) => record.fixedAllPermissions ? t("全部") : record.permissions.length + record.buttonPermissions.length },
                { title: t("业务范围"), dataIndex: "enabledBusinessScopes", render: (values: string[]) => values.join("、") },
                { title: t("状态"), dataIndex: "isActive", render: (value) => <DataTableStatus variant="soft" tone={value ? "success" : "neutral"}>{value ? t("启用") : t("停用")}</DataTableStatus> },
                { title: t("操作"), fixed: "right", render: (_, record) => record.fixedAllPermissions ? <DataTableStatus variant="soft" tone="neutral">{t("预设角色")}</DataTableStatus> : <Space size={0}><Button type="link" icon={<EditOutlined />} onClick={() => openRole(record)}>{t("编辑")}</Button><ConfirmAction label={t("删除")} icon={<DeleteOutlined />} prompt={<>{`${t("删除角色")} ${record.name}？`} {t("预设角色或仍分配给账号的角色无法删除。删除操作不可撤销。")}</>} onConfirm={() => deleteRole.mutateAsync(record.id)} /></Space> }
              ]} /></>
            },
            {
              key: "audit",
              label: `${t("审计日志")} (${audit.data?.total ?? 0})`,
              children: <Table rowKey="id" onRefresh={() => audit.refetch()} loading={audit.isLoading} refreshing={audit.isFetching} dataSource={audit.data?.rows ?? []} scroll={{ x: 1000 }} columns={[
                { title: t("时间"), dataIndex: "createdAt" },
                { title: t("动作"), dataIndex: "action", render: (value) => <DataTableStatus variant="soft" tone="neutral">{t(String(value))}</DataTableStatus> },
                { title: t("操作人"), dataIndex: "operator" },
                { title: t("对象"), render: (_, record) => `${record.targetType}${record.targetId ? ` / ${record.targetId}` : ""}` },
                { title: t("说明"), dataIndex: "detail" }
              ]} />
            }
          ]} />
        </ListSection>
      </QueryState>

      <Drawer presentation="dialog" title={editingOrganization ? t("编辑组织") : t("新增组织")} open={editor === "organization"} size={500} destroyOnHidden onClose={closeEditor} extra={<SaveButton label={t("保存")} form={organizationForm} pending={saveOrganization.isPending} onSave={(values) => saveOrganization.mutateAsync({ ...values, id: editingOrganization?.id, operator })} />}>
        <Form form={organizationForm} layout="vertical" onFinish={(values) => saveOrganization.mutate({ ...values, id: editingOrganization?.id, operator })}>
          <Form.Item name="tenantId" hidden><Input /></Form.Item><Form.Item name="name" label={t("组织名称")} rules={[{ required: true }]}><Input /></Form.Item><Form.Item name="code" label={t("组织编码")} rules={[{ required: true }]}><Input disabled={Boolean(editingOrganization)} /></Form.Item><Form.Item name="type" label={t("组织类型")} rules={[{ required: true }]}><Select options={[{ value: "operator", label: t("营运中心") }, { value: "car_shop", label: t("业务公司") }, { value: "store", label: t("门店") }, { value: "station", label: t("履约点") }]} /></Form.Item><Form.Item name="parentId" label={t("上级组织")}><Select allowClear options={parentOptions} /></Form.Item><Form.Item name="status" label={t("状态")}><Select options={[{ value: "enabled", label: t("启用") }, { value: "disabled", label: t("停用") }]} /></Form.Item>
        </Form>
      </Drawer>

      <Drawer title={editingUser ? t("编辑账号") : t("新增账号")} open={editor === "user"} size={520} destroyOnHidden onClose={closeEditor} extra={<SaveButton label={t("保存")} form={userForm} pending={saveUser.isPending} onSave={(values) => saveUser.mutateAsync({ ...values, id: editingUser?.id })} />}>
        <Form form={userForm} layout="vertical" onFinish={(values) => saveUser.mutate({ ...values, id: editingUser?.id })}>
          <Form.Item name="tenantId" hidden><Input /></Form.Item><Form.Item name="account" label={t("登录账号")} rules={[{ required: true }]}><Input disabled={Boolean(editingUser)} /></Form.Item><Form.Item name="displayName" label={t("显示名称")} rules={[{ required: true }]}><Input /></Form.Item><Form.Item name="phone" label={t("联系电话")}><Input /></Form.Item><Form.Item name="organizationId" label={t("所属组织")}><Select allowClear options={organizationOptions} /></Form.Item><Form.Item name="roleIds" label={t("角色")} rules={[{ required: true }]}><Select mode="multiple" options={roleOptions} /></Form.Item><Space size="large"><Form.Item name="isPlatformAdmin" label={t("租户管理员")} valuePropName="checked"><Switch /></Form.Item><Form.Item name="isActive" label={t("启用")} valuePropName="checked"><Switch /></Form.Item></Space>
        </Form>
      </Drawer>

      <Drawer title={editingRole ? t("编辑角色") : t("新增角色")} open={editor === "role"} size={680} destroyOnHidden onClose={closeEditor} extra={<SaveButton label={t("保存")} form={roleForm} pending={saveRole.isPending} onSave={(values) => saveRole.mutateAsync({ ...values, id: editingRole?.id })} />}>
        <Form form={roleForm} layout="vertical" onFinish={(values) => saveRole.mutate({ ...values, id: editingRole?.id })}>
          <Row gutter={12}><Col xs={24} sm={12}><Form.Item name="name" label={t("角色名称")} rules={[{ required: true }]}><Input /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="code" label={t("角色编码")} rules={[{ required: true }]}><Input disabled={Boolean(editingRole)} /></Form.Item></Col></Row><Form.Item name="description" label={t("角色说明")}><Input.TextArea rows={2} /></Form.Item><Row gutter={12}><Col xs={24} sm={12}><Form.Item name="scope" label={t("作用域")} rules={[{ required: true }]}><Select options={[{ value: "operator", label: t("营运中心") }, { value: "car_shop", label: t("业务公司") }, { value: "store", label: t("门店") }, { value: "station", label: t("履约点") }]} /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="dataScope" label={t("数据范围")} rules={[{ required: true }]}><Select options={[{ value: "all", label: t("全部") }, { value: "organization", label: t("所属组织") }, { value: "store", label: t("所属门店") }, { value: "own", label: t("仅本人") }]} /></Form.Item></Col></Row><Form.Item name="enabledBusinessScopes" label={t("业务范围")}><Select mode="tags" options={[{ value: "STORE_STANDARD" }, { value: "STORE_24H" }, { value: "SYSTEM_GLOBAL" }]} /></Form.Item><Form.Item name="permissions" label={t("页面与业务权限")}><Select mode="multiple" showSearch={{ optionFilterProp: "label" }} options={permissionOptions.filter((item) => !item.label.includes("按钮-"))} /></Form.Item><Form.Item name="buttonPermissions" label={t("按钮权限")}><Select mode="multiple" showSearch={{ optionFilterProp: "label" }} options={permissionOptions.filter((item) => item.label.includes("按钮-"))} /></Form.Item><Form.Item name="isActive" label={t("启用")} valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Drawer>
    </>
  );
}
