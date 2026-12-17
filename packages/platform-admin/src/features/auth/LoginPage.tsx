import { AppleFilled, GithubOutlined, WechatOutlined } from "@ant-design/icons";
import { ConfigProvider, Typography } from "antd";
import { Modal } from "../../components/ui";
import { Form } from "../../components/ui";
import { Alert } from "../../components/ui";
import { Input } from "../../components/ui";
import { Button, PasswordField, SaveButton, Tabs, Dropdown, useFeedback } from "../../components/ui";
import { Building2, ChevronDown, Globe, LockKeyhole, ShieldCheck, UserRound } from "lucide-react";
import { LoginIllustration } from "./LoginIllustration";
import loginStyles from "@/registry/blocks/login-centered/login-centered.module.css";
import { AuthCodePreview } from "./AuthCodePreview";
import { GoogleBrandIcon } from "./LoginProviderIcons";
import { LoginShowcase } from "./login-showcase/LoginShowcase";
import { isAxiosError } from "axios";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import type { AdminLoginBranding, LoginRequest, PlatformLoginResponse } from "@rental-os/platform-contracts";
import type { FederationDiscovery } from "@rental-os/platform-contracts/federation";
import { ADMIN_BRAND_NAME, ADMIN_DEFAULT_LOGO, applyAdminFavicon } from "../../app/branding";
import { useLocale } from "../../app/locale";
import { createThemeConfig, useAppearance } from "../../app/theme";
import { applyArcThemeTokens, getArcPalette } from "../../app/arcTokens";
import { resolveLoginPrimaryColor } from "../../app/designTokens";
import { AppearanceSwitcher } from "../../components/AppearanceSwitcher";
import { resolveLoginTenantCode } from "./login-entry";
import attributionStyles from "./LoginAttribution.module.css";

type LoginValues = { tenantCode: string; account: string; password: string };
type DemoPasswordValues = { password: string; confirmPassword: string };

/** 展示沿原登录页；租户公开品牌与登录动作由当前宿主供给，不读取业务缓存。 */
export interface AdminLoginBrand {
  tenantCode: string;
  merchant: { name?: string; logoUrl?: string };
  themeColor?: string;
  adminLogin?: AdminLoginBranding;
}
export interface AdminLoginDisplay {
  brandLogo?: string;
  apiAssetOrigin?: string;
  loadTenantBrand?: (tenantCode: string, signal?: AbortSignal) => Promise<AdminLoginBrand>;
  development?: {
    accounts: readonly { label: string; tenantCode: string; account: string }[];
    resetPassword: (input: { password: string }) => Promise<unknown>;
  };
}
export interface AdminLoginPageProps extends AdminLoginDisplay {
  expired?: boolean;
  brandName: string;
  tenantCode?: string;
  onLogin: (input: LoginRequest) => Promise<PlatformLoginResponse>;
  onLoginSuccess?: (result: PlatformLoginResponse) => void;
  /** 宿主显式提供的公开开通/原申请恢复入口，不修改登录或自动创建账号。 */
  onOnboarding?: () => void;
  socialLogin?: {
    discover(tenantCode: string, signal: AbortSignal): Promise<FederationDiscovery>;
    start(tenantCode: string, providerId: string, signal: AbortSignal): Promise<void>;
  };
  onEnterpriseLogin?: () => void;
}
export function AdminLoginPage({ brandName, tenantCode: urlTenantCode, expired, onLogin, onLoginSuccess, onOnboarding,
  brandLogo = ADMIN_DEFAULT_LOGO, apiAssetOrigin = "", loadTenantBrand, development, socialLogin, onEnterpriseLogin }: AdminLoginPageProps) {
  const LOCAL_DEMO_ACCOUNTS = development?.accounts ?? [];
  const SHOW_ACCOUNT_SHORTCUTS = Boolean(development);
  const pendingLogin = useRef<Promise<void> | null>(null);
  const [form] = Form.useForm<LoginValues>();
  const [demoPasswordForm] = Form.useForm<DemoPasswordValues>();
  const { toast } = useFeedback();
  const { locale, setLocale, t } = useLocale();
  const { mode, accentGradient } = useAppearance();
  const stageRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  // 只有网址指定的租户才展示其品牌；通用页手输编码只参与原登录。
  const lockedTenantCode = resolveLoginTenantCode(urlTenantCode);
  const isTenantLocked = Boolean(lockedTenantCode);
  const [demoPasswordOpen, setDemoPasswordOpen] = useState(false);
  const [resettingDemoPassword, setResettingDemoPassword] = useState(false);
  const [demoAccountsOpen, setDemoAccountsOpen] = useState(false);
  const [loginError, setLoginError] = useState<string | undefined>(undefined);
  const [loginMode, setLoginMode] = useState<"password" | "code" | "reset">("password");
  const [loggingIn, setLoggingIn] = useState(false);
  const [failedLogo, setFailedLogo] = useState<string>();
  const submittedBrand = useRef<{ tenantCode: string; brand?: AdminLoginBrand } | undefined>(undefined);
  const [startingProvider, setStartingProvider] = useState<string>();
  const [providerPreview, setProviderPreview] = useState<"enterprise" | "wechat">();
  const signingIn = loggingIn || Boolean(startingProvider);
  const socialPending = useRef(false);
  const socialAttempt = useRef<AbortController | null>(null);
  useEffect(() => {
    socialPending.current = false; setStartingProvider(undefined);
    return () => { socialAttempt.current?.abort(); socialAttempt.current = null; socialPending.current = false; };
  }, [lockedTenantCode]);
  const socialProviders = useQuery({ queryKey: ["public-social-login", lockedTenantCode],
    queryFn: ({ signal }) => socialLogin!.discover(lockedTenantCode!, signal), enabled: Boolean(lockedTenantCode && socialLogin),
    retry: false, refetchOnWindowFocus: false });
  // 已配置的租户以实际发现结果为准，目录失败仍提供重试，不能把预览当作授权入口。
  const previewProviders = !lockedTenantCode || !socialLogin
    || (socialProviders.isSuccess && socialProviders.data.items.length === 0);
  const providers = !previewProviders && socialProviders.isSuccess ? socialProviders.data.items : [];
  const previewNames = {
    enterprise: locale === "en-US" ? "Enterprise sign-in" : "企业账号登录",
    wechat: locale === "en-US" ? "WeChat" : "微信登录",
  };
  const providerIcons = {
    enterprise: <Building2 size={16} aria-hidden="true"/>, wechat: <WechatOutlined className="login-provider-wechat" aria-hidden="true"/>,
    google: <GoogleBrandIcon />, apple: <AppleFilled className="login-provider-apple" aria-hidden="true"/>,
    github: <GithubOutlined aria-hidden="true"/>,
  };
  const enterpriseButton = onEnterpriseLogin && <Button className={loginStyles.ssoButton}
    icon={providerIcons.enterprise} disabled={signingIn} onClick={onEnterpriseLogin}>{previewNames.enterprise}</Button>;
  const previews = !previewProviders ? [] : (["enterprise", "wechat"] as const)
    .filter(key => key !== "enterprise" || !onEnterpriseLogin);
  const startSocial = async (providerId: string) => {
    if (!lockedTenantCode || !socialLogin || socialPending.current || loggingIn || pendingLogin.current) return;
    socialPending.current = true;
    const attempt = new AbortController(); socialAttempt.current = attempt;
    setStartingProvider(providerId); setLoginError(undefined);
    try { await socialLogin.start(lockedTenantCode, providerId, attempt.signal); }
    catch {
      if (attempt.signal.aborted || socialAttempt.current !== attempt) return;
      socialPending.current = false; setLoginError(t("第三方登录未能开始，请核对租户配置后重试。")); setStartingProvider(undefined);
    }
  };
  const watchedTenantCode = Form.useWatch("tenantCode", form)?.trim().toLowerCase();
  const effectiveTenantCode = isTenantLocked ? lockedTenantCode : watchedTenantCode;
  const publicBootstrap = useQuery({
    queryKey: ["public-admin-brand", lockedTenantCode],
    queryFn: ({ signal }) => loadTenantBrand!(lockedTenantCode as string, signal),
    enabled: isTenantLocked && Boolean(loadTenantBrand),
    retry: false,
    staleTime: 5 * 60 * 1000
  });
  const currentTenantBrand = isTenantLocked && resolveLoginTenantCode(publicBootstrap.data?.tenantCode) === lockedTenantCode
    ? publicBootstrap.data : undefined;
  // 登录成功会清会话查询；只保留本次入口的公开展示，直到旧页面退出，不保留业务缓存。
  const activeSubmittedBrand = submittedBrand.current;
  const tenantBrand = isTenantLocked && activeSubmittedBrand && activeSubmittedBrand.tenantCode === lockedTenantCode
    ? activeSubmittedBrand.brand : currentTenantBrand;
  // 锁定租户但该编码查不到品牌（未开通/已停用）时，不冒充成"平台默认"，明确提示，不让人对着错的品牌登录。
  const tenantLockedButUnresolved = isTenantLocked && Boolean(loadTenantBrand) && publicBootstrap.isFetched && !tenantBrand;
  const loginBrandName = tenantBrand?.merchant.name?.trim() || brandName;
  const loginBrandLogo = tenantBrand?.merchant.logoUrl?.trim() || brandLogo;
  const platformBrand = loginBrandLogo === ADMIN_DEFAULT_LOGO || failedLogo === loginBrandLogo;
  const loginBranding = tenantBrand?.adminLogin;
  const showBrandTitle = loginBranding?.showTitle !== false;
  const showBrandDescription = loginBranding?.showDescription !== false;
  const showBrandFooter = loginBranding?.showFooter !== false;
  const backgroundPath = loginBranding?.backgroundImageUrl;
  const backgroundSrc = backgroundPath?.startsWith("/") ? `${apiAssetOrigin}${backgroundPath}` : backgroundPath;
  // 通用页手填编码不切主题，只有网址与公开品牌匹配才使用企业配色。
  const loginThemeColor = resolveLoginPrimaryColor(tenantBrand?.themeColor);
  const loginTheme = createThemeConfig(mode, loginThemeColor);
  const loginPalette = getArcPalette(mode === "dark", loginThemeColor);
  // 路由先变化、登录页后退出；主按钮锁定本入口配色，不能被后台账号主题的祖先规则染色。
  const loginButtonBackground = accentGradient
    ? "var(--accent-gradient-surface)"
    : loginPalette.primary;
  const loginButtonStyle = {
    background: loginButtonBackground,
    borderColor: accentGradient ? "var(--accent-gradient-border)" : loginButtonBackground,
    color: accentGradient
      ? "var(--accent-gradient-foreground)"
      : "var(--accent-solid-foreground)",
    boxShadow: accentGradient ? "var(--accent-gradient-shadow)" : undefined,
    backgroundOrigin: accentGradient ? "border-box" : undefined,
    // 回车直接触发表单时也保持等待态颜色；禁用和原按钮状态仍由原组件处理。
    opacity: loggingIn ? 1 : undefined
  };
  useLayoutEffect(() => {
    if (stageRef.current) applyArcThemeTokens(stageRef.current, mode === "dark", loginThemeColor);
  }, [mode, loginThemeColor]);

  useEffect(() => {
    document.title = locale === "en-US"
      ? loginBrandName === ADMIN_BRAND_NAME ? `Admin Console · ${ADMIN_BRAND_NAME}` : `${loginBrandName} Admin Console`
      : loginBrandName === ADMIN_BRAND_NAME ? `登录运营台 · ${ADMIN_BRAND_NAME}` : `登录${loginBrandName}运营台`;
    applyAdminFavicon();
  }, [locale, loginBrandName]);

  // 租户专属链接：把 URL 里的租户编码写进表单隐藏字段，登录逻辑不用区分两种入口。
  useEffect(() => {
    form.setFieldsValue({ tenantCode: lockedTenantCode ?? "", password: "" });
    setLoginError(undefined);
  }, [isTenantLocked, lockedTenantCode, form]);

  const fillLocalDemoAccount = (demo: (typeof LOCAL_DEMO_ACCOUNTS)[number]) => {
    form.setFieldsValue({ tenantCode: demo.tenantCode, account: demo.account, password: "" });
    setLoginError(undefined);
    toast({ type: "info", title: t("已填入示例群组与账号，请输入本机初始化时配置的密码") });
  };

  const resetLocalDemoPassword = async () => {
    const values = await demoPasswordForm.validateFields();
    setResettingDemoPassword(true);
    try {
      if (!development) return;
      await development.resetPassword({ password: values.password });
      form.setFieldsValue({ password: values.password });
      demoPasswordForm.resetFields();
      setDemoPasswordOpen(false);
      toast({ type: "success", title: t("演示账号密码已设置。选择示例账号后即可登录。") });
    } catch {
      toast({ type: "error", title: t("未能设置演示账号密码，请确认本机开发服务和数据库已启动。") });
    } finally {
      setResettingDemoPassword(false);
    }
  };

  const switchLoginMode = (mode: typeof loginMode) => {
    // 短屏已向下滚动时，为较短的表单保留当前滚动距离，防止浏览器把页签推回下方。
    const workspace = workspaceRef.current;
    if (workspace) workspace.style.setProperty("--login-scroll-offset", `${Math.ceil(workspace.scrollTop)}px`);
    form.setFieldValue("password", "");
    setLoginError(undefined);
    setLoginMode(mode);
    setProviderPreview(undefined);
  };
  const submitPasswordLogin = (values: LoginValues) => {
    if (socialPending.current) return Promise.reject(new DOMException("Sign-in pending", "AbortError"));
    if (pendingLogin.current) return pendingLogin.current;
    const request = Promise.resolve().then(async () => {
    submittedBrand.current = lockedTenantCode ? { tenantCode: lockedTenantCode, brand: tenantBrand } : undefined;
    setLoggingIn(true);
    setLoginError(undefined);
    try {
      const result = await onLogin(values);
      toast({ type: "success", title: t("登录成功") });
      onLoginSuccess?.(result);
    } catch (error) {
      submittedBrand.current = undefined;
      let errorMessage = t("登录失败，请检查租户、账号和密码");
      if (isAxiosError(error)) {
        if (!error.response) errorMessage = t("暂时无法连接，请检查网络后重试。");
        else if (error.response.status === 429) errorMessage = t("登录尝试过于频繁，请稍后再试。");
        else if (error.response.status >= 500) errorMessage = t("登录服务暂不可用，请稍后重试。");
      }
      setLoginError(errorMessage);
      throw error;
    } finally { setLoggingIn(false); }
    }).finally(() => { if (pendingLogin.current === request) pendingLogin.current = null; });
    pendingLogin.current = request;
    return request;
  };

  return (
    <ConfigProvider theme={{ ...loginTheme, cssVar: { key: "rental-login", prefix: "rental" } }}>
    <div className="login-stage" ref={stageRef}>
      {/* A single page scroller carries the showcase and the unframed login form. */}
      <div className="login-frame">
        <main className="login-workspace" ref={workspaceRef}
          onScroll={event => {
            if (event.currentTarget.scrollTop === 0) event.currentTarget.style.removeProperty("--login-scroll-offset");
          }}>
          {/* The showcase is illustrative; authentication remains in the original form. */}
          <div className="login-card">
            <div className="login-card-form">
              <header className="login-topline">
              {/* One brand mark remains visible above the form at every width. */}
              <div className={`login-brand login-brand--compact${platformBrand ? " login-brand--platform" : " login-brand--tenant"}`}>
                {platformBrand ? <>
                  <span className="zelo-brand-tile" aria-hidden="true" />
                  <img src={mode === "dark" ? "/brand/zelo-wordmark-white.svg" : "/brand/zelo-wordmark-black.svg"} alt={ADMIN_BRAND_NAME} />
                </> : <img key={loginBrandLogo} src={loginBrandLogo} alt={loginBrandName} onError={() => setFailedLogo(loginBrandLogo)} />}
              </div>
              <div className="login-appearance">
                <Dropdown trigger={["click"]} menu={{ selectedKeys: [locale],
                  items: [{ key: "zh-CN", label: "简体中文" }, { key: "en-US", label: "English" }],
                  onClick: ({ key }) => setLocale(key === "en-US" ? "en-US" : "zh-CN") }}>
                  <Button type="text" className="login-language" aria-label={t("切换语言")}>
                    <Globe aria-hidden="true"/><span className="login-language-name">{locale === "en-US" ? "English" : "简体中文"}</span><ChevronDown aria-hidden="true"/>
                  </Button>
                </Dropdown>
                <AppearanceSwitcher iconOnly />
              </div>
              </header>
              <div className="login-form-content">
              <div className="login-panel-heading">
                <Typography.Title level={2}>{locale === "en-US" ? (loginMode === "reset" ? "Reset password" : expired ? "Sign in again" : "Sign in to your workspace")
                  : loginMode === "reset" ? "找回密码" : expired ? "请重新登录" : "登录工作台"}</Typography.Title>
                {expired && loginMode !== "reset" && <span role="status" className="login-expired">{locale === "en-US"
                  ? "Your session expired. Sign in again to continue." : "登录已过期，请重新验证身份后继续。"}</span>}
                {isTenantLocked && <div className="login-company">
                  <Building2 size={16} aria-hidden="true"/><span title={tenantBrand ? loginBrandName : lockedTenantCode}>{tenantBrand ? loginBrandName : lockedTenantCode}</span>
                  <Button type="link" disabled={signingIn} onClick={() => navigate("/login", { replace: true })}>{locale === "en-US" ? "Switch company" : "切换企业"}</Button>
                </div>}
              </div>
              {loginMode !== "reset" && <Tabs className="login-methods" activeKey={loginMode}
                aria-label={locale === "en-US" ? "Sign-in method" : "登录方式"}
                onChange={value => switchLoginMode(value === "code" ? "code" : "password")} items={[
                  { key: "password", label: t("账号密码"), disabled: signingIn },
                  { key: "code", label: t("验证码"), disabled: signingIn },
                ]} />}
              {tenantLockedButUnresolved ? (
                <Alert
                  className="login-error"
                  type="warning"
                  showIcon
                  title={t("未找到该租户的品牌信息，仍可尝试登录；如链接有误请联系发放该链接的管理员。")}
                  action={publicBootstrap.isError && <Button type="link" loading={publicBootstrap.isFetching}
                    onClick={() => void publicBootstrap.refetch()}>{t("重试")}</Button>}
                  style={{ marginBottom: 16 }}
                />
              ) : null}
              {loginError ? (
                <Alert
                  className="login-error"
                  type="error"
                  showIcon
                  closable
                  title={loginError}
                  onClose={() => setLoginError(undefined)}
                  style={{ marginBottom: 16 }}
                />
              ) : null}
              <Form form={form} layout="vertical" requiredMark={false} disabled={signingIn} scrollToFirstError={{ focus: true }} style={{ display: loginMode === "password" ? undefined : "none" }} onFinish={values => { void submitPasswordLogin(values).catch(() => undefined); }}>
                  {/* 租户专属链接：租户已由 URL 锁定，字段仍在表单里（隐藏）参与校验/提交，但不展示给用户改。 */}
                  <Form.Item name="tenantCode" hidden={isTenantLocked} label={t("租户编码")} rules={[{ required: true, whitespace: true, message: t("请输入租户编码") }]}><Input prefix={<Building2 size={16} aria-hidden="true"/>} placeholder={t("请输入租户编码")} autoComplete="organization" /></Form.Item>
                  <Form.Item label={t("账号")} name="account" rules={[{ required: true, whitespace: true, message: t("请输入账号") }]}><Input prefix={<UserRound size={16} aria-hidden="true"/>} placeholder={t("请输入账号")} autoComplete="username" /></Form.Item>
                  <div className="login-password-field">
                    <Form.Item label={t("密码")} name="password" rules={[{ required: true, message: t("请输入密码") }]}><PasswordField placeholder={t("请输入密码")} autoComplete="current-password" /></Form.Item>
                    <LockKeyhole aria-hidden="true" size={16} className="login-password-icon"/>
                    <Button type="text" size="small" className="login-forgot-password" disabled={signingIn} onClick={() => switchLoginMode("reset")}>{t("忘记密码？")}</Button>
                  </div>
                  <SaveButton focusFirstError intent="none" className="login-submit" label={t("进入工作台")} pendingLabel={t("登录中")} successLabel={t("登录成功")} form={form} onSave={submitPasswordLogin} style={loginButtonStyle} />
                </Form>
                {loginMode !== "password" && <AuthCodePreview key={loginMode} mode={loginMode} tenantCode={effectiveTenantCode} tenantLocked={isTenantLocked} onTenantChange={value => form.setFieldValue("tenantCode", value)} onBack={() => switchLoginMode("password")} />}
                {loginMode !== "reset" && (previewProviders || providers.length > 0 || enterpriseButton) &&
                  <section className="login-provider-preview">
                    <div className={loginStyles.divider}>
                      {previewProviders && !enterpriseButton ? t("其他登录方式（预览）") : locale === "en-US" ? "Other sign-in methods" : "其他登录方式"}
                    </div>
                    <div className={`${loginStyles.sso} login-registered-providers`}>
                      {enterpriseButton}
                      {providers.map(provider => <Button key={provider.id} aria-label={provider.name} className={loginStyles.ssoButton}
                        disabled={signingIn} loading={startingProvider === provider.id}
                        icon={provider.protocol === "oidc" || provider.protocol === "saml" ? providerIcons.enterprise : providerIcons[provider.protocol]}
                        onClick={() => { void startSocial(provider.id); }}>{provider.name}</Button>)}
                      {previews.map(key => <Button key={key} className={loginStyles.ssoButton}
                        disabled={signingIn} icon={providerIcons[key]} onClick={() => setProviderPreview(key)}>
                        {previewNames[key]}{enterpriseButton && <small>{locale === "en-US" ? " (preview)" : "（预览）"}</small>}
                      </Button>)}
                    </div>
                    {providerPreview && previews.includes(providerPreview) && <Alert type="info"
                      title={`${previewNames[providerPreview]} · ${t("登录方式预览")}`}
                      description={t("暂未接入第三方授权，不会打开授权页面或建立登录会话。")} />}
                  </section>}
                {lockedTenantCode && socialLogin && socialProviders.isError && <Button type="link" loading={socialProviders.isFetching} disabled={signingIn} onClick={() => { void socialProviders.refetch(); }}>{t("重试读取登录方式")}</Button>}
                {loginMode === "reset" && enterpriseButton && <div className="login-enterprise">{enterpriseButton}</div>}
                {SHOW_ACCOUNT_SHORTCUTS && loginMode === "password" ? (
                  <div className="login-demo">
                    <Button type="link" className="login-demo-toggle" onClick={() => setDemoAccountsOpen((open) => !open)}>
                      {demoAccountsOpen ? t("收起本地开发示例群组 ▲") : t("使用本地开发示例群组 ▾")}
                    </Button>
                    {demoAccountsOpen ? (
                      <Alert
                        className="login-demo-hints"
                        type="info"
                        showIcon
                        title={t("本地开发示例群组")}
                        description={(
                          <span>
                            <span style={{ display: "block", marginBottom: 8 }}>
                              {t("点击可填入群组和账号。不记得密码时，直接在这里重新设置一次即可。")}
                            </span>
                            <span className="login-demo-accounts" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                              {LOCAL_DEMO_ACCOUNTS.map((demo) => (
                                <Button key={`${demo.tenantCode}:${demo.account}`} size="small" onClick={() => fillLocalDemoAccount(demo)}>
                                  {t(demo.label)}（{demo.tenantCode} / {demo.account}）
                                </Button>
                              ))}
                              <Button type="link" size="small" onClick={() => setDemoPasswordOpen(true)}>
                                {t("设置演示账号密码")}
                              </Button>
                            </span>
                          </span>
                        )}
                      />
                    ) : null}
                  </div>
                ) : null}
              {onOnboarding && <div className="login-onboarding"><Button type="link" disabled={signingIn} onClick={onOnboarding}>{locale === "en-US" ? "Apply or resume onboarding" : "申请开通或恢复原申请"}</Button></div>}
              <div className="login-support" title={t("登录即表示你正在访问获授权的租户数据范围。")}>
                <ShieldCheck size={16} aria-hidden="true"/>{locale === "en-US" ? "For authorized company members only." : "仅限获授权的企业成员使用。"}
              </div>
              </div>
              <footer className={attributionStyles.footer}>
                {locale === "en-US" ? "Made by " : "由 "}
                <a href="https://github.com/JinPen-G" target="_blank" rel="noopener noreferrer">JinPen-G</a>
                {locale === "en-US" ? ". Source code on " : " 制作。源码发布在 "}
                <a href="https://github.com/JinPen-G/Zelo" target="_blank" rel="noopener noreferrer">GitHub</a>
                {locale === "en-US" ? "." : "。"}
              </footer>
            </div>
            <LoginIllustration name={loginBrandName} custom={Boolean(loginBranding)}>
              <LoginShowcase title={loginBranding?.title} description={loginBranding?.description}
                footer={loginBranding?.footerText} background={backgroundSrc}
                showTitle={showBrandTitle} showDescription={showBrandDescription} showFooter={showBrandFooter}
                highlights={loginBranding?.highlights} showHighlights={loginBranding?.showHighlights !== false} />
            </LoginIllustration>
          </div>
        </main>
      </div>
      <Modal
        title={t("设置本地演示账号密码")}
        open={demoPasswordOpen}
        destroyOnHidden
        okText={t("保存密码")}
        cancelText={t("取消")}
        confirmLoading={resettingDemoPassword}
        onCancel={() => {
          demoPasswordForm.resetFields();
          setDemoPasswordOpen(false);
        }}
        onOk={() => void resetLocalDemoPassword()}
      >
        <Typography.Paragraph type="secondary">
          {t("这只会修改本机开发数据库中的演示账号；三个示例账号将使用同一个新密码。")}
        </Typography.Paragraph>
        <Form form={demoPasswordForm} component={false} layout="vertical" requiredMark={false}>
          <Form.Item label={t("新密码")} name="password" rules={[
            { required: true, message: t("请设置密码") },
            { min: 8, message: t("密码至少 8 位") },
            { pattern: /[a-z]/i, message: t("密码需包含字母") },
            { pattern: /\d/, message: t("密码需包含数字") },
            { pattern: /[^a-z0-9]/i, message: t("密码需包含特殊字符") }
          ]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item label={t("确认密码")} name="confirmPassword" dependencies={["password"]} rules={[
            { required: true, message: t("请再次输入密码") },
            ({ getFieldValue }) => ({
              validator(_, value) {
                return !value || getFieldValue("password") === value
                  ? Promise.resolve()
                  : Promise.reject(new Error(t("两次输入的密码不一致")));
              }
            })
          ]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
    </ConfigProvider>
  );
}
