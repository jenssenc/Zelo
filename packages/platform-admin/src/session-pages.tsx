/** 公共登录与改密呈现，保留原表单/SaveButton 单次提交；凭据及会话变化由宿主端口执行。 */
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Check, ChevronRight, KeyRound, ShieldCheck } from "lucide-react";
import type { ChangePasswordRequest } from "@rental-os/platform-contracts";
import { Alert, Button, Form, Input, PasswordField, SaveButton } from "./components/ui";
import { useLocale } from "./app/locale";
import { ADMIN_DEFAULT_USER_AVATAR } from "./app/userAvatar";
import { useAdminSession } from "./runtime";
import { UnsavedChangesGuard } from "./components/UnsavedChangesGuard";
import styles from "./components/settings/AccountSecurity.module.css";

export { AdminLoginPage } from "./features/auth/LoginPage";
export type { AdminLoginBrand, AdminLoginDisplay, AdminLoginPageProps } from "./features/auth/LoginPage";
export { resolveLoginTenantCode } from "./features/auth/login-entry";

export function AdminPasswordPage({ onChange, embedded = false, accountBindingAvailable = false }: {
  onChange: (input: ChangePasswordRequest) => Promise<void>;
  embedded?: boolean;
  accountBindingAvailable?: boolean;
}) {
  const [form] = Form.useForm<ChangePasswordRequest & { confirmation: string }>();
  const [error, setError] = useState(false), [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const pending = useRef<Promise<void> | null>(null);
  const { locale } = useLocale(), english = locale === "en-US";
  const navigate = useNavigate();
  const session = useAdminSession();
  const user = session.sessionVerified ? session.user : undefined;
  const tenant = session.sessionVerified ? session.tenant : undefined;
  const watchedPassword = Form.useWatch("newPassword", form) ?? "";

  function submit(values: ChangePasswordRequest) {
    if (pending.current) return pending.current;
    setError(false); setBusy(true);
    const request = Promise.resolve().then(() => onChange({ currentPassword: values.currentPassword, newPassword: values.newPassword }))
      .then(() => { setDirty(false); form.resetFields(); })
      .catch(failure => { setError(true); throw failure; }).finally(() => { pending.current = null; setBusy(false); });
    pending.current = request;
    return request;
  }

  if (embedded) {
    const hasLength = watchedPassword.length >= 8;
    const hasLetterAndNumber = /[a-z]/i.test(watchedPassword) && /\d/.test(watchedPassword);
    const hasSymbol = /[^a-z0-9]/i.test(watchedPassword);
    return <div className={styles.page}>
      <div className={styles.backBar}>
        <button type="button" className={styles.backLink} onClick={() => navigate("/settings/profile")}>
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{english ? "Back to personal center" : "返回个人中心"}</span>
        </button>
      </div>
      <div className={styles.layout}>
        <section className={styles.main} aria-label={english ? "Change password" : "修改密码"}>
          <header className={styles.heading}>
            <h2>{english ? "Change password" : "修改密码"}</h2>
            <p>{english ? "Only changes the sign-in password for this operator account." : "只更改当前运营账号的登录密码。"}</p>
          </header>
          {user && <div className={styles.accountCard}>
            <img width={38} height={38} src={ADMIN_DEFAULT_USER_AVATAR} alt="" />
            <div className={styles.accountText}>
              <strong>{user.displayName}</strong>
              {user.account && <span>{user.account}</span>}
            </div>
            {!user.isSaasAdmin && tenant?.tenantName && <span className={styles.accountTenant}>{tenant.tenantName}</span>}
          </div>}
          {error && <Alert className={styles.errorAlert} type="error" showIcon
            title={english ? "Password change failed. Verify the current password and try again." : "密码修改失败，请核对当前密码和新密码强度。"} />}
          <Form form={form} layout="vertical" disabled={busy} scrollToFirstError={{ focus: true }}
            onValuesChange={() => setDirty(true)}
            onFinish={values => { void submit(values).catch(() => undefined); }}>
            <Form.Item name="currentPassword" label={english ? "Current password" : "当前密码"} rules={[{ required: true }]}>
              <PasswordField placeholder={english ? "Enter current password" : "请输入当前密码"} autoComplete="current-password" />
            </Form.Item>
            <Form.Item name="newPassword" label={english ? "New password" : "新密码"}
              rules={[{ required: true }, { min: 8 }, { pattern: /[a-z]/i }, { pattern: /\d/ }, { pattern: /[^a-z0-9]/i }]}>
              <PasswordField placeholder={english ? "Enter new password" : "请输入新密码"} autoComplete="new-password" />
            </Form.Item>
            <Form.Item name="confirmation" label={english ? "Confirm new password" : "确认新密码"} dependencies={["newPassword"]}
              rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, value) => value === getFieldValue("newPassword") ? Promise.resolve()
                : Promise.reject(new Error(english ? "Passwords do not match." : "两次密码不一致。")) })]}>
              <PasswordField placeholder={english ? "Re-enter new password" : "请再次输入新密码"} autoComplete="new-password" />
            </Form.Item>
            <div className={styles.formFooter}>
              <Button disabled={busy} onClick={() => {
                if (dirty) { form.resetFields(); setDirty(false); setError(false); }
                else navigate("/settings/profile");
              }}>{english ? "Cancel" : "取消"}</Button>
              <SaveButton focusFirstError form={form} label={english ? "Save password" : "保存密码"} onSave={submit} pending={busy} />
            </div>
          </Form>
          <UnsavedChangesGuard dirty={dirty} busy={busy} />
        </section>

        <aside className={styles.side} aria-label={english ? "Password requirements" : "新密码要求"}>
          <span className={`uxd-symbol ${styles.ruleIcon}`} data-tone="jade" aria-hidden="true">
            <ShieldCheck size={20} />
          </span>
          <h3>{english ? "New password requirements" : "新密码要求"}</h3>
          <ul className={styles.checklist}>
            <li data-met={hasLength || undefined}><Check size={15} aria-hidden="true" /><span>{english ? "At least 8 characters" : "至少 8 位"}</span></li>
            <li data-met={hasLetterAndNumber || undefined}><Check size={15} aria-hidden="true" /><span>{english ? "Includes letters and numbers" : "包含字母和数字"}</span></li>
            <li data-met={hasSymbol || undefined}><Check size={15} aria-hidden="true" /><span>{english ? "Includes a special character" : "包含特殊字符"}</span></li>
          </ul>
          {!user?.isSaasAdmin && <>
            <div className={styles.sideDivider} />
            <div className={styles.ssoTitle}>
              <KeyRound size={15} aria-hidden="true" />
              <span>{english ? "Sign in with an enterprise account?" : "使用企业账号登录？"}</span>
            </div>
            <p className={styles.ssoCopy}>
              {english
                ? "Enterprise passwords are managed by your identity provider. Changes here only apply to your local password."
                : "企业登录密码由相应的身份提供方管理。这里的修改仅对本地密码生效。"}
            </p>
            {accountBindingAvailable && <Link to="/settings/enterprise-login" className={styles.ssoLink}>
              {english ? "View sign-in methods" : "查看登录方式"}<ChevronRight size={14} aria-hidden="true" />
            </Link>}
          </>}
        </aside>
      </div>
    </div>;
  }

  const content = <div className="password-change-panel">
    <h2>{english ? "Set your new password" : "请设置新密码"}</h2>
    <Alert type="info" showIcon title={english ? "At least 8 characters, with letters, numbers and symbols." : "至少 8 位，并同时包含字母、数字和特殊字符。"} />
    {error && <Alert type="error" title={english ? "Password change failed. Verify the current password and try again." : "密码修改失败，请核对当前密码和新密码强度。"} />}
    <Form form={form} layout="vertical" requiredMark={false} disabled={busy} scrollToFirstError={{ focus: true }} onValuesChange={() => setDirty(true)}
      onFinish={values => { void submit(values).catch(() => undefined); }}>
      <Form.Item name="currentPassword" label={english ? "Current password" : "当前密码"} rules={[{ required: true }]}><Input.Password autoComplete="current-password" /></Form.Item>
      <Form.Item name="newPassword" label={english ? "New password" : "新密码"} rules={[{ required: true }, { min: 8 }, { pattern: /[a-z]/i }, { pattern: /\d/ }, { pattern: /[^a-z0-9]/i }]}><Input.Password autoComplete="new-password" /></Form.Item>
      <Form.Item name="confirmation" label={english ? "Confirm new password" : "确认新密码"} dependencies={["newPassword"]}
        rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, value) => value === getFieldValue("newPassword") ? Promise.resolve()
          : Promise.reject(new Error(english ? "Passwords do not match." : "两次密码不一致。")) })]}><Input.Password autoComplete="new-password" /></Form.Item>
      <SaveButton focusFirstError form={form} label={english ? "Save password" : "保存密码"} onSave={submit} pending={busy} style={{ width: "100%" }} />
    </Form><UnsavedChangesGuard dirty={dirty} busy={busy} />
  </div>;
  return <div className="password-change-stage">{content}</div>;
}

export { PasswordChangeGate } from "./features/auth/PasswordChangeGate";
export { AuthCodePreview } from "./features/auth/AuthCodePreview";
export { GoogleBrandIcon } from "./features/auth/LoginProviderIcons";
export { LoginShowcaseFrame as LoginShowcase } from "./features/auth/login-showcase/LoginShowcaseFrame";
