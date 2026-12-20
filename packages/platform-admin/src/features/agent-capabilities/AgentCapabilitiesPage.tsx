/** 公共工作能力管理页：原Core目录选择精确模板，企业只能分配和收紧；不创建或运行任务。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Sparkles } from "lucide-react";
import { corePageText } from "@rental-os/core-contracts";
import { CoreAiPresetReferenceSchema, type CoreAiPresetReference } from "@rental-os/core-contracts/ai";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useCoreSession } from "../../core";
import { useLocale } from "../../app/locale";
import { PageHeading, QueryState, resolveAdminBrandName } from "../../shell";
import { ActionButton, Alert, Button, ConfirmAction, DataTableText, EmptyScene, Form, ListSection, Result, SaveButton, Select, Table, Tabs } from "../../components/ui";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { capabilityLocation, canManageAgentCapabilities, useAgentCapabilitiesApi, type TemplateEntry } from "./client";
import { CapabilityFields } from "./CapabilityFields";
import { ConfigurationDirectory } from "./ConfigurationDirectory";
import { readRecovery, recoveryKey } from "./recovery";
import { useAgentWorkspaceControls } from "../workbench/AgentResultWorkspace";
import { useCapabilityEditor } from "./useCapabilityEditor";
import styles from "./AgentCapabilities.module.css";

function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
function RecoveryNotice({ journalKey }: { journalKey: string }) {
  const pending = readRecovery(journalKey), navigate = useNavigate(), text = useText();
  return pending.corrupt ? <Alert type="error" title={text("本机原操作定位不可读取，请先处理浏览器存储问题，暂不能保存配置。", "Local recovery information is unreadable. Resolve browser storage before saving configuration.")} />
    : pending.original ? <Alert type="warning" title={text("有一次配置保存等待核对。", "A configuration save needs reconciliation.")}
      action={<Button onClick={() => navigate(capabilityLocation(pending.original!))}>{text("查看原操作", "Open original operation")}</Button>} /> : null;
}
function TemplateDirectory({ coreId }: { coreId: string }) {
  const api = useAgentCapabilitiesApi(), runtime = useAdminRuntime(), navigate = useNavigate(), text = useText(), { locale } = useLocale();
  const query = useQuery({ queryKey: ["agent-capability-templates", runtime.currentSessionEpoch(), coreId],
    queryFn: ({ signal }) => api.templates(coreId, signal), meta: { liveRefresh: false }, refetchOnWindowFocus: false });
  const label = (value: TemplateEntry["template"]["title"]) => corePageText(value, locale);
  return <>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch()}>
      <ListSection title={text("标准工作能力", "Standard capabilities")}>
        <Table<TemplateEntry> rowKey={row => `${row.template.id}@${row.template.version}`} dataSource={query.data ?? []} pagination={false}
          onRefresh={() => query.refetch()} refreshing={query.isFetching} columns={[
            { title: text("能力", "Capability"), key: "name", render: (_, row) => <div className={styles.identity}><span className="uxd-symbol" aria-hidden="true"><Sparkles size={16} /></span><DataTableText primary={label(row.template.title)} secondary={label(row.template.description)} /></div> },
            { title: text("模板版本", "Template version"), key: "version", render: (_, row) => `v${row.template.version}` },
            { title: text("操作", "Actions"), key: "actions", render: (_, row) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => navigate(capabilityLocation({
              coreId, presetId: row.template.id, templateVersion: row.template.version,
            }))}>{text("配置", "Configure")}</Button> },
          ]} locale={{ emptyText: <EmptyScene compact scene="empty" title={text("此业务应用没有已登记的标准工作能力。", "This application has no registered standard capabilities.")} /> }} />
      </ListSection>
    </QueryState>
  </>;
}
function CapabilityEditor({ reference, journalKey }: { reference: CoreAiPresetReference; journalKey: string }) {
  const state = useCapabilityEditor(reference, journalKey), text = useText(), navigate = useNavigate(), { locale } = useLocale();
  const { basis, form, recovery } = state, pending = recovery.original;
  const template = basis?.template?.template;
  const label = template ? corePageText(template.title, locale) : reference.presetId;
  const locked = state.busy || !state.ready || recovery.corrupt || Boolean(pending);
  const sameOriginal = pending?.coreId === reference.coreId && pending?.presetId === reference.presetId && pending?.templateVersion === reference.templateVersion;
  return <div className={styles.stack}>
    <UnsavedChangesGuard dirty={state.dirty} busy={state.busy} />
    <ListSection title={`${label} · v${reference.templateVersion}`}>
      <div className={styles.actions}>
        {state.dirty ? <ConfirmAction label={text("重新读取", "Reload")} confirmLabel={text("放弃草稿并读取", "Discard draft and reload")}
          disabled={state.busy} onConfirm={state.refresh} />
          : <ActionButton label={text("重新读取", "Reload")} variant="secondary" disabled={state.busy} onAction={state.refresh} />}
        <span className={styles.note}>{basis?.current
          ? text(`当前修订 ${basis.current.revision} · ${basis.current.enabled ? "已启用" : "已停用"}`, `Revision ${basis.current.revision} · ${basis.current.enabled ? "Enabled" : "Disabled"}`)
          : state.ready ? text("未读取到已有配置 · 默认不启用", "No configuration returned · Disabled by default")
            : state.busy ? text("正在读取配置", "Reading configuration") : text("配置尚未就绪", "Configuration unavailable")}</span>
      </div>
    </ListSection>
    {state.error && <Alert type="error" title={state.error} />}
    {state.receipt && <Alert type="success" title={text("已取得原保存收据。", "The original save receipt has been verified.")}
      description={state.receipt} />}
    {recovery.corrupt && <Alert type="error" title={text("原操作定位不可读取。修复浏览器存储后重新打开，当前不能保存。", "Recovery information is unreadable. Resolve browser storage and reopen; saving is blocked.")} />}
    {pending && <Alert type="warning" title={text("保存结果待核，已停止新的保存。", "Save outcome unconfirmed. Further saves are blocked.")}
      description={pending.operationId} action={sameOriginal
        ? <ActionButton label={text("核对原保存结果", "Check original save")} variant="secondary" disabled={state.busy} onAction={state.reconcile} />
        : <Button onClick={() => navigate(capabilityLocation(pending))}>{text("打开待核对配置", "Open pending configuration")}</Button>} />}
    {template && basis && !basis.templateUnavailable && <Form form={form} layout="vertical" disabled={locked || !basis.editable}
      onValuesChange={() => state.setDirty(true)} onFinish={values => { void state.save(values).catch(() => undefined); }}>
      <CapabilityFields template={template} tools={basis.template!.capabilities} current={basis.current} users={basis.users} roles={basis.roles} disabled={locked || !basis.editable} />
      <div className={styles.actions}><SaveButton form={form} label={text("保存配置", "Save configuration")} disabled={locked || !basis.editable || !state.dirty} onSave={state.save} /></div>
    </Form>}
    {basis?.current?.enabled && <ListSection title={text("停止使用", "Stop new work")}>
      <p className={styles.note}>{text("停用保留当前分配和限制，阻止新的使用；已发出的操作仍按原编号核对。", "Disabling retains assignments and restrictions and stops new work. Existing operations remain subject to original-result checks.")}</p>
      <ConfirmAction label={text("停用此能力", "Disable capability")}
        confirmLabel={state.dirty ? text("放弃草稿并停用", "Discard draft and disable") : text("确认停用", "Confirm disable")} disabled={locked}
        onConfirm={() => state.save(form.getFieldsValue(true), true)} />
    </ListSection>}
  </div>;
}
function CapabilityManagement({ journalKey }: { journalKey: string }) {
  const context = useCoreSession(), [params, setParams] = useSearchParams(), text = useText();
  const coreId = params.get("core") ?? "";
  const reference = CoreAiPresetReferenceSchema.safeParse({ coreId, presetId: params.get("preset"), templateVersion: params.get("version") });
  const detailed = params.has("preset") || params.has("version");
  const cores = context.error ? [] : context.data?.assignable ?? [];
  const { assistants = [], businessNames } = useAgentWorkspaceControls();
  const templates = params.get("view") === "templates";
  const roles = params.get("view") === "roles" && assistants.length > 0;
  if (detailed) return <div className={styles.stack}>
    <div className={styles.actions}><Button onClick={() => setParams({})}>{text("返回能力列表", "Back to capabilities")}</Button></div>
    {reference.success ? <CapabilityEditor key={JSON.stringify(reference.data)} reference={reference.data} journalKey={journalKey} />
      : <Result status="error" title={text("工作能力链接无效", "Invalid capability link")} />}
  </div>;
  return <div className={styles.stack}>
    <RecoveryNotice journalKey={journalKey} />
    <Tabs className="uxd-section-tabs" activeKey={roles ? "roles" : templates ? "templates" : "configurations"} destroyOnHidden
      onChange={view => setParams(view === "templates" ? { view, ...(coreId ? { core: coreId } : {}) } : view === "roles" ? { view } : {})}
      items={[
        ...(assistants.length ? [{ key: "roles", label: text("岗位助手", "Assistants"), children: <div className={styles.stack}>
          <p className={styles.note}>{text("下列岗位按本人可见技能展示。请通过标准模板及已有配置管理适用人员、角色和模型范围。",
            "Roles reflect the skills visible to you. Use templates and configurations to manage assignments and model access.")}</p>
          {assistants.map(role => <ListSection key={role.id} title={role.name}>
            <p className={styles.note}>{role.description}</p>
            {role.skills.map(skill => {
              const version = skill.configuration?.templateVersion;
              return <div key={JSON.stringify([skill.coreId, skill.id, version])} className={styles.actions}>
                <span>{businessNames?.[skill.coreId] ?? skill.coreId} · {skill.id}</span>
                {version && cores.some(core => core.id === skill.coreId)
                  ? <Button onClick={() => setParams({ core: skill.coreId, preset: skill.id, version })}>{text("查看配置", "View configuration")}</Button>
                  : <span>{version ? text("当前不可管理", "Not manageable") : text("仅预览", "Preview only")}</span>}
              </div>;
            })}
          </ListSection>)}
        </div> }] : []),
        { key: "configurations", label: text("已有配置", "Existing configurations"),
          children: <ConfigurationDirectory names={new Map(cores.map(core => [core.id, core.name]))} onOpenTemplates={() => setParams({ view: "templates", ...(cores[0]?.id ? { core: cores[0].id } : {}) })} /> },
        { key: "templates", label: text("标准模板", "Standard templates"), children: <div className={styles.stack}>
          <div className={styles.selector}>
            <label htmlFor="agent-capability-core">{text("业务应用", "Business application")}</label>
            <Select id="agent-capability-core" aria-label={text("业务应用", "Business application")} value={coreId || undefined}
              placeholder={text("选择业务应用", "Choose an application")} loading={context.isPending}
              options={cores.map(core => ({ value: core.id, label: core.name }))} onChange={value => setParams({ view: "templates", core: value })} />
          </div>
          <QueryState loading={context.isPending} error={context.error} onRetry={() => context.refetch()}>
            {coreId && cores.some(core => core.id === coreId) ? <TemplateDirectory key={coreId} coreId={coreId} />
              : <EmptyScene compact scene="empty" title={!cores.length
                ? text("当前没有可管理的业务应用。", "There are no applications you can manage.")
                : text("选择业务应用，查看其标准工作能力。", "Choose an application to view its standard capabilities.")} />}
          </QueryState>
        </div> },
      ]} />
  </div>;
}
export function AgentCapabilitiesPage() {
  const { user, tenant, sessionVerified } = useAdminSession(), runtime = useAdminRuntime(), text = useText();
  if (!sessionVerified || !canManageAgentCapabilities(user) || !tenant?.tenantId || !user)
    return <Result status="403" title="403" />;
  return <><PageHeading title={text("工作能力管理", "Work capability management")} brandName={resolveAdminBrandName(tenant, user)} />
    <CapabilityManagement key={JSON.stringify([runtime.currentSessionEpoch(), tenant.tenantId, user.id])} journalKey={recoveryKey(tenant.tenantId, user.id)} />
  </>;
}
