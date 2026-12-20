/** 原第三方目录、配置表单及测试反馈。当前请求与会话由宿主统一供给。 */
import { motion } from "motion/react";
import { CheckCircle2, ChevronRight, Info, LayoutGrid, List, RefreshCw, SlidersHorizontal } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { PlatformSettingReference } from "../../core/BusinessAgent";
import { usePrefersReducedMotion } from "../../lib/usePrefersReducedMotion";
import directory from "./integrations-source/classes.json";
import "./integrations-source/original.css";
import directoryStyles from "./IntegrationDirectory.module.css";
import { IntegrationProviderLogo } from "./IntegrationProviderLogo";
import type {
  SaveTenantIntegrationRequest,
  TenantIntegrationCapability,
  TenantIntegrationConfigSummary,
  TenantIntegrationProviderDefinition
} from "@rental-os/platform-contracts/tenant-integrations";
import { Col, Row } from "antd";
import { App, DataTableStatus, Empty, Select } from "../../components/ui";
import { Form, FormSection } from "../../components/ui";
import { Alert } from "../../components/ui";
import { Input, Switch } from "../../components/ui";
import { ActionButton, Button, Drawer, SearchField, SaveButton } from "../../components/ui";
import type { FormInstance } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenantIntegrationsApi } from "./client";
import { hasTenantIntegrationPermission, resolveTenantIntegrationSelection } from "./integrationAccess";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { Result } from "../../components/ui";
import { useLocale } from "../../app/locale";
import { LoadingState } from "../../components/LoadingState";
import { PageHeader } from "./IntegrationPageHeader";
import { useServerFormSync } from "../../app/useServerFormSync";
import { isTransientRefreshError } from "../../runtime";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { formSnapshotFingerprint, notifyFormSaved, subscribeFormSave } from "../../app/serverFormSnapshot";

const CAPABILITY_LABELS: Record<TenantIntegrationCapability, string> = { sms: "短信", email: "邮箱", payment: "支付", file: "云存储" };
const CAPABILITY_ORDER: readonly TenantIntegrationCapability[] = ["sms", "email", "payment", "file"];
const SMTP_RECEIVE_KEYS = new Set(["receiveEnabled", "imapHost", "imapPort", "imapSecure", "imapMailbox"]);

type ProviderStateKind = "ready" | "pending" | "failed" | "idle";
function getProviderState(config?: TenantIntegrationConfigSummary): ProviderStateKind {
  if (!config?.enabled) return "idle";
  if (config.lastTestStatus === "passed" && config.lastTestMode === "live") return "ready";
  if (config.lastTestStatus === "failed") return "failed";
  return "pending";
}

function ProviderCard({
  definition,
  config,
  providerKey,
  registerForm,
  onDefaultChange,
  onClose,
}: {
  definition: TenantIntegrationProviderDefinition;
  config?: TenantIntegrationConfigSummary;
  providerKey: string;
  registerForm: (key: string, form?: FormInstance<SaveTenantIntegrationRequest>) => void;
  onDefaultChange: (key: string, checked: boolean) => void;
  onClose: () => void;
}) {
  const tenantIntegrationsApi = useTenantIntegrationsApi();
  const runtime = useAdminRuntime(), epoch = runtime.currentSessionEpoch(), mounted = useRef(true), operation = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && runtime.currentSessionEpoch() === epoch
    && runtime.getSession().sessionVerified && hasTenantIntegrationPermission(runtime.getSession().user);
  const execute = async <T,>(action: () => Promise<T>) => {
    if (!current()) throw new DOMException("配置页面的原会话已变化", "AbortError");
    if (operation.current) throw new Error(t("正在处理，请稍后再试"));
    operation.current = true;
    try { return await action(); } finally { operation.current = false; }
  };
  const { t, locale } = useLocale();
  const [form] = Form.useForm<SaveTenantIntegrationRequest>();
  const values = Form.useWatch([], { form, preserve: true });
  const [baseline, setBaseline] = useState<string>();
  const dirty = baseline !== undefined && baseline !== formSnapshotFingerprint(values ?? form.getFieldsValue(true));
  const enabled = Form.useWatch("enabled", form);
  const receiveEnabled = Form.useWatch(["settings", "receiveEnabled"], form) === true;
  const liveVerified = config?.lastTestStatus === "passed" && config.lastTestMode === "live";
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [testFeedback, setTestFeedback] = useState<"failed" | "live" | "config" | null>(null);
  const [smtpTab, setSmtpTab] = useState<"send" | "receive" | "credentials">("send");
  const isSmtp = definition.provider === "smtp";
  const save = useMutation({
    mutationFn: (values: SaveTenantIntegrationRequest) => execute(async () => {
      if (!configCurrent()) throw new Error(t("服务端配置已变更，请重新打开本页核对后再保存"));
      return tenantIntegrationsApi.save(definition.capability, definition.provider, {
      ...values,
      credentials: Object.fromEntries(Object.entries(values.credentials ?? {}).filter(([, value]) => String(value ?? "").trim()))
      });
    }),
    onSuccess: async () => {
      if (!current()) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tenant-integrations"] }),
        queryClient.invalidateQueries({ queryKey: ["external", epoch, "connectors"] })
      ]);
      if (current()) message.success(`${t(definition.name)}${t("配置已保存")}`);
    },
    onError: (error: any) => { if (current()) message.error(error?.response?.data?.message ?? error?.message ?? `${t(definition.name)}${t("配置保存失败")}`); }
  });
  const test = useMutation({
    mutationFn: () => execute(() => {
      if (baseline !== formSnapshotFingerprint(form.getFieldsValue(true))) throw new Error(t("存在未保存的配置，请先保存再测试连接。"));
      return tenantIntegrationsApi.test(definition.capability, definition.provider);
    }),
    onSuccess: async (result) => {
      if (!current()) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tenant-integrations"] }),
        queryClient.invalidateQueries({ queryKey: ["external", epoch, "connectors"] })
      ]);
      if (current()) result.ok ? message.success(result.message) : message.warning(result.message);
    },
    onError: (error: any) => { if (current()) message.error(error?.response?.data?.message ?? t("连接测试失败")); }
  });

  const configCurrent = useServerFormSync(form, config ?? definition, () => {
    form.setFieldsValue({ enabled: config?.enabled ?? false, isDefault: config?.isDefault ?? false, settings: config?.settings ?? (definition.provider === "smtp" ? { port: 465, secure: true, imapPort: 993, imapMailbox: "INBOX" } : {}), credentials: {} });
    setBaseline(formSnapshotFingerprint(form.getFieldsValue(true)));
  });
  useEffect(() => subscribeFormSave(form, setBaseline), [form]);

  useEffect(() => {
    registerForm(providerKey, form);
    return () => registerForm(providerKey);
  }, [form, providerKey, registerForm]);

  const renderFields = (fields: TenantIntegrationProviderDefinition["fields"]) => (
    <Row gutter={[12, 0]}>
      {fields.map((field) => (
        <Col xs={24} md={12} key={field.key}>
          <Form.Item
            name={[field.secret ? "credentials" : "settings", field.key]}
            label={t(field.label)}
            valuePropName={field.inputType === "boolean" ? "checked" : undefined}
            rules={[{ required: (field.required || definition.provider === "smtp" && receiveEnabled && ["imapHost", "imapPort"].includes(field.key))
              && (!field.secret || !config?.secrets.fields.includes(field.key)), message: `${t("请输入")}${t(field.label)}` },
              ...(["fromEmail", "replyTo"].includes(field.key) ? [{ type: "email" as const, message: t("请输入有效邮箱") }] : [])]}
            extra={field.secret && config?.secrets.fields.includes(field.key) ? t("已配置；留空保持原密钥不变") : field.description ? t(field.description) : undefined}
          >
            {field.secret
              ? <Input.Password placeholder={config?.secrets.fields.includes(field.key) ? t("已配置（留空不修改）") : field.placeholder ? t(field.placeholder) : undefined} />
              : field.inputType === "boolean"
                ? <Switch />
                : <Input type={field.inputType === "url" ? "url" : field.inputType === "number" ? "number" : "text"} placeholder={field.placeholder} />}
          </Form.Item>
        </Col>
      ))}
    </Row>
  );

  const sendFields = definition.fields.filter(field => !field.secret && !SMTP_RECEIVE_KEYS.has(field.key));
  const receiveFields = definition.fields.filter(field => !field.secret && SMTP_RECEIVE_KEYS.has(field.key));
  const secretFields = definition.fields.filter(field => field.secret);

  return (
    <section>
      <UnsavedChangesGuard dirty={dirty} busy={save.isPending || test.isPending} />
      {dirty && <Alert type="info" showIcon style={{ marginBottom: 14 }} title={t("存在未保存的配置，请先保存再测试连接。")} />}
      {config?.enabled && !liveVerified ? (
        <Alert
          showIcon
          type={config.lastTestStatus === "failed" ? "error" : "warning"}
          style={{ marginBottom: 16 }}
          title={config.lastTestStatus === "failed" ? t("连接测试未通过，业务暂不可用") : t("尚未通过真实连接测试，业务暂不可用")}
          description={t("配置可以先保存，但支付下单、短信和邮件发送、文件上传等新业务调用需先通过连接测试。请补齐配置并点击“测试连接”。")}
        />
      ) : null}
      <Form form={form} layout="vertical" onFinish={(values) => {
        const submitted = formSnapshotFingerprint(form.getFieldsValue(true));
        void save.mutateAsync(values).then(() => { if (current()) notifyFormSaved(form, submitted); }).catch(() => undefined);
      }} className={directoryStyles.providerForm}>
        <div className={directoryStyles.switchRows}>
          <div className={directoryStyles.switchRow}>
            <div>
              <strong>{t("启用此平台")}</strong>
              <span>{t("通过连接测试后可用于业务调用。关闭后保留配置。")}</span>
            </div>
            <Form.Item name="enabled" valuePropName="checked" style={{ marginBottom: 0 }}>
              <Switch aria-label={t("启用此平台")} onChange={(checked) => {
                if (!checked) {
                  form.setFieldValue("isDefault", false);
                  onDefaultChange(providerKey, false);
                }
              }} />
            </Form.Item>
          </div>
          <div className={directoryStyles.switchRow}>
            <div>
              <strong>{t("设为该能力默认平台")}</strong>
              <span>{t("同一能力只能有一个默认平台。")}</span>
            </div>
            <Form.Item name="isDefault" valuePropName="checked" style={{ marginBottom: 0 }}>
              <Switch aria-label={t("设为该能力默认平台")} disabled={!enabled} onChange={(checked) => onDefaultChange(providerKey, checked)} />
            </Form.Item>
          </div>
        </div>

        {isSmtp ? <>
          <div className={directoryStyles.drawerTabs} role="tablist" aria-label={t("邮箱配置分区")}>
            {([
              ["send", t("发件设置")],
              ...(receiveFields.length ? [["receive", t("收件设置")] as const] : []),
              ...(secretFields.length ? [["credentials", t("访问凭据")] as const] : []),
            ] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={smtpTab === key}
                className={directoryStyles.drawerTabBtn} onClick={() => setSmtpTab(key)}>
                {label}
              </button>
            ))}
          </div>
          <div hidden={smtpTab !== "send"}>{renderFields(sendFields)}</div>
          {receiveFields.length > 0 && <div hidden={smtpTab !== "receive"}>{renderFields(receiveFields)}</div>}
          {secretFields.length > 0 && <div hidden={smtpTab !== "credentials"}>{renderFields(secretFields)}</div>}
        </> : [
          { key: "settings", title: t("连接参数"), fields: definition.fields.filter(field => !field.secret) },
          { key: "credentials", title: t("访问凭据"), fields: secretFields },
        ].filter(group => group.fields.length).map(group => <FormSection key={group.key} title={group.title}>
          {renderFields(group.fields)}
        </FormSection>)}

        {config?.lastTestAt && liveVerified && <div className={directoryStyles.verifiedCard}>
          <div className={directoryStyles.verifiedHead}>
            <CheckCircle2 size={16} aria-hidden="true" />
            <strong>{t("上次连接正常")} · {new Date(config.lastTestAt).toLocaleString(locale, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })}</strong>
          </div>
          <p>{t("测试只核验加密连接和账号登录，不会发出业务请求。")}</p>
        </div>}

        <div className={directoryStyles.providerFooter}>
          <ActionButton variant="secondary" className="arc-action-connect" label={testFeedback === "failed" || config?.lastTestStatus === "failed" ? t("重新测试") : t("测试连接")}
            pendingLabel={t("测试中")} successLabel={testFeedback === "live" ? t("连接成功") : t("配置完整（未联网）")}
            pending={test.isPending} disabled={dirty || save.isPending} onActionError={() => setTestFeedback("failed")} onAction={async () => {
            setTestFeedback(null);
            const result = await test.mutateAsync();
            if (!result.ok) throw new Error(result.message);
            setTestFeedback(result.mode === "live" ? "live" : "config");
          }} />
          <div className={directoryStyles.footerRight}>
            <Button disabled={save.isPending || test.isPending} onClick={onClose}>{t("取消")}</Button>
            <SaveButton label={t("保存配置")} form={form} pending={save.isPending} disabled={test.isPending} onSave={(values) => save.mutateAsync(values)} />
          </div>
        </div>
      </Form>
    </section>
  );
}

export function TenantIntegrationsPage() {
  const { user, sessionVerified } = useAdminSession();
  const runtime = useAdminRuntime();
  return sessionVerified && hasTenantIntegrationPermission(user) ? <TenantIntegrationsContent key={runtime.currentSessionEpoch()} /> : <Result status="403" title="403" />;
}

function TenantIntegrationsContent() {
  const tenantIntegrationsApi = useTenantIntegrationsApi();
  const { t, locale } = useLocale();
  const reduced = usePrefersReducedMotion();
  const [filter, setFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | ProviderStateKind>("all");
  const [keyword, setKeyword] = useState("");
  const [layout, setLayout] = useState<"cards" | "list">("cards");
  const runtime = useAdminRuntime(), [search, setSearch] = useSearchParams();
  const catalog = useQuery({ queryKey: ["tenant-integrations", runtime.currentSessionEpoch()], queryFn: ({ signal }) => tenantIntegrationsApi.catalog(signal) });
  const selectProvider = (definition?: TenantIntegrationProviderDefinition) => {
    const next = new URLSearchParams(search);
    next.delete("capability"); next.delete("provider");
    if (definition) { next.set("capability", definition.capability); next.set("provider", definition.provider); }
    setSearch(next);
  };
  const providerForms = useRef(new Map<string, FormInstance<SaveTenantIntegrationRequest>>());
  const registerProviderForm = useCallback((key: string, form?: FormInstance<SaveTenantIntegrationRequest>) => {
    if (form) providerForms.current.set(key, form);
    else providerForms.current.delete(key);
  }, []);
  const handleDefaultChange = useCallback((key: string, checked: boolean) => {
    if (!checked) return;
    const capabilityPrefix = `${key.slice(0, key.indexOf(":"))}:`;
    for (const [otherKey, otherForm] of providerForms.current) {
      if (otherKey !== key && otherKey.startsWith(capabilityPrefix)) otherForm.setFieldValue("isDefault", false);
    }
  }, []);
  if (catalog.isLoading) return <div style={{ textAlign: "center", padding: 80 }}><LoadingState /></div>;
  if (!catalog.data || catalog.error && !isTransientRefreshError(catalog.error)) return <PageHeader title={t("第三方服务")} view={<Alert type="error" showIcon title={t("暂时无法读取租户第三方服务配置，请刷新重试。")} action={<Button onClick={() => catalog.refetch()}>{t("重试")}</Button>} />} />;
  const configByProvider = new Map(catalog.data.configs.map((config) => [`${config.capability}:${config.provider}`, config]));
  const { requested, provider: selected } = resolveTenantIntegrationSelection(search, catalog.data.providers);
  const selectedKey = selected ? `${selected.capability}:${selected.provider}` : undefined;
  const allProviders = catalog.data.providers;
  const verifiedTotal = allProviders.filter(item => getProviderState(configByProvider.get(`${item.capability}:${item.provider}`)) === "ready").length;
  const pendingTotal = allProviders.filter(item => getProviderState(configByProvider.get(`${item.capability}:${item.provider}`)) === "pending").length;
  const searched = allProviders.filter(item => (t(item.name) + " " + t(item.description)).toLocaleLowerCase().includes(keyword.toLocaleLowerCase()));
  const visible = searched.filter(item => {
    const state = getProviderState(configByProvider.get(`${item.capability}:${item.provider}`));
    if (filter !== "all" && item.capability !== filter) return false;
    if (statusFilter !== "all" && state !== statusFilter) return false;
    return true;
  });
  const formatCheckedAt = (value?: string | null) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(locale, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "";

  return <>
    <PageHeader title={t("第三方服务")}
      note={{ title: t("密钥只在服务端加密保存"), description: t("页面不回显密钥或邮箱凭据。测试连接只检查服务可用性：邮箱验证加密连接与账号登录，不发送邮件；支付、短信和文件使用原有只读探针。") }} />
    {catalog.data.configs.some(config => config.enabled && !config.isDefault) && <Alert type="warning" showIcon title={t("已启用但未设为默认")} description={t("业务运行只会使用默认平台，请为该能力指定一个默认平台。")} style={{ marginBottom: "var(--space-4)" }} />}
    {requested && !selected && <Alert type="warning" showIcon title={t("此服务配置不在当前可用目录中。")}
      action={<Button onClick={() => selectProvider()}>{t("返回服务目录")}</Button>} />}

    <div className={directoryStyles.tabBar}>
      <nav className={directoryStyles.capTabs} role="tablist" aria-label={t("服务能力分类")}>
        <button type="button" role="tab" aria-selected={filter === "all"} className={directoryStyles.capTabBtn} onClick={() => setFilter("all")}>
          <span>{t("全部")}</span><small>{allProviders.length}</small>
        </button>
        {CAPABILITY_ORDER.map(cap => {
          const count = allProviders.filter(item => item.capability === cap).length;
          return <button key={cap} type="button" role="tab" aria-selected={filter === cap} className={directoryStyles.capTabBtn} onClick={() => setFilter(cap)}>
            <span>{t(CAPABILITY_LABELS[cap])}</span><small>{count}</small>
          </button>;
        })}
      </nav>
      <Button type="text" size="small" icon={<RefreshCw size={15} />} aria-label={t("刷新")} disabled={catalog.isFetching} onClick={() => void catalog.refetch()} />
    </div>

    <section className={directory.root + " " + directoryStyles.root}>
      <div className={directoryStyles.tools}>
        <div className={directoryStyles.toolsLeft}>
          <SearchField label={t("查找服务平台")} placeholder={t("查找服务平台")} value={keyword} onValueChange={setKeyword} />
          <Select aria-label={t("验证状态")} value={statusFilter} style={{ width: 132 }}
            onChange={value => setStatusFilter(value as "all" | ProviderStateKind)}
            options={[
              { value: "all", label: t("全部状态") },
              { value: "ready", label: t("已验证") },
              { value: "pending", label: t("待验证") },
              { value: "failed", label: t("验证失败") },
              { value: "idle", label: t("未启用") },
            ]} />
          {(keyword || filter !== "all" || statusFilter !== "all") && <Button type="text" size="small" onClick={() => { setKeyword(""); setFilter("all"); setStatusFilter("all"); }}>{t("清除筛选")}</Button>}
        </div>
        <div className={directoryStyles.toolsRight}>
          <span className={directoryStyles.summaryCounts}>
            <span>{t("已验证")} {verifiedTotal} {t("项")}</span>
            <i aria-hidden="true" />
            <span className={directoryStyles.pendingCount}><em aria-hidden="true" />{t("待验证")} {pendingTotal} {t("项")}</span>
          </span>
          <div className={directoryStyles.layoutToggle} role="group" aria-label={t("视图切换")}>
            <button type="button" aria-pressed={layout === "cards"} aria-label={t("卡片视图")} onClick={() => setLayout("cards")}><LayoutGrid size={15} /></button>
            <button type="button" aria-pressed={layout === "list"} aria-label={t("列表视图")} onClick={() => setLayout("list")}><List size={15} /></button>
          </div>
        </div>
      </div>

      <ul className={layout === "cards" ? directoryStyles.grid : directory.list}>{visible.map(definition => {
        const key = definition.capability + ":" + definition.provider, config = configByProvider.get(key);
        const state = getProviderState(config);
        const statusTone = state === "ready" ? "success" : state === "pending" ? "warning" : state === "failed" ? "error" : "neutral";
        const statusLabel = state === "ready" ? t("已验证") : state === "pending" ? t("待验证") : state === "failed" ? t("验证失败") : t("未启用");
        return <motion.li layout={reduced ? false : "position"} transition={{ duration: .2 }} key={key} className={directory.card} data-agent-reference-scope="">
          <span className={directoryStyles.icon} data-capability={definition.capability} data-provider={definition.provider}>
            <IntegrationProviderLogo provider={definition.provider} capability={definition.capability} />
          </span>
          <div className={directory.cardBody}>
            <div className={directoryStyles.cardHeaderRow}>
              <div className={directoryStyles.cardTitleMeta}>
                <div className={directoryStyles.cardNameRow}>
                  <h2 className={directory.cardName}><button className={directory.cardOpen} onClick={() => selectProvider(definition)}>{t(definition.name)}</button></h2>
                  {config?.isDefault && <span className={directoryStyles.defaultTag}>{t("默认")}</span>}
                </div>
                <span className={directoryStyles.capSubLabel}>{t(CAPABILITY_LABELS[definition.capability])}</span>
              </div>
              <DataTableStatus tone={statusTone}>{statusLabel}</DataTableStatus>
            </div>
            <p className={directory.cardText}>{t(definition.description)}</p>
          </div>
          <div className={directory.cardActions}>
            <span className={directoryStyles.cardFootMeta} data-state={state}>
              {state === "ready" ? <><CheckCircle2 size={14} aria-hidden="true" /><span>{formatCheckedAt(config?.lastTestAt) || t("已验证")}</span></>
                : state === "pending" ? <span>{t("已保存配置")}</span>
                : state === "failed" ? <span>{t("请核对配置")}</span>
                : <span>{t("尚未配置")}</span>}
            </span>
            <div className={directoryStyles.cardFootRight}>
              {!catalog.error && <PlatformSettingReference compact id={key} revision={config ? config.updatedAt : "unconfigured"} label={t(definition.name)}
                facts={[{ label: t("服务平台"), value: t(CAPABILITY_LABELS[definition.capability]) },
                  { label: t("状态"), value: statusLabel },
                  { label: t("默认"), value: config?.isDefault ? t("是") : t("否") }]} />}
              <Button size="small" icon={config ? <SlidersHorizontal size={13} /> : undefined} onClick={() => selectProvider(definition)}>
                {t(config ? "配置" : "设置连接")}
              </Button>
            </div>
          </div>
        </motion.li>;
      })}</ul>
      {!visible.length && <Empty description={t("没有匹配的服务平台")} />}
    </section>

    <footer className={directoryStyles.pageFooter}>
      <span className={directoryStyles.footerHint}>
        <Info size={14} aria-hidden="true" />
        <span>{t("每类服务只使用一个默认平台，配置保存后还需通过连接测试。")}</span>
      </span>
      <Link to="/tenant/dispatch" className={directoryStyles.dispatchLink}>
        <span>{t("查看寄件记录")}</span>
        <ChevronRight size={14} aria-hidden="true" />
      </Link>
    </footer>

    <Drawer
      headerIcon={selected && <span className={directoryStyles.icon} data-capability={selected.capability} data-provider={selected.provider}>
        <IntegrationProviderLogo provider={selected.provider} capability={selected.capability} />
      </span>}
      title={selected ? t(selected.name) : t("服务配置")}
      open={Boolean(selected)}
      onClose={() => selectProvider()}
      size={680}
      destroyOnHidden
    >
      {selected && <div className={directoryStyles.cardEditor}>
        <ProviderCard key={selectedKey} definition={selected} config={configByProvider.get(selectedKey!)} providerKey={selectedKey!} registerForm={registerProviderForm} onDefaultChange={handleDefaultChange} onClose={() => selectProvider()} />
      </div>}
    </Drawer>
  </>;
}
