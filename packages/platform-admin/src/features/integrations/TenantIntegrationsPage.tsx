/** 原第三方目录、配置表单及测试反馈。当前请求与会话由宿主统一供给。 */
import { motion } from "motion/react";
import { PlatformSettingReference } from "../../core/BusinessAgent";
import { usePrefersReducedMotion } from "../../lib/usePrefersReducedMotion";
import { InsightMetrics } from "../../components/InsightMetrics";
import directory from "./integrations-source/classes.json";
import "./integrations-source/original.css";
import directoryStyles from "./IntegrationDirectory.module.css";
import { IntegrationProviderLogo } from "./IntegrationProviderLogo";
import { CheckCircleOutlined } from "../../components/ui/icons";
import type {
  SaveTenantIntegrationRequest,
  TenantIntegrationCapability,
  TenantIntegrationConfigSummary,
  TenantIntegrationProviderDefinition
} from "@rental-os/platform-contracts/tenant-integrations";
import { Col, Row, Space, Tag, Typography } from "antd";
import { App, Empty } from "../../components/ui";
import { Form, FormSection } from "../../components/ui";
import { Alert } from "../../components/ui";
import { Input, Switch } from "../../components/ui";
import { ActionButton, AnimatedNumber, Button, Drawer, SearchField, Segmented, SaveButton } from "../../components/ui";
import type { FormInstance } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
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

function ProviderCard({
  definition,
  config,
  providerKey,
  registerForm,
  onDefaultChange
}: {
  definition: TenantIntegrationProviderDefinition;
  config?: TenantIntegrationConfigSummary;
  providerKey: string;
  registerForm: (key: string, form?: FormInstance<SaveTenantIntegrationRequest>) => void;
  onDefaultChange: (key: string, checked: boolean) => void;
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

  return (
    <section>
      <UnsavedChangesGuard dirty={dirty} busy={save.isPending || test.isPending} />
      <div className={directoryStyles.providerStatus}>
        {config?.enabled ? <Tag color="success">{t("已启用")}</Tag> : <Tag>{t("未启用")}</Tag>}
        {config?.isDefault ? <Tag color="processing">{t("默认")}</Tag> : null}
        {config?.lastTestStatus === "passed" && config.lastTestMode === "live"
        ? <Tag icon={<CheckCircleOutlined />} color="success">{t("已验证")}</Tag>
        : config?.lastTestStatus === "passed"
          ? <Tag color="processing">{t("配置完整（未联网）")}</Tag>
          : config?.lastTestStatus === "failed" && config.lastTestMode === "live"
            ? <Tag color="error">{t("连接失败")}</Tag>
            : config?.lastTestStatus === "failed"
              ? <Tag color="error">{t("配置不完整")}</Tag>
              : null}
      </div>
      <Typography.Paragraph type="secondary">{t(definition.description)}</Typography.Paragraph>
      {dirty && <Alert type="info" showIcon title={t("存在未保存的配置，请先保存再测试连接。")} />}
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
        <div className={directoryStyles.providerToggles}>
          <Form.Item
            name="enabled"
            label={t("启用此平台")}
            tooltip={t("允许系统调用这个平台；保存后还需要通过“测试连接”才能真正用于业务。")}
            extra={t("关闭后保留配置，但业务不会调用。")}
            valuePropName="checked"
            style={{ marginBottom: 0 }}
          >
            <Switch onChange={(checked) => {
              if (!checked) {
                form.setFieldValue("isDefault", false);
                onDefaultChange(providerKey, false);
              }
            }} />
          </Form.Item>
          <Form.Item
            name="isDefault"
            label={t("设为该能力默认平台")}
            tooltip={t("同一种能力可以配置多个平台，业务调用使用默认平台。")}
            extra={t("同一能力只能有一个默认平台。")}
            valuePropName="checked"
            style={{ marginBottom: 0 }}
          >
            <Switch disabled={!enabled} onChange={(checked) => onDefaultChange(providerKey, checked)} />
          </Form.Item>
        </div>
        {[
          { key: "settings", title: t("连接参数"), fields: definition.fields.filter(field => !field.secret) },
          { key: "credentials", title: t("访问凭据"), fields: definition.fields.filter(field => field.secret) },
        ].filter(group => group.fields.length).map(group => <FormSection key={group.key} title={group.title}>
        <Row gutter={[12, 0]}>
          {group.fields.map((field) => (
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
        </FormSection>)}
        <div className={directoryStyles.providerFooter}>
        <Space wrap>
          <SaveButton label={t("保存配置")} form={form} pending={save.isPending} disabled={test.isPending} onSave={(values) => save.mutateAsync(values)} />
          <ActionButton variant="secondary" className="arc-action-connect" label={testFeedback === "failed" ? t("连接失败，重试") : t("测试连接")}
            pendingLabel={t("测试中")} successLabel={testFeedback === "live" ? t("连接成功") : t("配置完整（未联网）")}
            pending={test.isPending} disabled={dirty || save.isPending} onActionError={() => setTestFeedback("failed")} onAction={async () => {
            setTestFeedback(null);
            const result = await test.mutateAsync();
            if (!result.ok) throw new Error(result.message);
            setTestFeedback(result.mode === "live" ? "live" : "config");
          }} />
        </Space>
        {config?.lastTestAt ? <Typography.Text type="secondary">{t("上次测试")}: {new Date(config.lastTestAt).toLocaleString(locale)}</Typography.Text> : null}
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
  const { t } = useLocale();
  const reduced = usePrefersReducedMotion();
  const [filter,setFilter] = useState("all");
  const [keyword,setKeyword] = useState("");
  const [layout,setLayout] = useState("cards");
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
  const searched = catalog.data.providers.filter(item => (t(item.name)+" "+t(item.description)).toLocaleLowerCase().includes(keyword.toLocaleLowerCase()));
  const visible = searched.filter(item => filter === "all" || filter === "enabled" && configByProvider.get(item.capability+":"+item.provider)?.enabled || item.capability === filter);
  return <>
    <PageHeader title={t("第三方服务")} summary={<InsightMetrics items={[{label:t("服务平台"),value:visible.length},{label:t("已启用"),value:visible.filter(item=>configByProvider.get(item.capability+":"+item.provider)?.enabled).length},{label:t("已验证"),value:visible.filter(item=>{const config=configByProvider.get(item.capability+":"+item.provider);return config?.enabled&&config.lastTestStatus==="passed"&&config.lastTestMode==="live";}).length}]}/>}
      note={{title:t("密钥只在服务端加密保存"),description:t("页面不回显密钥或邮箱凭据。测试连接只检查服务可用性：邮箱验证加密连接与账号登录，不发送邮件；支付、短信和文件使用原有只读探针。")}}/>
    {catalog.data.configs.some(config=>config.enabled&&!config.isDefault)&&<Alert type="warning" showIcon title={t("已启用但未设为默认")} description={t("业务运行只会使用默认平台，请为该能力指定一个默认平台。")} style={{marginBottom:"var(--space-4)"}}/>}
    {requested && !selected && <Alert type="warning" showIcon title={t("此服务配置不在当前可用目录中。")}
      action={<Button onClick={() => selectProvider()}>{t("返回服务目录")}</Button>} />}
    <section className={directory.root+" "+directoryStyles.root}>
      <div className={directoryStyles.tools}><SearchField label={t("查找服务平台")} placeholder={t("查找服务平台")} value={keyword} onValueChange={setKeyword}/><Segmented value={layout} onChange={value=>setLayout(String(value))} options={[{value:"cards",label:t("卡片")},{value:"list",label:t("目录")}]}/></div>
      <div className={directoryStyles.tabs}><Segmented value={filter} onChange={value=>setFilter(String(value))} options={[
        {value:"all",label:<>{t("全部")} <AnimatedNumber value={searched.length}/></>},
        {value:"enabled",label:<>{t("已启用")} <AnimatedNumber value={searched.filter(item=>configByProvider.get(item.capability+":"+item.provider)?.enabled).length}/></>},
        ...(["payment","sms","email","file"] as TenantIntegrationCapability[]).map(cap=>({value:cap,label:<>{t(CAPABILITY_LABELS[cap])} <AnimatedNumber value={searched.filter(item=>item.capability===cap).length}/></>}))
      ]}/></div>
      {(keyword||filter!=="all")&&<Button type="text" onClick={()=>{setKeyword("");setFilter("all");}}>{t("清除筛选")}</Button>}
      <ul className={layout==="cards"?directoryStyles.grid:directory.list}>{visible.map(definition=>{
        const key=definition.capability+":"+definition.provider, config=configByProvider.get(key);
        const ready=config?.enabled&&config.lastTestMode==="live"&&config.lastTestStatus==="passed";
        return <motion.li layout={reduced?false:"position"} transition={{duration:.2}} key={key} className={directory.card} data-agent-reference-scope="">
          <span className={directoryStyles.icon} data-capability={definition.capability} data-provider={definition.provider}><IntegrationProviderLogo provider={definition.provider} capability={definition.capability}/></span><div className={directory.cardBody}>
            <div className={directory.cardTitle}><h2 className={directory.cardName}><button className={directory.cardOpen} onClick={()=>selectProvider(definition)}>{t(definition.name)}</button></h2><span className={directory.cardCategory}>{t(CAPABILITY_LABELS[definition.capability])}</span></div>
            <p className={directory.cardText}>{t(definition.description)}</p>
          </div><div className={directory.cardActions}>
            <span className={directoryStyles.status} data-ready={ready||undefined} data-state={ready?"ready":config?.enabled?"pending":"idle"}>{t(ready?"已验证":config?.enabled?"待验证":"未启用")}{config?.isDefault?" · "+t("默认"):""}</span>
            {!catalog.error && <PlatformSettingReference compact id={key} revision={config ? config.updatedAt : "unconfigured"} label={t(definition.name)}
              facts={[{ label: t("服务平台"), value: t(CAPABILITY_LABELS[definition.capability]) },
                { label: t("状态"), value: t(ready ? "已验证" : config?.enabled ? "待验证" : "未启用") },
                { label: t("默认"), value: config?.isDefault ? t("是") : t("否") }]} />}
            <Button size="small" onClick={()=>selectProvider(definition)}>{t(config?"配置":"设置连接")}</Button>
          </div>
        </motion.li>;
      })}</ul>
      {!visible.length&&<Empty description={t("没有匹配的服务平台")}/>}
    </section>
    <Drawer title={selected?t(selected.name):t("服务配置")} open={Boolean(selected)} onClose={()=>selectProvider()} size={720} destroyOnHidden>
      {selected&&<div className={directoryStyles.cardEditor}><ProviderCard key={selectedKey} definition={selected} config={configByProvider.get(selectedKey!)} providerKey={selectedKey!} registerForm={registerProviderForm} onDefaultChange={handleDefaultChange}/></div>}
    </Drawer>
  </>;
}
