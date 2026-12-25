/** 原安全基线表单与概览。宿主供给当前会话、请求和缓存，草稿保护及单次保存沿原适配。 */
import { useRef, useState } from "react";
import { InputNumber } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, CalendarClock, CheckCircle2, Clock3, Eye, EyeOff, Fingerprint, Info, KeyRound, Lock, PencilLine, Shield, ShieldAlert, ShieldCheck, SlidersHorizontal, Timer, Type } from "lucide-react";
import type { SystemSecurityBaselineConfig } from "@rental-os/platform-contracts";
import { usePlatformSettingsApi } from "./client";
import { canReadSecurityBaseline, canWriteSecurityBaseline, PLATFORM_SETTINGS_ROUTES } from "./platformSettingsAccess";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useLocale } from "../../app/locale";
import { resolveAdminBrandName } from "../../app/branding";
import { useServerFormSync } from "../../app/useServerFormSync";
import { QueryState } from "../../components/QueryState";
import { PageHeading } from "../../components/PageHeading";
import { SettingsWorkspace } from "../../components/settings/SettingsWorkspace";
import { WorkspacePageActions } from "../../components/workspace/WorkspaceHeader";
import { ActionButton, Alert, App, Button, ConfirmAction, DataTableStatus, Form, SaveButton, Select, Switch } from "../../components/ui";
import ui from "../../components/platform/PlatformConsole.module.css";
import styles from "./PlatformSettings.module.css";

const MASKING_FIELDS = [
  { key: "phone", label: "手机号", sample: "138 **** 0962", hint: "列表与导出视图中默认隐藏中间四位号码" },
  { key: "identityNo", label: "身份证", sample: "3***************2", hint: "仅保留首尾校验位，防止证件号明文外泄" },
  { key: "driverLicenseNo", label: "资质证件", sample: "N*******8", hint: "对驾驶证与行业资质编号应用统一脱敏规则" },
  { key: "email", label: "邮箱", sample: "l***@example.org", hint: "对客户及运营联系邮箱前缀做局部遮蔽" },
  { key: "apiKey", label: "凭据", sample: "不回显", hint: "配置页与审计记录禁止回显完整凭据明文" },
] as const;

function addMinutesClock(baseHour: number, baseMinute: number, deltaMinutes: number) {
  const total = ((baseHour * 60 + baseMinute + Math.max(0, Math.round(deltaMinutes))) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function PlatformSecuritySettings() {
  const { t } = useLocale();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const api = usePlatformSettingsApi();
  const runtime = useAdminRuntime();
  const { user, sessionVerified } = useAdminSession();
  const epoch = runtime.currentSessionEpoch();
  const allowed = sessionVerified && canReadSecurityBaseline(user);
  const canSave = sessionVerified && canWriteSecurityBaseline(user);
  const pending = useRef<Promise<SystemSecurityBaselineConfig> | null>(null);
  const [form] = Form.useForm<SystemSecurityBaselineConfig>();
  const [resetVersion, setResetVersion] = useState(0);
  const security = useQuery({ queryKey: ["security-baseline", runtime.currentSessionEpoch()], queryFn: ({ signal }) => api.securityBaseline(signal), enabled: allowed, meta: { liveRefresh: false } });
  const formMounted = allowed && !security.isLoading && Boolean(security.data);
  const draft = Form.useWatch([], form);
  const isCurrent = useServerFormSync(form, security.data, () => { if (security.data) form.setFieldsValue(security.data); }, String(resetVersion), formMounted);
  const save = useMutation({
    mutationFn: (config: SystemSecurityBaselineConfig) => {
      const current = runtime.getSession();
      if (runtime.currentSessionEpoch() !== epoch || !current.sessionVerified || !canWriteSecurityBaseline(current.user)) throw new Error(t("当前没有平台参数管理权限"));
      if (!isCurrent()) throw new Error(t("服务端配置已变更，请重新打开本页核对后再保存"));
      return api.saveSecurityBaseline(config);
    },
    onSuccess: async () => {
      if (runtime.currentSessionEpoch() !== epoch) return;
      message.success(t("安全基线已保存"));
      try { await queryClient.invalidateQueries({ queryKey: ["security-baseline", epoch] }, { throwOnError: true }); }
      catch { message.warning(t("安全基线已保存，读取失败，请重新读取。")); }
    },
    onError: (error: Error) => message.error(error.message || t("安全基线保存失败")),
  });
  function submit(values: SystemSecurityBaselineConfig) {
    if (pending.current) return pending.current;
    const request = save.mutateAsync(values);
    pending.current = request;
    void request.finally(() => { if (pending.current === request) pending.current = null; }).catch(() => undefined);
    return request;
  }
  if (!allowed) return <Alert type="warning" showIcon title={t("当前没有平台参数管理权限")} />;

  const server = security.data;
  const effectiveLogin = draft?.loginRateLimit ?? server?.loginRateLimit;
  const maxFailures = Number(effectiveLogin?.maxFailures ?? server?.loginRateLimit.maxFailures ?? 5);
  const windowMinutes = Number(effectiveLogin?.windowMinutes ?? server?.loginRateLimit.windowMinutes ?? 15);
  const lockMinutes = Number(effectiveLogin?.lockMinutes ?? server?.loginRateLimit.lockMinutes ?? 30);
  const triggerOffset = Math.max(1, Math.min(windowMinutes, Math.ceil(windowMinutes / 2)));
  const lockDiff = server && effectiveLogin && Number.isFinite(lockMinutes) && lockMinutes !== server.loginRateLimit.lockMinutes;
  const isDirty = Boolean(server && draft && JSON.stringify({
    loginRateLimit: draft.loginRateLimit ?? server.loginRateLimit,
    passwordPolicy: draft.passwordPolicy ?? server.passwordPolicy,
    masking: draft.masking ?? server.masking,
    secondConfirmation: draft.secondConfirmation ?? server.secondConfirmation,
  }) !== JSON.stringify({
    loginRateLimit: server.loginRateLimit,
    passwordPolicy: server.passwordPolicy,
    masking: server.masking,
    secondConfirmation: server.secondConfirmation,
  }));
  const changedFields: string[] = [];
  if (server && draft) {
    const nextLogin = draft.loginRateLimit ?? server.loginRateLimit;
    if (nextLogin.enabled !== server.loginRateLimit.enabled) changedFields.push(t("登录失败锁定"));
    if (nextLogin.maxFailures !== server.loginRateLimit.maxFailures) changedFields.push(t("最大失败次数"));
    if (nextLogin.windowMinutes !== server.loginRateLimit.windowMinutes) changedFields.push(t("统计窗口"));
    if (nextLogin.lockMinutes !== server.loginRateLimit.lockMinutes) changedFields.push(t("锁定时长"));
    const nextPassword = draft.passwordPolicy ?? server.passwordPolicy;
    if (nextPassword.minLength !== server.passwordPolicy.minLength) changedFields.push(t("密码最小长度"));
    if (nextPassword.expireDays !== server.passwordPolicy.expireDays) changedFields.push(t("密码有效天数"));
    if (nextPassword.requireLetter !== server.passwordPolicy.requireLetter) changedFields.push(t("必须含字母"));
    if (nextPassword.requireNumber !== server.passwordPolicy.requireNumber) changedFields.push(t("必须含数字"));
    if (nextPassword.disallowDefaultPassword !== server.passwordPolicy.disallowDefaultPassword) changedFields.push(t("禁用默认密码"));
    const nextMasking = draft.masking ?? server.masking;
    for (const field of MASKING_FIELDS) {
      if (nextMasking[field.key] !== server.masking[field.key]) changedFields.push(`${t("脱敏")} · ${t(field.label)}`);
    }
    const nextConfirm = draft.secondConfirmation ?? server.secondConfirmation;
    if (nextConfirm.enabled !== server.secondConfirmation.enabled) changedFields.push(t("二次确认开关"));
    if (JSON.stringify(nextConfirm.actions ?? []) !== JSON.stringify(server.secondConfirmation.actions ?? [])) changedFields.push(t("受控动作"));
  }
  const reloadPrompt = isDirty && changedFields.length > 0
    ? `${t("以下未保存修改将被清除")}：${changedFields.join("、")}。${t("是否继续重新读取？")}`
    : t("重新读取会清除尚未保存的修改，是否继续？");

  return <QueryState loading={security.isLoading} error={security.error} onRetry={() => security.refetch({ throwOnError: true })}>
    {server && <div className={ui.root}>
      <Form form={form} layout="vertical" disabled={!canSave || save.isPending} onFinish={values => { void submit(values).catch(() => undefined); }}>
        <WorkspacePageActions>
          <ConfirmAction tone="neutral" label={t("重新读取")} disabled={save.isPending || security.isFetching} prompt={reloadPrompt} onConfirm={async () => {
            await security.refetch({ throwOnError: true });
            // Explicitly reloading permits discarding a stale draft; background refetch never does.
            form.resetFields(); setResetVersion(value => value + 1); save.reset();
          }} />
          {canSave && <SaveButton label={t("保存安全基线")} form={form} pending={save.isPending} onSave={submit} />}
        </WorkspacePageActions>
        <SettingsWorkspace variant="tabs" sections={[
          { key: "login", label: t("登录保护"), description: t("失败锁定与统计窗口"), content: <div className={ui.paramLayout}>
            <div className={ui.paramMain}>
              <div className={ui.toggleBanner}>
                <div className={ui.toggleBannerLead}>
                  <span className="uxd-symbol" data-tone="info"><ShieldCheck size={19} aria-hidden /></span>
                  <div className={ui.settingMeta}>
                    <span className={ui.panelTitle}>{t("登录失败锁定")}</span>
                    <span className={ui.settingHint}>{t("统计窗口内连续输错密码达到上限时，临时锁定账号。")}</span>
                  </div>
                </div>
                <div className={ui.settingControl}>
                  <Form.Item name={["loginRateLimit", "enabled"]} valuePropName="checked"><Switch /></Form.Item>
                </div>
              </div>
              <section className={ui.panelCard}>
                <div className={ui.panelHeader}>
                  <h3 className={ui.panelTitle}>{t("锁定规则")}</h3>
                </div>
                <div className={ui.panelBody}>
                  <div className={ui.numberGrid} style={{ paddingTop: 0 }}>
                    {([["maxFailures", "最大失败次数"], ["windowMinutes", "统计窗口（分钟）"], ["lockMinutes", "锁定时长（分钟）"]] as const).map(([key, label]) => (
                      <Form.Item key={key} name={["loginRateLimit", key]} label={t(label)} rules={[{ required: true, type: "number", min: 1 }]}>
                        <InputNumber min={1} style={{ width: "100%" }} />
                      </Form.Item>
                    ))}
                  </div>
                  {lockDiff && <p className={ui.diffHint}><PencilLine size={14} aria-hidden />{t("锁定时长已从")} {server.loginRateLimit.lockMinutes} {t("分钟修改为")} {lockMinutes} {t("分钟，尚未保存。")}</p>}
                </div>
              </section>
              <section className={ui.timelineCard} aria-label={t("规则示例")}>
                <div className={ui.timelineHead}><Clock3 size={15} aria-hidden />{t("规则示例")}</div>
                <div className={ui.timelineTrack}>
                  <span className={ui.timelineTime}>10:00</span>
                  <span className={`${ui.timelineTime} ${ui.timelineNodeCenter}`}>{addMinutesClock(10, 0, triggerOffset)}</span>
                  <span className={`${ui.timelineTime} ${ui.timelineNodeEnd}`}>{addMinutesClock(10, 0, triggerOffset + lockMinutes)}</span>
                </div>
                <div className={ui.timelineBar} aria-hidden>
                  <span className={ui.timelineDot} />
                  <span className={ui.timelineLine} />
                  <span className={`${ui.timelineDot} ${ui.timelineDotWarn}`} />
                  <span className={`${ui.timelineLine} ${ui.timelineLineWarn}`} />
                  <span className={ui.timelineDot} />
                </div>
                <div className={ui.timelineTrack}>
                  <span className={ui.timelineCaption}>{t("首次输错")}</span>
                  <span className={`${ui.timelineCaption} ${ui.timelineNodeCenter}`}>{t("第")} {maxFailures} {t("次输错")}</span>
                  <span className={`${ui.timelineCaption} ${ui.timelineNodeEnd}`}>{t("锁定结束")}</span>
                </div>
              </section>
            </div>
            <aside className={ui.liveSummaryCard} aria-label={t("当前生效")}>
              <div className={ui.liveSummaryHead}><Shield size={15} aria-hidden />{t("当前生效")}</div>
              <ul className={ui.kvList}>
                <li className={ui.kvRow}><span className={ui.kvLabel}>{t("启用失败锁定")}</span><span className={ui.kvValue}>{t(server.loginRateLimit.enabled ? "是" : "否")}</span></li>
                <li className={ui.kvRow}><span className={ui.kvLabel}>{t("最大失败次数")}</span><span className={ui.kvValue}>{server.loginRateLimit.maxFailures} {t("次")}</span></li>
                <li className={ui.kvRow}><span className={ui.kvLabel}>{t("统计窗口")}</span><span className={ui.kvValue}>{server.loginRateLimit.windowMinutes} {t("分钟")}</span></li>
                <li className={ui.kvRow}><span className={ui.kvLabel}>{t("锁定时长")}</span><span className={ui.kvValue}>{server.loginRateLimit.lockMinutes} {t("分钟")}</span></li>
                <li className={ui.kvRow}><span className={ui.kvLabel}>{t("密码最短")}</span><span className={ui.kvValue}>{server.passwordPolicy.minLength} {t("位")}</span></li>
              </ul>
              <div className={ui.liveSummaryFoot}>
                <Button type="link" style={{ paddingInline: 0 }} onClick={() => navigate("/platform/operations")}>{t("返回安全概览")} <ArrowUpRight size={14} /></Button>
              </div>
            </aside>
          </div> },
          { key: "password", label: t("密码策略"), description: t("长度、复杂度与有效期"), content: <section className={ui.panelCard}>
            <div className={ui.panelHeader}>
              <div className={ui.panelTitleBlock}>
                <h3 className={ui.panelTitle}>{t("密码策略")}</h3>
                <p className={ui.panelSubtitle}>{t("规范全平台新设与重置密码的最低复杂度门槛及轮换周期。")}</p>
              </div>
            </div>
            <div className={ui.panelBody}>
              <div className={`${ui.numberGrid} ${ui.numberGridTwo}`} style={{ paddingTop: 0 }}>
                <Form.Item name={["passwordPolicy", "minLength"]} label={t("最小长度")} rules={[{ required: true, type: "number", min: 8 }]}><InputNumber min={8} style={{ width: "100%" }} /></Form.Item>
                <Form.Item name={["passwordPolicy", "expireDays"]} label={t("有效天数")} rules={[{ required: true, type: "number", min: 0 }]}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item>
              </div>
              <div className={ui.settingList}>
                {([
                  ["requireLetter", "必须含字母", "新密码至少包含一个英文字母"],
                  ["requireNumber", "必须含数字", "新密码至少包含一个阿拉伯数字"],
                  ["disallowDefaultPassword", "禁用默认密码", "禁止账号继续沿用初始或弱默认口令"],
                ] as const).map(([key, label, hint]) => (
                  <div className={ui.settingRow} key={key}>
                    <div className={ui.settingMeta}>
                      <span className={ui.settingLabel}>{t(label)}</span>
                      <span className={ui.settingHint}>{t(hint)}</span>
                    </div>
                    <div className={ui.settingControl}>
                      <Form.Item name={["passwordPolicy", key]} valuePropName="checked"><Switch /></Form.Item>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section> },
          { key: "masking", label: t("敏感信息脱敏"), description: t("核心字段展示掩码"), content: <section className={ui.panelCard}>
            <div className={ui.panelHeader}>
              <div className={ui.panelTitleBlock}>
                <h3 className={ui.panelTitle}>{t("敏感信息脱敏")}</h3>
                <p className={ui.panelSubtitle}>{t("控制后台常规查询与日志输出时默认隐藏的个人及凭据字段。")}</p>
              </div>
            </div>
            <div className={ui.panelBody}>
              <div className={ui.settingList}>
                {MASKING_FIELDS.map(field => (
                  <div className={ui.settingRow} key={field.key}>
                    <div className={ui.settingMeta}>
                      <span className={ui.settingLabel}>{t(field.label)}</span>
                      <span className={ui.settingHint}>{t(field.hint)}</span>
                    </div>
                    <div className={ui.settingControl}>
                      <Form.Item name={["masking", field.key]} valuePropName="checked"><Switch /></Form.Item>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section> },
          { key: "confirmation", label: t("二次确认"), description: t("受控动作配置预留"), content: <section className={ui.panelCard}>
            <div className={ui.panelHeader}>
              <div className={ui.panelTitleBlock}>
                <h3 className={ui.panelTitle}>{t("高风险操作二次确认")}</h3>
                <p className={ui.panelSubtitle}>{t("登记需要强身份核验的高敏动作清单（当前为预留配置能力）。")}</p>
              </div>
              <DataTableStatus variant="soft" tone="neutral">{t("预留能力")}</DataTableStatus>
            </div>
            <div className={ui.panelBody}>
              <Alert type="warning" showIcon title={t("二次确认校验仍为预留能力")} description={t("此处保存受控动作配置，不能作为生产操作已通过身份核验的依据。")} />
              <div className={ui.settingList}>
                <div className={ui.settingRow}>
                  <div className={ui.settingMeta}>
                    <span className={ui.settingLabel}>{t("启用")}</span>
                    <span className={ui.settingHint}>{t("预留开关：启用后供后续二次核验链路读取受控动作列表。")}</span>
                  </div>
                  <div className={ui.settingControl}>
                    <Form.Item name={["secondConfirmation", "enabled"]} valuePropName="checked"><Switch /></Form.Item>
                  </div>
                </div>
              </div>
              <Form.Item name={["secondConfirmation", "actions"]} label={t("受控动作")} style={{ marginBottom: 0 }}>
                <Select mode="tags" tokenSeparators={[","]} />
              </Form.Item>
            </div>
          </section> },
        ]} footer={<>
          {save.error && <Alert type="error" showIcon title={save.error.message} />}
          <span className={ui.readonlyFoot} style={{ marginInlineEnd: "auto" }}><Info size={14} aria-hidden />{t("保存将提交所有分区的修改。")}</span>
          {isDirty && <DataTableStatus variant="soft" tone="warning">{t("有未保存的修改")}</DataTableStatus>}
        </>} />
        {!canSave && <p className={styles.context}>{t("当前仅可查看，全平台安全设置须由获权的平台管理员保存。")}</p>}
      </Form>
    </div>}
  </QueryState>;
}

/** 运维概览读取原全平台安全基线，租户工具继续由所属宿主提供。 */
export function PlatformSecurityOverview() {
  const { t } = useLocale();
  const navigate = useNavigate();
  const api = usePlatformSettingsApi();
  const runtime = useAdminRuntime();
  const { user, sessionVerified } = useAdminSession();
  const allowed = sessionVerified && canReadSecurityBaseline(user);
  const security = useQuery({ queryKey: ["security-baseline", runtime.currentSessionEpoch()], queryFn: ({ signal }) => api.securityBaseline(signal), enabled: allowed, meta: { liveRefresh: false } });
  if (!allowed) return <Alert type="warning" showIcon title={t("当前没有平台参数管理权限")} />;

  const data = security.data;
  const enabledMasks = data ? MASKING_FIELDS.filter(field => data.masking[field.key]) : [];
  const passwordRuleText = data ? [
    data.passwordPolicy.requireLetter && data.passwordPolicy.requireNumber ? t("字母和数字")
      : data.passwordPolicy.requireLetter ? t("须含字母") : data.passwordPolicy.requireNumber ? t("须含数字") : null,
    `${t("至少")} ${data.passwordPolicy.minLength} ${t("位")}`,
  ].filter(Boolean).join("，") : "";

  return <QueryState loading={security.isLoading} error={security.error} onRetry={() => security.refetch({ throwOnError: true })}>
    {data && <div className={ui.root}>
      <WorkspacePageActions>
        <ActionButton label={t("刷新")} variant="secondary" pending={security.isFetching} onAction={() => security.refetch({ throwOnError: true })} />
        <Button icon={<SlidersHorizontal size={15} />} onClick={() => navigate(PLATFORM_SETTINGS_ROUTES.security.path)}>{t("管理平台参数")}</Button>
      </WorkspacePageActions>
      {/* 当前安全基线 Hero 条（06/22-security） */}
      <section className={ui.securityHero} aria-label={t("当前安全基线")}>
        <div className={ui.heroLead}>
          <span className="uxd-symbol" data-tone={data.loginRateLimit.enabled ? "success" : "warning"}><ShieldCheck size={20} aria-hidden /></span>
          <div className={ui.heroIdentity}>
            <h2 className={ui.heroTitle}>{t("当前安全基线")}</h2>
            <p className={ui.heroDesc}>{t("全平台生效 · 平台管理员和租户账号")}</p>
          </div>
        </div>
        <div className={ui.securityHeroMetrics}>
          <div className={ui.securityHeroMetric}>
            <span className={ui.securityHeroMetricLabel}>{t("失败锁定")}</span>
            <span className={ui.securityHeroMetricValue}>{t(data.loginRateLimit.enabled ? "已启用" : "未启用")}</span>
          </div>
          <div className={ui.securityHeroMetric}>
            <span className={ui.securityHeroMetricLabel}>{t("密码最小长度")}</span>
            <span className={ui.securityHeroMetricValue}>{data.passwordPolicy.minLength} {t("位")}</span>
          </div>
          <div className={ui.securityHeroMetric}>
            <span className={ui.securityHeroMetricLabel}>{t("敏感字段脱敏")}</span>
            <span className={ui.securityHeroMetricValue}>{enabledMasks.length} {t("类")}</span>
          </div>
        </div>
      </section>

      {/* 双栏规则明细：登录与密码 / 敏感信息脱敏 */}
      <div className={ui.securityTwoCol}>
        <section className={ui.panelCard} aria-label={t("登录与密码")}>
          <div className={ui.panelHeader}>
            <div className={ui.panelTitleGroup}>
              <Lock size={15} aria-hidden />
              <h3 className={ui.panelTitle}>{t("登录与密码")}</h3>
            </div>
          </div>
          <div className={ui.panelBody}>
            <ul className={ui.kvList}>
              <li className={ui.kvRow}><span className={ui.kvLabel}><ShieldAlert size={14} aria-hidden />{t("登录失败上限")}</span><span className={ui.kvValue}>{data.loginRateLimit.maxFailures} {t("次")}</span></li>
              <li className={ui.kvRow}><span className={ui.kvLabel}><Timer size={14} aria-hidden />{t("统计窗口")}</span><span className={ui.kvValue}>{data.loginRateLimit.windowMinutes} {t("分钟")}</span></li>
              <li className={ui.kvRow}><span className={ui.kvLabel}><Clock3 size={14} aria-hidden />{t("锁定时长")}</span><span className={ui.kvValue}>{data.loginRateLimit.lockMinutes} {t("分钟")}</span></li>
              <li className={ui.kvRow}><span className={ui.kvLabel}><Type size={14} aria-hidden />{t("密码要求")}</span><span className={ui.kvValue}>{passwordRuleText}</span></li>
              <li className={ui.kvRow}><span className={ui.kvLabel}><CalendarClock size={14} aria-hidden />{t("有效期")}</span><span className={ui.kvValue}>{data.passwordPolicy.expireDays > 0 ? `${data.passwordPolicy.expireDays} ${t("天")}` : t("无强制过期")}</span></li>
              <li className={ui.kvRow}><span className={ui.kvLabel}><KeyRound size={14} aria-hidden />{t("禁用默认密码")}</span><span className={data.passwordPolicy.disallowDefaultPassword ? ui.kvEnabled : ui.kvDisabled}>{t(data.passwordPolicy.disallowDefaultPassword ? "已启用" : "未启用")}</span></li>
            </ul>
          </div>
        </section>

        <section className={ui.panelCard} aria-label={t("敏感信息脱敏")}>
          <div className={ui.panelHeader}>
            <div className={ui.panelTitleGroup}>
              <EyeOff size={15} aria-hidden />
              <h3 className={ui.panelTitle}>{t("敏感信息脱敏")}</h3>
            </div>
          </div>
          <div className={ui.panelBody}>
            <ul className={ui.kvList}>
              {MASKING_FIELDS.map(field => {
                const enabled = data.masking[field.key];
                return (
                  <li className={ui.kvRow} key={field.key}>
                    <span className={ui.kvLabel}>{t(field.label)}</span>
                    <span className={ui.kvPreview}>{t(field.sample)}</span>
                    {enabled
                      ? <span className={ui.kvEnabled}><CheckCircle2 size={14} aria-hidden />{t("已启用")}</span>
                      : <span className={ui.kvDisabled}>{t("未启用")}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      </div>

      {/* 高风险操作二次确认预留卡片 */}
      {[{ key: "second-confirmation", title: t("高风险操作二次确认"), status: t("校验能力尚未开放") }].map(item => (
        <section key={item.key} className={ui.secondConfirmBar} aria-label={item.title}>
          <div className={ui.heroLead}>
            <span className="uxd-symbol" data-tone="neutral"><Fingerprint size={19} aria-hidden /></span>
            <div className={ui.heroIdentity}>
              <h3 className={ui.panelTitle}>{item.title}</h3>
              <p className={ui.heroDesc}>{t("仅保留配置入口，尚未用于实际身份核验。")}{data.secondConfirmation.actions.length > 0 ? ` ${t("已登记受控动作")} ${data.secondConfirmation.actions.length} ${t("项")}。` : ""}</p>
            </div>
          </div>
          <DataTableStatus variant="soft" tone="neutral">{item.status}</DataTableStatus>
        </section>
      ))}

      {/* 克制中性访问边界说明卡 */}
      <section className={ui.boundaryCard} aria-label={t("访问范围说明")}>
        <span className={ui.boundaryIcon}><Lock size={15} strokeWidth={1.75} aria-hidden="true" /></span>
        <div className={ui.boundaryBody}>
          <h3 className={ui.boundaryTitle}>{t("租户运维能力不在平台账号的访问范围内")}</h3>
          <p className={ui.boundaryDesc}>{t("文件、通知、异步任务与适配器数据须在对应租户的授权范围内管理。平台参数权限不会开放这些数据。")}</p>
        </div>
      </section>

      <p className={ui.readonlyFoot}><Eye size={14} aria-hidden />{t("只读概览")}</p>
    </div>}
  </QueryState>;
}

export function PlatformSecurityPage() {
  const { t } = useLocale();
  const { tenant, user } = useAdminSession();
  return <>
    <PageHeading title={t("平台参数")} brandName={resolveAdminBrandName(tenant, user)} summary={t("全平台的登录保护、密码策略与敏感信息设置")} />
    <PlatformSecuritySettings />
  </>;
}
