/** 原组织列表与编辑器。请求、范围和缓存代次来自宿主，原后台可嵌入同一组件。 */
import type { OrganizationSummary, SaveOrganizationRequest } from "@rental-os/platform-contracts";
import { Building2, ChevronDown, ChevronRight, Info, Lock, MapPin, Network, Store } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale } from "../../app/locale";
import { resolveAdminBrandName } from "../../app/branding";
import { useServerFormSync } from "../../app/useServerFormSync";
import { PageHeading } from "../../components/PageHeading";
import { QueryState } from "../../components/QueryState";
import { WorkspacePageActions } from "../../components/workspace/WorkspaceHeader";
import { App, Button, ConfirmAction, DataTableStatus, Drawer, Form, Input, Result, SaveButton, SearchField, Select, Table } from "../../components/ui";
import { PlusOutlined } from "../../components/ui/icons";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { formSnapshotFingerprint } from "../../forms";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { usePlatformSettingsApi } from "./client";
import { canReadOrganizations, canWriteOrganizations } from "./platformSettingsAccess";
import styles from "./OrganizationsPage.module.css";

const ORG_TYPE_META: Record<string, { zh: string; en: string; tone?: "violet" | "jade" | "orange" }> = {
  car_shop: { zh: "业务公司", en: "Business entity" },
  operator: { zh: "营运中心", en: "Operations center", tone: "violet" },
  store: { zh: "门店", en: "Store", tone: "jade" },
  station: { zh: "履约点", en: "Fulfillment point", tone: "orange" },
};

function OrgTypeSymbol({ type }: { type?: string }) {
  const meta = ORG_TYPE_META[type ?? ""] ?? ORG_TYPE_META.car_shop;
  const Icon = type === "operator" ? Network : type === "store" ? Store : type === "station" ? MapPin : Building2;
  return <span className="uxd-symbol" data-tone={meta.tone} aria-hidden="true"><Icon size={16} /></span>;
}

type TreeRow = OrganizationSummary & { depth: number; hasChildren: boolean };

function buildOrgTree(rows: readonly OrganizationSummary[], collapsed: ReadonlySet<string>): TreeRow[] {
  const byId = new Map(rows.map(row => [row.id, row]));
  const childrenMap = new Map<string, OrganizationSummary[]>();
  const roots: OrganizationSummary[] = [];
  for (const row of rows) {
    if (row.parentId && byId.has(row.parentId) && row.parentId !== row.id) {
      const list = childrenMap.get(row.parentId) ?? [];
      list.push(row);
      childrenMap.set(row.parentId, list);
    } else {
      roots.push(row);
    }
  }
  const ordered: TreeRow[] = [];
  const visited = new Set<string>();
  const walk = (list: OrganizationSummary[], depth: number) => {
    for (const item of list) {
      if (visited.has(item.id)) continue;
      visited.add(item.id);
      const kids = childrenMap.get(item.id) ?? [];
      ordered.push({ ...item, depth, hasChildren: kids.length > 0 });
      if (kids.length > 0 && !collapsed.has(item.id)) walk(kids, depth + 1);
    }
  };
  walk(roots, 0);
  for (const item of rows) {
    if (!visited.has(item.id)) ordered.push({ ...item, depth: 0, hasChildren: false });
  }
  return ordered;
}

export function useOrganizationsQuery() {
  const api = usePlatformSettingsApi();
  const runtime = useAdminRuntime();
  const { sessionVerified, user } = useAdminSession();
  return useQuery({
    queryKey: ["platform-organizations", runtime.currentSessionEpoch()],
    queryFn: ({ signal }) => api.organizations(signal),
    enabled: sessionVerified && canReadOrganizations(user),
    meta: { liveRefresh: false }
  });
}

export function OrganizationsPage({ embedded = false, onSaved }: { embedded?: boolean; onSaved?: () => Promise<unknown> }) {
  const { t, locale } = useLocale(), en = locale === "en-US";
  const { message } = App.useApp();
  const { user, tenant, sessionVerified } = useAdminSession();
  const runtime = useAdminRuntime();
  const api = usePlatformSettingsApi();
  const queryClient = useQueryClient();
  const organizations = useOrganizationsQuery();
  const [keyword, setKeyword] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<OrganizationSummary>();
  const [dirty, setDirty] = useState(false);
  const formId = useId();
  const [form] = Form.useForm<SaveOrganizationRequest>();
  const watchedType = Form.useWatch("type", form);
  const watchedStatus = Form.useWatch("status", form);
  const pending = useRef<Promise<OrganizationSummary> | null>(null);
  const baseline = useRef("");
  const epoch = runtime.currentSessionEpoch();
  const canWrite = sessionVerified && canWriteOrganizations(user);
  const source = useMemo(() => editing
    ? organizations.data?.find(row => row.id === editing.id)
    : { tenantId: user?.tenantId, type: "store", code: "", name: "", status: "enabled" }, [editing, organizations.data, user?.tenantId]);
  const isCurrent = useServerFormSync(form, source, () => {
    if (source) {
      form.setFieldsValue(source as SaveOrganizationRequest);
      baseline.current = formSnapshotFingerprint(form.getFieldsValue(true));
      setDirty(false);
    }
  }, `${epoch}:${open}:${editing?.id ?? "new"}`);

  useEffect(() => { setOpen(false); setEditing(undefined); setDirty(false); form.resetFields(); }, [epoch, form]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["platform-organizations", epoch] }, { throwOnError: true });
    await onSaved?.();
  }

  const save = useMutation({
    mutationFn: async (values: SaveOrganizationRequest) => {
      const current = runtime.getSession();
      if (runtime.currentSessionEpoch() !== epoch || !current.sessionVerified || !canWriteOrganizations(current.user) || current.user?.tenantId !== values.tenantId)
        throw new Error(t("当前没有组织维护权限"));
      if (!isCurrent() || editing && !source) throw new Error(t("服务端配置已变更，请重新打开本页核对后再保存"));
      return api.saveOrganization({ ...values, parentId: values.parentId ?? null,
        id: editing?.id, operator: current.user?.displayName ?? t("租户管理员") });
    },
    onSuccess: async () => {
      if (runtime.currentSessionEpoch() !== epoch) return;
      setDirty(false);
      setOpen(false);
      message.success(t("组织已保存"));
      try { await refresh(); } catch { message.warning(t("组织已保存，列表刷新失败，请重新读取。")); }
    },
    onError: () => message.error(t("组织保存失败，请检查编码和层级"))
  });
  useEffect(() => {
    if (!open && !save.isPending) {
      setEditing(undefined);
      setDirty(false);
      form.resetFields();
    }
  }, [open, save.isPending, form]);

  const status = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => {
      const current = runtime.getSession();
      if (runtime.currentSessionEpoch() !== epoch || !current.sessionVerified || !canWriteOrganizations(current.user)) throw new Error(t("当前没有组织维护权限"));
      return api.setOrganizationStatus(id, enabled ? "enabled" : "disabled", current.user?.displayName ?? t("租户管理员"));
    },
    onSuccess: async () => {
      if (runtime.currentSessionEpoch() !== epoch) return;
      message.success(t("组织状态已更新"));
      try { await refresh(); } catch { message.warning(t("组织状态已更新，列表刷新失败，请重新读取。")); }
    },
    onError: () => message.error(t("组织状态更新失败，请检查下级组织和关联账号"))
  });

  function submit(values: SaveOrganizationRequest) {
    if (pending.current) return pending.current;
    const request = save.mutateAsync(values);
    pending.current = request;
    void request.finally(() => { if (pending.current === request) pending.current = null; }).catch(() => undefined);
    return request;
  }

  function edit(record?: OrganizationSummary) {
    form.resetFields();
    setEditing(record);
    setDirty(false);
    save.reset();
    setOpen(true);
  }

  function toggleExpand(id: string) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allRows = organizations.data ?? [];
  const filtered = Boolean(keyword.trim()) || typeFilter !== "all" || statusFilter !== "all";
  const displayRows = useMemo<TreeRow[]>(() => {
    if (!filtered) return buildOrgTree(allRows, collapsed);
    const q = keyword.trim().toLowerCase();
    return allRows
      .filter(row => {
        if (q && !`${row.name} ${row.code}`.toLowerCase().includes(q)) return false;
        if (typeFilter !== "all" && row.type !== typeFilter) return false;
        if (statusFilter !== "all" && row.status !== statusFilter) return false;
        return true;
      })
      .map(row => ({ ...row, depth: 0, hasChildren: false }));
  }, [allRows, collapsed, filtered, keyword, statusFilter, typeFilter]);

  if (!sessionVerified || !canReadOrganizations(user)) return <Result status="403" title="403" />;
  const typeLabel = (value?: string) => {
    const meta = ORG_TYPE_META[value ?? ""];
    return meta ? (en ? meta.en : meta.zh) : (value ?? "—");
  };
  const action = canWrite && <Button type="primary" icon={<PlusOutlined />} disabled={save.isPending || status.isPending} onClick={() => edit()}>{t("新增组织")}</Button>;

  return <>
    {embedded ? <WorkspacePageActions>{action}</WorkspacePageActions> : <PageHeading title={t("组织管理")} brandName={resolveAdminBrandName(tenant, user)} />}
    {!embedded && <div className={styles.headerRow}>
      <div className={styles.headerTitle}>
        <h2>{t("组织管理")}</h2>
        <span>{en ? `${allRows.length} organizations` : `共 ${allRows.length} 个组织`}</span>
      </div>
      {action}
    </div>}
    <QueryState loading={organizations.isLoading} error={organizations.error} onRetry={() => organizations.refetch({ throwOnError: true })}>
      <Table<TreeRow>
        toolbar={<div className={styles.toolbar}>
          <SearchField label={t("搜索组织名称或编码")} placeholder={en ? "Search name or code" : "搜索组织名称或编码"} value={keyword} onValueChange={setKeyword} />
          <Select aria-label={en ? "Organization type" : "组织类型"} value={typeFilter} style={{ width: 136 }}
            onChange={setTypeFilter}
            options={[
              { value: "all", label: en ? "All types" : "全部类型" },
              { value: "car_shop", label: typeLabel("car_shop") },
              { value: "operator", label: typeLabel("operator") },
              { value: "store", label: typeLabel("store") },
              { value: "station", label: typeLabel("station") },
            ]} />
          <Select aria-label={en ? "Status" : "状态"} value={statusFilter} style={{ width: 124 }}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: en ? "All statuses" : "全部状态" },
              { value: "enabled", label: en ? "Enabled" : "已启用" },
              { value: "disabled", label: en ? "Disabled" : "已停用" },
            ]} />
        </div>}
        rowKey="id"
        onRefresh={() => organizations.refetch({ throwOnError: true })}
        loading={organizations.isLoading}
        refreshing={organizations.isFetching}
        dataSource={displayRows}
        pagination={false}
        columns={[
          {
            title: t("组织"),
            key: "name",
            render: (_, record) => <div className={styles.orgCell}>
              {!filtered && record.depth > 0 && <span className={styles.treeIndent} aria-hidden="true">
                {Array.from({ length: record.depth }, (_, level) => (
                  <span key={level} className={`${styles.treeGuide} ${level === record.depth - 1 ? styles.treeBranch : ""}`} />
                ))}
              </span>}
              {!filtered && (record.hasChildren ? <button type="button" className={styles.expandBtn}
                aria-label={collapsed.has(record.id) ? (en ? "Expand" : "展开") : (en ? "Collapse" : "收起")}
                aria-expanded={!collapsed.has(record.id)}
                onClick={() => toggleExpand(record.id)}>
                {collapsed.has(record.id) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </button> : <span className={styles.expandSpacer} aria-hidden="true" />)}
              <OrgTypeSymbol type={record.type} />
              <div className={styles.orgCopy}>
                <strong>{record.name}</strong>
                <span>{record.code}</span>
              </div>
            </div>
          },
          { title: t("类型"), dataIndex: "type", render: value => typeLabel(String(value)) },
          { title: t("上级组织"), dataIndex: "parentId", render: value => allRows.find(row => row.id === value)?.name ?? t("根组织") },
          {
            title: t("状态"),
            key: "status",
            render: (_, record) => <DataTableStatus tone={record.status === "enabled" ? "success" : "neutral"}>
              {record.status === "enabled" ? (en ? "Enabled" : "已启用") : (en ? "Disabled" : "已停用")}
            </DataTableStatus>
          },
          {
            title: t("操作"),
            key: "actions",
            render: (_, record) => {
              const enabled = record.status === "enabled";
              return <div className={styles.actionGroup}>
                <Button type="link" size="small" style={{ paddingInline: 0 }} disabled={!canWrite || status.isPending} onClick={() => edit(record)}>
                  {t("编辑")}
                </Button>
                {canWrite && <>
                  <span className={styles.actionDivider} aria-hidden="true" />
                  <ConfirmAction
                    tone={enabled ? "danger" : "neutral"}
                    label={enabled ? t("停用") : t("启用")}
                    prompt={enabled
                      ? (en ? "Check sub-organizations and linked accounts before disabling this organization." : "停用前请先核对下级组织及关联账号，确认停用该组织？")
                      : (en ? "Enable this organization?" : "确认重新启用该组织？")}
                    disabled={save.isPending || status.isPending}
                    onConfirm={async () => { await status.mutateAsync({ id: record.id, enabled: !enabled }); }}
                  />
                </>}
              </div>;
            }
          }
        ]}
      />
      <div className={styles.tableFooter}>
        <span className={styles.footerHint}><Info size={14} aria-hidden="true" />{en ? "Verify sub-organizations and linked accounts before disabling." : "停用前请核对下级组织及关联账号。"}</span>
        <span>{displayRows.length ? `1–${displayRows.length} / ${allRows.length}` : `0 / ${allRows.length}`}</span>
      </div>
    </QueryState>

    <Drawer
      headerIcon={<OrgTypeSymbol type={watchedType ?? editing?.type ?? "store"} />}
      headerDescription={`${resolveAdminBrandName(tenant, user)} / ${t("组织管理")}`}
      title={t(editing ? "编辑组织" : "新增组织")}
      open={open}
      size={480}
      destroyOnHidden
      keyboard={!save.isPending}
      maskClosable={!save.isPending}
      onClose={() => { if (!save.isPending) setOpen(false); }}
      footer={<div className={styles.drawerFooter}>
        {dirty ? <ConfirmAction tone="neutral" label={en ? "Cancel" : "取消"}
          prompt={en ? "Discard unsaved edits?" : "放弃未保存的修改？"}
          disabled={save.isPending} onConfirm={() => { setDirty(false); setOpen(false); }} />
          : <Button disabled={save.isPending} onClick={() => setOpen(false)}>{en ? "Cancel" : "取消"}</Button>}
        <SaveButton label={t("保存")} form={form} formId={formId} pending={save.isPending} disabled={!canWrite || !source} onSave={submit} />
      </div>}
    >
      <Form id={formId} form={form} layout="vertical" disabled={!canWrite || save.isPending}
        onValuesChange={() => setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== baseline.current)}
        onFinish={values => { void submit(values).catch(() => undefined); }}>
        <Form.Item name="tenantId" hidden><Input /></Form.Item>
        <Form.Item name="name" label={t("组织名称")} rules={[{ required: true }]}><Input /></Form.Item>
        <Form.Item name="code" label={t("组织编码")} rules={[{ required: true }]}
          extra={editing ? (en ? "Organization code cannot be changed after creation." : "组织创建后不可更改编码。") : undefined}>
          <Input disabled={Boolean(editing)} suffix={editing ? <Lock size={14} className={styles.codeLockIcon} aria-hidden="true" /> : undefined} />
        </Form.Item>
        <Form.Item name="type" label={t("组织类型")} rules={[{ required: true }]}><Select options={[
          { value: "car_shop", label: typeLabel("car_shop") },
          { value: "operator", label: typeLabel("operator") },
          { value: "store", label: typeLabel("store") },
          { value: "station", label: typeLabel("station") },
        ]} /></Form.Item>
        <Form.Item name="parentId" label={t("上级组织")}>
          <Select allowClear placeholder={t("根组织")} options={allRows.filter(row => row.id !== editing?.id).map(row => ({ value: row.id, label: row.name }))} />
        </Form.Item>
        <Form.Item name="status" label={t("状态")}>
          <div className={styles.statusRadios} role="radiogroup" aria-label={t("状态")}>
            <label className={styles.radioOption}>
              <input type="radio" name="org-status-radio" checked={(watchedStatus ?? "enabled") === "enabled"}
                disabled={!canWrite || save.isPending}
                onChange={() => { form.setFieldValue("status", "enabled"); setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== baseline.current); }} />
              <span>{t("启用")}</span>
            </label>
            <label className={styles.radioOption}>
              <input type="radio" name="org-status-radio" checked={watchedStatus === "disabled"}
                disabled={!canWrite || save.isPending}
                onChange={() => { form.setFieldValue("status", "disabled"); setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== baseline.current); }} />
              <span>{t("停用")}</span>
            </label>
          </div>
        </Form.Item>
        <p className={styles.drawerHint}>
          <Info size={14} aria-hidden="true" />
          <span>{en ? "Verify sub-organizations and linked accounts before disabling." : "停用前请先核对下级组织和关联账号。"}</span>
        </p>
      </Form>
      <UnsavedChangesGuard dirty={open && dirty} busy={save.isPending} />
    </Drawer>
  </>;
}
