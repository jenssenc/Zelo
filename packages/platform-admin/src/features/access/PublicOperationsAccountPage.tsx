/** 原运营账号列表和编辑侧窗的公共呈现。空间权限由所选 Core 的真实适配供给，
 * 公共账号、状态及密码仍使用原服务端接口；按钮与回车共享一次保存。 */
import type { SaveSystemUserRequest, SystemRoleRow, SystemUserRow } from "@rental-os/platform-contracts";
import { RoleScope } from "@rental-os/platform-contracts";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Col, Row, Typography } from "antd";
import { KeyRound, LockKeyhole, Mail, Pencil, UserCog } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useLocale } from "../../app/locale";
import { formSnapshotFingerprint } from "../../forms";
import { ADMIN_DEFAULT_USER_AVATAR } from "../../app/userAvatar";
import { QueryState } from "../../components/QueryState";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { SettingsWorkspace, type SettingsSection } from "../../components/settings/SettingsWorkspace";
import { App, Button, CardFacts, CopyButton, DataTableRowActions, DataTableStatus, DataTableText, Drawer, Form, FormSection,
  Input, ListFilters, ListSection, Result, SaveButton, Select, Switch, Table, useListFilter } from "../../components/ui";
import { PlusOutlined } from "../../components/ui/icons";
import { useAdminSession } from "../../runtime";
import { ManagementPageHeading, type ManagementHeading } from "./management-adapter";
import { usePublicManagementApi } from "./management-client";
import { useManagementLifetime } from "./management-lifetime";
import accessStyles from "./TenantAccess.module.css";
import { PublicMemberInvitations } from "./PublicMemberInvitations";

type AccountForm = Omit<SaveSystemUserRequest, "roleIds"> & { roleId?: string };
type EditorPreparation = { user?: SystemUserRow; error?: unknown };
function listPhone(phone?: string) {
  if (!phone) return "—";
  const regular = /^(\+?86[- ]?)?(1\d{2})\d{4}(\d{4})$/.exec(phone.trim());
  if (regular) return `${regular[1] ?? ""}${regular[2]}****${regular[3]}`;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 ? `****${digits.slice(-4)}` : "****";
}
export interface PublicUserBusinessAccess {
  loading: boolean;
  error: unknown;
  ready: boolean;
  assertCurrent(): void;
  openEditor(user: SystemUserRow | undefined, defaultRoleId: string | undefined, roles: SystemRoleRow[]): void;
  saveUser(values: SaveSystemUserRequest, signal: AbortSignal): Promise<SystemUserRow>;
  refresh(): Promise<unknown>;
  renderAccess(user: SystemUserRow): ReactNode;
  editorSection(context: { editing?: SystemUserRow; currentUserId?: string; activeRoles: SystemRoleRow[]; roles: SystemRoleRow[]; classNames: { permissionSummary: string; workspaceFields: string } }): SettingsSection;
  invitations(props: { open: boolean; onClose(): void; roles: SystemRoleRow[] }): ReactNode;
}

const accountSearch = {
  fields: (row: SystemUserRow) => [row.account, row.displayName, row.phone, row.organizationName],
  status: (row: SystemUserRow) => row.isActive ? "active" : "disabled"
};

export function PublicOperationsAccountPage({ Heading = ManagementPageHeading, business, routeEdit = false, routeAction = false }: {
  Heading?: ManagementHeading; business?: PublicUserBusinessAccess; routeEdit?: boolean; routeAction?: boolean;
}) {
  const { message, modal } = App.useApp(), { t } = useLocale();
  const queryClient = useQueryClient(), api = usePublicManagementApi();
  const life = useManagementLifetime("tenant", "system:user:manage");
  const { user: currentUser } = useAdminSession(), currentUserId = currentUser?.id;
  const key = ["public-management", life.epoch] as const;
  const [drawerOpen, setDrawerOpen] = useState(false), [invitationOpen, setInvitationOpen] = useState(false);
  const [preparing, setPreparing] = useState<EditorPreparation>();
  const preparation = useRef<EditorPreparation | undefined>(undefined);
  // The account projection already carries both display labels. Only the
  // editor and an installed host adapter need the underlying directories.
  const readEditorOptions = Boolean(business || routeEdit || drawerOpen);
  const organizationOptions = queryOptions({ queryKey: [...key, "organizations"], queryFn: ({ signal }) => api.organizations(signal), meta: { liveRefresh: false } });
  const roleOptions = queryOptions({ queryKey: [...key, "roles"], queryFn: ({ signal }) => api.roles(signal), meta: { liveRefresh: false } });
  const organizations = useQuery({ ...organizationOptions, enabled: readEditorOptions });
  const roles = useQuery({ ...roleOptions, enabled: readEditorOptions });
  const users = useQuery({ queryKey: [...key, "users"], queryFn: ({ signal }) => api.users(signal), meta: { liveRefresh: false } });
  const accountFilter = useListFilter(users.data, accountSearch);
  const accountFormId = useId();
  const [form] = Form.useForm<AccountForm>();
  const [editing, setEditing] = useState<SystemUserRow>();
  const [pendingValues, setPendingValues] = useState<Partial<AccountForm> | null>(null);
  const [failed, setFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const needsRead = useRef(false);
  const pending = useRef<Promise<SystemUserRow> | null>(null);
  const baseline = useRef<string | undefined>(undefined);
  const draftBaseline = useRef("");
  const routeOpened = useRef<string | undefined>(undefined), navigate = useNavigate(), { id } = useParams();
  const activeRoles = useMemo(() => (roles.data ?? []).filter(role => role.isActive), [roles.data]);
  const editorError = organizations.error ?? users.error ?? roles.error ?? business?.error;
  const ready = Boolean(organizations.data && users.data && roles.data && !editorError && (!business || business.ready));
  const listLoading = users.isLoading || Boolean(business && (organizations.isLoading || roles.isLoading || business.loading));
  const listError = business ? editorError : users.error;
  const listReady = business ? ready : Boolean(users.data && !listError);
  const current = () => { const signal = life.current(); business?.assertCurrent(); return signal; };
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [...key, "users"] }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: ["public-core-access-directory", life.epoch] }, { throwOnError: true }),
      business?.refresh(),
    ]);
  };
  const refreshAfter = async () => {
    try { await refresh(); } catch { if (life.isCurrent()) message.warning(t("变更已记录，请返回目录重新读取当前状态。")); }
  };
  const save = useMutation({
    mutationFn: (values: SaveSystemUserRequest) => {
      const signal = current();
      const original = editing && queryClient.getQueryData<SystemUserRow[]>([...key, "users"])?.find(row => row.id === editing.id);
      if (!ready || failed || editing && (!original || formSnapshotFingerprint(original) !== baseline.current))
        throw new Error(t("请先读取并核对当前资料。"));
      const payload = { ...values, id: editing?.id };
      return business ? business.saveUser(payload, signal) : api.saveUser(payload, signal);
    },
    onSuccess: async saved => {
      current();
      setDirty(false);
      setDrawerOpen(false);
      if (saved.temporaryPassword) {
        modal.success({ title: t("运营账号已创建"), content: <><Typography.Paragraph>{t("请将以下临时密码安全交给账号持有人，首次登录必须修改。")}</Typography.Paragraph><Typography.Text code>{saved.temporaryPassword}</Typography.Text><CopyButton value={saved.temporaryPassword} /></> });
      } else message.success(t(business ? "运营账号与空间权限已保存" : "运营账号已保存"));
      if (routeEdit) navigate("/tenant/accounts");
      await refreshAfter();
    },
    onError: failure => {
      if (!life.isCurrent() || failure instanceof DOMException && failure.name === "AbortError") return;
      needsRead.current = true; setFailed(true); message.error(t(business ? "保存失败，请检查基础角色、空间角色和账号唯一性" : "保存失败，请检查基础角色和账号唯一性"));
    },
  });
  function submit(values: AccountForm) {
    if (pending.current) return pending.current;
    const { roleId, ...rest } = values;
    const operation = save.mutateAsync({ ...rest, roleIds: roleId ? [roleId] : [] }).finally(() => {
      if (pending.current === operation) pending.current = null;
    });
    pending.current = operation; return operation;
  }
  const toggleStatus = useMutation({
    mutationFn: ({ id: userId, isActive }: { id: string; isActive: boolean }) => api.setUserStatus(userId, isActive, current()),
    onSuccess: async () => { current(); message.success(t("账号状态已更新")); await refreshAfter(); },
    onError: () => { if (life.isCurrent()) message.error(t("账号状态更新失败")); },
  });
  const resetPassword = useMutation({
    mutationFn: (userId: string) => api.resetUserPassword(userId, current()),
    onSuccess: result => { current(); modal.success({ title: t("密码已重置"), content: <><Typography.Paragraph>{t(result.message)}</Typography.Paragraph><Typography.Text code>{result.temporaryPassword}</Typography.Text><CopyButton value={result.temporaryPassword} /></> }); },
    onError: () => { if (life.isCurrent()) message.error(t("密码重置失败")); },
  });
  async function openEditor(user?: SystemUserRow) {
    if (!listReady || pending.current || preparation.current || !life.isCurrent()) return;
    const attempt: EditorPreparation = { user };
    const stillOpening = () => preparation.current === attempt && life.isCurrent();
    preparation.current = attempt;
    setPreparing(attempt);
    try {
      current();
      const selectedRoles = business ? roles.data ?? [] : (await Promise.all([
        queryClient.fetchQuery(organizationOptions), queryClient.fetchQuery(roleOptions),
      ]))[1];
      if (!stillOpening()) return;
      current();
      const checkOriginal = needsRead.current;
      if (checkOriginal) {
        await users.refetch({ throwOnError: true });
        if (!stillOpening()) return;
        await business?.refresh();
        if (!stillOpening()) return;
        current();
      }
      if (user) {
        const requestedId = user.id;
        user = queryClient.getQueryData<SystemUserRow[]>([...key, "users"])?.find(row => row.id === requestedId);
        if (!user) throw new Error(t("请先读取并核对当前资料。"));
      }
      if (checkOriginal) needsRead.current = false;
      const availableRoles = selectedRoles.filter(role => role.isActive);
      const defaultRoleId = availableRoles.find(role => role.scope === RoleScope.Store && !role.fixedAllPermissions)?.id
        ?? availableRoles.find(role => !role.fixedAllPermissions)?.id ?? availableRoles[0]?.id;
      business?.openEditor(user, defaultRoleId, selectedRoles);
      setEditing(user); setFailed(false); baseline.current = user && formSnapshotFingerprint(user);
      setPendingValues(user ? { id: user.id, account: user.account, displayName: user.displayName, phone: user.phone,
        organizationId: user.organizationId, roleId: user.roleIds[0], isPlatformAdmin: user.isPlatformAdmin, isActive: user.isActive }
        : { account: "", displayName: "", roleId: defaultRoleId, isPlatformAdmin: false, isActive: true });
      setDirty(false);
      setDrawerOpen(true); setPreparing(undefined);
    } catch (error) {
      if (stillOpening()) setPreparing({ ...attempt, error: error || new Error(t("请先读取并核对当前资料。")) });
    } finally {
      if (preparation.current === attempt) preparation.current = undefined;
    }
  }
  useEffect(() => {
    if (!drawerOpen) {
      setPendingValues(null);
      return;
    }
    if (!pendingValues) return;
    form.resetFields();
    form.setFieldsValue(pendingValues);
    draftBaseline.current = formSnapshotFingerprint(form.getFieldsValue(true));
    setPendingValues(null);
  }, [drawerOpen, pendingValues, form]);
  function closeEditor() {
    if (pending.current) return;
    if (!dirty) {
      preparation.current = undefined; setPreparing(undefined);
      setDrawerOpen(false);
      if (routeEdit) navigate("/tenant/accounts");
      return;
    }
    modal.confirm({
      title: t("放弃未保存的授权修改？"),
      content: t("放弃后，原授权保持不变。"),
      okText: t("继续编辑"),
      cancelText: t("放弃修改"),
      onOk: () => undefined,
      onCancel: () => {
        preparation.current = undefined; setPreparing(undefined);
        setDirty(false);
        setDrawerOpen(false);
        if (routeEdit) navigate("/tenant/accounts");
      },
    });
  }
  function confirmReset(user: SystemUserRow) {
    current();
    modal.confirm({ title: t("重置") + " " + user.account + " " + t("的密码？"), content: t("重置后原登录会话失效，并生成一次性临时密码。"),
      onOk: () => resetPassword.mutateAsync(user.id) });
  }
  useEffect(() => {
    if ((!routeEdit && !routeAction) || !listReady) return;
    const target = id ?? "new";
    if (routeOpened.current === target) return;
    const row = id ? users.data?.find(item => item.id === id) : undefined;
    if (id && !row) return;
    routeOpened.current = target;
    if (routeAction && row) confirmReset(row); else openEditor(row);
  }, [routeEdit, routeAction, id, listReady, users.data]);
  if ((routeEdit || routeAction) && id && users.data && !users.data.some(row => row.id === id)) return <Result status="404" title="404" />;

  return <>
    <Heading title={t("运营账号")} toolsPlacement="view" view={<div className={accessStyles.accountSummary}><strong>{t("运营账号")}</strong>
      {listReady && <><span>{t("账号")} {accountFilter.rows.length}</span><span>{t("已启用")} {accountFilter.rows.filter(row => row.isActive).length}</span></>}</div>}
      tools={<><Button icon={<Mail size={16} aria-hidden="true" />} onClick={() => setInvitationOpen(true)}>{t("邀请运营用户")}</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor()}>{t("新增运营账号")}</Button></>}
      note={{ title: t("权限分为两层"), description: t("角色决定可以执行哪些操作；数据范围决定在获准操作内可以看哪些数据。经营空间访问权单独授予，不能只靠隐藏菜单代替。") }} />
    {business ? business.invitations({ open: invitationOpen, onClose: () => setInvitationOpen(false), roles: roles.data ?? [] })
      : <PublicMemberInvitations open={invitationOpen} onClose={() => setInvitationOpen(false)} />}
    <QueryState loading={listLoading} error={listError}>
      <ListSection controls={<ListFilters filter={accountFilter} placeholder="账号、姓名或手机号" options={[{ value: "active", label: "已启用" }, { value: "disabled", label: "已停用" }]} />}>
        <Table<SystemUserRow> toolbarNote={false} rowKey="id" onRefresh={refresh} loading={users.isLoading} refreshing={users.isFetching} dataSource={accountFilter.rows} pagination={accountFilter.pagination}
          cardView={{ preferCardsOnPhone: true, title: row => row.displayName, subtitle: row => row.account,
            status: row => <DataTableStatus variant="soft" tone={row.isActive ? "success" : "neutral"}>{t(row.isActive ? "已启用" : "已停用")}</DataTableStatus>,
            body: row => <CardFacts items={[{ label: t("手机"), value: listPhone(row.phone) }, { label: t("归属组织"), value: row.organizationName || t("未分配") },
              { label: t("租户基础角色"), value: row.roleNames.join("、") || t("未分配") }, ...(business ? [{ label: t("可访问空间"), value: business.renderAccess(row) }] : [])]} />,
            actions: (row, close) => <><Button onClick={() => close(() => openEditor(row))}>{t("编辑授权")}</Button>
              <Button onClick={() => close(() => confirmReset(row))}>{t("重置密码")}</Button></>,
          }} scroll={{ x: "max-content" }} columns={[
          { title: t("账号"), width: 220, render: (_, record) => <span className={accessStyles.accountIdentity}>
            {record.id === currentUserId ? <img alt="" src={ADMIN_DEFAULT_USER_AVATAR} /> : <span aria-hidden="true">{Array.from(record.displayName || record.account)[0]}</span>}
            <DataTableText primary={<span className={accessStyles.accountNameRow}><span>{record.displayName}</span>{record.id === currentUserId && <small>{t("我")}</small>}</span>} secondary={record.account} /></span> },
          { title: t("手机"), dataIndex: "phone", width: 120, render: listPhone },
          { title: t("归属组织"), dataIndex: "organizationName", width: 180, render: value => value || t("未分配") },
          { title: t("租户基础角色"), dataIndex: "roleNames", width: 140, render: (values: string[]) => values.join("、") || t("未分配") },
          ...(business ? [{ title: t("可访问空间"), width: 210, render: (_: unknown, record: SystemUserRow) => business.renderAccess(record) }] : []),
          { title: t("启用"), width: 88, render: (_, record) => <span className={accessStyles.enabled}><Switch aria-label={`${record.displayName} · ${t("启用")}`} checked={record.isActive} disabled={record.id === currentUserId} loading={toggleStatus.isPending} onChange={isActive => toggleStatus.mutate({ id: record.id, isActive })} />{record.id === currentUserId && <LockKeyhole size={14} aria-hidden="true" />}</span> },
          { title: t("操作"), fixed: "right", render: (_, record) => <DataTableRowActions primary={{ id: "edit", label: t("编辑授权"), presentation: "link", icon: Pencil, onSelect: () => openEditor(record) }} details={() => openEditor(record)} detailLabel={t("编辑授权")} menuLabel={record.account + " · " + t("更多操作")} actions={[{ id: "reset", label: t("重置密码"), icon: KeyRound, onSelect: () => confirmReset(record) }]} /> },
        ]} />
      </ListSection>
    </QueryState>
    <Drawer
      headerIcon={<span className="uxd-symbol" aria-hidden="true"><UserCog size={19} /></span>}
      headerDescription={(preparing ? preparing.user : editing)?.account ?? t("运营账号")}
      title={(preparing ? preparing.user : editing) ? t("编辑运营账号") : t("新增运营账号")}
      open={drawerOpen || Boolean(preparing)}
      size="large"
      destroyOnHidden
      keyboard={!save.isPending}
      maskClosable={!save.isPending}
      onClose={closeEditor}
      footer={<div className={accessStyles.drawerFooter}>
        <Button disabled={save.isPending} onClick={closeEditor}>{t("取消")}</Button>
        <SaveButton label={t(business ? "保存账号与空间权限" : "保存账号")} form={form} formId={accountFormId} pending={save.isPending} disabled={failed || !ready || Boolean(preparing)} onSave={submit} />
      </div>}>
      {preparing ? <QueryState loading={!preparing.error} error={preparing.error}
        onRetry={() => openEditor(preparing.user)}>{null}</QueryState> : <>
        {dirty && <div className={accessStyles.dirtyBadge} role="status"><i aria-hidden="true" /><span>{t("有未保存的更改")}</span></div>}
      <Form<AccountForm> id={accountFormId} form={form} layout="vertical"
        onValuesChange={() => setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== draftBaseline.current)}
        onFinish={values => { void submit(values).catch(() => undefined); }}>
        <SettingsWorkspace variant="tabs" sections={[
          { key: "profile", label: t("账号资料"), content: <FormSection title={t("账号资料")}>
            <Row gutter={16}>
              <Col xs={24} sm={12}><Form.Item name="displayName" label={t("姓名")} rules={[{ required: true, message: t("请输入姓名") }]}><Input /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="account" label={t("登录账号")} rules={[{ required: true, message: t("请输入登录账号") }]}><Input disabled={Boolean(editing)} /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="phone" label={t("手机号")}><Input /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="organizationId" label={t("归属组织")}><Select allowClear options={(organizations.data ?? []).filter(item => item.status === "enabled").map(item => ({ value: item.id, label: item.name }))} /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="roleId" label={t("租户基础角色")} rules={[{ required: true, message: t("请选择基础角色") }]}><Select options={activeRoles.map(role => ({ value: role.id, label: role.name }))} /></Form.Item></Col>
              <Col xs={12} sm={6}><Form.Item name="isActive" label={t("账号启用")} valuePropName="checked"><Switch /></Form.Item></Col>
              <Col xs={12} sm={6}><Form.Item name="isPlatformAdmin" label={t("租户管理员")} valuePropName="checked"><Switch disabled={editing?.id === currentUserId} /></Form.Item></Col>
            </Row>
          </FormSection> },
          ...(business ? [business.editorSection({ editing, currentUserId, activeRoles, roles: roles.data ?? [], classNames: { permissionSummary: accessStyles.permissionSummary, workspaceFields: accessStyles.workspaceFields } })] : []),
        ]} />
      </Form>
      <UnsavedChangesGuard dirty={drawerOpen && dirty} busy={save.isPending} /></>}
    </Drawer>
  </>;
}
