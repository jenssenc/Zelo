/** 联邦管理只呈现受权摘要。新版本重新提交秘密，不从列表恢复私钥或按邮箱合并身份。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Building2, ChevronRight, Info, Link2, MessageSquare, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import type { FederationOverview, FederationProviderSummary } from "@rental-os/platform-contracts/federation";
import { FederationProviderDefinitionSchema, isFederationSocialProvider, type FederationProtocol } from "@rental-os/core-contracts/federation";
import { Alert, App, Button, ConfirmAction, CopyButton, DataTableStatus, Form, FormSection, Input, Result, SaveButton, Select, Table, Tabs } from "../../components/ui";
import { PageHeading, QueryState } from "../../shell";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { resolveAdminBrandName } from "../../app/branding";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { canManageExternalIntegrations, useExternalIntegrationsApi } from "./client";
import { CommandError, EditorBack, ExpiryField, NumericField, Pager, useExternalCommand, useExternalText } from "./shared";
import styles from "./ExternalIntegrations.module.css";

type ProviderForm = { name: string; protocol: FederationProtocol; sessionSeconds: number; metadataExpiresAt: string;
  issuer: string; clientId: string; clientSecret: string; entityId: string; entryPoint: string; metadataSource: string;
  certificates: string; spPrivateKey: string; spCertificate: string; previousCertificateUntil: string | null;
  teamId: string; keyId: string; privateKey: string };

const SOCIAL_PLATFORM_LABELS: Record<string, [string, string]> = {
  wechat: ["微信开放平台", "WeChat Open Platform"],
  google: ["Google Cloud", "Google Cloud"],
  apple: ["Apple Developer", "Apple Developer"],
  github: ["GitHub Apps", "GitHub Apps"],
};

const PROTOCOL_LABELS: Record<string, [string, string]> = {
  oidc: ["OIDC", "OIDC"],
  saml: ["SAML 2.0", "SAML 2.0"],
  wechat: ["微信网站登录", "WeChat website login"],
  google: ["Google", "Google"],
  apple: ["Apple", "Apple"],
  github: ["GitHub", "GitHub"],
};

function ProviderEditor({ row, initialKind, onSaved, onClose }: { row?: FederationProviderSummary; initialKind: "enterprise" | "social"; onSaved(): Promise<void>; onClose(): void }) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), command = useExternalCommand(), [form] = Form.useForm<ProviderForm>();
  const [kind, setKind] = useState<"enterprise" | "social">(row ? (isFederationSocialProvider(row.protocol) ? "social" : "enterprise") : initialKind);
  const social = kind === "social";
  const protocol = Form.useWatch("protocol", form) ?? row?.protocol ?? (social ? "wechat" : "oidc"), [dirty, setDirty] = useState(false);
  const required = [{ required: true, message: text("请填写此项", "This field is required") }];
  const field = (name: keyof ProviderForm, label: string, secret = false, multiline = false) => <Form.Item name={name} label={label} rules={required}>
    {multiline ? <Input.TextArea rows={4} autoComplete="off" spellCheck={false} maxLength={32768} /> : secret ? <Input.Password autoComplete="new-password" /> : <Input autoComplete="off" />}</Form.Item>;
  const save = (values: ProviderForm) => command.run(() => {
    const base = { name: values.name, protocol: values.protocol, sessionSeconds: values.sessionSeconds, metadataExpiresAt: values.metadataExpiresAt };
    const definition = FederationProviderDefinitionSchema.parse(values.protocol === "apple"
      ? { ...base, clientId: values.clientId, teamId: values.teamId, keyId: values.keyId, privateKey: values.privateKey }
      : isFederationSocialProvider(values.protocol) ? { ...base, clientId: values.clientId, clientSecret: values.clientSecret }
      : values.protocol === "oidc" ? { ...base, issuer: values.issuer, clientId: values.clientId, clientSecret: values.clientSecret }
      : { ...base, entityId: values.entityId, entryPoint: values.entryPoint, metadataSource: values.metadataSource,
        idpCertificates: values.certificates.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/gu) ?? [],
        spPrivateKey: values.spPrivateKey, spCertificate: values.spCertificate, previousCertificateUntil: values.previousCertificateUntil ?? null });
    return api.saveFederation(definition, row);
  }, async () => { form.resetFields(); setDirty(false); await onSaved(); });
  return <div className={styles.stack}><UnsavedChangesGuard dirty={dirty} busy={command.busy} /><CommandError value={command.error} />
    {row && <Alert type="info" showIcon title={text("发布新配置版本", "Publish a new configuration version")}
      description={text("原秘密不回显，请重新提供完整配置。发行者不得变更；旧登录流程随发布失效。", "Secrets are never returned. Provide the complete configuration again. The issuer must remain unchanged; existing login flows expire.")} />}
    {!row && <div className={styles.actions}>
      <Button type={!social ? "primary" : "default"} onClick={() => { setKind("enterprise"); form.setFieldValue("protocol", "oidc"); }}>{text("企业单点登录", "Enterprise SSO")}</Button>
      <Button type={social ? "primary" : "default"} onClick={() => { setKind("social"); form.setFieldValue("protocol", "wechat"); }}>{text("第三方登录", "Social sign-in")}</Button>
    </div>}
    <Form name="external-federation-provider" form={form} layout="vertical" disabled={command.locked}
      initialValues={{ name: row?.name ?? "", protocol: row?.protocol ?? (social ? "wechat" : "oidc"), sessionSeconds: row?.sessionSeconds ?? 900,
        metadataExpiresAt: new Date(Date.now() + (social ? 179 : 7) * 86400000).toISOString(), issuer: row?.issuer, entityId: row?.issuer, previousCertificateUntil: null }}
      onValuesChange={() => setDirty(true)} onFinish={values => { void save(values).catch(() => undefined); }} scrollToFirstError>
      <div className={styles.grid}>{field("name", text("提供方名称", "Provider name"))}
        <Form.Item name="protocol" label={text("登录方式", "Sign-in method")}><Select disabled={Boolean(row)} options={social
          ? [{ value: "wechat", label: text("微信网站登录", "WeChat website login") }, { value: "google", label: "Google" }, { value: "apple", label: "Apple" }, { value: "github", label: "GitHub" }]
          : [{ value: "oidc", label: "OpenID Connect" }, { value: "saml", label: "SAML 2.0" }]} /></Form.Item>
        <NumericField name="sessionSeconds" label={text("会话绝对期限（秒）", "Absolute session duration (seconds)")} min={60} max={900} />
        <ExpiryField name="metadataExpiresAt" label={social ? text("配置复核到期时间", "Configuration review expiry") : text("元数据核定到期时间", "Verified metadata expiry")} maxDays={social ? 180 : 30} /></div>
      <FormSection title={text("可信提供方配置", "Trusted provider configuration")}>
        {isFederationSocialProvider(protocol) ? <>{field("clientId", protocol === "apple" ? "Services ID" : protocol === "wechat" ? "AppID" : "Client ID")}
          {protocol === "apple" ? <>{field("teamId", "Team ID")}{field("keyId", "Key ID")}{field("privateKey", text("私钥（.p8）", "Private key (.p8)"), true, true)}</>
            : field("clientSecret", protocol === "wechat" ? "AppSecret" : "Client secret", true)}
          <p className={styles.note}>{text("保存后将回调地址登记到第三方应用，再启用。原成员需先在账号绑定页验证身份；不会按邮箱自动创建或合并账号。", "Save, register the callback URL with your provider, then enable. Existing members must bind their identities first; email never creates or merges accounts.")}</p>
        </> : protocol === "oidc" ? <>{field("issuer", text("发行者地址", "Issuer URL"))}{field("clientId", "Client ID")}{field("clientSecret", "Client secret", true)}</>
          : <>{field("entityId", "IdP entityID")}{field("entryPoint", text("IdP登录地址", "IdP sign-in URL"))}
            {field("metadataSource", text("可信元数据地址", "Trusted metadata URL"))}{field("certificates", text("IdP签名证书（PEM，最多两张）", "IdP signing certificates (PEM, at most two)"), false, true)}
            {field("spCertificate", text("SP签名证书（PEM）", "SP signing certificate (PEM)"), false, true)}
            {field("spPrivateKey", text("SP签名私钥（PEM）", "SP signing private key (PEM)"), true, true)}
            <ExpiryField name="previousCertificateUntil" label={text("旧证书过渡截止（可选，最多24小时）", "Old certificate overlap deadline (optional, at most 24 hours)")} maxDays={1} optional /></>}
      </FormSection><div className={styles.actions}><SaveButton form={form} pending={command.busy} disabled={command.uncertain}
        label={social ? text("保存配置", "Save configuration") : text("核验并保存配置", "Verify and save configuration")} onSave={save} /><EditorBack dirty={dirty} busy={command.busy} onClose={onClose} /></div>
    </Form></div>;
}

function LoginPolicy({ overview, disabled = false, onDirtyChange, onSaved }: {
  overview: FederationOverview;
  disabled?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved(): Promise<void>;
}) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), command = useExternalCommand(), [form] = Form.useForm<{ password: "allowed" | "maintainers_only"; maintainers: string }>();
  const [dirty, setDirty] = useState(false);
  const save = (values: { password: "allowed" | "maintainers_only"; maintainers: string }) => command.run(() => api.saveLoginPolicy({ revision: overview.policy.revision,
    password: values.password, recoveryUserIds: values.maintainers.split(/\r?\n/u).map(value => value.trim()).filter(Boolean) }), async () => {
    setDirty(false);
    onDirtyChange?.(false);
    await onSaved();
  });
  return <FormSection title={text("密码与维护恢复", "Password and maintenance recovery")}
    description={text("仅企业登录模式会撤销现有普通成员会话。维护者仍须原密码，最多登记5人。", "Enterprise-only mode revokes existing ordinary member sessions. Up to five registered maintainers may recover with their original passwords.")}>
    <UnsavedChangesGuard dirty={dirty} busy={command.busy} />
    <CommandError value={command.error} /><Form name="external-login-policy" form={form} layout="vertical" disabled={disabled || command.locked}
      initialValues={{ password: overview.policy.password, maintainers: overview.policy.recoveryUserIds.join("\n") }}
      onValuesChange={() => { setDirty(true); onDirtyChange?.(true); }}
      onFinish={values => { void save(values).catch(() => undefined); }}>
      <Form.Item name="password" label={text("本地密码政策", "Local password policy")}><Select options={[
        { value: "allowed", label: text("保留普通密码登录", "Allow ordinary password sign-in") }, { value: "maintainers_only", label: text("成员使用企业登录，维护者显式恢复", "Enterprise sign-in with explicit maintainer recovery") }]} /></Form.Item>
      <Form.Item name="maintainers" label={text("维护者账号编号，每行一个", "Maintainer account IDs, one per line")} rules={[{ required: true }]}><Input.TextArea rows={3} /></Form.Item>
      <SaveButton form={form} pending={command.busy} disabled={disabled || command.uncertain} label={text("保存登录政策", "Save sign-in policy")} onSave={save} />
    </Form></FormSection>;
}

export function FederationManagement({ initialKind = "enterprise", loginUrl, tenantName }: {
  initialKind?: "enterprise" | "social";
  loginUrl?: string;
  tenantName?: string;
} = {}) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), runtime = useAdminRuntime(), command = useExternalCommand();
  const { modal } = App.useApp();
  const [tab, setTab] = useState<"providers" | "policy" | "bindings">("providers");
  const [editor, setEditor] = useState<FederationProviderSummary | "new">(), [cursors, setCursors] = useState<string[]>([]);
  const [policyDirty, setPolicyDirty] = useState(false);
  const epoch = runtime.currentSessionEpoch();
  const overview = useQuery({ queryKey: ["external", epoch, "federation"], queryFn: ({ signal }) => api.federation(signal), refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const bindings = useQuery({ queryKey: ["external", epoch, "bindings", cursors.at(-1)], queryFn: ({ signal }) => api.bindings(signal, cursors.at(-1)), meta: { liveRefresh: false } });
  const refresh = async () => { await overview.refetch({ throwOnError: true }); await bindings.refetch({ throwOnError: true }); };
  const staleOverview = Boolean(overview.error && overview.data);
  const staleBindings = Boolean(bindings.error && bindings.data);
  const allProviders = overview.data?.items ?? [];
  const ssoProviders = allProviders.filter(row => !isFederationSocialProvider(row.protocol));
  const socialProviders = allProviders.filter(row => isFederationSocialProvider(row.protocol));
  const enabledSocial = socialProviders.filter(row => row.enabled).length;

  if (editor) return <ProviderEditor row={editor === "new" ? undefined : editor} initialKind={initialKind} onClose={() => setEditor(undefined)} onSaved={async () => { setEditor(undefined); await refresh(); }} />;

  const renderProviderTable = (rows: FederationProviderSummary[], social: boolean) => (
    <Table<FederationProviderSummary>
      rowKey="id"
      pagination={false}
      sorting={false}
      dataSource={rows}
      columns={[
        {
          title: text("提供方", "Provider"),
          render: (_, row) => {
            const label = PROTOCOL_LABELS[row.protocol];
            return <div className={styles.providerCell}>
              <span className="uxd-symbol" data-tone={social && row.protocol === "wechat" ? "jade" : undefined} aria-hidden="true">
                {social ? <MessageSquare size={17} /> : <Building2 size={17} />}
              </span>
              <div className={styles.providerCopy}>
                <strong>{row.name}</strong>
                <span>{label ? text(label[0], label[1]) : row.protocol.toUpperCase()}</span>
              </div>
            </div>;
          }
        },
        {
          title: social ? text("应用平台", "Platform") : text("可信发行者", "Trusted issuer"),
          render: (_, row) => {
            const platform = SOCIAL_PLATFORM_LABELS[row.protocol];
            return <span className={styles.issuerText}>{social && platform ? text(platform[0], platform[1]) : row.issuer}</span>;
          }
        },
        {
          title: text("回调地址", "Callback URL"),
          render: (_, row) => <CopyButton value={row.callbackUrl} label={text("复制", "Copy")} iconOnly={false} />
        },
        {
          title: text("状态", "Status"),
          render: (_, row) => <DataTableStatus variant="soft" tone={row.enabled ? "success" : "neutral"}>
            {text(row.enabled ? "已启用" : "已停用", row.enabled ? "Enabled" : "Disabled")}
          </DataTableStatus>
        },
        {
          title: text("操作", "Actions"),
          render: (_, row) => <div className={styles.tableActionRow}>
            <Button type="link" size="small" style={{ paddingInline: 0 }} disabled={staleOverview || command.locked} onClick={() => setEditor(row)}>{text("更新配置", "Update config")}</Button>
            <span className={styles.actionPipe} aria-hidden="true" />
            <ConfirmAction tone="neutral" label={text(row.enabled ? "停用" : "启用", row.enabled ? "Disable" : "Enable")}
              disabled={staleOverview || command.locked || (social && !row.enabled && (enabledSocial >= 3 || socialProviders.some(other => other.enabled && other.protocol === row.protocol)))}
              onConfirm={() => command.run(() => api.enableFederation(row, !row.enabled), refresh)} />
          </div>
        }
      ]}
    />
  );

  const policyAllowed = (overview.data?.policy.password ?? "allowed") === "allowed";
  const loginPath = loginUrl ? (() => { try { return new URL(loginUrl).pathname; } catch { return undefined; } })() : undefined;
  const switchTab = (next: "providers" | "policy" | "bindings") => {
    if (next === tab) return;
    if (tab === "policy" && policyDirty) {
      modal.confirm({
        title: text("放弃尚未保存的登录政策修改？", "Discard unsaved sign-in policy changes?"),
        content: text("当前登录政策草稿尚未保存，切换分区将丢失这些修改。", "Your sign-in policy draft has not been saved. Switching sections will discard these edits."),
        okText: text("放弃并切换", "Discard and switch"),
        cancelText: text("继续编辑", "Continue editing"),
        onOk: () => { setPolicyDirty(false); setTab(next); },
      });
      return;
    }
    setTab(next);
  };

  return <div className={styles.ssoPage}>
    <div className={styles.ssoTabBar}>
      <Tabs className="uxd-section-tabs" aria-label={text("登录设置分区", "Sign-in settings sections")} activeKey={tab}
        onChange={key => switchTab(key as "providers" | "policy" | "bindings")}
        items={[
          { key: "providers", label: text("登录提供方", "Sign-in providers") },
          { key: "policy", label: text("登录政策", "Sign-in policy") },
          { key: "bindings", label: text("账号绑定", "Account bindings") },
        ]} />
      {tab === "providers" && <Button type="primary" icon={<Plus size={15} />}
        disabled={staleOverview || allProviders.length >= 13} onClick={() => setEditor("new")}>
        {text("添加登录提供方", "Add sign-in provider")}
      </Button>}
    </div>

    <CommandError value={command.error} />

    {tab === "providers" && <>
      {loginUrl && <div className={styles.tenantLinkBanner}>
        <span className="uxd-symbol" aria-hidden="true"><Link2 size={18} /></span>
        <div className={styles.tenantLinkCopy}>
          <strong>{text("租户专用登录链接", "Tenant sign-in link")}</strong>
          <span>{tenantName || loginUrl}</span>
        </div>
        <div className={styles.tenantLinkActions}>
          {loginPath && <Link to={loginPath} className={styles.loginEntryLink}>
            <span>{text("查看登录页", "View sign-in page")}</span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>}
          <CopyButton value={loginUrl} label={text("复制链接", "Copy link")} iconOnly={false} />
        </div>
      </div>}

      <QueryState loading={overview.isPending} error={overview.error} onRetry={refresh}>
        {staleOverview && <Alert type="warning" showIcon
          title={text("当前展示的是上次读取的登录配置快照，已锁定修改", "Showing the last loaded sign-in snapshot; edits are locked")}
          description={text("最新配置刷新失败，请先重新读取并确认当前配置后再新增、编辑或切换启停。", "Refreshing the latest configuration failed. Reload and verify current settings before making changes.")}
          action={<Button size="small" onClick={() => void refresh()}>{text("重新读取", "Reload")}</Button>} />}
        <section className={styles.ssoSection} aria-label={text("企业单点登录", "Enterprise SSO")}>
          <div className={styles.ssoSectionHead}>
            <Building2 size={16} aria-hidden="true" />
            <h3>{text("企业单点登录", "Enterprise SSO")}</h3>
            <span>{text(`${ssoProviders.length} 个提供方`, `${ssoProviders.length} providers`)}</span>
          </div>
          {renderProviderTable(ssoProviders, false)}
        </section>

        <section className={styles.ssoSection} aria-label={text("第三方登录", "Social sign-in")}>
          <div className={styles.ssoSectionHead}>
            <MessageSquare size={16} aria-hidden="true" />
            <h3>{text("第三方登录", "Social sign-in")}</h3>
            <span>{text(`${socialProviders.length} 个提供方`, `${socialProviders.length} providers`)}</span>
          </div>
          {renderProviderTable(socialProviders, true)}
        </section>

        <div className={styles.bindingFooter}>
          <p className={styles.bindingNotice}>
            <Info size={14} aria-hidden="true" />
            <span>{text("成员须先验证并绑定本人账号，邮箱相同不会自动合并。", "Members must verify and bind their accounts first. Matching emails never merge automatically.")}</span>
          </p>
          <Link to="/settings/enterprise-login" className={styles.loginEntryLink}>
            <span>{text("绑定本人账号", "Bind my account")}</span>
            <ChevronRight size={14} aria-hidden="true" />
          </Link>
        </div>

        <div className={styles.localPolicyBar}>
          <strong>{text("本地密码登录", "Local password sign-in")}</strong>
          <DataTableStatus variant="soft" tone={policyAllowed ? "neutral" : "warning"}>
            {policyAllowed ? text("已保留", "Retained") : text("仅维护者恢复", "Maintainer recovery only")}
          </DataTableStatus>
          <span>{policyAllowed
            ? text("成员仍可使用原密码登录。", "Members can continue signing in with local passwords.")
            : text("普通成员须使用企业登录，已登记维护者可显式恢复。", "Ordinary members must use enterprise sign-in; registered maintainers may recover.")}</span>
        </div>
      </QueryState>
    </>}

    {tab === "policy" && <QueryState loading={overview.isPending} error={overview.error} onRetry={refresh}>
      {overview.data && <div className={styles.stack}>
        {staleOverview && <Alert type="warning" showIcon
          title={text("当前展示的是上次读取的登录政策快照，已锁定保存", "Showing the last loaded sign-in policy snapshot; saving is locked")}
          description={text("最新策略修订刷新失败，请重新读取后再修改并保存。", "Refreshing the latest policy revision failed. Reload before editing and saving.")}
          action={<Button size="small" onClick={() => void refresh()}>{text("重新读取", "Reload")}</Button>} />}
        <p className={styles.note}>{text("平台停用立即撤销本地会话；外部IdP停用在下次认证或最长15分钟绝对期限生效。平台登出不等于退出IdP。", "Platform disablement revokes local sessions immediately. IdP disablement applies at the next authentication or within the 15-minute absolute session limit. Signing out here does not sign out of the IdP.")}</p>
        <LoginPolicy key={overview.data.policy.revision} overview={overview.data} disabled={staleOverview} onDirtyChange={setPolicyDirty} onSaved={refresh} />
      </div>}
    </QueryState>}

    {tab === "bindings" && <QueryState loading={bindings.isPending} error={bindings.error} onRetry={refresh}>
      {staleBindings && <Alert type="warning" showIcon
        title={text("当前展示的是上次读取的账号绑定快照，已锁定撤销与恢复", "Showing the last loaded account bindings snapshot; actions are locked")}
        description={text("最新绑定列表刷新失败，请重新读取后再操作。", "Refreshing account bindings failed. Reload before revoking or restoring bindings.")}
        action={<Button size="small" onClick={() => void refresh()}>{text("重新读取", "Reload")}</Button>} />}
      <FormSection title={text("已验证的账号绑定", "Verified account bindings")}>
        <Table rowKey="id" pagination={false} dataSource={bindings.data?.items ?? []} columns={[
          { title: text("成员账号", "Member account"), dataIndex: "userId" },
          { title: text("提供方", "Provider"), render: (_, row) => allProviders.find(provider => provider.id === row.providerId)?.name ?? row.providerId },
          { title: text("状态", "Status"), render: (_, row) => <DataTableStatus variant="soft" tone={row.enabled ? "success" : "neutral"}>{text(row.enabled ? "有效" : "已撤销", row.enabled ? "Active" : "Revoked")}</DataTableStatus> },
          { title: text("操作", "Actions"), render: (_, row) => <ConfirmAction tone="neutral" label={text(row.enabled ? "撤销绑定" : "恢复原绑定", row.enabled ? "Revoke binding" : "Restore binding")}
            disabled={staleBindings || command.locked} onConfirm={() => command.run(() => api.bindingAction(row.id, row.revision, row.enabled ? "revoke" : "restore"), refresh)} /> }
        ]} />
        <Pager next={bindings.data?.nextCursor} previous={cursors.length > 0} onPrevious={() => setCursors(value => value.slice(0, -1))}
          onNext={() => { if (bindings.data?.nextCursor) setCursors(value => [...value, bindings.data!.nextCursor!]); }} />
      </FormSection>
    </QueryState>}
  </div>;
}

/** 只选装登录能力的宿主入口，不展示未安装的服务身份/Webhook管理。 */
export function FederationSettingsPage() {
  const session = useAdminSession(), text = useExternalText();
  if (!session.sessionVerified || !canManageExternalIntegrations(session.user))
    return <Result status="403" title={text("需要本租户集成管理权限", "Tenant integration management permission required")} />;
  const loginUrl = new URL(`/login/${encodeURIComponent(session.tenant!.tenantCode)}`, window.location.origin).href;
  return <div className={styles.stack}>
    <PageHeading brandName={resolveAdminBrandName(session.tenant, session.user)} title={text("登录设置", "Sign-in settings")} />
    <FederationManagement initialKind="social" loginUrl={loginUrl} tenantName={session.tenant?.tenantName} />
  </div>;
}
