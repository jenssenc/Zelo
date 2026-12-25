import { ChannelContact, useChannelPhoto, useWebsiteChannel } from "./channel";
/** 货主登录沿原平台密码会话，短信登录与找回密码显示正式接点的当前可用状态。 */
import { useState, type FormEvent } from "react";
import { LockKeyhole, Truck } from "lucide-react";
import { PortalEnterIcon } from "./animated-icons";
import { Alert } from "@/registry/components/alert/alert";
import { Button } from "@/registry/components/button/button";
import { Input } from "@/registry/components/input/input";
import { PasswordField } from "@/registry/components/password-field/password-field";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";
import { clientErrorText, type ClientView, type ClientViewState } from "@rental-os/platform-client-contracts";
import { CLIENT_SMS_AVAILABILITY_MESSAGE } from "./reserved-api";

export interface PortalLoginPageProps {
  view: ClientView;
  snapshot: ClientViewState;
  onOpenRegister: () => void;
  onOpenTracking: () => void;
}

type AuthTab = "password" | "sms" | "recovery";

export function PortalLoginPage({
  view,
  snapshot,
  onOpenRegister,
  onOpenTracking,
}: PortalLoginPageProps) {
  const fields = view.runtime.session.loginFields;
  const profile = useWebsiteChannel();
  const loginPhoto = useChannelPhoto(profile.loginImage);
  const [authTab, setAuthTab] = useState<AuthTab>("password");
  const [values, setValues] = useState<Record<string, string>>({});
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [localError, setLocalError] = useState<string | undefined>();

  const session = snapshot.session;
  const busy = snapshot.sessionBusy || session.status === "loading";
  const feedbackError =
    authTab === "password" && snapshot.feedback && snapshot.feedback.status === "error"
      ? clientErrorText(snapshot.feedback.code, "zh-CN")
      : undefined;
  const errorText = localError ?? feedbackError;

  const switchTab = (next: AuthTab) => {
    setAuthTab(next);
    setLocalError(undefined);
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

  return (
    <div className="mm-login-stage" style={loginPhoto}>
      <div className="mm-login-card-wrap">
        <div className="mm-login-card">
          <div className="mm-login-brand-head">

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
                  ? "找回密码需接通原客户身份服务。您可联系本站客服核实原账号的办理方式。"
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
            <div className="mm-form-stack">
              <Alert tone="info" title="短信身份服务待接通">
                {CLIENT_SMS_AVAILABILITY_MESSAGE}
              </Alert>
              <Button type="button" variant="secondary" size="md" onClick={() => switchTab("password")}>
                返回账号密码登录
              </Button>
            </div>
          )}

          <ChannelContact />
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

      </div>
    </div>
  );
}
