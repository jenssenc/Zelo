/** CRM 设置中的受控模板。只有组合宿主能提供此入口，模型和模板版本均由原服务读取。 */
import { useRef, useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { CorePage, UnsavedChangesGuard, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { Alert, Checkbox, ConfirmAction, Form, FormSection, Input, QueryState, RecordFacts } from "@rental-os/platform-admin/ui";
import { CrmRenewalPolicyChangeSchema, CrmRenewalPolicyReceiptSchema, CrmRenewalPolicySchema,
  type CrmRenewalPolicy, type CrmRenewalPolicyChange } from "@rental-os/crm-core/contracts";
import { taskTimeFromZone, taskWallTime } from "./task-schedule-time";

type Limits = NonNullable<CrmRenewalPolicy["limits"]>;
type Draft = Limits & { expiry: string };
const path = "/settings/renewal-policy";
const numeric = [
  ["wallMinutes", "交办总时限（分钟）", "Assignment duration (min)", 1440],
  ["queueSeconds", "排队上限（秒）", "Queue limit (s)", 3600],
  ["tenantConcurrency", "企业同时办理上限", "Tenant concurrency", 64],
  ["activeSeconds", "每个岗位运行上限（秒）", "Runtime per role (s)", 21600],
  ["contextBytes", "每次输入上限（字节）", "Input per call (bytes)", 1048576],
  ["outputTokens", "每次输出上限（tokens）", "Output per call (tokens)", 32768],
  ["outputBytes", "每个岗位成果上限（字节）", "Results per role (bytes)", 4194304],
] as const;

export function RenewalPolicySettings({ timeZone, close }: { timeZone: string; close(): void }) {
  const { request, queryKey } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<"verified" | "check">();
  const pending = useRef(false);
  const query = useQuery({ queryKey: [...queryKey, "renewal-policy"], retry: false, gcTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmRenewalPolicySchema.parse(await request(path, { signal })) });
  const reload = async () => {
    setDirty(false);
    setFeedback(undefined);
    return query.refetch();
  };
  async function change(command: CrmRenewalPolicyChange) {
    if (pending.current || query.isFetching || command.expectedRevision !== query.data?.revision) throw Error("AI_SCOPE_CHANGED");
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = CrmRenewalPolicyReceiptSchema.parse(await request(path, { method: "post", data: command, retryAuthentication: false }));
      const { data, error } = await reload();
      if (error || !data || result.revision !== command.expectedRevision + 1 || data.revision !== result.revision
        || data.enabled !== (command.action === "enable") || command.action === "enable" && (!data.routeCurrent
          || data.expiresAt !== command.expiresAt || JSON.stringify(data.limits) !== JSON.stringify(command.limits))) throw Error("AI_RESULT_UNKNOWN");
      setFeedback("verified");
    } catch (error) { setFeedback("check"); throw error; }
    finally { pending.current = false; setBusy(false); }
  }
  const discard = dirty ? text("放弃未保存的策略修改？", "Discard unsaved policy edits?") : undefined;
  const value = query.data;
  return <CorePage actions={[
    { id: "back", kind: "command", intent: "review", label: text("返回 CRM 设置", "Back to CRM settings"),
      disabled: busy, confirmation: discard, execute: async () => close() },
    { id: "refresh", kind: "command", intent: "review", label: text("重新核对", "Check current policy"),
      disabled: busy || query.isFetching, confirmation: discard, execute: reload },
  ]}>
    <UnsavedChangesGuard busy={busy} dirty={dirty} />
    {feedback === "verified" && <Alert type="success" title={text("已核对保存后的企业策略", "Saved policy verified")} />}
    {feedback === "check" && <Alert type="warning" title={text("保存结果尚未核实，请先重新核对原策略。", "Check the original policy before saving again.")} />}
    <QueryState loading={query.isFetching} error={query.error} onRetry={reload}>
      {value && !query.isFetching && !query.error && <PolicyForm key={query.dataUpdatedAt} value={value} timeZone={timeZone}
        disabled={busy || feedback === "check"} change={change} markDirty={() => setDirty(true)} />}
    </QueryState>
  </CorePage>;
}

function PolicyForm({ value, timeZone, disabled, change, markDirty }: { value: CrmRenewalPolicy; timeZone: string;
  disabled: boolean; change(command: CrmRenewalPolicyChange): Promise<void>; markDirty(): void }) {
  const { locale } = useLocale(), [form] = Form.useForm<Draft>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const { route, revision, enabled, limits, expiresAt } = value;
  const expired = !!expiresAt && Date.parse(expiresAt) <= Date.parse(value.currentTime);
  const state = !enabled ? text("已关闭", "Disabled") : expired ? text("已到期", "Expired")
    : !value.routeCurrent ? text("模型待核对", "Review model") : text("已启用", "Enabled");
  const submit = async () => {
    const { expiry, ...limits } = await form.validateFields();
    const date = taskTimeFromZone(expiry, timeZone, expiresAt ?? undefined);
    await change(CrmRenewalPolicyChangeSchema.parse({ action: "enable", expectedRevision: revision, expiresAt: date, route, limits }));
  };
  return <div className="crm-uxd-stack">
    <FormSection title={text("销售助手 · 续租协作", "Sales assistant · Renewal policy")}>
      <RecordFacts items={[
        { key: "state", label: text("企业策略", "Policy"), value: state + (revision ? " · v" + revision : "") },
        { key: "route", label: text("已验证的企业模型", "Verified tenant model"), value: route
          ? route.model + " · v" + route.routeRevision : text("请先在模型设置中完成文本验证", "Verify text generation in model settings") },
        { key: "expiry", label: text("有效期至", "Effective until"), value: expiresAt ? new Date(expiresAt).toLocaleString(locale, { timeZone }) + " · " + timeZone : "—" },
        { key: "scope", label: text("可读范围", "Sources"), value: text("成员有权查看的客户与已关联租赁订单", "Authorized customers and linked rental orders") },
        { key: "knowledge", label: text("政策知识", "Policy knowledge"), value: text("按成员当前经营空间 ACL 显式引用已发布片段（最多 6 份）", "Explicitly selected published workspace excerpts (up to 6)") },
        { key: "approval", label: text("创建本人待办", "Create personal follow-up"), value: text("每条须人工批准", "Approval required for each task") },
      ]} />
      {enabled && <ConfirmAction tone="danger" disabled={disabled} label={text("关闭协作", "Disable policy")}
        prompt={text("停止新交办和后续派发？已有任务的原结果仍可核对。", "Stop assignments and dispatches while retaining original results?")}
        onConfirm={() => change({ action: "disable", expectedRevision: revision })} />}
    </FormSection>
    {revision > 0 && !limits ? <Alert type="info" title={text("当前策略使用独立岗位额度，请在原配置入口维护。", "Manage these individual role limits in their original editor.")} />
      : route && <Form form={form} layout="vertical" onValuesChange={markDirty} initialValues={{
        customerAnalysis: false, rentalAnalysis: false, policyKnowledge: false, ...limits, expiry: expiresAt ? taskWallTime(expiresAt, timeZone) : undefined }}>
        <FormSection title={text("岗位与预算", "Roles and limits")} description={text("默认由销售助手独立办理。多人协作时每个岗位最多调用模型一次。",
          "The sales assistant works alone by default. Each participating role can use one model call.")}>
          <div className="crm-uxd-form-grid">
            <Form.Item name="customerAnalysis" valuePropName="checked"><Checkbox disabled={disabled}>{text("客户分析", "Customer analysis")}</Checkbox></Form.Item>
            <Form.Item name="rentalAnalysis" valuePropName="checked"><Checkbox disabled={disabled}>{text("租赁分析", "Rental analysis")}</Checkbox></Form.Item>
            <Form.Item name="policyKnowledge" valuePropName="checked"><Checkbox disabled={disabled}>{text("政策知识", "Policy research")}</Checkbox></Form.Item>
            <Form.Item name="expiry" label={text("策略到期时间", "Policy expiry") + " · " + timeZone} rules={[{ required: true }, { validator: async (_, local?: string) => {
              if (!local) return;
              try { if (taskTimeFromZone(local, timeZone, expiresAt ?? undefined) > value.currentTime) return; } catch {}
              throw Error(text("请选择有效的未来时间", "Choose a valid future time"));
            } }]}><Input type="datetime-local" step="0.001" disabled={disabled} /></Form.Item>
            {numeric.map(([name, zh, en, max]) => <Form.Item key={name} name={name} label={text(zh, en)}
              dependencies={name === "queueSeconds" ? ["wallMinutes"] : []}
              getValueFromEvent={(event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value)}
              rules={[{ required: true, type: "integer", min: 1, max }, { validator: async (_, seconds: number) => {
                if (name === "queueSeconds" && seconds > form.getFieldValue("wallMinutes") * 60)
                  throw Error(text("排队时间不能超过交办时限", "Queue time exceeds the assignment duration"));
              } }]}><Input disabled={disabled} type="number" min={1} max={max} step={1} /></Form.Item>)}
          </div>
          <ConfirmAction label={text("核对并启用", "Review and enable")} disabled={disabled}
            prompt={text("启用此版本？旧版本任务将停止新派发，请核对在途结果。", "Enable this version? Earlier versions will stop dispatching new work.")}
            onConfirm={submit} />
        </FormSection>
      </Form>}
  </div>;
}
