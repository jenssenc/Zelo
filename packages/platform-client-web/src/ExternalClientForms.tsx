/** 原客户会话的注册/验证/生命周期界面；Core业务资格与原结果仍由服务端核定。 */
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ActionButton, Button, Checkbox, ConfirmAction, Input, Segmented } from "@rental-os/platform-admin/ui";
import { ClientError, clientErrorText, type ClientLifetime, type ClientLocale, type ClientView,
  type ExternalClientRecovery, type ExternalClientOperationKind, type ClientVerificationRecovery,
  type PublicActionVerificationRecovery } from "@rental-os/platform-client-contracts";
import type { ClientVerificationPurpose, ClientVerificationProof, ClientVerificationSummary, ExternalClientPolicySummary,
  ClientRegistrationProgress, ExternalClientOwnAccount, PublicActionVerificationResponse } from "@rental-os/platform-contracts/external-client";

type Props = { view: ClientView; locale: ClientLocale };
type PhoneProof = { phone: string; requestKey: string; proof: ClientVerificationProof };
const nonce = () => crypto.randomUUID().replace(/-/gu, "");
const errorCode = (error: unknown) => error instanceof ClientError ? error.code : "unavailable";
const stateLabel = { pending: "待开通", active: "已开通", rejected: "开通未通过", suspended: "已停用", closure_pending: "注销审核中", closed: "已注销" } as const;
const kindLabel: Record<ExternalClientOperationKind, readonly [string, string]> = { registration: ["客户注册", "Registration"], sms_login: ["短信登录", "SMS sign-in"],
  reset_password: ["找回密码", "Password recovery"], change_phone: ["变更登录手机号", "Login phone change"], closure: ["注销申请", "Account closure"] };
const emptyRecoveries: readonly ExternalClientRecovery[] = [];
const emptyVerifications: readonly ClientVerificationRecovery[] = [];
const emptySubscribe = () => () => {};
function useRecoveries(view: ClientView) { const port = view.runtime.session.externalCustomer;
  return useSyncExternalStore(port?.subscribe ?? emptySubscribe, port?.recoveries ?? (() => emptyRecoveries), () => emptyRecoveries); }
function useCommand(view: ClientView, key: string, context?: string) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<ClientError["code"]>();
  const mounted = useRef(true), pending = useRef<Promise<void> | null>(null);
  useEffect(() => { mounted.current = true; setBusy(false); setError(undefined);
    return () => { mounted.current = false; pending.current = null; view.runtime.cancel(key); }; }, [view, key, context]);
  return { busy, error, clearError: () => setError(undefined),
    run(work: (life: ClientLifetime) => Promise<void>) {
      if (pending.current) return pending.current;
      const life = view.runtime.captureLifetime(key);
      setBusy(true); setError(undefined);
      const operation = Promise.resolve().then(() => { life.assertCurrent(); return work(life); }).catch(error => {
        if (mounted.current && life.current() && errorCode(error) !== "stale") setError(errorCode(error));
        throw error;
      }).finally(() => { if (pending.current === operation) { pending.current = null; if (mounted.current) setBusy(false); } });
      pending.current = operation; return operation;
    } };
}
function Feedback({ code, locale }: { code?: ClientError["code"]; locale: ClientLocale }) {
  return code ? <p role="alert" className="zc-feedback">{clientErrorText(code, locale)}</p> : null;
}
function AccountForm({ onSubmit, children, busy }: { onSubmit(): Promise<void>; children: ReactNode; busy: boolean }) {
  return <form className="zc-account-form" aria-busy={busy} onSubmit={event => {
    event.preventDefault(); if (!busy && event.currentTarget.reportValidity()) void onSubmit().catch(() => undefined);
  }}>{children}</form>;
}

export function ExternalClientRecoveries({ view, locale }: Props) {
  const port = view.runtime.session.externalCustomer;
  const records = useRecoveries(view);
  const [progress, setProgress] = useState<Record<string, ClientRegistrationProgress>>({});
  const command = useCommand(view, "external-receipts");
  if (!port || !records.length) return null;
  const en = locale === "en-US";
  return <section className="zc-receipts"><h2>{en ? "Your requests" : "我的申请与原结果"}</h2>
    <ul>{records.map(record => <li key={record.id}><div>
      <strong>{kindLabel[record.kind][en ? 1 : 0]}</strong><span>{progress[record.id] ? stateLabel[progress[record.id].account.state]
        : record.status === "pending" ? en ? "Result unconfirmed" : "结果待核对" : record.status === "cancelled" ? en ? "Original request closed" : "原请求已关闭" : en ? "Request completed" : "请求已完成"}</span>
      {progress[record.id]?.application && <><p>{progress[record.id].application!.reason}</p>
        {progress[record.id].application!.decisionReason && <p>{en ? "Review: " : "审核依据："}{progress[record.id].application!.decisionReason}</p>}</>}
    </div><div className="zc-controls"><ActionButton variant="secondary" label={en ? "Check original result" : "查询原结果"} disabled={command.busy}
      onAction={() => command.run(async life => {
        const result = await port.readReceipt(record.id, life);
        if (!life.current()) return;
        if (result.state === "unknown") throw new ClientError("client_operation_unknown");
        if (result.state === "completed" && record.kind === "registration") {
          const current = await port.registrationProgress(record.id, life); life.assertCurrent();
          setProgress(value => ({ ...value, [record.id]: current }));
        }
      })} />
      {record.status === "pending" && <ConfirmAction tone="neutral" label={en ? "Close original request" : "关闭原请求"} disabled={command.busy}
        onConfirm={() => command.run(async life => { await port.cancelRecovery(record.id, life); })} />}
      {record.status !== "pending" && <ActionButton variant="secondary" label={en ? "Remove local reference" : "清除本机记录"} disabled={command.busy}
        onAction={() => command.run(async life => { life.assertCurrent(); port.dismissCompleted(record.id); })} />}
    </div></li>)}</ul><Feedback code={command.error} locale={locale} />
  </section>;
}

export function CustomerPhoneVerification({ view, locale, purpose, onProof, invitation, grant, disabled = false }: Props & {
  purpose: ClientVerificationPurpose; onProof(value?: PhoneProof): void;
  invitation?: string; grant?: string; disabled?: boolean;
}) {
  const port = view.runtime.session.externalCustomer, id = useId();
  const getRecoveries = useCallback(() => port?.verificationRequests({ purpose, grant, invitation }) ?? emptyVerifications, [port, purpose, grant, invitation]);
  const recoveries = useSyncExternalStore(port?.subscribe ?? emptySubscribe, getRecoveries, () => emptyVerifications);
  const proofCallback = useRef(onProof); proofCallback.current = onProof;
  const [phone, setPhone] = useState(""), [code, setCode] = useState(""), [selectedKey, setSelectedKey] = useState<string>();
  const [verified, setVerified] = useState<ClientVerificationProof>(), [clock, setClock] = useState(Date.now);
  const recovery = recoveries.find(row => row.requestKey === selectedKey && row.purpose === purpose) ?? recoveries.find(row => row.purpose === purpose);
  const requestKey = recovery?.requestKey, challenge = recovery?.summary, unknown = Boolean(recovery && !challenge);
  const context = JSON.stringify([purpose, grant, invitation]);
  const command = useCommand(view, `external-phone:${id}`, context), en = locale === "en-US";
  const normalizedPhone = phone.trim().startsWith("+") ? phone.trim() : `+86${phone.trim()}`;
  const maskedPhone = normalizedPhone.slice(0, Math.max(0, normalizedPhone.length - 8)) + "****" + normalizedPhone.slice(-4);
  const phoneMatches = /^(?:1[3-9][0-9]{9}|\+[1-9][0-9]{7,14})$/u.test(phone.trim()) && (!recovery || recovery.maskedPhone === maskedPhone);
  const terminal = Boolean(challenge && (challenge.consumed || ["failed", "cancelled"].includes(challenge.delivery)));
  const expired = Boolean(challenge && Date.parse(challenge.expiresAt) <= clock);
  useEffect(() => {
    setVerified(undefined); setCode(""); proofCallback.current(undefined);
  }, [requestKey, purpose, grant, invitation]);
  useEffect(() => { setPhone(""); setSelectedKey(undefined); setClock(Date.now()); }, [context]);
  useEffect(() => {
    const expiration = Math.min(challenge ? Date.parse(challenge.expiresAt) : Infinity, verified ? Date.parse(verified.expiresAt) : Infinity);
    if (!Number.isFinite(expiration)) return;
    const remaining = expiration - Date.now();
    if (remaining <= 0) { setClock(Date.now()); if (verified) { setVerified(undefined); proofCallback.current(undefined); } return; }
    const timer = window.setTimeout(() => { setClock(Date.now()); if (verified) { setVerified(undefined); proofCallback.current(undefined); } }, Math.min(remaining + 1, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [challenge?.expiresAt, verified]);
  useEffect(() => { if (terminal) { setVerified(undefined); proofCallback.current(undefined); } }, [terminal]);
  const request = () => command.run(async life => {
    if (!port || !port.writable || disabled || !phoneMatches || requestKey) throw new ClientError("proof_invalid");
    const key = nonce(); setSelectedKey(key); setClock(Date.now()); onProof(undefined);
    await port.requestVerification({ requestKey: key, purpose, phone, ...(invitation ? { invitation } : {}), ...(grant ? { grant } : {}) }, life);
  });
  return <fieldset className="zc-phone-verification" disabled={disabled || command.busy}><legend>{en ? "Verify your phone" : "验证手机号"}</legend>
    <label htmlFor={`${id}-phone`}>{en ? "Phone number" : purpose === "change_phone" ? "新的登录手机号" : "手机号"}
      <Input id={`${id}-phone`} type="tel" autoComplete="tel" inputMode="tel" maxLength={32} required value={phone}
        onChange={event => { setPhone(event.target.value); setVerified(undefined); onProof(undefined); }} /></label>
    {recovery && <p role="status">{en ? `Original code request: ${recovery.maskedPhone}. Re-enter this full number to continue verification.`
      : `原验证码请求：${recovery.maskedPhone}。继续验证时请填写同一完整号码。`}</p>}
    <div className="zc-controls">
      {!requestKey ? <ActionButton variant="secondary" label={en ? "Send code" : "获取验证码"} disabled={disabled || !port?.writable || !phoneMatches} onAction={request} />
        : <ActionButton variant="secondary" label={en ? "Check delivery" : "查询发送结果"} onAction={() => command.run(async life => {
          if (!port) throw new ClientError("unavailable"); await port.verificationStatus(requestKey, life); life.assertCurrent(); setClock(Date.now());
        })} />}
      {requestKey && !terminal && <ConfirmAction tone="neutral" label={en ? "Close code request" : "关闭验证码请求"} onConfirm={() => command.run(async life => {
        if (!port) throw new ClientError("unavailable"); await port.cancelVerification(requestKey, purpose, life); life.assertCurrent(); setClock(Date.now());
      })} />}
      {requestKey && terminal && <ActionButton variant="secondary" label={en ? "Start a new verification" : "开始新的号码验证"} onAction={() => command.run(async life => {
        if (!port) throw new ClientError("unavailable"); life.assertCurrent(); port.dismissVerification(requestKey);
        setSelectedKey(undefined); setCode(""); setVerified(undefined); setClock(Date.now()); onProof(undefined);
      })} />}
    </div>
    {(unknown || challenge?.delivery === "unknown" || challenge?.delivery === "sending") && <p role="status">{en ? "Delivery is unconfirmed. Check the original request; do not resend it." : "发送结果尚未确认，可填写已经收到的验证码，或查询原发送结果。"}</p>}
    {challenge?.delivery === "failed" && <p role="alert">{en ? "The code could not be sent." : "验证码发送失败，请核对短信服务后重新申请。"}</p>}
    {challenge?.delivery === "cancelled" && <p role="status">{en ? "This verification is closed. A message already sent by the provider may still arrive; its code is no longer usable." : "本次号码验证已关闭。供应商已发出的短信仍可能到达，但此验证码已不可使用。"}</p>}
    {challenge?.consumed && <p role="status">{en ? "This verification was used. Check the original account request before starting another." : "本次证明已用于办理，请先核对原办理结果。"}</p>}
    {expired && !terminal && <p role="status">{en ? "The code expired. Close the original verification before requesting a new one." : "验证码已到期，请先关闭原验证，再申请新验证码。"}</p>}
    {challenge && !terminal && !expired && !verified && <>
      <label htmlFor={`${id}-code`}>{en ? "Verification code" : "短信验证码"}<Input id={`${id}-code`} value={code} inputMode="numeric" autoComplete="one-time-code"
        maxLength={6} pattern="[0-9]{6}" onChange={event => setCode(event.target.value)} /></label>
      <ActionButton variant="secondary" label={en ? "Verify code" : "验证号码"} disabled={!phoneMatches || !/^[0-9]{6}$/u.test(code)} onAction={() => command.run(async life => {
        if (!port || !challenge) throw new ClientError("unavailable");
        const proof = await port.verifyCode(challenge.challengeId, code, life); life.assertCurrent();
        setCode(""); setVerified(proof); onProof({ phone, requestKey: requestKey!, proof });
      })} />
    </>}
    {verified && <p role="status">{en ? "Phone verified. Complete this request shortly." : "号码已验证，请在证明有效期内完成本次办理。"}</p>}
    <Feedback code={command.error} locale={locale} />
  </fieldset>;
}

export function ExternalCustomerAuth({ view, locale, initialMode = "password", invitation }: Props & {
  initialMode?: "password" | "sms" | "register" | "reset"; invitation?: string;
}) {
  const port = view.runtime.session.externalCustomer, en = locale === "en-US", prefix = useId();
  const [mode, setMode] = useState(initialMode), [policy, setPolicy] = useState<ExternalClientPolicySummary>();
  const [policyFailed, setPolicyFailed] = useState(false), [phoneProof, setPhoneProof] = useState<PhoneProof>();
  const [account, setAccount] = useState(""), [password, setPassword] = useState(""), [confirm, setConfirm] = useState(""), [name, setName] = useState(""), [agreed, setAgreed] = useState(false);
  const [result, setResult] = useState<string>(), command = useCommand(view, "external-auth-form"), form = useRef<HTMLDivElement>(null);
  const recoveries = useRecoveries(view);
  useEffect(() => {
    if (!port) return;
    const life = view.runtime.captureLifetime("external-auth-policy");
    void port.policy(life).then(value => { life.assertCurrent(); setPolicy(value); setPolicyFailed(false); }).catch(() => { if (life.current()) setPolicyFailed(true); });
    return () => view.runtime.cancel("external-auth-policy");
  }, [port, view]);
  const kind: ExternalClientOperationKind = mode === "register" ? "registration" : mode === "reset" ? "reset_password" : "sms_login";
  const pending = recoveries.some(record => record.status === "pending" && record.kind === kind);
  const submit = () => command.run(async life => {
    const nativeForm = form.current?.querySelector("form");
    if (!nativeForm?.reportValidity()) throw new ClientError("proof_invalid");
    if (mode === "password") { await view.signIn({ account, password }); }
    else {
      if (!port || !phoneProof || Date.parse(phoneProof.proof.expiresAt) <= Date.now() || pending) throw new ClientError("proof_invalid");
      const proof = { requestKey: nonce(), challengeId: phoneProof.proof.challengeId, proof: phoneProof.proof.proof };
      if (mode === "sms") await view.signInWithSms({ ...proof, phone: phoneProof.phone });
      else if (mode === "register") {
        if (!policy || !agreed || password !== confirm) throw new ClientError("password_invalid");
        const receipt = await port.register({ ...proof, phone: phoneProof.phone, displayName: name, password,
          agreementVersion: policy.agreement.version, ...(invitation ? { invitation } : {}) }, life);
        life.assertCurrent(); setPassword(""); setConfirm(""); setPhoneProof(undefined);
        setResult(receipt.account?.state === "pending" ? en ? "Application submitted for review." : "注册申请已提交，等待审核。" : en ? "Account opened. Please sign in." : "客户账号已开通，请登录。" );
      } else {
        if (password !== confirm) throw new ClientError("password_invalid");
        await port.resetPassword({ ...proof, phone: phoneProof.phone, newPassword: password }, life); life.assertCurrent();
        setPassword(""); setConfirm(""); setPhoneProof(undefined); setResult(en ? "Password updated. Please sign in." : "密码已更新，请重新登录。" );
      }
    }
    const feedback = view.getSnapshot().feedback;
    if (feedback?.status === "error") throw new ClientError(feedback.code);
  });
  return <div ref={form} className="zc-external-auth"><h1>{en ? "Customer account" : "客户账号"}</h1>
    <p>{en ? "Use one customer account for services explicitly opened by this tenant." : "使用同一客户账号进入本租户已开放的业务服务。"}</p>
    <Segmented value={mode} disabled={command.busy} options={[
      { value: "password", label: en ? "Password" : "密码登录" },
      ...(policy?.enabled && policy.smsLogin ? [{ value: "sms", label: en ? "SMS" : "短信登录" }] : []),
      ...(policy?.enabled && (policy.registration !== "disabled" || invitation) ? [{ value: "register", label: en ? "Register" : "注册" }] : []),
      ...(policy?.enabled ? [{ value: "reset", label: en ? "Recover" : "找回密码" }] : []),
    ]} onChange={value => { setMode(value as typeof mode); setPhoneProof(undefined); setPassword(""); setConfirm(""); setResult(undefined); command.clearError(); }} />
    {policyFailed && <p role="status">{en ? "Self-service is unavailable. Existing customer accounts can still use the sign-in form." : "客户自助入口暂不可用，可使用原客户账号登录。"}</p>}
    {policy && !policy.enabled && <p role="status">{en ? "Customer self-service is disabled." : "本租户已关闭客户自助入口。"}</p>}
    {mode !== "password" && (!policy?.enabled || mode === "sms" && !policy.smsLogin || mode === "register" && policy.registration === "disabled" && !invitation)
      ? <p role="status">{en ? "This service is unavailable." : "此客户服务当前未开放，请选择可用的登录方式。"}</p>
      : <AccountForm busy={command.busy} onSubmit={submit}>
        {mode === "password" ? <label htmlFor={`${prefix}-account`}>{view.runtime.session.loginFields[0]?.label[locale] ?? (en ? "Account" : "账号")}
          <Input id={`${prefix}-account`} autoComplete="username" value={account} maxLength={191} required disabled={command.busy} onChange={event => setAccount(event.target.value)} /></label>
          : <CustomerPhoneVerification key={mode} view={view} locale={locale} purpose={mode === "sms" ? "login" : mode === "register" ? "register" : "reset_password"}
            invitation={mode === "register" ? invitation : undefined} disabled={command.busy || pending} onProof={setPhoneProof} />}
        {mode === "register" && <label htmlFor={`${prefix}-name`}>{en ? "Name" : "客户名称"}<Input id={`${prefix}-name`} maxLength={100} required value={name} disabled={command.busy} onChange={event => setName(event.target.value)} /></label>}
        {mode !== "sms" && <label htmlFor={`${prefix}-password`}>{en ? mode === "password" ? "Password" : "New password" : mode === "password" ? "密码" : "设置新密码"}
          <Input.Password id={`${prefix}-password`} value={password} autoComplete={mode === "password" ? "current-password" : "new-password"} maxLength={1024} required disabled={command.busy} onChange={event => setPassword(event.target.value)} /></label>}
        {mode !== "sms" && mode !== "password" && <label htmlFor={`${prefix}-confirm`}>{en ? "Confirm password" : "确认密码"}<Input.Password id={`${prefix}-confirm`} value={confirm}
          autoComplete="new-password" maxLength={1024} required disabled={command.busy} onChange={event => setConfirm(event.target.value)} /></label>}
        {mode === "register" && policy && <Checkbox checked={agreed} disabled={command.busy} onChange={event => setAgreed(event.target.checked)}>
          {en ? "I have read and accept " : "我已阅读并同意"}<a href={policy.agreement.path}>{policy.agreement.title}</a></Checkbox>}
        <ActionButton type="submit" label={mode === "register" ? en ? "Submit registration" : "提交注册" : mode === "reset" ? en ? "Update password" : "重置密码" : en ? "Sign in" : "登录"}
          disabled={command.busy || Boolean(pending) || mode !== "password" && (!port?.writable || !phoneProof) || mode === "register" && !agreed}
          onClickCapture={event => event.preventDefault()} onAction={submit} />
      </AccountForm>}
    {result && <p role="status" className="zc-feedback">{result}</p>}<Feedback code={command.error} locale={locale} />
    <ExternalClientRecoveries view={view} locale={locale} />
  </div>;
}

export function ExternalCustomerAccount({ view, locale }: Props) {
  const port = view.runtime.session.externalCustomer, en = locale === "en-US", prefix = useId();
  const [data, setData] = useState<ExternalClientOwnAccount>(), [mode, setMode] = useState("profile");
  const [current, setCurrent] = useState(""), [next, setNext] = useState(""), [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState(""), [phoneProof, setPhoneProof] = useState<PhoneProof>();
  const [result, setResult] = useState<string>();
  const command = useCommand(view, "external-account-form");
  const recoveries = useRecoveries(view);
  useEffect(() => {
    if (!port) return;
    const life = view.runtime.captureLifetime("external-account");
    void port.ownAccount(life).then(value => { life.assertCurrent(); setData(value); }).catch(() => { /* 明确展示不可读取，不假造账号状态。 */ });
    return () => view.runtime.cancel("external-account");
  }, [port, view]);
  const submit = () => command.run(async life => {
    if (mode === "password") {
      if (next !== confirm || !current || !next) throw new ClientError("password_invalid");
      await view.changePassword({ currentPassword: current, newPassword: next });
      const feedback = view.getSnapshot().feedback;
      if (feedback?.status === "error") throw new ClientError(feedback.code);
    } else {
      if (!port || !phoneProof || Date.parse(phoneProof.proof.expiresAt) <= Date.now()) throw new ClientError("proof_invalid");
      const proof = { requestKey: nonce(), challengeId: phoneProof.proof.challengeId, proof: phoneProof.proof.proof };
      if (mode === "phone") await port.changePhone({ ...proof, phone: phoneProof.phone }, life);
      else {
        await port.requestClosure({ ...proof, reason }, life); life.assertCurrent();
        setResult(en ? "Closure requested. Account closure requires review of outstanding responsibilities." : "注销申请已提交，需审核在办业务与后续责任后办理。" );
        setPhoneProof(undefined);
        const refreshed = await port.ownAccount(life); life.assertCurrent(); setData(refreshed);
      }
    }
  });
  if (!port) return <p role="status">{en ? "Customer account management is unavailable." : "此宿主未选择外部客户账号管理。"}</p>;
  const blocked = data?.account.state !== "active" || !port.writable || command.busy || recoveries.some(record => record.status === "pending" && record.kind === (mode === "phone" ? "change_phone" : "closure"));
  return <section className="zc-account"><h1>{en ? "Account security" : "客户账号与安全"}</h1>
    <Segmented value={mode} disabled={command.busy} options={[{ value: "profile", label: en ? "Account" : "账号" }, { value: "password", label: en ? "Password" : "修改密码" },
      { value: "phone", label: en ? "Phone" : "登录手机号" }, { value: "closure", label: en ? "Closure" : "注销申请" }]}
      onChange={value => { setMode(String(value)); setCurrent(""); setNext(""); setConfirm(""); setPhoneProof(undefined); setResult(undefined); command.clearError(); }} />
    {mode === "profile" ? data ? <><dl className="zc-account-facts"><dt>{en ? "Customer" : "客户"}</dt><dd>{data.account.displayName}</dd>
      <dt>{en ? "Login phone" : "登录手机号"}</dt><dd>{data.account.maskedPhone}</dd><dt>{en ? "State" : "状态"}</dt><dd>{stateLabel[data.account.state]}</dd></dl>
      {data.applications.length > 0 && <ul className="zc-items">{data.applications.map(application => <li key={application.id}><div><h2>{application.kind === "closure" ? en ? "Closure request" : "注销申请" : en ? "Registration request" : "开通申请"}</h2>
        <p>{application.reason}</p>{application.decisionReason && <p>{en ? "Review: " : "审核依据："}{application.decisionReason}</p>}
        {application.handledAt && <p>{en ? "Reviewed at: " : "审核时间："}{application.handledAt}</p>}</div>
        <span>{application.state === "pending" ? en ? "Pending review" : "待审核" : application.state === "approved" ? en ? "Approved" : "已通过" : en ? "Rejected" : "未通过"}</span></li>)}</ul>}</>
      : <p role="status">{en ? "Account details are unavailable." : "账号资料暂不可读取。"}<ActionButton variant="secondary" label={en ? "Retry" : "重新读取"} onAction={() => command.run(async life => { const refreshed = await port.ownAccount(life); life.assertCurrent(); setData(refreshed); })} /></p>
      : <AccountForm busy={command.busy} onSubmit={submit}>
        {mode === "password" ? <>
          <label htmlFor={`${prefix}-current`}>{en ? "Current password" : "当前密码"}<Input.Password id={`${prefix}-current`} value={current} maxLength={1024} autoComplete="current-password" required onChange={event => setCurrent(event.target.value)} /></label>
          <label htmlFor={`${prefix}-next`}>{en ? "New password" : "新密码"}<Input.Password id={`${prefix}-next`} value={next} maxLength={1024} autoComplete="new-password" required onChange={event => setNext(event.target.value)} /></label>
          <label htmlFor={`${prefix}-confirm`}>{en ? "Confirm password" : "确认新密码"}<Input.Password id={`${prefix}-confirm`} value={confirm} maxLength={1024} autoComplete="new-password" required onChange={event => setConfirm(event.target.value)} /></label>
        </> : <>
          <p>{mode === "phone" ? en ? "This changes your login number and revokes existing sessions. Business contact numbers remain Core-owned." : "更改登录号码后，旧会话会退出。业务联系电话仍在所属业务中维护。"
            : en ? "Closure ends account access after review; contracts and financial history are retained." : "注销经审核后关闭账号使用权，合同、账票与历史归属保留。"}</p>
          <CustomerPhoneVerification key={mode} view={view} locale={locale} purpose={mode === "phone" ? "change_phone" : "closure"} disabled={blocked} onProof={setPhoneProof} />
          {mode === "closure" && <label htmlFor={`${prefix}-reason`}>{en ? "Reason" : "注销原因"}<Input.TextArea id={`${prefix}-reason`} value={reason} maxLength={1000} required disabled={blocked} onChange={event => setReason(event.target.value)} /></label>}
        </>}
        <ActionButton label={mode === "password" ? en ? "Save password" : "保存密码" : mode === "phone" ? en ? "Change login phone" : "变更登录手机号" : en ? "Request closure" : "申请注销"}
          danger={mode === "closure"} type="submit" disabled={mode === "password" ? command.busy : blocked || !phoneProof || mode === "closure" && !reason.trim()}
          onClickCapture={event => event.preventDefault()} onAction={submit} />
      </AccountForm>}
    {result && <p role="status">{result}</p>}<Feedback code={command.error} locale={locale} />
    <ExternalClientRecoveries view={view} locale={locale} />
  </section>;
}

const noActionRecoveries: readonly PublicActionVerificationRecovery[] = [];
/** 单次收货/交接验证面；不创建会员，不将已验证token显示或送给模型，业务仍由所属Core办理。 */
export function VerifiedPublicAction({ view, locale, grant, onVerified }: Props & {
  grant: string; onVerified(value: PublicActionVerificationResponse): void;
}) {
  const port = view.runtime.session.externalCustomer, en = locale === "en-US", id = useId();
  const getRecoveries = useCallback(() => port?.publicActionRecoveries(grant) ?? noActionRecoveries, [port, grant]);
  const recoveries = useSyncExternalStore(port?.subscribe ?? emptySubscribe, getRecoveries, () => noActionRecoveries);
  const [phoneProof, setPhoneProof] = useState<PhoneProof>();
  const command = useCommand(view, `public-action-verification:${id}`, grant);
  useEffect(() => { setPhoneProof(undefined); }, [grant]);
  if (!port) return <p role="status">{en ? "This action cannot be verified in this host." : "此宿主未接通单次办理验证。"}</p>;
  return <section className="zc-account"><CustomerPhoneVerification view={view} locale={locale} purpose="public_action" grant={grant}
    disabled={command.busy || recoveries.some(row => row.status !== "cancelled")} onProof={setPhoneProof} />
    <ActionButton label={en ? "Confirm phone verification" : "确认本次号码验证"} disabled={command.busy || !port.writable || !phoneProof || recoveries.some(row => row.status !== "cancelled")}
      onAction={() => command.run(async life => {
        if (!phoneProof || Date.parse(phoneProof.proof.expiresAt) <= Date.now()) throw new ClientError("proof_invalid");
        const verification = await port.verifyPublicAction({ requestKey: nonce(), challengeId: phoneProof.proof.challengeId, proof: phoneProof.proof.proof,
          phone: phoneProof.phone, grant, verificationRequestKey: phoneProof.requestKey }, life);
        life.assertCurrent(); setPhoneProof(undefined); onVerified(verification);
      })} />
    {recoveries.map(record => <div className="zc-recovery" key={record.id}><p role="status">{en ? "Original verification" : "原办理核验"} · {record.status === "pending"
      ? en ? "Result unconfirmed" : "结果待核对" : record.status === "completed" ? en ? "Verified" : "已核验" : en ? "Closed" : "已关闭"}</p>
      <div className="zc-controls"><ActionButton variant="secondary" label={en ? "Read original verification" : "读取原核验结果"} disabled={command.busy}
        onAction={() => command.run(async life => { const result = await port.readPublicAction(record.id, life); life.assertCurrent();
          if (result.state === "unknown") throw new ClientError("client_operation_unknown");
          if (result.state === "completed") onVerified(result.verification);
        })} />
        {record.status === "pending" && <ConfirmAction tone="neutral" label={en ? "Close original verification" : "关闭原核验"} disabled={command.busy}
          onConfirm={() => command.run(async life => { const result = await port.cancelPublicAction(record.id, life); life.assertCurrent();
            if (result.state === "completed") onVerified(result.verification); })} />}
      </div></div>)}<Feedback code={command.error} locale={locale} />
  </section>;
}
