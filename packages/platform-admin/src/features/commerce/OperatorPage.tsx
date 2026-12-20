/** 经营者专用目录、配置与目标租户核账。沿原SaaS身份，不借租户密钥或把经营身份转成租户。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Archive, Box, Boxes, Info, Layers, Plus, ShieldCheck } from "lucide-react";
import { COMMERCE_POLICY_VERSION, type CommerceOperatorConfigView, type CommercePlanVersion, type PublishCommercePlanRequest, type SaveCommerceOperatorConfigRequest } from "@rental-os/platform-contracts/commerce";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { PageHeading, QueryState, resolveAdminBrandName } from "../../shell";
import { ActionButton, Alert, Button, ConfirmAction, DataTableStatus, DataTableText, EmptyScene, Form, FormSection, Input, ListSection, RecordFacts, Result, SaveButton, Select, Switch, Table, Tabs } from "../../components/ui";
import { UnsavedChangesGuard } from "../../core";
import { canReadCommerce, COMMERCE_OPERATOR_PATH, useCommerceOperatorClient } from "./client";
import { CommerceBillingWorkspace } from "./BillingPage";
import { commerceAmount, commerceDate } from "./presentation";
import { useCommerceCommand, useCommercePublication, useCommerceText } from "./state";
import styles from "./Commerce.module.css";

type PlanValues = { planCode: string; version: number; name: string; amountMinor: string; taxInclusive: boolean;
  humanSeats: number; serviceIdentities: number; trialDays: number; features: string; usage: PublishCommercePlanRequest["policy"]["usage"] };
function Catalog() {
  const text = useCommerceText(), api = useCommerceOperatorClient(), runtime = useAdminRuntime(), command = useCommerceCommand(true), original = useCommercePublication();
  const [form] = Form.useForm<PlanValues>(), [editing, setEditing] = useState(false), [dirty, setDirty] = useState(false);
  const [candidate, setCandidate] = useState<PublishCommercePlanRequest>(), [notice, setNotice] = useState<string>();
  const uncertain = !!original.saved || !original.ready || original.unavailable;
  const query = useQuery({ queryKey: ["commerce", runtime.currentSessionEpoch(), "catalog"], queryFn: ({ signal }) => api.plans(signal), refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const refresh = async () => { await query.refetch({ throwOnError: true }); };
  const values = (plan: PublishCommercePlanRequest): PlanValues => ({ planCode: plan.planCode, version: plan.version, name: plan.name,
    amountMinor: plan.policy.price.amountMinor, taxInclusive: plan.policy.taxInclusive, humanSeats: plan.policy.humanSeats,
    serviceIdentities: plan.policy.serviceIdentities, trialDays: plan.policy.trialDays, features: plan.policy.features.join("\n"), usage: plan.policy.usage });
  useEffect(() => { if (original.saved) { setCandidate(original.saved); setEditing(true); setDirty(false); form.setFieldsValue(values(original.saved)); } }, [original.saved, form]);
  const clearEditor = () => { setEditing(false); setDirty(false); setCandidate(undefined); form.resetFields(); };
  const readOriginal = () => command.run(async () => {
    if (!original.saved) throw new Error("commerce_original_key_missing");
    return { result: await api.publication(original.saved), saved: original.saved };
  }, async ({ result, saved }) => {
    if (result.state === "not_observed") {
      setNotice(text("尚未读到原版本，保留原候选继续核对；此结果不证明未提交。", "The original version was not observed. Keep this candidate for reconciliation; absence does not prove rollback.")); return;
    }
    await original.observed(saved);
    if (result.matchesCandidate) { clearEditor(); setNotice(text("原版本与本次完整候选一致，发布已确认。", "The original version matches the complete candidate. Publication is confirmed.")); }
    else {
      setCandidate(undefined); setDirty(true); setEditing(true); form.setFieldsValue(values(saved));
      setNotice(text("该编码和版本已发布不同内容，本次候选未被采用。请修改版本号后重新复核。", "This code and version contains different immutable content. This candidate was not adopted. Choose another version and review it."));
    }
    await refresh();
  });
  const numeric = (name: string, label: string, min: number, max: number) => <Form.Item name={name} label={label}
    rules={[{ required: true, type: "integer", min, max }]} getValueFromEvent={e => e.target.value === "" ? undefined : Number(e.target.value)}>
    <Input type="number" step={1} min={min} max={max} /></Form.Item>;
  const prepare = async () => { const v = await form.validateFields(); const next: PublishCommercePlanRequest = { planCode: v.planCode, version: v.version, name: v.name, policy: {
    schemaVersion: COMMERCE_POLICY_VERSION, subscriptionMapping: "standard", mode: "sandbox", price: { currency: "USD", minorUnit: 2, amountMinor: v.amountMinor },
    interval: "month", timeZone: "UTC", taxInclusive: v.taxInclusive, trialDays: v.trialDays, graceDays: 0, upgrade: "remaining_time_half_up",
    downgrade: "period_end", cancellation: "period_end", refundEntitlements: "unchanged", humanSeats: v.humanSeats, serviceIdentities: v.serviceIdentities,
    features: v.features.split("\n").map(x => x.trim()).filter(Boolean), usage: v.usage ?? []
  } }; return command.run(() => api.publication(next), result => {
    if (result.state === "observed") {
      setCandidate(undefined);
      if (result.matchesCandidate) { clearEditor(); setNotice(text("该完整版本已经发布。", "This complete version is already published.")); }
      else setNotice(text("该编码和版本已发布不同内容，请使用新版本号。", "This code and version already has different content. Use a new version."));
    } else { setNotice(undefined); setCandidate(next); }
  }); };
  return <div className={styles.stack}>
    <UnsavedChangesGuard dirty={dirty} busy={command.busy} />
    {command.error && <Alert type="warning" title={command.error} />}
    {notice && <Alert type="info" title={notice} />}
    {original.unavailable && <Alert type="warning" title={text("本地原候选或浏览器恢复能力不可用，暂停发布并联系经营者核对。", "The saved candidate or browser recovery capability is unavailable. Publication is paused; contact the operator.")} />}
    {original.saved && <Alert type="warning" title={text("发布结果待核，先按原编码、版本与完整内容读取。刷新页面不会重发。", "Publication is unconfirmed. Read the original code, version and complete content. Refresh does not resubmit.")}
      description={<ActionButton variant="secondary" label={text("读取原发布结果", "Read original publication")} disabled={command.busy} onAction={readOriginal} />} />}
    <ListSection title={text("套餐目录", "Plan catalog")} extra={<Button type="primary" icon={<Plus size={15} />} disabled={uncertain || command.busy} onClick={() => { setEditing(true); form.resetFields(); setCandidate(undefined); }}>{text("发布新版本", "Publish new version")}</Button>}><QueryState loading={query.isPending} error={query.error} onRetry={refresh}>
      <Table<CommercePlanVersion> rowKey="id" dataSource={query.data ?? []} pagination={{ pageSize: 20 }}
        onRefresh={refresh} refreshing={query.isFetching}
        locale={{ emptyText: <EmptyScene compact scene="empty" title={text("尚未发布沙箱套餐版本", "No sandbox plan versions published")} /> }}
        columns={[
          {
            title: text("套餐", "Plan"),
            render: (_, row) => {
              const Icon = row.retiredAt ? Archive : /plus|pro|enterprise|协作|专业/i.test(row.planCode + row.name) ? Boxes : /team|团队/i.test(row.planCode + row.name) ? Layers : Box;
              const tone = row.retiredAt ? "neutral" as const : /plus|pro|enterprise|协作|专业/i.test(row.planCode + row.name) ? "jade" as const : /team|团队/i.test(row.planCode + row.name) ? "violet" as const : undefined;
              return <div className={styles.identityCell}>
                <span className="uxd-symbol" data-tone={tone} aria-hidden="true"><Icon size={16} /></span>
                <DataTableText primary={row.name} secondary={row.planCode.toUpperCase()} />
              </div>;
            }
          },
          { title: text("版本", "Version"), render: (_, row) => `v${row.version}` },
          { title: text("目录月费", "Monthly price"), render: (_, row) => <span className={styles.price}>{commerceAmount(row.policy.price)}</span> },
          { title: text("员工席位", "Human seats"), render: (_, row) => `${row.policy.humanSeats} ${text("人", "")}` },
          { title: text("服务身份配额", "Service quota"), render: (_, row) => `${row.policy.serviceIdentities} ${text("个", "")}` },
          { title: text("试用天数", "Trial days"), render: (_, row) => `${row.policy.trialDays} ${text("天", "d")}` },
          { title: text("状态", "Status"), render: (_, row) => <DataTableStatus variant="soft" tone={row.retiredAt ? "neutral" : "success"}>{row.retiredAt ? text("停止新办", "Retired") : text("可新办理", "Published")}</DataTableStatus> },
          { title: text("操作", "Action"), render: (_, row) => !row.retiredAt && <ConfirmAction label={text("停止新办理", "Retire")} disabled={command.busy}
            onConfirm={() => command.run(() => api.retire(row.id), refresh, true)} /> }
        ]} />
    </QueryState></ListSection>
    <section className={styles.policyCard} aria-label={text("已发布的价格与权益按版本保留", "Published prices and entitlements are versioned")}>
      <div className={styles.policyCardHead}>
        <Info size={16} aria-hidden="true" />
        <span>{text("已发布的价格与权益按版本保留", "Published prices and entitlements are retained per version")}</span>
      </div>
      <p>{text("发布新版本不会改写原账单，使用年费合同的企业也不会被自动切换到月度套餐。", "Publishing a new version never rewrites prior invoices, and existing annual contracts are not switched automatically.")}</p>
    </section>
    <p className={styles.footerHint}><ShieldCheck size={14} aria-hidden="true" /><span>{text("当前为沙箱目录，价格均为示例。", "Sandbox catalog only; prices are sample configurations.")}</span></p>
    {editing && <ListSection title={text("明确发布新套餐版本", "Publish an explicit plan version")}><div className={styles.stack}>
      <p className={styles.note}>{text("仅沙箱。已发布价格与权益不可覆盖；现有年费合同不会自动转换。", "Sandbox only. Published prices and limits are immutable. Existing annual contracts are not converted.")}</p>
      <div className={styles.actions}>{(["Starter", "Team"] as const).map(name => <Button key={name} disabled={uncertain || command.busy}
        onClick={() => { form.setFieldsValue({ planCode: `saas-${name.toLowerCase()}`, name: `${name} ${text("沙箱", "sandbox")}`, version: 1,
          amountMinor: name === "Starter" ? "1000" : "3000", humanSeats: name === "Starter" ? 3 : 10, serviceIdentities: name === "Starter" ? 0 : 2,
          trialDays: 14, taxInclusive: true, features: "", usage: [] }); setCandidate(undefined); setDirty(true); }}>
        {text(`填入${name}示例`, `Fill ${name} example`)}</Button>)}</div>
      <Form form={form} layout="vertical" initialValues={{ version: 1, taxInclusive: true, trialDays: 14, usage: [], features: "" }}
        disabled={command.busy || uncertain} onValuesChange={() => { setCandidate(undefined); setDirty(true); }} className={styles.form}>
        <div className={styles.grid}>
          <Form.Item name="planCode" label={text("目录编码", "Plan code")} rules={[{ required: true, max: 64, pattern: /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u }]}><Input /></Form.Item>
          {numeric("version", text("版本号", "Version"), 1, 1_000_000)}
          <Form.Item name="name" label={text("套餐名称", "Plan name")} rules={[{ required: true, whitespace: true, max: 80 }]}><Input /></Form.Item>
          <Form.Item name="amountMinor" label={text("每月价格（USD分）", "Monthly price (USD cents)")} rules={[{ required: true, pattern: /^[1-9][0-9]{0,7}$/u }]}><Input inputMode="numeric" /></Form.Item>
          {numeric("humanSeats", text("人类席位（含管理员）", "Human seats including admins"), 1, 100000)}
          {numeric("serviceIdentities", text("服务身份配额", "Service identity quota"), 0, 100000)}
          {numeric("trialDays", text("试用天数", "Trial days"), 0, 90)}
          <Form.Item name="taxInclusive" label={text("价格含税", "Tax inclusive")} valuePropName="checked"><Switch /></Form.Item>
        </div>
        <Form.Item name="features" label={text("商业说明（每行一条）", "Commercial descriptions (one per line)")}><Input.TextArea maxLength={6440} /></Form.Item>
        <Form.List name="usage">{(fields, { add, remove }) => <FormSection title={text("用量上限", "Usage limits")}
          description={text("计量代码须由正式宿主提供来源。缺来源时显示待核，不能视为零。", "Meters need an authoritative host source. Missing observations are unavailable, not zero.")}>
          {fields.map(field => <div key={field.key} className={styles.grid}>
            <Form.Item name={[field.name, "code"]} label={text("计量代码", "Meter code")} rules={[{ required: true, max: 96 }]}><Input placeholder="membership.invitations" /></Form.Item>
            <Form.Item name={[field.name, "limit"]} label={text("上限", "Limit")} rules={[{ required: true, pattern: /^(?:0|[1-9][0-9]{0,15})$/u }]}><Input inputMode="numeric" /></Form.Item>
            <Form.Item name={[field.name, "unit"]} label={text("单位", "Unit")} rules={[{ required: true }]}><Select options={[{ value: "count", label: text("次", "Count") }, { value: "byte", label: "Byte" }]} /></Form.Item>
            <Form.Item name={[field.name, "kind"]} label={text("口径", "Basis")} rules={[{ required: true }]}><Select options={[{ value: "period_total", label: text("周期累计", "Period total") }, { value: "occupancy", label: text("即时占用", "Current occupancy") }]} /></Form.Item>
            <Button onClick={() => remove(field.name)}>{text("移除此限额", "Remove limit")}</Button>
          </div>)}
          <Button disabled={fields.length >= 32 || uncertain || command.busy} onClick={() => add({ code: "", limit: "0", unit: "count", kind: "period_total" })}>{text("添加用量限额", "Add usage limit")}</Button>
        </FormSection>}</Form.List>
        <ActionButton variant="secondary" label={text("复核发布内容", "Review publication")} disabled={uncertain || command.busy} onAction={prepare} />
      </Form>
      {candidate && <><RecordFacts items={[
        { key: "version", label: text("拟发布", "Candidate"), value: `${candidate.planCode} v${candidate.version} · ${candidate.name}` },
        { key: "price", label: text("月费", "Monthly price"), value: commerceAmount(candidate.policy.price) }
      ]} /><ConfirmAction tone="neutral" label={text("确认发布不可变版本", "Publish immutable version")} disabled={uncertain || command.busy}
        onConfirm={() => command.run(async () => { await original.begin(candidate);
          if (!command.current()) throw new Error("commerce_session_changed");
          return api.publish(candidate); }, async () => {
          await original.observed(candidate); clearEditor(); setNotice(text("不可变版本已发布。", "The immutable version was published.")); await refresh();
        }, true)} /></>}
      <Button disabled={uncertain || command.busy} onClick={() => { setEditing(false); setDirty(false); setCandidate(undefined); form.resetFields(); }}>{text("取消编辑", "Cancel edit")}</Button>
    </div></ListSection>}
  </div>;
}

type ConfigValues = { selfService: boolean; publicBaseUrl: string; mailAction: "retain" | "replace" | "disable"; stripeAction: "retain" | "replace" | "disable";
  smtp: NonNullable<SaveCommerceOperatorConfigRequest["smtp"]>; stripeTest: NonNullable<SaveCommerceOperatorConfigRequest["stripeTest"]> };
function ConfigEditor({ current, refresh }: { current: CommerceOperatorConfigView; refresh(): Promise<unknown> }) {
  const text = useCommerceText(), api = useCommerceOperatorClient(), command = useCommerceCommand(true), [form] = Form.useForm<ConfigValues>();
  const mail = Form.useWatch("mailAction", form), stripe = Form.useWatch("stripeAction", form);
  const [dirty, setDirty] = useState(false), [uncertain, setUncertain] = useState(false);
  const save = (values: ConfigValues) => command.run(async () => {
    if (uncertain) throw new Error("commerce_config_requires_read");
    try { return await api.save({ expectedVersion: current.version, selfService: values.selfService, publicBaseUrl: values.publicBaseUrl,
      ...(values.mailAction === "retain" ? {} : { smtp: values.mailAction === "disable" ? null : values.smtp }),
      ...(values.stripeAction === "retain" ? {} : { stripeTest: values.stripeAction === "disable" ? null : values.stripeTest }) }); }
    catch (e) { if (command.current()) setUncertain(true); throw e; }
    finally { if (command.current()) { form.setFieldValue(["smtp", "password"], undefined); form.setFieldValue("stripeTest", {}); } }
  }, async () => { setDirty(false); await refresh(); }, true);
  const choices = [{ value: "retain", label: text("保留原配置", "Keep current") }, { value: "replace", label: text("设置新配置", "Replace") }, { value: "disable", label: text("明确停用", "Disable") }];
  return <div className={styles.stack}>
    <UnsavedChangesGuard dirty={dirty} busy={command.busy} />
    <RecordFacts items={[
      { key: "version", label: text("当前版本", "Current version"), value: current.version },
      { key: "gate", label: text("部署允许自助", "Deployment allows self-service"), value: current.deploymentAllowsSelfService ? text("允许", "Allowed") : text("未开启", "Disabled") },
      { key: "mail", label: text("经营邮箱", "Operator mail"), value: current.mailConfigured ? text("已配置", "Configured") : text("未配置", "Not configured") },
      { key: "stripe", label: "Stripe TEST", value: current.stripeTestConfigured ? text("已配置", "Configured") : text("未配置", "Not configured") }
    ]} />
    {command.error && <Alert type="warning" title={command.error} />}
    {uncertain && <ActionButton variant="secondary" label={text("重新读取当前配置", "Read current configuration")} onAction={async () => {
      await refresh(); setUncertain(false); setDirty(false); form.resetFields();
    }} />}
    <Form form={form} layout="vertical" initialValues={{ selfService: current.selfService, publicBaseUrl: current.publicBaseUrl ?? "",
      mailAction: "retain", stripeAction: "retain", smtp: { port: 465, secure: true } }} onValuesChange={() => setDirty(true)}
      disabled={command.busy || uncertain} onFinish={values => { void save(values).catch(() => undefined); }} className={styles.form}>
      <Form.Item name="publicBaseUrl" label={text("经营页面来源地址", "Public Web origin")} rules={[{ required: true, type: "url", max: 2048 }]}><Input placeholder="https://admin.example.com" /></Form.Item>
      <Form.Item name="selfService" label={text("开放自助开通", "Enable self-service onboarding")} valuePropName="checked"><Switch /></Form.Item>
      <FormSection title={text("经营者专用SMTP", "Operator SMTP")} description={text("仅用于经营邮件，与租户收单和邮箱配置独立。", "Dedicated to operator mail; independent of tenant mail and payment settings.")}>
        <Form.Item name="mailAction" label={text("配置动作", "Configuration action")}><Select options={choices} /></Form.Item>
        {mail === "replace" && <div className={styles.grid}>
          <Form.Item name={["smtp", "host"]} label="SMTP Host" rules={[{ required: true, max: 253 }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name={["smtp", "port"]} label={text("端口", "Port")} rules={[{ required: true, type: "integer", min: 1, max: 65535 }]}
            getValueFromEvent={e => e.target.value === "" ? undefined : Number(e.target.value)}><Input type="number" /></Form.Item>
          <Form.Item name={["smtp", "secure"]} label={text("TLS直连", "Direct TLS")} valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name={["smtp", "fromEmail"]} label={text("发件邮箱", "From address")} rules={[{ required: true, type: "email" }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name={["smtp", "username"]} label={text("认证账号", "SMTP username")} rules={[{ required: true }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name={["smtp", "password"]} label={text("新SMTP密码", "New SMTP password")} rules={[{ required: true }]}><Input.Password autoComplete="new-password" /></Form.Item>
        </div>}
      </FormSection>
      <FormSection title="Stripe TEST" description={text("仅接受官方测试密钥。保存配置不发起付款，实款不可用。", "Official test keys only. Saving does not initiate payment. Live payments are disabled.")}>
        <Form.Item name="stripeAction" label={text("配置动作", "Configuration action")}><Select options={choices} /></Form.Item>
        {stripe === "replace" && <>
          <Form.Item name={["stripeTest", "secretKey"]} label={text("新测试密钥", "New test secret key")} rules={[{ required: true, pattern: /^(?:sk|rk|rkcs)_test_[A-Za-z0-9]+$/u }]}><Input.Password autoComplete="new-password" /></Form.Item>
          <Form.Item name={["stripeTest", "webhookSecret"]} label={text("新Webhook签名密钥", "New webhook signing secret")} rules={[{ required: true, pattern: /^whsec_[A-Za-z0-9]+$/u }]}><Input.Password autoComplete="new-password" /></Form.Item>
        </>}
        {current.id && current.publicBaseUrl && <p className={styles.value}>{`${current.publicBaseUrl}/api/public/commerce/stripe/${current.id}`}</p>}
      </FormSection>
      <SaveButton label={text("保存配置新版本", "Save new configuration version")} form={form} pending={command.busy} disabled={uncertain} onSave={save} />
    </Form>
  </div>;
}
function Config() {
  const runtime = useAdminRuntime(), api = useCommerceOperatorClient();
  const query = useQuery({ queryKey: ["commerce", runtime.currentSessionEpoch(), "config"], queryFn: ({ signal }) => api.config(signal), refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const refresh = () => query.refetch({ throwOnError: true });
  return <QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{query.data && <ConfigEditor key={query.data.version} current={query.data} refresh={refresh} />}</QueryState>;
}
export function CommerceOperatorPage() {
  const runtime = useAdminRuntime(), session = useAdminSession(), text = useCommerceText(), api = useCommerceOperatorClient();
  const [search, setSearch] = useSearchParams(), { invoiceId } = useParams(), navigate = useNavigate();
  const tenantId = search.get("tenant") ?? "", view = invoiceId ? "tenants" : ["plans", "config"].includes(search.get("view") ?? "") ? search.get("view")! : "tenants";
  const enabled = session.sessionVerified && canReadCommerce(session.user, true);
  const tenants = useQuery({ queryKey: ["commerce", runtime.currentSessionEpoch(), "tenant-list"], queryFn: ({ signal }) => api.tenants(signal), enabled: enabled && view === "tenants", meta: { liveRefresh: false } });
  if (!enabled) return <Result status="403" title="403" />;
  if (invoiceId && tenantId) return <CommerceBillingWorkspace key={`${runtime.currentSessionEpoch()}:${tenantId}:${invoiceId}`} operator tenantId={tenantId} invoiceId={invoiceId} />;
  return <div className={styles.stack}><PageHeading title={text("SaaS商业运营", "SaaS commerce")} brandName={resolveAdminBrandName()}
    summary={<span className={styles.summaryRow}><span>{text("沙箱目录与经营账 · 不自动迁移原年费合同", "Sandbox catalog and billing · existing annual contracts retained")}</span><span className={styles.sandboxPill}>{text("沙箱 · 测试", "Sandbox")}</span></span>} />
    <Tabs className="uxd-section-tabs" activeKey={view} onChange={key => setSearch(key === "tenants" ? tenantId ? { tenant: tenantId } : {} : { view: key })} items={[
      { key: "tenants", label: text("租户与账单", "Tenants and invoices"), children: <div className={styles.stack}>
        <QueryState loading={tenants.isPending} error={tenants.error} onRetry={() => tenants.refetch({ throwOnError: true })}>
          <label>{text("选择原租户", "Select tenant")}<Select value={tenantId || undefined} showSearch optionFilterProp="label"
            onChange={value => navigate(`${COMMERCE_OPERATOR_PATH}?tenant=${encodeURIComponent(String(value))}`)}
            options={(tenants.data ?? []).filter(row => row.tenantCode !== "platform").map(row => ({ value: row.tenantId, label: `${row.tenantName} · ${row.tenantCode}` }))} /></label>
        </QueryState>
        {tenantId && tenants.data?.some(row => row.tenantId === tenantId && row.tenantCode !== "platform") && !tenants.error
          ? <CommerceBillingWorkspace key={`${runtime.currentSessionEpoch()}:${tenantId}`} operator tenantId={tenantId} /> : <p className={styles.note}>{text("选择租户后读取原套餐、席位与账单。", "Select a tenant to read its original plan, seats and invoices.")}</p>}
      </div> },
      { key: "plans", label: text("套餐目录", "Plan catalog"), children: <Catalog key={runtime.currentSessionEpoch()} /> },
      { key: "config", label: text("经营配置", "Operator configuration"), children: <Config key={runtime.currentSessionEpoch()} /> }
    ]} />
  </div>;
}
