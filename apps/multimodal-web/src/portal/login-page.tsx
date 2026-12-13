import { ChannelName, WebsiteMark, useWebsiteChannel } from "./channel";
/** UIArc 风格认证货主中心登录页：直连原平台 client-auth 密码会话，并按 §1.4.1 预留短信快捷登录与找回密码交互。 */
import { useState, type FormEvent } from "react";
import { LockKeyhole, Smartphone, Truck } from "lucide-react";
import { MoveLeftIcon, PortalEnterIcon } from "./animated-icons";
import { Alert } from "@/registry/components/alert/alert";
import { Button } from "@/registry/components/button/button";
import { Input } from "@/registry/components/input/input";
import { OtpInput } from "@/registry/components/otp-input/otp-input";
import { PasswordField } from "@/registry/components/password-field/password-field";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";
import { clientErrorText, type ClientView, type ClientViewState } from "@rental-os/platform-client-contracts";
import { requestClientSmsChallenge, submitClientSmsAuth } from "./reserved-api";

export interface PortalLoginPageProps {
  view: ClientView;
  snapshot: ClientViewState;
  onBackHome: () => void;
  onOpenRegister: () => void;
  onOpenTracking: () => void;
}

type AuthTab = "password" | "sms" | "recovery";

export function PortalLoginPage({
  view,
  snapshot,
  onBackHome,
  onOpenRegister,
  onOpenTracking,
}: PortalLoginPageProps) {
  const fields = view.runtime.session.loginFields;
  const profile = useWebsiteChannel();
  const [authTab, setAuthTab] = useState<AuthTab>("password");
  const [values, setValues] = useState<Record<string, string>>({});
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [smsPhone, setSmsPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [smsBusy, setSmsBusy] = useState(false);
  const [smsNotice, setSmsNotice] = useState<{ tone: "info" | "success" | "danger"; text: string } | undefined>();
  const [localError, setLocalError] = useState<string | undefined>();

  const session = snapshot.session;
  const busy = snapshot.sessionBusy || session.status === "loading" || smsBusy;
  const feedbackError =
    authTab === "password" && snapshot.feedback && snapshot.feedback.status === "error"
      ? clientErrorText(snapshot.feedback.code, "zh-CN")
      : undefined;
  const errorText = localError ?? feedbackError;

  const switchTab = (next: AuthTab) => {
    setAuthTab(next);
    setLocalError(undefined);
    setSmsNotice(undefined);
    setSmsCode("");
  };

  const handleSignIn = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const payload: Record<string, string> = {};
    for (const field of fields) {
      const val = (values[field.name] ?? "").trim();
      if (!val) {
        setLocalError(`请填写${field.label["zh-CN"]}`);
        return;
      }
      payload[field.name] = val;
    }
    setLocalError(undefined);
    void view.signIn(payload);
  };

  const handleChangePassword = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!currentPassword || !newPassword) {
      setLocalError("请填写当前密码与新密码。");
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalError("两次输入的新密码不一致。");
      return;
    }
    setLocalError(undefined);
    void view.changePassword({ currentPassword, newPassword });
  };

  const handleSendSms = async () => {
    const cleanPhone = smsPhone.trim();
    if (!/^[0-9+\-\s]{7,20}$/.test(cleanPhone)) {
      setLocalError("请输入有效的手机号码。");
      return;
    }
    setLocalError(undefined);
    setSmsBusy(true);
    try {
      const res = await requestClientSmsChallenge({
        phone: cleanPhone,
        purpose: authTab === "recovery" ? "password_recovery" : "login",
      });
      setSmsNotice({
        tone: res.status === "ok" ? "success" : res.status === "endpoint_reserved" ? "info" : "danger",
        text: res.message,
      });
    } finally {
      setSmsBusy(false);
    }
  };

  const handleSmsSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const cleanPhone = smsPhone.trim();
    if (!/^[0-9+\-\s]{7,20}$/.test(cleanPhone)) {
      setLocalError("请输入有效的手机号码。");
      return;
    }
    if (smsCode.trim().length < 6) {
      setLocalError("请输入 6 位短信验证码。");
      return;
    }
    if (authTab === "recovery" && recoveryPassword.length < 8) {
      setLocalError("请设置至少 8 位的新登录密码。");
      return;
    }
    setLocalError(undefined);
    setSmsBusy(true);
    try {
      const res = await submitClientSmsAuth({
        phone: cleanPhone,
        code: smsCode.trim(),
        purpose: authTab === "recovery" ? "password_recovery" : "login",
        newPassword: authTab === "recovery" ? recoveryPassword : undefined,
      });
      setSmsNotice({
        tone: res.status === "ok" ? "success" : res.status === "endpoint_reserved" ? "info" : "danger",
        text: res.message,
      });
      if (res.status === "ok") {
        if (authTab === "sms") void view.refreshSession();
        else switchTab("password");
      }
    } finally {
      setSmsBusy(false);
    }
  };

  return (
    <div className="mm-login-stage">
      <svg className="mm-login-rings" viewBox="-720 -720 1440 1440" aria-hidden="true">
        {[180, 260, 340, 420, 500, 580, 660].map((r, idx) => (
          <circle key={r} cx={0} cy={0} r={r} className={idx % 2 === 1 ? "mm-login-ring-major" : "mm-login-ring"} />
        ))}
      </svg>

      <div className="mm-login-card-wrap">
        <div className="mm-login-card">
          <div className="mm-login-brand-head">
            <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
              <WebsiteMark />
              <span style={{ fontWeight: 600, fontSize: 15, color: "var(--foreground)" }}><ChannelName /></span>
            </div>

            <h1 className="mm-login-title">
              {session.status === "password_required"
                ? "请先更新登录密码"
                : authTab === "recovery"
                  ? "找回货主账号密码"
                  : profile.loginTitle}
            </h1>
            <p className="mm-login-subtitle">
              {session.status === "password_required"
                ? "首次登录或安全策略要求更新密码后方可进入订单、签收与对账工作台。"
                : authTab === "recovery"
                  ? "通过绑定手机号校验短信验证码，重新设置您的货主中心登录密码。"
                  : profile.loginIntro}
            </p>
          </div>

          {session.status !== "password_required" && authTab !== "recovery" && (
            <SegmentedControl
              value={authTab}
              onValueChange={val => switchTab(val === "sms" ? "sms" : "password")}
              options={[
                { value: "password", label: "账号密码登录" },
                { value: "sms", label: "短信快捷登录" },
              ]}
            />
          )}

          {errorText && (
            <Alert tone="danger" title="无法完成认证">
              {errorText}
            </Alert>
          )}

          {smsNotice && (
            <Alert tone={smsNotice.tone} title={smsNotice.tone === "success" ? "操作提示" : "短信通道说明"}>
              {smsNotice.text}
            </Alert>
          )}

          {session.status === "password_required" ? (
            <form className="mm-form-stack" onSubmit={handleChangePassword} aria-busy={busy}>
              <PasswordField
                label="当前密码"
                autoComplete="current-password"
                value={currentPassword}
                onChange={e => {
                  setCurrentPassword(e.target.value);
                  if (localError) setLocalError(undefined);
                }}
                disabled={busy}
                required
              />
              <PasswordField
                label="新密码"
                autoComplete="new-password"
                value={newPassword}
                onChange={e => {
                  setNewPassword(e.target.value);
                  if (localError) setLocalError(undefined);
                }}
                disabled={busy}
                required
              />
              <PasswordField
                label="确认新密码"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={e => {
                  setConfirmPassword(e.target.value);
                  if (localError) setLocalError(undefined);
                }}
                disabled={busy}
                required
              />
              <Button type="submit" variant="primary" size="md" disabled={busy} style={{ width: "100%", marginTop: 4 }}>
                <LockKeyhole size={15} />
                {busy ? "正在更新密码…" : "确认更新并进入货主中心"}
              </Button>
            </form>
          ) : authTab === "password" ? (
            <form className="mm-form-stack" onSubmit={handleSignIn} aria-busy={busy}>
              {fields.map(field =>
                field.kind === "password" ? (
                  <PasswordField
                    key={field.name}
                    label={field.label["zh-CN"]}
                    name={field.name}
                    autoComplete={field.autocomplete}
                    placeholder={`请输入${field.label["zh-CN"]}`}
                    value={values[field.name] ?? ""}
                    onChange={e => {
                      setValues(prev => ({ ...prev, [field.name]: e.target.value }));
                      if (localError) setLocalError(undefined);
                    }}
                    disabled={busy}
                    required
                  />
                ) : (
                  <Input
                    key={field.name}
                    label={field.label["zh-CN"]}
                    name={field.name}
                    type={field.kind}
                    autoComplete={field.autocomplete}
                    placeholder={`请输入${field.label["zh-CN"]}`}
                    value={values[field.name] ?? ""}
                    onChange={e => {
                      setValues(prev => ({ ...prev, [field.name]: e.target.value }));
                      if (localError) setLocalError(undefined);
                    }}
                    disabled={busy}
                    required
                  />
                ),
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: -4 }}>
                <button type="button" className="mm-text-link" onClick={() => switchTab("recovery")}>
                  忘记密码？
                </button>
              </div>
              <Button type="submit" variant="primary" size="md" disabled={busy} style={{ width: "100%", marginTop: 2 }}>
                {busy ? "正在验证身份…" : "登录货主中心"}
                {!busy && <PortalEnterIcon size={15} />}
              </Button>
            </form>
          ) : (
            <form className="mm-form-stack" onSubmit={handleSmsSubmit} aria-busy={busy}>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Input
                    label="绑定手机号码"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="请输入货主账号绑定手机号"
                    value={smsPhone}
                    onChange={e => {
                      setSmsPhone(e.target.value);
                      if (localError) setLocalError(undefined);
                    }}
                    disabled={busy}
                  />
                </div>
                <Button type="button" variant="secondary" size="md" loading={smsBusy} onClick={() => void handleSendSms()}>
                  <Smartphone size={14} /> 发送验证码
                </Button>
              </div>

              <OtpInput
                length={6}
                label="6 位短信验证码"
                value={smsCode}
                onChange={val => {
                  setSmsCode(val);
                  if (localError) setLocalError(undefined);
                }}
                disabled={busy}
              />

              {authTab === "recovery" && (
                <PasswordField
                  label="设置新密码"
                  autoComplete="new-password"
                  placeholder="请输入至少 8 位新密码"
                  value={recoveryPassword}
                  onChange={e => {
                    setRecoveryPassword(e.target.value);
                    if (localError) setLocalError(undefined);
                  }}
                  disabled={busy}
                />
              )}

              <Button type="submit" variant="primary" size="md" disabled={busy} style={{ width: "100%", marginTop: 4 }}>
                {authTab === "recovery" ? "验证并重置密码" : "验证并登录"}
                {!busy && <PortalEnterIcon size={15} />}
              </Button>

              {authTab === "recovery" && (
                <div style={{ textAlign: "center" }}>
                  <button type="button" className="mm-text-link" onClick={() => switchTab("password")}>
                    返回账号密码登录
                  </button>
                </div>
              )}
            </form>
          )}

          <div className="mm-login-divider" />

          <div className="mm-login-footer-links">
            <button type="button" className="mm-text-link" onClick={onOpenRegister}>
              申请开户
            </button>
            <button type="button" className="mm-text-link" onClick={onOpenTracking}>
              <Truck size={14} /> 快速查运踪
            </button>
          </div>
        </div>

        <div style={{ textAlign: "center", marginTop: 18 }}>
          <Button type="button" variant="ghost" size="sm" onClick={onBackHome}>
            <MoveLeftIcon size={15} /> 返回首页
          </Button>
        </div>
      </div>
    </div>
  );
}
