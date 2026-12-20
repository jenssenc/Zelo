/** 公共设置只调用原 API，保留草稿/并发修订和原保存 Promise。业务设置由各 Core 自行贡献。 */
import { AppearancePage } from "./features/appearance";
import { Link } from "react-router-dom";
import { AlertCircle, Boxes, Building2, ChevronRight, Copy, Info, KeyRound, Lock, Network, Palette, Phone, RotateCcw, ShieldCheck, User } from "lucide-react";
import { ADMIN_DEFAULT_USER_AVATAR } from "./app/userAvatar";
import { ADMIN_DEFAULT_PRIMARY_COLOR, resolveAdminPrimaryColor } from "./app/designTokens";
import { useAppearance } from "./app/theme";
import styles from "./components/settings/AccountProfile.module.css";
import { useAdminSession } from "./runtime";
import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AccountAppearanceProfile, PlatformTenantSummary, SavePlatformSelfProfileRequest,
  SaveTenantAppearanceRequest, SystemUserRow, TenantAppearanceProfile, UpdateTenantRequest } from "@rental-os/platform-contracts";
import { Alert, App, Button, ConfirmAction, Form, Input, SaveButton } from "./components/ui";
import { PageHeading, QueryState, useServerFormSync } from "./shell";
import { UnsavedChangesGuard } from "./core";
import { useLocale } from "./app/locale";
import { formSnapshotFingerprint, notifyFormSaved } from "./forms";
import { usePlatformApplication } from "./application-context";
import { canManagePublicResource } from "./application-access";
import { canReadOrganizations, PLATFORM_SETTINGS_ROUTES } from "./features/platform-settings/platformSettingsAccess";

const THEME_COLOR_NAMES: Record<string, [string, string]> = {
  "#2563EB": ["蓝色", "Blue"],
  "#6D5BD0": ["紫色", "Violet"],
  "#7747FF": ["紫色", "Violet"],
  "#C43E78": ["玫红", "Rose"],
  "#ED4E9D": ["玫红", "Rose"],
  "#C86419": ["暖橙", "Orange"],
  "#F3AD20": ["琥珀", "Amber"],
  "#F15F55": ["珊瑚红", "Coral"],
  "#0D8A5B": ["翡翠绿", "Emerald"],
  "#0DB879": ["翡翠绿", "Emerald"],
  "#0E7C94": ["青蓝", "Teal"],
  "#353535": ["石墨黑", "Graphite"],
};

function describeThemeColor(raw: string | undefined, en: boolean) {
  const hex = resolveAdminPrimaryColor(raw || ADMIN_DEFAULT_PRIMARY_COLOR);
  const preset = THEME_COLOR_NAMES[hex];
  return preset ? (en ? preset[1] : preset[0]) : hex;
}

function SettingsEditor<Values extends object>({ path, title, fields, project, payload }: {
  path: string; title: string; fields: ReactNode; project: (response: unknown) => Values;
  payload?: (values: Values) => unknown;
}) {
  const { session, brandName } = usePlatformApplication();
  const { locale } = useLocale(), english = locale === "en-US";
  const [form] = Form.useForm<Values>();
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(false), [reload, setReload] = useState(0);
  const pending = useRef<Promise<unknown> | null>(null), baseline = useRef("");
  const key = ["public-settings", session.currentSessionEpoch(), path];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => session.runtime.request<unknown>(path, { signal }) });
  const current = useServerFormSync(form, query.data, () => {
    if (query.data === undefined) return;
    form.setFieldsValue(project(query.data)); baseline.current = formSnapshotFingerprint(form.getFieldsValue(true)); setDirty(false);
  }, `${path}:${reload}`);
  function save(values: Values) {
    if (pending.current) return pending.current;
    if (error) return Promise.reject(new Error(english ? "Read the original settings before saving again." : "请先重新读取原设置核对。"));
    if (!current()) return Promise.reject(new Error(english ? "Settings changed. Reload before saving." : "服务端设置已变化，请重新核对后保存。"));
    setBusy(true);
    const submitted = formSnapshotFingerprint(form.getFieldsValue(true));
    const promise = session.runtime.request<unknown>(path, { method: "put", data: payload ? payload(values) : values, retryAuthentication: false })
      .then(async result => {
        baseline.current = submitted;
        setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== submitted);
        notifyFormSaved(form, submitted);
        session.queryClient.setQueryData(key, result);
        await session.bootstrap();
        return result;
      }).catch(failure => { setError(true); throw failure; }).finally(() => { pending.current = null; setBusy(false); });
    pending.current = promise; return promise;
  }
  return <Form form={form} layout="vertical" requiredMark={false} disabled={busy}
    onValuesChange={() => setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== baseline.current)}
    onFinish={values => { void save(values).catch(() => undefined); }}>
    <PageHeading brandName={brandName} title={title} extra={<>
      <ConfirmAction tone={dirty ? "danger" : "neutral"} label={english ? "Reload" : "重新读取"}
        prompt={dirty ? english ? "Discard the local draft and load current settings?" : "放弃本地草稿，重新读取当前设置？"
          : english ? "Load the latest settings?" : "重新读取最新设置？"}
        disabled={busy} onConfirm={async () => {
          const result = await query.refetch(); if (result.isError) throw result.error;
          setError(false); setReload(value => value + 1);
        }} />
      <SaveButton form={form} label={english ? "Save" : "保存"}
        onSave={save} pending={busy} disabled={query.data === undefined || Boolean(query.error) || error} />
    </>} />
    <QueryState loading={query.isPending} error={query.error} onRetry={query.refetch}>
      {error && <Alert type="error" showIcon title={english ? "Save failed. Your draft is preserved. Reload the original settings before trying again." : "保存未确认，草稿已保留。请重新读取原设置核对后再操作。"} />}
      {fields}
    </QueryState>
    <UnsavedChangesGuard dirty={dirty} busy={busy} />
  </Form>;
}

export function SelfProfilePage({ accountBindingAvailable = false }: { accountBindingAvailable?: boolean } = {}) {
  const { session, brandName } = usePlatformApplication();
  const { locale } = useLocale(), en = locale === "en-US";
  const adminSession = useAdminSession();
  const { mode, preference } = useAppearance();
  const user = adminSession.sessionVerified ? adminSession.user : undefined;
  const tenant = adminSession.sessionVerified ? adminSession.tenant : undefined;
  const [form] = Form.useForm<SavePlatformSelfProfileRequest>();
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(false), [reload, setReload] = useState(0);
  const pending = useRef<Promise<unknown> | null>(null), baseline = useRef("");
  const key = ["public-settings", session.currentSessionEpoch(), "/platform/self-profile"];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => session.runtime.request<SystemUserRow>("/platform/self-profile", { signal }) });
  const current = useServerFormSync(form, query.data, () => {
    if (query.data === undefined) return;
    form.setFieldsValue({ displayName: query.data.displayName, phone: query.data.phone ?? "" });
    baseline.current = formSnapshotFingerprint(form.getFieldsValue(true));
    setDirty(false);
  }, `/platform/self-profile:${reload}`);

  function save(values: SavePlatformSelfProfileRequest) {
    if (pending.current) return pending.current;
    if (error) return Promise.reject(new Error(en ? "Read the original settings before saving again." : "请先重新读取原设置核对。"));
    if (!current()) return Promise.reject(new Error(en ? "Settings changed. Reload before saving." : "服务端设置已变化，请重新核对后保存。"));
    setBusy(true);
    const submitted = formSnapshotFingerprint(form.getFieldsValue(true));
    const promise = session.runtime.request<SystemUserRow>("/platform/self-profile", { method: "put", data: values, retryAuthentication: false })
      .then(async result => {
        baseline.current = submitted;
        setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== submitted);
        notifyFormSaved(form, submitted);
        session.queryClient.setQueryData(key, result);
        await session.bootstrap();
        return result;
      }).catch(failure => { setError(true); throw failure; }).finally(() => { pending.current = null; setBusy(false); });
    pending.current = promise;
    return promise;
  }

  const row = query.data;
  const displayName = row?.displayName || user?.displayName || "";
  const account = row?.account || user?.account;
  const roleText = (row?.roleNames?.length ? row.roleNames : user?.roleNames)?.filter(Boolean).join(" · ");
  const organizationName = row?.organizationName || user?.organizationName;
  const effectiveThemeColor = user?.accountThemeColor || (!user?.isSaasAdmin && tenant?.tenantId === user?.tenantId ? tenant?.themeColor : undefined);
  const modeLabel = preference === "system"
    ? (en ? "System" : "跟随系统")
    : mode === "dark" ? (en ? "Dark mode" : "深色模式") : (en ? "Light mode" : "浅色模式");

  return <div className={styles.page}>
    <PageHeading brandName={brandName} title={en ? "Personal center" : "个人中心"} />
    <header className={styles.pageTitleBar}>
      <h2>{en ? "My account" : "我的账号"}</h2>
    </header>
    <div className={styles.layout}>
      <section className={styles.details} aria-label={en ? "My profile" : "个人资料"}>
        {user && <div className={styles.identity}>
          <img width={56} height={56} src={ADMIN_DEFAULT_USER_AVATAR} alt="" />
          <div className={styles.identityText}>
            <strong>{displayName}</strong>
            <div className={styles.identityMeta}>
              {roleText && <span>{roleText}</span>}
              {roleText && account && <i aria-hidden="true" />}
              {account && <span>{account}</span>}
            </div>
          </div>
          <span className={styles.currentBadge}><User size={14} aria-hidden="true" />{en ? "Current account" : "当前账号"}</span>
        </div>}

        <div className={styles.sectionHeader}>
          <h3>{en ? "Profile" : "个人资料"}</h3>
        </div>

        <Form form={form} layout="vertical" disabled={busy}
          onValuesChange={() => setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== baseline.current)}
          onFinish={values => { void save(values).catch(() => undefined); }}>
          <QueryState loading={query.isPending} error={query.error} onRetry={query.refetch}>
            {error && <Alert className={styles.errorAlert} type="error" showIcon
              title={en ? "Save failed. Your draft is preserved. Reload the original settings before trying again." : "保存未确认，草稿已保留。请重新读取原设置核对后再操作。"} />}
            <Form.Item name="displayName" label={en ? "Name" : "姓名"} rules={[{ required: true }, { max: 80 }]}>
              <Input />
            </Form.Item>
            <Form.Item name="phone" label={en ? "Phone" : "电话"}>
              <Input prefix={<Phone size={15} className={styles.fieldIcon} aria-hidden="true" />} autoComplete="tel" />
            </Form.Item>
            {!user?.isSaasAdmin && (tenant?.tenantName || organizationName) && <dl className={styles.orgMeta}>
              <div>
                <dt>{en ? "Enterprise" : "企业"}</dt>
                <dd>{tenant?.tenantName || "—"}</dd>
              </div>
              <div>
                <dt>{en ? "Organization" : "所属组织"}</dt>
                <dd>{organizationName || "—"}</dd>
              </div>
            </dl>}
            {!user?.isSaasAdmin && <p className={styles.infoHint}>
              <Info size={14} aria-hidden="true" />
              <span>{en ? "Contact your enterprise administrator to change your organization." : "如需调整所属组织，请联系企业管理员。"}</span>
            </p>}
            <div className={styles.formFooter}>
              {(dirty || error) && <ConfirmAction tone={dirty ? "danger" : "neutral"} label={en ? "Reload" : "重新读取"}
                prompt={dirty ? (en ? "Discard the local draft and load current settings?" : "放弃本地草稿，重新读取当前设置？")
                  : (en ? "Load the latest settings?" : "重新读取最新设置？")}
                disabled={busy} onConfirm={async () => {
                  const result = await query.refetch(); if (result.isError) throw result.error;
                  setError(false); setReload(value => value + 1);
                }} />}
              <SaveButton form={form} label={en ? "Save profile" : "保存资料"}
                onSave={save} pending={busy} disabled={query.data === undefined || Boolean(query.error) || error} />
            </div>
          </QueryState>
          <UnsavedChangesGuard dirty={dirty} busy={busy} />
        </Form>
      </section>

      <aside className={styles.preferences} aria-label={en ? "Account and preferences" : "账号与偏好"}>
        <div className={styles.sectionHeader}>
          <h3>{en ? "Account and preferences" : "账号与偏好"}</h3>
        </div>
        <nav className={styles.navList}>
          <Link to="/settings/security" className={styles.navItem}>
            <span className="uxd-symbol" data-tone="jade" aria-hidden="true"><ShieldCheck size={18} /></span>
            <span className={styles.navCopy}>
              <strong>{en ? "Account security" : "账号安全"}</strong>
              <small>{en ? "Change sign-in password with current password" : "使用当前密码修改登录密码"}</small>
            </span>
            <ChevronRight size={16} className={styles.navArrow} aria-hidden="true" />
          </Link>
          {accountBindingAvailable && user && !user.isSaasAdmin && <Link to="/settings/enterprise-login" className={styles.navItem}>
            <span className="uxd-symbol" data-tone="violet" aria-hidden="true"><KeyRound size={18} /></span>
            <span className={styles.navCopy}>
              <strong>{en ? "Sign-in methods" : "登录方式"}</strong>
              <small>{en ? "Bind enterprise sign-in account" : "绑定企业提供的登录账号"}</small>
            </span>
            <ChevronRight size={16} className={styles.navArrow} aria-hidden="true" />
          </Link>}
          <Link to="/settings/appearance" className={styles.navItem}>
            <span className="uxd-symbol" aria-hidden="true"><Palette size={18} /></span>
            <span className={styles.navCopy}>
              <strong>{en ? "Appearance & sound" : "外观与音效"}</strong>
              <small>{en ? "Adjust theme, motion and sound cues" : "调整主题、动效和提示音"}</small>
            </span>
            <ChevronRight size={16} className={styles.navArrow} aria-hidden="true" />
          </Link>
        </nav>

        <div className={styles.appearanceCard}>
          <div className={styles.appearanceHead}>
            <strong>{en ? "Current appearance" : "当前外观"}</strong>
            <Link to="/settings/appearance" className={styles.appearanceAction}>
              {en ? "Customize" : "调整"}<ChevronRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <div className={styles.miniWindow} data-mode={mode === "dark" ? "dark" : "light"} aria-hidden="true">
            <div className={styles.miniRail}>
              <span className={styles.miniBrandRow}><i className={styles.miniBrandDot} /><b /></span>
              <span className={styles.miniLine} />
              <span className={styles.miniLine} />
              <span className={styles.miniLine} />
            </div>
            <div className={styles.miniCanvas}>
              <div className={styles.miniTopBar}><b /><i /></div>
              <div className={styles.miniRows}>
                <div><i data-dot="accent" /><b /><em /></div>
                <div><i data-dot="jade" /><b /><em /></div>
                <div><i data-dot="violet" /><b /><em /></div>
              </div>
            </div>
          </div>
          <div className={styles.appearanceFoot}>
            <span>{modeLabel}</span>
            <span className={styles.colorSummary}>
              <i className={styles.colorSwatch} aria-hidden="true" />
              {describeThemeColor(effectiveThemeColor, en)}
            </span>
          </div>
        </div>
      </aside>
    </div>
  </div>;
}

export const AccountAppearancePage = AppearancePage;

export function TenantProfilePage({ federationAvailable = false }: { federationAvailable?: boolean } = {}) {
  const { session, brandName } = usePlatformApplication();
  const { locale } = useLocale(), en = locale === "en-US";
  const { message } = App.useApp();
  const adminSession = useAdminSession();
  const user = adminSession.sessionVerified ? adminSession.user : undefined;
  const tenant = adminSession.sessionVerified ? adminSession.tenant : undefined;
  const [form] = Form.useForm<UpdateTenantRequest>();
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(false), [reload, setReload] = useState(0);
  const pending = useRef<Promise<unknown> | null>(null), baseline = useRef("");
  const key = ["public-settings", session.currentSessionEpoch(), "/platform/tenant"];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => session.runtime.request<PlatformTenantSummary>("/platform/tenant", { signal }) });
  const current = useServerFormSync(form, query.data, () => {
    if (query.data === undefined) return;
    form.setFieldsValue({ tenantName: query.data.tenantName });
    baseline.current = formSnapshotFingerprint(form.getFieldsValue(true));
    setDirty(false);
  }, `/platform/tenant:${reload}`);

  function save(values: UpdateTenantRequest) {
    if (pending.current) return pending.current;
    if (error) return Promise.reject(new Error(en ? "Read the original settings before saving again." : "请先重新读取原设置核对。"));
    if (!current()) return Promise.reject(new Error(en ? "Settings changed. Reload before saving." : "服务端设置已变化，请重新核对后保存。"));
    setBusy(true);
    const submitted = formSnapshotFingerprint(form.getFieldsValue(true));
    const promise = session.runtime.request<PlatformTenantSummary>("/platform/tenant", { method: "put", data: values, retryAuthentication: false })
      .then(async result => {
        baseline.current = submitted;
        setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== submitted);
        notifyFormSaved(form, submitted);
        session.queryClient.setQueryData(key, result);
        await session.bootstrap();
        return result;
      }).catch(failure => { setError(true); throw failure; }).finally(() => { pending.current = null; setBusy(false); });
    pending.current = promise;
    return promise;
  }

  async function reloadOriginal() {
    const result = await query.refetch();
    if (result.isError) throw result.error;
    setError(false);
    setReload(value => value + 1);
  }

  async function copyDraft() {
    const text = String(form.getFieldValue("tenantName") ?? "").trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      message.success(en ? "Copied draft input" : "已复制输入内容");
    } catch {
      message.warning(en ? "Copy failed. Copy the text manually from the field." : "无法访问剪贴板，请直接从输入框复制。");
    }
  }

  const currentTenantName = query.data?.tenantName || tenant?.tenantName || "";
  const canOrgs = canReadOrganizations(user);
  const canMemberCores = canManagePublicResource(user, "tenant", "system:user:manage");
  const canLoginSettings = federationAvailable && canManagePublicResource(user, "tenant", "system:integration:manage");

  return <div className={styles.page}>
    <PageHeading brandName={brandName} title={en ? "Enterprise profile" : "企业资料"} />
    <header className={`${styles.pageTitleBar} ${styles.pageTitleBarRow}`}>
      <h2>{en ? "Enterprise profile" : "企业资料"}</h2>
      <span className={styles.scopeBadge}><Building2 size={14} aria-hidden="true" />{en ? "Shared across enterprise" : "企业共用"}</span>
    </header>
    <div className={styles.layout}>
      <section className={styles.details} aria-label={en ? "Basic profile" : "基本资料"}>
        <div className={styles.identity}>
          <span className={`uxd-symbol ${styles.tenantMark}`} aria-hidden="true"><Building2 size={22} /></span>
          <div className={styles.identityText}>
            <strong>{currentTenantName}</strong>
            <div className={styles.identityMeta}>
              <span>{en ? "Current enterprise" : "当前企业"}</span>
            </div>
          </div>
        </div>

        <div className={styles.sectionHeader}>
          <h3>{en ? "Basic information" : "基本资料"}</h3>
        </div>

        <Form form={form} layout="vertical" disabled={busy}
          onValuesChange={() => setDirty(formSnapshotFingerprint(form.getFieldsValue(true)) !== baseline.current)}
          onFinish={values => { void save(values).catch(() => undefined); }}>
          <QueryState loading={query.isPending} error={query.error} onRetry={query.refetch}>
            <div className={styles.fieldHeaderRow}>
              <span className={styles.fieldRequiredLabel}>{en ? "Enterprise name" : "企业名称"}<i aria-hidden="true">*</i></span>
              {error && <span className={styles.checkBadge}><i aria-hidden="true" />{en ? "Needs review" : "待核对"}</span>}
            </div>
            <Form.Item name="tenantName" rules={[{ required: true }, { max: 80 }]}>
              <Input aria-label={en ? "Enterprise name" : "企业名称"} />
            </Form.Item>

            {error && <div className={styles.recoveryCard} role="alert">
              <div className={styles.recoveryHead}>
                <AlertCircle size={16} aria-hidden="true" />
                <strong>{en ? "Save result unconfirmed. Your input is preserved." : "保存结果还未确认，输入的内容已保留"}</strong>
              </div>
              <p>{en ? "Verify the current enterprise profile first. Reloading discards unconfirmed edits on this page." : "请先核对当前企业资料。重新读取会放弃本页尚未确认的内容。"}</p>
              <div className={styles.recoveryActions}>
                <Button icon={<Copy size={14} />} onClick={() => void copyDraft()}>{en ? "Copy input" : "复制输入内容"}</Button>
                <Button icon={<RotateCcw size={14} />} disabled={busy} onClick={() => void reloadOriginal()}>{en ? "Reload" : "重新读取"}</Button>
              </div>
            </div>}

            <div className={styles.formFooter}>
              {error ? <span className={styles.lockedHint}>
                <Lock size={14} aria-hidden="true" />
                <span>{en ? "Verify before saving again" : "核对后可再次保存"}</span>
              </span> : dirty ? <ConfirmAction tone="danger" label={en ? "Reload" : "重新读取"}
                prompt={en ? "Discard the local draft and load current settings?" : "放弃本地草稿，重新读取当前设置？"}
                disabled={busy} onConfirm={reloadOriginal} /> : null}
              <SaveButton form={form} label={en ? "Save profile" : "保存资料"}
                onSave={save} pending={busy} disabled={query.data === undefined || Boolean(query.error) || error} />
            </div>
          </QueryState>
          <UnsavedChangesGuard dirty={dirty} busy={busy} />
        </Form>
      </section>

      <aside className={styles.preferences} aria-label={en ? "Enterprise management" : "企业管理"}>
        <div className={styles.sectionHeader}>
          <h3>{en ? "Enterprise management" : "企业管理"}</h3>
        </div>
        <nav className={styles.navList}>
          {canOrgs && <Link to={PLATFORM_SETTINGS_ROUTES.organizations.path} className={styles.navItem}>
            <span className="uxd-symbol" data-tone="violet" aria-hidden="true"><Network size={18} /></span>
            <span className={styles.navCopy}>
              <strong>{en ? "Organizations" : "组织管理"}</strong>
              <small>{en ? "Maintain centers, stores and fulfillment sites" : "维护运营中心、门店与履约点"}</small>
            </span>
            <ChevronRight size={16} className={styles.navArrow} aria-hidden="true" />
          </Link>}
          {canMemberCores && <Link to="/settings/member-cores" className={styles.navItem}>
            <span className="uxd-symbol" aria-hidden="true"><Boxes size={18} /></span>
            <span className={styles.navCopy}>
              <strong>{en ? "Member Core access" : "成员 Core 分配"}</strong>
              <small>{en ? "Specify which businesses each member can enter" : "指定成员可以进入的业务"}</small>
            </span>
            <ChevronRight size={16} className={styles.navArrow} aria-hidden="true" />
          </Link>}
          {canLoginSettings && <Link to="/settings/social-login" className={styles.navItem}>
            <span className="uxd-symbol" data-tone="jade" aria-hidden="true"><ShieldCheck size={18} /></span>
            <span className={styles.navCopy}>
              <strong>{en ? "Sign-in settings" : "登录设置"}</strong>
              <small>{en ? "Manage enterprise sign-in methods and policies" : "管理企业登录方式与策略"}</small>
            </span>
            <ChevronRight size={16} className={styles.navArrow} aria-hidden="true" />
          </Link>}
        </nav>

        <div className={styles.calloutCard}>
          <strong>{en ? "Looking to edit personal details?" : "只想修改个人信息？"}</strong>
          <p>{en ? "Your name and phone number are maintained separately in Personal center." : "姓名和电话在个人中心单独维护。"}</p>
          <Link to="/settings/profile" className={styles.appearanceAction}>
            {en ? "Open personal center" : "打开个人中心"}<ChevronRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </aside>
    </div>
  </div>;
}

export function TenantAppearancePage() {
  const { locale } = useLocale(), en = locale === "en-US";
  return <SettingsEditor<SaveTenantAppearanceRequest> path="/platform/appearance" title={en ? "Tenant appearance" : "租户外观"}
    project={value => { const row = value as TenantAppearanceProfile; return {
      expectedRevision: row.revision, brandName: row.brandName ?? ""
    }; }}
    fields={<><Form.Item name="expectedRevision" hidden><Input type="hidden" /></Form.Item>
      <Form.Item name="brandName" label={en ? "Brand name" : "品牌名称"}><Input /></Form.Item></>} />;
}
