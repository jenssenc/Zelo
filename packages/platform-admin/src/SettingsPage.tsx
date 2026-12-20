/** 公共设置只调用原 API，保留草稿/并发修订和原保存 Promise。业务设置由各 Core 自行贡献。 */
import { AppearancePage } from "./features/appearance";
import { Link } from "react-router-dom";
import { ChevronRight, Info, KeyRound, Palette, Phone, ShieldCheck, User } from "lucide-react";
import { ADMIN_DEFAULT_USER_AVATAR } from "./app/userAvatar";
import { ADMIN_DEFAULT_PRIMARY_COLOR, resolveAdminPrimaryColor } from "./app/designTokens";
import { useAppearance } from "./app/theme";
import styles from "./components/settings/AccountProfile.module.css";
import { useAdminSession } from "./runtime";
import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AccountAppearanceProfile, PlatformTenantSummary, SavePlatformSelfProfileRequest,
  SaveTenantAppearanceRequest, SystemUserRow, TenantAppearanceProfile, UpdateTenantRequest } from "@rental-os/platform-contracts";
import { Alert, ConfirmAction, Form, Input, SaveButton } from "./components/ui";
import { PageHeading, QueryState, useServerFormSync } from "./shell";
import { UnsavedChangesGuard } from "./core";
import { useLocale } from "./app/locale";
import { formSnapshotFingerprint, notifyFormSaved } from "./forms";
import { usePlatformApplication } from "./application-context";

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

export function TenantProfilePage() {
  const { locale } = useLocale(), en = locale === "en-US";
  return <SettingsEditor<UpdateTenantRequest> path="/platform/tenant" title={en ? "Tenant details" : "租户资料"}
    project={value => ({ tenantName: (value as PlatformTenantSummary).tenantName })}
    fields={<Form.Item name="tenantName" label={en ? "Tenant name" : "租户名称"} rules={[{ required: true }, { max: 80 }]}><Input /></Form.Item>} />;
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
