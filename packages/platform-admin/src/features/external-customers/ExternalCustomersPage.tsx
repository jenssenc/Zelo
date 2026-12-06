/** 原公共后台客户政策、人工开户及生命周期办理；所有写入继续由原身份和同库服务裁定。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClientInvitationResult, ClientManagementResult, ExternalClientPolicy, ExternalClientPolicySummary,
  ExternalClientSummary, ExternalClientApplication, ExternalClientCoreCatalogue, ClientWebsiteSummary } from "@rental-os/platform-contracts/external-client";
import { ActionButton, Alert, Button, ConfirmAction, CopyButton, Form, FormSection, Input, ListFilterItem, Modal, SaveButton, Select, Switch, Table, Tabs } from "../../components/ui";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { isTransientRefreshError } from "../../runtime/query-errors";
import { PageHeading, QueryState } from "../../shell";
import { useLocale } from "../../app/locale";
import { usePlatformApplication } from "../../application-context";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { ContentTransition } from "../../components/workspace/ContentTransition";
import { canManageExternalCustomers, useCustomerCommand, useExternalCustomersClient, type CustomerCommand } from "./client";
import styles from "./ExternalCustomers.module.css";
const states = { pending: ["待开通", "Pending"], active: ["已开通", "Active"], rejected: ["开通未通过", "Rejected"], suspended: ["已停用", "Suspended"],
  closure_pending: ["注销审核中", "Closure review"], closed: ["已注销", "Closed"] } as const;
function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }

function PolicyEditor({ row, catalogue, command, refreshing, readFailed, onReload, onSaved, onDirtyChange }: { row: ExternalClientPolicySummary | { revision: 0; policy: null };
  catalogue: readonly ExternalClientCoreCatalogue[]; command: CustomerCommand; refreshing: boolean; readFailed: boolean;
  onReload(): Promise<unknown>; onSaved(): Promise<unknown>; onDirtyChange(dirty: boolean): void }) {
  const text = useText(), api = useExternalCustomersClient(), [form] = Form.useForm<ExternalClientPolicy>(), [dirty, setDirty] = useState(false);
  const current = "policy" in row ? undefined : row;
  const coreIds = [...new Set([...catalogue.map(core => core.coreId), ...current?.cores.map(core => core.coreId) ?? []])];
  const initial: ExternalClientPolicy = { enabled: current?.enabled ?? false, registration: current?.registration ?? "disabled",
    passwordLogin: current?.passwordLogin ?? true, smsLogin: current?.smsLogin ?? false,
    agreement: current?.agreement ?? { version: "", title: "", path: "/terms" }, cores: coreIds.map(coreId => current?.cores.find(core => core.coreId === coreId)
      ?? { coreId, permissions: [], receiptPermissions: [], agentPermissions: [], agentReceiptPermissions: [] }) };
  const save = (value: ExternalClientPolicy) => command.run("policy", requestKey => api.savePolicy({ requestKey, revision: row.revision,
    policy: { ...value, cores: value.cores.filter(core => [core.permissions, core.receiptPermissions, core.agentPermissions ?? [], core.agentReceiptPermissions ?? []].some(values => values.length)) } }),
    async () => { setDirty(false); onDirtyChange(false); await onSaved(); });
  const options = (coreId: string, property: "businessPermissions" | "receiptPermissions" | "agentPermissions" | "agentReceiptPermissions") =>
    (catalogue.find(core => core.coreId === coreId)?.[property] ?? []).map(value => ({ value: value.code, label: `${value.name} · ${value.code}` }));
  return <div className={styles.stack}><UnsavedChangesGuard dirty={dirty} busy={command.busy} />
    <Form form={form} name="external-customer-policy" layout="vertical" initialValues={initial} disabled={command.locked || refreshing || readFailed}
      onValuesChange={() => { setDirty(true); onDirtyChange(true); }} onFinish={values => { void save(values).catch(() => undefined); }} scrollToFirstError>
      <div className={styles.grid}><Form.Item name="enabled" label={text("客户入口", "Customer access")} valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="registration" label={text("自助注册", "Self-service registration")}><Select options={[
          { value: "disabled", label: text("关闭", "Disabled") }, { value: "self_service", label: text("手机号验证后开通", "Open after phone verification") },
          { value: "review", label: text("手机号验证后人工审核", "Review after phone verification") }]} /></Form.Item>
        <Form.Item name="passwordLogin" label={text("密码登录", "Password sign-in")} valuePropName="checked" dependencies={["enabled", "smsLogin"]}
          rules={[{ validator: (_, value) => !form.getFieldValue("enabled") || value || form.getFieldValue("smsLogin") ? Promise.resolve()
            : Promise.reject(new Error(text("至少启用一种客户登录方式", "Enable at least one customer sign-in method"))) }]}><Switch /></Form.Item>
        <Form.Item name="smsLogin" label={text("短信登录", "SMS sign-in")} valuePropName="checked"><Switch /></Form.Item></div>
      <FormSection title={text("注册协议", "Registration agreement")}><div className={styles.grid}>
        <Form.Item name={["agreement", "title"]} label={text("协议名称", "Agreement title")} rules={[{ required: true, max: 100 }]}><Input maxLength={100} /></Form.Item>
        <Form.Item name={["agreement", "version"]} label={text("协议版本", "Agreement version")} rules={[{ required: true, max: 100 }]}><Input maxLength={100} /></Form.Item></div>
        <Form.Item name={["agreement", "path"]} label={text("同源公开协议路径", "Same-origin agreement path")} rules={[{ required: true, pattern: /^\/(?!\/)[a-zA-Z0-9/_-]+$/u }]}><Input maxLength={240} /></Form.Item>
      </FormSection>
      {!coreIds.length && <Alert type="info" title={text("当前宿主没有登记客户业务", "No customer business is registered in this host")}
        description={text("可以配置客户账号入口；业务开放仍需所属Core登记客户操作和准入。", "Account services can be configured; each Core must register its customer operations and admission.")} />}
      {coreIds.map((coreId, index) => <FormSection key={coreId} title={catalogue.find(core => core.coreId === coreId)?.name ?? coreId}
        description={text("仅选择对客户开放的操作。企业、对象和字段权限仍由Core逐次核定。", "Select customer operations only. The Core rechecks organization, object and field access on every action.")}>
        {!catalogue.some(core => core.coreId === coreId) && <Alert type="warning" title={text("此Core已不在当前登记目录，请明确清除旧开放范围后保存。", "This Core is no longer registered. Clear its previous policy explicitly before saving.")} />}
        <Form.Item name={["cores", index, "coreId"]} hidden><Input /></Form.Item>
        <div className={styles.grid}><Form.Item name={["cores", index, "permissions"]} label={text("客户业务操作", "Customer business operations")}><Select mode="multiple" options={options(coreId, "businessPermissions")} /></Form.Item>
          <Form.Item name={["cores", index, "receiptPermissions"]} label={text("原业务结果读取", "Original business receipts")}><Select mode="multiple" options={options(coreId, "receiptPermissions")} /></Form.Item>
          <Form.Item name={["cores", index, "agentPermissions"]} label={text("客户Agent工作", "Customer Agent work")}><Select mode="multiple" options={options(coreId, "agentPermissions")} /></Form.Item>
          <Form.Item name={["cores", index, "agentReceiptPermissions"]} label={text("客户Agent原结果", "Customer Agent receipts")}><Select mode="multiple" options={options(coreId, "agentReceiptPermissions")} /></Form.Item></div>
      </FormSection>)}
      <SaveButton form={form} label={text("保存客户政策", "Save customer policy")} pending={command.busy || refreshing} disabled={command.locked || readFailed} onSave={save} />
    </Form>
    {dirty ? <ConfirmAction tone="neutral" label={text("放弃草稿并重新读取", "Discard draft and reload")} disabled={command.busy || refreshing} onConfirm={onReload} />
      : <ActionButton variant="secondary" label={text("重新读取客户政策", "Reload customer policy")} disabled={command.busy || refreshing} onAction={onReload} />}
  </div>;
}
type Editor = { kind: "invite" } | { kind: "account"; row: ExternalClientSummary } | { kind: "application"; row: ExternalClientApplication };
function CustomerEditor({ editor, command, onSaved, onClose, onInvitation }: { editor: Editor; command: CustomerCommand;
  onSaved(): Promise<unknown>; onClose(): void; onInvitation(value: ClientInvitationResult): void }) {
  const text = useText(), api = useExternalCustomersClient(), runtime = useAdminRuntime(), [dirty, setDirty] = useState(false);
  const [form] = Form.useForm<{ phone: string; displayName: string; decision: "approve" | "reject"; reason: string }>();
  const inspection = useQuery({ queryKey: ["external-customer", runtime.currentSessionEpoch(), "inspection", editor.kind === "application" ? editor.row.id : null],
    queryFn: ({ signal }) => editor.kind === "application" ? api.inspect(editor.row.id, signal) : Promise.reject(new Error("not_an_application")), enabled: editor.kind === "application",
    retry: false, meta: { liveRefresh: false } });
  const save = (value: { phone: string; displayName: string; decision: "approve" | "reject"; reason: string }) => {
    if (editor.kind === "invite") return command.run("invitation", requestKey => api.invite({ requestKey, phone: value.phone, displayName: value.displayName }), async result => {
      setDirty(false); onInvitation(result); onClose(); await onSaved(); });
    if (editor.kind === "account") return command.run("account_state", requestKey => api.state({ requestKey, id: editor.row.id, revision: editor.row.revision,
      active: editor.row.state === "suspended", reason: value.reason }), async () => { setDirty(false); onClose(); await onSaved(); });
    if (!inspection.data || inspection.data.application.state !== "pending" || value.decision === "approve"
      && inspection.data.application.kind === "closure" && (!inspection.data.closureChecks || inspection.data.closureChecks.some(check => !check.allowed)))
      return Promise.reject(new Error("customer_application_unavailable"));
    return command.run("application_decision", requestKey => api.decide({ requestKey, id: editor.row.id, revision: inspection.data!.application.revision,
      approve: value.decision === "approve", reason: value.reason }), async () => { setDirty(false); onClose(); await onSaved(); });
  };
  const title = editor.kind === "invite" ? text("人工开户邀请", "Invite a customer") : editor.kind === "account"
    ? text(editor.row.state === "active" ? "停用客户" : "恢复客户", editor.row.state === "active" ? "Suspend customer" : "Restore customer")
    : text(editor.row.kind === "closure" ? "办理注销申请" : "审核客户开通", editor.row.kind === "closure" ? "Review account closure" : "Review registration");
  const readOnly = editor.kind === "application" && inspection.data?.application.state !== "pending";
  return <div className={styles.stack}><UnsavedChangesGuard dirty={dirty} busy={command.busy} />
    {editor.kind === "application" && <QueryState loading={inspection.isPending} error={inspection.error} onRetry={() => inspection.refetch({ throwOnError: true })}>
      {inspection.data && <><dl className={styles.facts}><dt>{text("客户", "Customer")}</dt><dd>{inspection.data.account.displayName}</dd><dt>{text("登录手机号", "Login phone")}</dt><dd>{inspection.data.account.maskedPhone}</dd>
        <dt>{text("申请原因", "Application reason")}</dt><dd>{inspection.data.application.reason}</dd>
        {inspection.data.application.decisionReason && <><dt>{text("审核依据", "Decision reason")}</dt><dd>{inspection.data.application.decisionReason}</dd></>}
        {inspection.data.application.handledAt && <><dt>{text("审核时间", "Reviewed at")}</dt><dd>{inspection.data.application.handledAt}</dd></>}</dl>
        {inspection.data.closureChecks?.map(check => <Alert key={check.coreId} type={check.allowed ? "info" : "warning"} title={check.coreId}
          description={check.reasons.length ? check.reasons.join("；") : text(check.allowed ? "当前责任检查允许关闭" : "当前责任检查未通过", check.allowed ? "Closure is currently allowed" : "Closure is not currently allowed")} />)}</>}
    </QueryState>}
    {readOnly ? <Button disabled={command.busy} onClick={onClose}>{text("返回列表", "Back to list")}</Button> : <Form form={form} name="external-customer-decision" layout="vertical" disabled={command.locked} initialValues={{ decision: "approve" }}
      onValuesChange={() => setDirty(true)} onFinish={values => { void save(values).catch(() => undefined); }} scrollToFirstError>
      <FormSection title={title}>{editor.kind === "invite" ? <><p className={styles.note}>{text("客户仍需在48小时内验证本人手机号并确认协议。到期未验证的邀请可重新办理。", "The customer must verify their phone and accept the agreement within 48 hours. Expired unverified invitations can be renewed.")}</p>
        <div className={styles.grid}><Form.Item name="displayName" label={text("客户名称", "Customer name")} rules={[{ required: true, max: 100 }]}><Input maxLength={100} /></Form.Item>
          <Form.Item name="phone" label={text("完整登录手机号", "Full login phone")} rules={[{ required: true, max: 32 }]}><Input type="tel" maxLength={32} autoComplete="off" /></Form.Item></div></>
        : <>{editor.kind === "account" ? <p>{editor.row.displayName} · {editor.row.maskedPhone}</p> : <Form.Item name="decision" label={text("处理结论", "Decision")} rules={[{ required: true }]}><Select options={[
          { value: "approve", label: text("通过", "Approve"), disabled: inspection.data?.application.kind === "closure"
            && (!inspection.data.closureChecks || inspection.data.closureChecks.some(check => !check.allowed)) }, { value: "reject", label: text("拒绝", "Reject") }]} /></Form.Item>}
          <Form.Item name="reason" label={text("处理依据", "Decision reason")} rules={[{ required: true, whitespace: true, max: 1000 }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item></>}
      </FormSection><div className={styles.actions}><SaveButton form={form} label={title} pending={command.busy} disabled={command.locked || editor.kind === "application" && (!inspection.data || inspection.isFetching)} onSave={save} />
        {dirty ? <ConfirmAction tone="neutral" label={text("放弃编辑", "Discard edits")} disabled={command.busy} onConfirm={onClose} /> : <Button disabled={command.busy} onClick={onClose}>{text("返回列表", "Back to list")}</Button>}</div>
    </Form>}</div>;
}
function Invitation({ result, sites, onClose }: { result: ClientInvitationResult; sites: readonly ClientWebsiteSummary[]; onClose(): void }) {
  const text = useText(), [selected, setSelected] = useState(sites[0]?.id), site = sites.find(value => value.id === selected);
  let url: string | undefined;
  if (site) { const parsed = new URL(site.origin); if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password && parsed.pathname === "/" && !parsed.search && !parsed.hash) {
    parsed.pathname = "/account/register"; parsed.hash = new URLSearchParams({ invitation: result.invitation }).toString(); url = parsed.href;
  } }
  return <section className={styles.recovery}><Alert type="info" title={text("开户邀请已保存", "Customer invitation saved")}
    description={text("链接仅交本人办理，勿作为公开官网链接发布。名单不会显示邀请凭证。", "Share this link with the customer only. Do not publish it on the website; the account list does not expose the invitation.")} />
    {sites.length > 1 && <Select aria-label={text("开户官网", "Customer website")} value={selected} onChange={value => setSelected(value)} options={sites.map(value => ({ value: value.id, label: value.origin }))} />}
    {url ? <><Input.Password readOnly value={url} autoComplete="off" aria-label={text("本人开户链接", "Private customer invitation link")} /><div className={styles.actions}>
      <CopyButton value={url} label={text("复制开户链接", "Copy invitation link")} iconOnly={false} /><Button onClick={onClose}>{text("关闭显示", "Close")}</Button></div></>
      : <Alert type="warning" title={text("本租户没有可用的受信官网来源，请核对宿主装配。", "No trusted website is available for this tenant. Check the host composition.")} />}
  </section>;
}
function CustomerManagement() {
  const text = useText(), runtime = useAdminRuntime(), api = useExternalCustomersClient(), command = useCustomerCommand();
  const { brandName } = usePlatformApplication(), epoch = runtime.currentSessionEpoch();
  const [tab, setTab] = useState("accounts"), [editor, setEditor] = useState<Editor>(), [invitation, setInvitation] = useState<ClientInvitationResult>();
  const [policyDirty, setPolicyDirty] = useState(false), [nextTab, setNextTab] = useState<string>();
  const [policyReloadEpoch, setPolicyReloadEpoch] = useState(0);
  const [accountCursors, setAccountCursors] = useState<string[]>([]), [applicationCursors, setApplicationCursors] = useState<string[]>([]);
  const [accountSearch, setAccountSearch] = useState(""), [appliedAccountSearch, setAppliedAccountSearch] = useState("");
  const [applicationSearch, setApplicationSearch] = useState(""), [appliedApplicationSearch, setAppliedApplicationSearch] = useState("");
  const [accountState, setAccountState] = useState<ExternalClientSummary["state"]>();
  const [applicationState, setApplicationState] = useState<ExternalClientApplication["state"]>("pending");
  const policy = useQuery({ queryKey: ["external-customer", epoch, "policy"], queryFn: ({ signal }) => api.policy(signal), meta: { liveRefresh: false } });
  const catalogue = useQuery({ queryKey: ["external-customer", epoch, "catalogue"], queryFn: ({ signal }) => api.catalogue(signal), meta: { liveRefresh: false } });
  const sites = useQuery({ queryKey: ["external-customer", epoch, "websites"], queryFn: ({ signal }) => api.websites(signal), meta: { liveRefresh: false } });
  const accounts = useQuery({ queryKey: ["external-customer", epoch, "accounts", accountCursors.at(-1), appliedAccountSearch, accountState],
    queryFn: ({ signal }) => api.accounts(signal, { after: accountCursors.at(-1), search: appliedAccountSearch, state: accountState }), meta: { liveRefresh: false } });
  const applications = useQuery({ queryKey: ["external-customer", epoch, "applications", applicationState, applicationCursors.at(-1), appliedApplicationSearch],
    queryFn: ({ signal }) => api.applications(signal, { after: applicationCursors.at(-1), state: applicationState, search: appliedApplicationSearch }), meta: { liveRefresh: false } });
  const [policyView, setPolicyView] = useState<{ row: ExternalClientPolicySummary | { revision: 0; policy: null };
    catalogue: readonly ExternalClientCoreCatalogue[] }>();
  const policyReadError = [policy.error, catalogue.error].find(error => error && !isTransientRefreshError(error)) ?? policy.error ?? catalogue.error;
  const policyReadable = !policyReadError || isTransientRefreshError(policyReadError);
  useEffect(() => {
    if (!policyReadable) {
      // 永久拒绝必须清掉原受保护依据；保留草稿只适用于暂时读取失败。
      setPolicyView(undefined); setPolicyDirty(false); setNextTab(undefined); return;
    }
    // 政策和目录必须一起读完才替换表单依据；另一项失败不能用部分新结果重挂并丢失草稿。
    if (!policyDirty && !policy.isFetching && !catalogue.isFetching && !policy.error && !catalogue.error && policy.data && catalogue.data)
      setPolicyView(current => current?.row === policy.data && current.catalogue === catalogue.data ? current : { row: policy.data!, catalogue: catalogue.data! });
  }, [policyReadable, policyDirty, policy.data, policy.isFetching, policy.error, catalogue.data, catalogue.isFetching, catalogue.error]);
  const refresh = async () => { await Promise.all([policy.refetch({ throwOnError: true }), accounts.refetch({ throwOnError: true }), applications.refetch({ throwOnError: true })]); };
  const reloadPolicy = () => command.read(async () => {
    const [nextPolicy, nextCatalogue] = await Promise.all([policy.refetch({ throwOnError: true }), catalogue.refetch({ throwOnError: true })]);
    if (!nextPolicy.data || !nextCatalogue.data) throw new Error(text("客户政策读取未完成", "Customer policy read is incomplete"));
    return { row: nextPolicy.data, catalogue: nextCatalogue.data };
  }, next => {
    setPolicyView(next);
    setPolicyDirty(false); setPolicyReloadEpoch(value => value + 1);
  });
  const acceptOriginal = async (result: ClientManagementResult) => {
    if (result.state === "completed" && result.invitation) setInvitation({ receipt: result.receipt, invitation: result.invitation });
    if (result.state !== "unknown") { setEditor(undefined); await refresh(); }
  };
  return <div className={styles.stack}><PageHeading brandName={brandName} title={text("外部客户", "External customers")} />
    {command.error && <Alert type="warning" title={command.error} />}
    {!command.writable && <Alert type="warning" title={text("本机无法保存原请求定位，写入已关闭，仍可读取。", "This browser cannot retain request references. Changes are disabled; reads remain available.")} />}
    {command.records.map(original => <section key={original.requestKey} className={styles.recovery}><Alert type="warning" title={text("原办理结果待核对", "Original result unconfirmed")}
      description={text("查询原结果。若仍无结果，可关闭原请求；服务端会阻止迟到请求再次写入。", "Read the original result. If it remains unknown, close the original request to prevent a late write.")} />
      <div className={styles.actions}><ActionButton variant="secondary" label={text("查询原结果", "Read original result")} disabled={command.busy} onAction={() => command.read(() => api.original(original), async result => {
        command.settle(original, result); await acceptOriginal(result); })} />
        <ConfirmAction tone="neutral" label={text("关闭原请求", "Close original request")} disabled={command.busy} onConfirm={() => command.read(() => api.cancel(original), async result => {
          command.settle(original, result); await acceptOriginal(result); })} /></div></section>)}
    {invitation && <QueryState loading={sites.isPending} error={sites.error} onRetry={() => sites.refetch({ throwOnError: true })}>
      {sites.data && <Invitation result={invitation} sites={sites.data} onClose={() => setInvitation(undefined)} />}</QueryState>}
    {editor ? <CustomerEditor key={editor.kind === "invite" ? "invite" : editor.row.id} editor={editor} command={command} onClose={() => setEditor(undefined)} onSaved={refresh} onInvitation={setInvitation} />
      : <><Tabs activeKey={tab} onChange={key => { if (command.busy) return; if (policyDirty) setNextTab(key); else setTab(key); }} items={[
        { key: "accounts", label: text("客户账号", "Accounts") }, { key: "applications", label: text("申请审核", "Applications") }, { key: "policy", label: text("客户政策", "Policy") }]} />
        <ContentTransition value={tab}>{tab === "policy" ? <QueryState loading={!policyView && (policy.isPending || catalogue.isPending)}
          error={policyView && policyReadable ? undefined : policyReadError} onRetry={reloadPolicy}>
          {policyView && policyReadable && <>
            {policyReadError && <Alert type="warning" title={text("重新读取失败，草稿已保留；请重新读取后再保存。", "Reload failed. Your draft is retained; reload before saving.")} />}
            <PolicyEditor key={`${policyView.row.revision}:${policyReloadEpoch}`} row={policyView.row} catalogue={policyView.catalogue} command={command}
              refreshing={policy.isFetching || catalogue.isFetching} readFailed={Boolean(policyReadError)} onReload={reloadPolicy}
              onSaved={refresh} onDirtyChange={setPolicyDirty} />
          </>}</QueryState>
          : tab === "accounts" ? <QueryState loading={accounts.isPending} error={accounts.error} onRetry={() => accounts.refetch({ throwOnError: true })}>
            <Table<ExternalClientSummary> rowKey="id" dataSource={[...accounts.data?.items ?? []]} pagination={false} loading={accounts.isFetching} toolbar={<>
              <ListFilterItem kind="search" label={text("查找客户", "Find customer")} width="search"><Input.Search value={accountSearch} maxLength={100} allowClear
                placeholder={text("客户名称或手机号尾四位，回车查询", "Name or last four phone digits; press Enter")}
                onChange={event => { setAccountSearch(event.target.value); if (!event.target.value) { setAppliedAccountSearch(""); setAccountCursors([]); } }}
                onSearch={value => { setAppliedAccountSearch(value.trim()); setAccountCursors([]); }} /></ListFilterItem>
              <ListFilterItem label={text("客户状态", "Customer state")} width="select"><Select value={accountState} allowClear
                placeholder={text("全部状态", "All states")} onChange={value => { setAccountState(value); setAccountCursors([]); }}
                options={Object.entries(states).map(([value, labels]) => ({ value, label: text(labels[0], labels[1]) }))} /></ListFilterItem>
              <Button type="primary" disabled={command.locked || !policy.data || "policy" in policy.data || !policy.data.enabled} onClick={() => setEditor({ kind: "invite" })}>{text("人工开户邀请", "Invite customer")}</Button>
              </>} onRefresh={() => accounts.refetch({ throwOnError: true })} columns={[
              { title: text("客户", "Customer"), render: (_, row) => <span>{row.displayName}</span> }, { title: text("登录手机号", "Login phone"), dataIndex: "maskedPhone" },
              { title: text("状态", "State"), render: (_, row) => text(states[row.state][0], states[row.state][1]) }, { title: text("开户邀请到期", "Invitation expiry"), render: (_, row) => row.invitationExpiresAt ?? "—" },
              { title: text("操作", "Actions"), render: (_, row) => ["active", "suspended"].includes(row.state) ? <Button type="link" disabled={command.locked || accounts.isFetching} onClick={() => setEditor({ kind: "account", row })}>{text(row.state === "active" ? "停用" : "恢复", row.state === "active" ? "Suspend" : "Restore")}</Button> : null },
            ]} /><div className={styles.actions}><Button disabled={!accountCursors.length} onClick={() => setAccountCursors(value => value.slice(0, -1))}>{text("上一页", "Previous")}</Button>
              <Button disabled={!accounts.data?.nextCursor} onClick={() => { if (accounts.data?.nextCursor) setAccountCursors(value => [...value, accounts.data!.nextCursor!]); }}>{text("下一页", "Next")}</Button></div>
          </QueryState> : <QueryState loading={applications.isPending} error={applications.error} onRetry={() => applications.refetch({ throwOnError: true })}>
            <Table<ExternalClientApplication> rowKey="id" dataSource={[...applications.data?.items ?? []]} pagination={false} loading={applications.isFetching} onRefresh={() => applications.refetch({ throwOnError: true })} toolbar={<>
              <ListFilterItem kind="search" label={text("查找申请客户", "Find applicant")} width="search"><Input.Search value={applicationSearch} maxLength={100} allowClear
                placeholder={text("客户名称或手机号尾四位，回车查询", "Name or last four phone digits; press Enter")}
                onChange={event => { setApplicationSearch(event.target.value); if (!event.target.value) { setAppliedApplicationSearch(""); setApplicationCursors([]); } }}
                onSearch={value => { setAppliedApplicationSearch(value.trim()); setApplicationCursors([]); }} /></ListFilterItem>
              <ListFilterItem label={text("审核状态", "Review state")} width="select"><Select value={applicationState} aria-label={text("审核状态", "Review state")}
              onChange={value => { setApplicationState(value); setApplicationCursors([]); }} options={[{ value: "pending", label: text("待审核", "Pending") }, { value: "approved", label: text("已通过", "Approved") }, { value: "rejected", label: text("未通过", "Rejected") }]} /></ListFilterItem></>}
              columns={[{ title: text("申请类型", "Application"), render: (_, row) => text(row.kind === "closure" ? "注销" : "开通", row.kind === "closure" ? "Closure" : "Registration") },
                { title: text("客户", "Customer"), render: (_, row) => <span>{row.customer?.displayName ?? row.userId}{row.customer && <small className={styles.note}> · {row.customer.maskedPhone}</small>}</span> },
                { title: text("原因", "Reason"), dataIndex: "reason" }, { title: text("申请时间", "Created"), dataIndex: "createdAt" },
                { title: text("操作", "Actions"), render: (_, row) => <Button type="link" disabled={command.busy || applications.isFetching} onClick={() => setEditor({ kind: "application", row })}>{text(row.state === "pending" ? "审核" : "查看", row.state === "pending" ? "Review" : "View")}</Button> }]} />
            <div className={styles.actions}><Button disabled={!applicationCursors.length} onClick={() => setApplicationCursors(value => value.slice(0, -1))}>{text("上一页", "Previous")}</Button>
              <Button disabled={!applications.data?.nextCursor} onClick={() => { if (applications.data?.nextCursor) setApplicationCursors(value => [...value, applications.data!.nextCursor!]); }}>{text("下一页", "Next")}</Button></div>
          </QueryState>}</ContentTransition>
      </>}
    <Modal open={Boolean(nextTab)} title={text("放弃未保存的客户政策？", "Discard unsaved customer policy?")} okText={text("放弃并切换", "Discard and switch")}
      cancelText={text("继续编辑", "Keep editing")} onCancel={() => setNextTab(undefined)} onOk={() => { if (!command.busy && nextTab) { setTab(nextTab); setPolicyDirty(false); setNextTab(undefined); } }}
      okButtonProps={{ disabled: command.busy }}>{text("未保存的政策不会生效。", "Unsaved policy changes will not take effect.")}</Modal>
  </div>;
}
export function ExternalCustomersPage() {
  const { user, sessionVerified } = useAdminSession(), runtime = useAdminRuntime(), text = useText();
  return sessionVerified && canManageExternalCustomers(user) ? <CustomerManagement key={runtime.currentSessionEpoch()} />
    : <Alert type="warning" title={text("需要完整租户范围的客户管理权限", "Full-tenant customer management permission is required")} />;
}
