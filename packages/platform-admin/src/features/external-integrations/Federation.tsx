/** 联邦管理只呈现受权摘要。新版本重新提交秘密，不从列表恢复私钥或按邮箱合并身份。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Tag } from "antd";
import { useNavigate } from "react-router-dom";
import type { FederationOverview, FederationProviderSummary } from "@rental-os/platform-contracts/federation";
import { FederationProviderDefinitionSchema, isFederationSocialProvider, type FederationProtocol } from "@rental-os/core-contracts/federation";
import { Alert, Button, ConfirmAction, Form, FormSection, Input, Result, SaveButton, Select, Table, Tabs } from "../../components/ui";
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
function ProviderEditor({ row, social, onSaved, onClose }: { row?: FederationProviderSummary; social: boolean; onSaved(): Promise<void>; onClose(): void }) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), command = useExternalCommand(), [form] = Form.useForm<ProviderForm>();
  const protocol = Form.useWatch("protocol", form) ?? row?.protocol ?? (social ? "google" : "oidc"), [dirty, setDirty] = useState(false);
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
    {row && <Alert type="info" title={text("发布新配置版本", "Publish a new configuration version")}
      description={text("原秘密不回显，请重新提供完整配置。发行者不得变更；旧登录流程随发布失效。", "Secrets are never returned. Provide the complete configuration again. The issuer must remain unchanged; existing login flows expire.")} />}
    <Form name="external-federation-provider" form={form} layout="vertical" disabled={command.locked}
      initialValues={{ name: row?.name ?? "", protocol: row?.protocol ?? (social ? "google" : "oidc"), sessionSeconds: row?.sessionSeconds ?? 900,
        metadataExpiresAt: new Date(Date.now() + (social ? 179 : 7) * 86400000).toISOString(), issuer: row?.issuer, entityId: row?.issuer, previousCertificateUntil: null }}
      onValuesChange={() => setDirty(true)} onFinish={values => { void save(values).catch(() => undefined); }} scrollToFirstError>
      <div className={styles.grid}>{field("name", text("提供方名称", "Provider name"))}
        <Form.Item name="protocol" label={text("登录方式", "Sign-in method")}><Select disabled={Boolean(row)} options={social
          ? [{ value: "google", label: "Google" }, { value: "apple", label: "Apple" }, { value: "wechat", label: text("微信网站登录", "WeChat website login") }, { value: "github", label: "GitHub" }]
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
function LoginPolicy({ overview, onSaved }: { overview: FederationOverview; onSaved(): Promise<void> }) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), command = useExternalCommand(), [form] = Form.useForm<{ password: "allowed" | "maintainers_only"; maintainers: string }>();
  const save = (values: { password: "allowed" | "maintainers_only"; maintainers: string }) => command.run(() => api.saveLoginPolicy({ revision: overview.policy.revision,
    password: values.password, recoveryUserIds: values.maintainers.split(/\r?\n/u).map(value => value.trim()).filter(Boolean) }), onSaved);
  return <FormSection title={text("密码与维护恢复", "Password and maintenance recovery")}
    description={text("仅企业登录模式会撤销现有普通成员会话。维护者仍须原密码，最多登记5人。", "Enterprise-only mode revokes existing ordinary member sessions. Up to five registered maintainers may recover with their original passwords.")}>
    <CommandError value={command.error} /><Form name="external-login-policy" form={form} layout="vertical" disabled={command.locked}
      initialValues={{ password: overview.policy.password, maintainers: overview.policy.recoveryUserIds.join("\n") }} onFinish={values => { void save(values).catch(() => undefined); }}>
      <Form.Item name="password" label={text("本地密码政策", "Local password policy")}><Select options={[
        { value: "allowed", label: text("保留普通密码登录", "Allow ordinary password sign-in") }, { value: "maintainers_only", label: text("成员使用企业登录，维护者显式恢复", "Enterprise sign-in with explicit maintainer recovery") }]} /></Form.Item>
      <Form.Item name="maintainers" label={text("维护者账号编号，每行一个", "Maintainer account IDs, one per line")} rules={[{ required: true }]}><Input.TextArea rows={3} /></Form.Item>
      <SaveButton form={form} pending={command.busy} disabled={command.uncertain} label={text("保存登录政策", "Save sign-in policy")} onSave={save} />
    </Form></FormSection>;
}
export function FederationManagement({ initialKind = "enterprise" }: { initialKind?: "enterprise" | "social" } = {}) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), runtime = useAdminRuntime(), command = useExternalCommand(), navigate = useNavigate();
  const [editor, setEditor] = useState<FederationProviderSummary | "new">(), [policy, setPolicy] = useState(false), [cursors, setCursors] = useState<string[]>([]);
  const [kind, setKind] = useState(initialKind), social = kind === "social";
  const epoch = runtime.currentSessionEpoch();
  const overview = useQuery({ queryKey: ["external", epoch, "federation"], queryFn: ({ signal }) => api.federation(signal), refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const bindings = useQuery({ queryKey: ["external", epoch, "bindings", cursors.at(-1)], queryFn: ({ signal }) => api.bindings(signal, cursors.at(-1)), meta: { liveRefresh: false } });
  const refresh = async () => { await overview.refetch({ throwOnError: true }); await bindings.refetch({ throwOnError: true }); };
  const providers = (overview.data?.items ?? []).filter(row => isFederationSocialProvider(row.protocol) === social);
  const enabled = providers.filter(row => row.enabled).length;
  if (editor) return <ProviderEditor row={editor === "new" ? undefined : editor} social={social} onClose={() => setEditor(undefined)} onSaved={async () => { setEditor(undefined); await refresh(); }} />;
  return <div className={styles.stack}><CommandError value={command.error} />
    <Tabs activeKey={kind} onChange={value => setKind(value === "social" ? "social" : "enterprise")} items={[
      { key: "social", label: text("第三方登录", "Social sign-in") }, { key: "enterprise", label: text("企业单点登录", "Enterprise SSO") }]} />
    {social && <p className={styles.note}>{text(`已启用 ${enabled}/3；仅租户专用登录链接展示。每种平台同时启用一个应用，本地密码登录保持。`, `${enabled}/3 enabled. Available only on tenant-specific sign-in links, with one active app per provider. Local password sign-in remains available.`)}</p>}
    <p className={styles.note}>{text("平台停用立即撤销本地会话；外部IdP停用在下次认证或最长15分钟绝对期限生效。平台登出不等于退出IdP。", "Platform disablement revokes local sessions immediately. IdP disablement applies at the next authentication or within the 15-minute absolute session limit. Signing out here does not sign out of the IdP.")}</p>
    <QueryState loading={overview.isPending} error={overview.error} onRetry={refresh}>
      <Table<FederationProviderSummary> rowKey="id" pagination={false} dataSource={providers} toolbar={<div className={styles.actions}>
        <Button type="primary" onClick={() => setEditor("new")} disabled={providers.length >= (social ? 8 : 5)}>{text("添加登录提供方", "Add sign-in provider")}</Button>
        {!social && <Button onClick={() => setPolicy(value => !value)}>{text("登录政策", "Sign-in policy")}</Button>}
        <Button onClick={() => navigate("/settings/enterprise-login")}>{text("绑定本人账号", "Bind my account")}</Button>
      </div>} columns={[{ title: text("提供方", "Provider"), render: (_, row) => <>{row.name}<p className={styles.note}>{row.protocol.toUpperCase()} · v{row.version}</p></> },
        { title: text("可信发行者", "Trusted issuer"), render: (_, row) => <p className={styles.value}>{row.issuer}</p> },
        { title: text("回调地址", "Callback URL"), render: (_, row) => <p className={styles.value}>{row.callbackUrl}</p> },
        { title: text("状态", "Status"), render: (_, row) => <Tag color={row.enabled ? "success" : "default"}>{text(row.enabled ? "已启用" : "已停用", row.enabled ? "Enabled" : "Disabled")}</Tag> },
        { title: text("操作", "Actions"), render: (_, row) => <div className={styles.actions}><Button type="link" onClick={() => setEditor(row)}>{text("更新配置", "Update configuration")}</Button>
          <ConfirmAction tone="neutral" label={text(row.enabled ? "停用" : "启用", row.enabled ? "Disable" : "Enable")} disabled={command.locked
            || social && !row.enabled && (enabled >= 3 || providers.some(other => other.enabled && other.protocol === row.protocol))}
            onConfirm={() => command.run(() => api.enableFederation(row, !row.enabled), refresh)} /></div> }]} />
      {!social && policy && overview.data && <LoginPolicy key={overview.data.policy.revision} overview={overview.data} onSaved={refresh} />}
    </QueryState>
    <QueryState loading={bindings.isPending} error={bindings.error} onRetry={refresh}><FormSection title={text("已验证的账号绑定", "Verified account bindings")}>
      <Table rowKey="id" pagination={false} dataSource={bindings.data?.items ?? []} columns={[
        { title: text("成员账号", "Member account"), dataIndex: "userId" }, { title: text("提供方", "Provider"), render: (_, row) => overview.data?.items.find(provider => provider.id === row.providerId)?.name ?? row.providerId },
        { title: text("状态", "Status"), render: (_, row) => text(row.enabled ? "有效" : "已撤销", row.enabled ? "Active" : "Revoked") },
        { title: text("操作", "Actions"), render: (_, row) => <ConfirmAction tone="neutral" label={text(row.enabled ? "撤销绑定" : "恢复原绑定", row.enabled ? "Revoke binding" : "Restore binding")}
          disabled={command.locked} onConfirm={() => command.run(() => api.bindingAction(row.id, row.revision, row.enabled ? "revoke" : "restore"), refresh)} /> }
      ]} /><Pager next={bindings.data?.nextCursor} previous={cursors.length > 0} onPrevious={() => setCursors(value => value.slice(0, -1))}
        onNext={() => { if (bindings.data?.nextCursor) setCursors(value => [...value, bindings.data!.nextCursor!]); }} />
    </FormSection></QueryState></div>;
}
/** 只选装登录能力的宿主入口，不展示未安装的服务身份/Webhook管理。 */
export function FederationSettingsPage() {
  const session = useAdminSession(), text = useExternalText();
  if (!session.sessionVerified || !canManageExternalIntegrations(session.user))
    return <Result status="403" title={text("需要本租户集成管理权限", "Tenant integration management permission required")} />;
  const loginUrl = new URL(`/login/${encodeURIComponent(session.tenant!.tenantCode)}`, window.location.origin).href;
  return <div className={styles.stack}><PageHeading brandName={resolveAdminBrandName(session.tenant, session.user)} title={text("登录设置", "Sign-in settings")} />
    <FormSection title={text("租户专用登录链接", "Tenant sign-in link")}><Input readOnly value={loginUrl} aria-label={text("租户专用登录链接", "Tenant sign-in link")} /></FormSection>
    <FederationManagement initialKind="social" /></div>;
}
