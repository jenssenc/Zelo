import { Info } from "lucide-react";
import { LoginHeader } from "./LoginHeader";
import { LoginIllustration } from "./LoginIllustration";
import { ADMIN_BRAND_NAME } from "../../app/branding";
import { Typography } from "antd";
import { App, Form, Alert, PasswordField, PasswordStrength, SaveButton } from "../../components/ui";
import { useRef, useState } from "react";
import { useLocale } from "../../app/locale";
import type { ChangePasswordRequest } from "@rental-os/platform-contracts";

interface PasswordForm {
  currentPassword: string;
  newPassword: string;
  confirmation: string;
}

export function PasswordChangeGate({ onChange, name = ADMIN_BRAND_NAME, logo }: {
  onChange: (input: ChangePasswordRequest) => Promise<void>; name?: string; logo?: string;
}) {
  const pending = useRef<Promise<boolean> | null>(null);
  const { message } = App.useApp();
  const { t } = useLocale();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(false);
  const [form] = Form.useForm<PasswordForm>();

  function submit(values: PasswordForm) {
    if (pending.current) return pending.current;
    const request = Promise.resolve().then(async () => {
    setSubmitting(true); setError(false);
    try {
      await onChange({ currentPassword: values.currentPassword, newPassword: values.newPassword });
      message.success(t("密码已更新，当前会话已重新签发"));
      return true;
    } catch {
      setError(true);
      throw new Error(t("密码修改失败"));
    } finally {
      setSubmitting(false);
    }
    }).finally(() => { if (pending.current === request) pending.current = null; });
    pending.current = request;
    return request;
  }

  return (
    <div className="login-stage"><div className="login-frame"><main className="login-workspace">
      <div className="login-card">
        <div className="login-card-form">
          <LoginHeader name={name} logo={logo}/>
          <div className="login-form-content login-first-password">
            <div className="login-panel-heading">
              <Typography.Title level={2}>{t("首次登录，请设置新密码")}</Typography.Title>
              <Typography.Paragraph type="secondary">
                {t("临时密码只能用于首次登录。")}
              </Typography.Paragraph>
            </div>
            {error && <Alert type="error" showIcon title={t("密码修改失败，请检查当前密码和新密码强度")} />}
            <Form<PasswordForm> form={form} layout="vertical" requiredMark={false} disabled={submitting} scrollToFirstError={{ focus: true }} onFinish={(values) => { void submit(values).catch(() => undefined); }}>
              <Form.Item name="currentPassword" label={t("当前临时密码")} rules={[{ required: true }]}>
                <PasswordField placeholder={t("请输入当前临时密码")} autoComplete="current-password" />
              </Form.Item>
              <Form.Item
                name="newPassword"
                label={t("新密码")}
                rules={[
                  { required: true },
                  { min: 8 },
                  { pattern: /[a-z]/i, message: t("必须包含字母") },
                  { pattern: /\d/, message: t("必须包含数字") },
                  { pattern: /[^a-z0-9]/i, message: t("必须包含特殊字符") }
                ]}
              >
                <PasswordStrength label="" placeholder={t("请设置新密码")} autoComplete="new-password" />
              </Form.Item>
              <Form.Item
                name="confirmation"
                label={t("确认新密码")}
                dependencies={["newPassword"]}
                rules={[
                  { required: true },
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      return !value || getFieldValue("newPassword") === value
                        ? Promise.resolve()
                        : Promise.reject(new Error(t("两次输入的密码不一致")));
                    }
                  })
                ]}
              >
                <PasswordField placeholder={t("请再次输入新密码")} autoComplete="new-password" />
              </Form.Item>
              <p className="login-support" style={{ justifyContent: "flex-start", marginBottom: 14 }}>
                <Info size={15} aria-hidden="true" />{t("更新后，其他旧会话将立即失效。")}
              </p>
              <SaveButton className="login-submit" focusFirstError form={form} label={t("保存并进入系统")} pending={submitting} onSave={submit} style={{ width: "100%" }} />
            </Form>
          </div>
        </div>
        <LoginIllustration name={name} firstLogin />
      </div>
    </main></div></div>
  );
}
