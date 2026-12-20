/** 原浏览器会话的选装联邦呈现。协议回调仅触发显式同源exchange，失败不回退密码、不自动重派。 */
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Building2, Info, Link2, MessageSquare } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { LoginRequest, PlatformLoginResponse } from "@rental-os/platform-contracts";
import type { FederationBrowserStart, FederationDiscovery } from "@rental-os/platform-contracts/federation";
import { ActionButton, Alert, Button, Form, Input, Result, SaveButton } from "../../components/ui";
import { PageHeading, QueryState } from "../../shell";
import { resolveAdminBrandName } from "../../app/branding";
import { ADMIN_DEFAULT_USER_AVATAR } from "../../app/userAvatar";
import { createExternalIntegrationsApi, useExternalIntegrationsApi } from "./client";
import { useAdminRuntime, useAdminSession, type createBrowserAdminSession } from "../../runtime";
import { CommandError, useExternalCommand, useExternalText } from "./shared";
import styles from "./ExternalIntegrations.module.css";

export interface FederationLoginPageProps {
  session: ReturnType<typeof createBrowserAdminSession>;
  onLoginStart?(result: FederationBrowserStart, tenantCode: string): void;
  tenantCode?: string; brandName: string; onSignedIn(result: PlatformLoginResponse): void;
}
/** URL仅来自已登记服务端协议开始响应；不读取query/claim提供的跳转。 */
export function continueFederation(start: FederationBrowserStart) {
  const target = new URL(start.redirect);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
  if (target.username || target.password || !(target.protocol === "https:" || target.protocol === "http:" && local)) throw new Error("federation_redirect_rejected");
  window.location.assign(target.href);
}
export function FederationLoginPage({ session, tenantCode, brandName, onSignedIn, onLoginStart }: FederationLoginPageProps) {
  const text = useExternalText(), command = useExternalCommand(false), navigate = useNavigate(), location = useLocation();
  const api = createExternalIntegrationsApi(session.runtime.request), callback = new URLSearchParams(location.search).get("federation");
  const [form] = Form.useForm<{ tenantCode: string }>(), [recoveryForm] = Form.useForm<LoginRequest>();
  const [discovery, setDiscovery] = useState<{ tenantCode: string; providers: FederationDiscovery }>(), [recovery, setRecovery] = useState(false);
  const attempt = useRef(new AbortController());
  useEffect(() => { attempt.current = new AbortController(); return () => attempt.current.abort(); }, []);
  if (!session.federation) return <Result status="403" title={text("当前宿主未启用企业登录会话", "Enterprise sign-in is not enabled for this host")} />;
  const signIn = (work: () => Promise<PlatformLoginResponse>) => command.run(async () => {
    const result = await work(); if (!attempt.current.signal.aborted) onSignedIn(result); return result;
  });
  return <div className={styles.loginStage}><main className={`${styles.login} ${styles.stack}`}>
    <h1>{brandName} · {callback ? text("登录确认", "Sign-in confirmation") : text("企业登录", "Enterprise sign-in")}</h1><CommandError value={command.error} />
    {callback === "complete" ? <><p>{text("身份提供方已返回，请完成本地登录。", "Your identity provider returned. Complete your local sign-in.")}</p>
      <ActionButton label={text("完成登录", "Complete sign-in")} disabled={command.locked} onAction={() => signIn(() => session.federation!.exchange(attempt.current.signal, tenantCode))} /></>
      : callback === "bound" ? <><Alert type="success" title={text("外部身份已绑定到原账号", "External identity bound to your existing account")} />
        <Button onClick={() => navigate("/settings/enterprise-login", { replace: true })}>{text("返回账号", "Return to account")}</Button></>
      : recovery ? <><Alert type="info" title={text("仅限明确登记的维护者", "Registered maintainers only")}
        description={text("使用原本地密码，成功与失败均沿原认证审计。", "Use your original local password. The original authentication audit applies.")} />
        <Form name="federation-recovery" form={recoveryForm} layout="vertical" disabled={command.locked} initialValues={{ tenantCode }}
          onFinish={values => { void signIn(() => session.federation!.recover(values, attempt.current.signal)).catch(() => undefined); }}>
          <Form.Item name="tenantCode" label={text("租户编码", "Tenant code")} rules={[{ required: true }]}><Input disabled={Boolean(tenantCode)} autoComplete="organization" /></Form.Item>
          <Form.Item name="account" label={text("维护者账号", "Maintainer account")} rules={[{ required: true }]}><Input autoComplete="username" /></Form.Item>
          <Form.Item name="password" label={text("原密码", "Original password")} rules={[{ required: true }]}><Input.Password autoComplete="current-password" /></Form.Item>
          <SaveButton form={recoveryForm} label={text("显式恢复登录", "Recover sign-in")} pending={command.busy} disabled={command.uncertain}
            onSave={values => signIn(() => session.federation!.recover(values, attempt.current.signal))} />
        </Form></>
      : <><Form name="federation-discovery" form={form} layout="vertical" disabled={command.locked} initialValues={{ tenantCode }}
          onValuesChange={() => setDiscovery(undefined)} onFinish={values => { void command.run(() => api.discoverFederation(values.tenantCode),
            providers => setDiscovery({ tenantCode: values.tenantCode, providers })).catch(() => undefined); }}>
          <Form.Item name="tenantCode" label={text("租户编码", "Tenant code")} rules={[{ required: true, pattern: /^[a-zA-Z0-9_-]+$/u }]}><Input disabled={Boolean(tenantCode)} maxLength={100} /></Form.Item>
          <SaveButton form={form} label={text("查找企业登录", "Find enterprise sign-in")} pending={command.busy} disabled={command.uncertain}
            onSave={values => command.run(() => api.discoverFederation(values.tenantCode), providers => setDiscovery({ tenantCode: values.tenantCode, providers }))} />
        </Form>
        {discovery && <section className={styles.stack} aria-label={text("可用登录方式", "Available sign-in methods")}>
          {!discovery.providers.items.length && <Alert type="info" title={text("未找到可用企业登录，请联系租户管理员。", "No enterprise sign-in is available. Contact your tenant administrator.")} />}
          {discovery.providers.items.map(provider => <ActionButton key={provider.id} variant="secondary" label={`${provider.name} · ${provider.protocol.toUpperCase()}`}
            disabled={command.locked} onAction={() => command.run(() => api.startFederation(discovery.tenantCode, provider.id),
              result => onLoginStart ? onLoginStart(result, discovery.tenantCode) : continueFederation(result))} />)}
        </section>}</>}
    <div className={styles.actions}>
      {!callback && <Button disabled={command.busy} onClick={() => setRecovery(value => !value)}>{text(recovery ? "企业登录" : "维护者恢复", recovery ? "Enterprise sign-in" : "Maintainer recovery")}</Button>}
      <Button disabled={command.busy} onClick={() => navigate(`${tenantCode ? `/login/${encodeURIComponent(tenantCode)}` : "/login"}?method=password`,
        { state: location.state })}>{text("本地密码入口", "Local password sign-in")}</Button>
    </div><p className={styles.note}>{text("首次使用须先由原账号明确绑定，邮箱相同不会自动合并。", "First use requires an explicit binding from your existing account. Matching email addresses never merge accounts.")}</p>
  </main></div>;
}
export function EnterpriseAccountPage() {
  const text = useExternalText(), api = useExternalIntegrationsApi(), runtime = useAdminRuntime(), session = useAdminSession(), command = useExternalCommand(false);
  const navigate = useNavigate();
  const permitted = session.sessionVerified && session.user && !session.user.isSaasAdmin;
  const providers = useQuery({ queryKey: ["external", runtime.currentSessionEpoch(), "my-federation"], enabled: Boolean(permitted && session.tenant?.tenantCode),
    queryFn: ({ signal }) => api.memberLoginProviders(signal), retry: false, meta: { liveRefresh: false } });
  if (!permitted) return <Result status="403" title={text("请使用本租户成员账号", "Use your tenant member account")} />;
  const user = session.user!;
  const tenant = session.tenant;
  const loginHref = tenant?.tenantCode ? `/login/${encodeURIComponent(tenant.tenantCode)}` : undefined;
  return <div className={styles.bindingPage}>
    <PageHeading brandName={resolveAdminBrandName(tenant, user)} title={text("登录方式", "Sign-in methods")} />
    <div className={styles.backBar}>
      <button type="button" className={styles.backLink} onClick={() => navigate("/settings/profile")}>
        <ArrowLeft size={15} aria-hidden="true" />
        <span>{text("返回个人中心", "Back to personal center")}</span>
      </button>
    </div>
    <CommandError value={command.error} />
    <header className={styles.bindingHead}>
      <h2>{text("绑定当前账号", "Bind current account")}</h2>
      <p>{text("选择企业已启用的登录方式，验证后即可用它登录这个运营账号。", "Choose a sign-in method enabled by your enterprise. After verifying, you can sign in to this operator account with it.")}</p>
    </header>

    <section className={styles.bindingCard} aria-label={text("绑定关系", "Account binding summary")}>
      <div className={styles.bindingEndpoint}>
        <img width={52} height={52} src={ADMIN_DEFAULT_USER_AVATAR} alt="" />
        <div>
          <strong>{user.displayName ?? user.id}</strong>
          <span>{[user.account, tenant?.tenantName].filter(Boolean).join(" · ")}</span>
          <small>{text("当前运营账号", "Current operator account")}</small>
        </div>
      </div>
      <div className={styles.bindingBridge} aria-hidden="true">
        <span className={styles.bindingLine} />
        <span className={styles.bindingNode}><Link2 size={15} /></span>
        <span className={styles.bindingLine} />
      </div>
      <div className={styles.bindingTarget}>
        <span className={`uxd-symbol ${styles.targetIcon}`} aria-hidden="true"><Building2 size={20} /></span>
        <div>
          <strong>{text("企业身份", "Enterprise identity")}</strong>
          <span>{text("由所选提供方验证本人", "Verified by the chosen provider")}</span>
        </div>
        <span className={styles.pendingPill}><i aria-hidden="true" />{text("待验证", "Pending verification")}</span>
      </div>
    </section>

    <section className={styles.providerSection} aria-label={text("可选登录方式", "Available sign-in methods")}>
      <h3>{text("可选登录方式", "Available sign-in methods")}</h3>
      <QueryState loading={providers.isPending} error={providers.error} onRetry={() => providers.refetch()}>
        {!providers.data?.items.length
          ? <Alert type="info" showIcon title={text("管理员尚未启用外部登录方式", "Your administrator has not enabled external sign-in")} />
          : <ul className={styles.providerList}>
            {providers.data.items.map((provider, index) => {
              const isWechat = /wechat|weixin/i.test(provider.protocol) || /微信/.test(provider.name);
              return <li key={provider.id} className={styles.providerRow}>
                <span className="uxd-symbol" data-tone={isWechat ? "jade" : undefined} aria-hidden="true">
                  {isWechat ? <MessageSquare size={19} /> : <Building2 size={19} />}
                </span>
                <div className={styles.providerCopy}>
                  <strong>{provider.name}</strong>
                  <span>{isWechat ? text("在微信中确认身份", "Confirm your identity in WeChat")
                    : `${text("企业单点登录", "Enterprise SSO")} · ${provider.protocol.toUpperCase()}`}</span>
                </div>
                <ActionButton
                  variant={index === 0 ? "primary" : "secondary"}
                  disabled={command.locked}
                  icon={<ArrowUpRight size={14} aria-hidden="true" />}
                  label={text("验证并绑定", "Verify and bind")}
                  onAction={() => command.run(() => api.startBinding(provider.id), continueFederation)}
                />
              </li>;
            })}
          </ul>}
      </QueryState>
    </section>

    <footer className={styles.bindingFooter}>
      <p className={styles.bindingNotice}>
        <Info size={14} aria-hidden="true" />
        <span>{text("绑定后保留当前账号的权限和业务范围。相同邮箱不会自动合并账号。", "Binding preserves your current permissions and scope. Matching emails never merge accounts automatically.")}</span>
      </p>
      {loginHref && <Link to={loginHref} className={styles.loginEntryLink}>
        <span>{text("查看企业登录入口", "View enterprise sign-in")}</span>
        <ArrowUpRight size={14} aria-hidden="true" />
      </Link>}
    </footer>
  </div>;
}
