/** 规则编辑沿静态目录和同源合同；保存、校验、发布分开，编辑使旧预览失效。 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dayjs from "dayjs";
import { ArrowUpRight, Bell, CalendarClock, ChevronRight, Info, SlidersHorizontal } from "lucide-react";
import { AutomationRuleDefinitionSchema, AutomationScheduleSchema, type AutomationRuleDefinition, type AutomationSchedule } from "@rental-os/core-contracts/automation";
import type { CoreEventValue } from "@rental-os/core-contracts/events";
import type { AutomationSchedulePreview } from "@rental-os/platform-contracts/automation";
import { ActionButton, Alert, Button, ConfirmAction, DataTableStatus, DatePicker, Drawer, Form, FormSection, Input, SaveButton, Select, TimeInput } from "../../components/ui";
import { useAdminRuntime } from "../../runtime";
import { UnsavedChangesGuard } from "../../core";
import { canManageAutomation, type AutomationCatalog, type Rule, useAutomationApi } from "./client";
import { useAutomationText } from "./labels";
import { AutomationValueInput } from "./ValueInput";
import { scheduleLabel, SchedulePreviewDrawer } from "./AutomationViews";
import { useCompactList } from "../../components/ui/data-table/useCompactList";
import styles from "./Automation.module.css";

const eventSource = (item: AutomationCatalog["events"][number]) => "source" in item ? `platform:${item.source}` : item.coreId;
const eventKey = (item: AutomationCatalog["events"][number]) => `${eventSource(item)}:${item.type}:${item.version}`;
const actionKey = (item: AutomationCatalog["actions"][number]) => `${item.coreId}:${item.id}:${item.version}`;
type FormValue = { name: string; triggerKind: "event" | "platform_event" | "schedule"; event?: string; schedule: AutomationSchedule;
  conditions: AutomationRuleDefinition["conditions"]; actionKind: "notification" | "core"; action?: string;
  title?: string; text?: string; input: Record<string, { kind: string; field?: string; value?: CoreEventValue }>;
  limits: AutomationRuleDefinition["limits"] };
const sectionFields = {
  trigger: ["triggerKind", "event", "schedule", "conditions"],
  action: ["actionKind", "action", "title", "text", "input"],
  limits: ["limits"]
} satisfies Record<string, (keyof FormValue)[]>;
type Section = keyof typeof sectionFields;
function fieldSection(name: string | number) {
  return (Object.keys(sectionFields) as Section[]).find(key => sectionFields[key].some(field => field === name));
}
function initial(d?: AutomationRuleDefinition): FormValue {
  return { name: d?.name ?? "", triggerKind: d?.trigger.kind ?? "schedule", event: d?.trigger.kind === "event"
      ? `${d.trigger.coreId}:${d.trigger.type}:${d.trigger.version}` : d?.trigger.kind === "platform_event"
        ? `platform:${d.trigger.source}:${d.trigger.type}:${d.trigger.version}` : undefined,
    schedule: d?.trigger.kind === "schedule" ? d.trigger.schedule : { kind: "daily", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      localTime: "09:00", weekdays: [1, 2, 3, 4, 5], startsAt: new Date().toISOString(), endsAt: null,
      missingTime: "skip", repeatedTime: "earlier", catchUp: "skip", catchUpLimit: 1, catchUpHours: 24, overlap: "skip" },
    conditions: d?.conditions ?? [], actionKind: d?.action.kind ?? "notification", action: d?.action.kind === "core"
      ? `${d.action.coreId}:${d.action.id}:${d.action.version}` : undefined,
    title: d?.action.kind === "notification" ? d.action.title : "", text: d?.action.kind === "notification" ? d.action.text : "",
    input: d?.action.kind === "core" ? d.action.input : {}, limits: d?.limits ?? { maxAttempts: 1, backoffSeconds: 30,
      maxBackoffSeconds: 3600, concurrency: 1, backlog: 100, maxDepth: 4, perMinute: 10 } };
}

export function AutomationRuleForm({ rule, catalog, navigation, onSaved, onViewRuns }: {
  rule?: Rule; catalog: AutomationCatalog; navigation: ReactNode; onSaved(rule: Rule): Promise<void>; onViewRuns(): void;
}) {
  const text = useAutomationText(), api = useAutomationApi(), runtime = useAdminRuntime(), epoch = runtime.currentSessionEpoch();
  const { narrow } = useCompactList();
  const [form] = Form.useForm<FormValue>(), defaults = useMemo(() => initial(rule?.definition), [rule]);
  const triggerKind = Form.useWatch("triggerKind", form), selectedEvent = Form.useWatch("event", form);
  const actionKind = Form.useWatch("actionKind", form), selectedAction = Form.useWatch("action", form);
  const event = catalog.events.find(item => eventKey(item) === selectedEvent), action = catalog.actions.find(item => actionKey(item) === selectedAction);
  const [dirty, setDirty] = useState(false), [error, setError] = useState<string>(), [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [suggestionKey, setSuggestionKey] = useState<string>();
  const suggestion = catalog.suggestions?.find(item => `${item.id}@${item.version}` === suggestionKey);
  const [approved, setApproved] = useState<{ hash: string; revision: number }>();
  const [preview, setPreview] = useState<AutomationSchedulePreview & { after: string; through: string }>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [editing, setEditing] = useState<{ section: Section; before: FormValue }>();
  const [sectionDirty, setSectionDirty] = useState(false);
  const activeSection = useRef(editing);
  const values: FormValue = Form.useWatch([], { form, preserve: true }) ?? defaults;
  const draft = editing?.before ?? values;
  const previewDays = draft.schedule?.monthDays?.length ? 62 : 7;
  const inFlight = useRef<Promise<unknown> | null>(null);
  const mounted = useRef(true), draftChanged = useRef(false), currentCatalog = useRef(catalog);
  const suggestionRead = useRef<AbortController | null>(null);
  currentCatalog.current = catalog;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; suggestionRead.current?.abort(); }; }, []);
  const current = () => mounted.current && runtime.currentSessionEpoch() === epoch && runtime.getSession().sessionVerified && canManageAutomation(runtime.getSession().user);
  const run = (work: () => Promise<unknown>, failureMessage = text("操作未确认成功，请读取原记录；不要重复发布。", "The operation was not confirmed. Read the original record before retrying.")) => {
    if (inFlight.current) return inFlight.current;
    if (!current()) return Promise.reject(new Error(text("会话已变化，请重新打开", "Session changed. Reopen this page.")));
    setPending(true); setError(undefined);
    const request = work().catch(caught => { if (current()) setError(failureMessage); throw caught; })
      .finally(() => { inFlight.current = null; if (current()) setPending(false); });
    inFlight.current = request; return request;
  };
  const markChanged = () => {
    draftChanged.current = true;
    setDirty(true);
    setApproved(undefined);
    setPreview(undefined);
    setPreviewOpen(false);
  };
  const applySuggestion = () => run(async () => {
    if (rule || dirty || draftChanged.current || uncertain || currentCatalog.current !== catalog || !suggestion) return;
    const session = runtime.getSession(), controller = new AbortController();
    suggestionRead.current = controller;
    try {
      // 旧目录只定位建议；填表前再读取当前权威，撤权或同版本内容变化均不能继续使用旧定义。
      const fresh = await api.catalog(controller.signal);
      if (!current() || runtime.getSession() !== session || currentCatalog.current !== catalog || draftChanged.current) return;
      const available = fresh.suggestions.find(item => item.id === suggestion.id && item.version === suggestion.version);
      if (!available || JSON.stringify(available.definition) !== JSON.stringify(suggestion.definition)) throw new Error("automation_suggestion_unavailable");
      form.setFieldsValue(initial(structuredClone(available.definition)));
      markChanged();
    } finally { if (suggestionRead.current === controller) suggestionRead.current = null; }
  }, text("配置建议读取失败或已失效，请重新打开规则页后重试。", "The suggestion could not be read or is no longer available. Reopen the rule page and try again."));
  function definition(values: FormValue): AutomationRuleDefinition {
    const e = catalog.events.find(item => eventKey(item) === values.event), a = catalog.actions.find(item => actionKey(item) === values.action);
    const input = Object.fromEntries(Object.entries(values.input ?? {}).filter(([, binding]) => binding?.kind).map(([key, binding]) => {
      if (!["literal", "event_field", "object_id"].includes(binding.kind)) throw new Error("automation_binding_invalid");
      return [key, binding.kind === "literal" ? { kind: "literal", value: binding.value }
        : binding.kind === "event_field" ? { kind: "event_field", field: binding.field } : { kind: "object_id" }];
    }));
    return AutomationRuleDefinitionSchema.parse({ name: values.name,
      trigger: values.triggerKind === "schedule" ? { kind: "schedule", schedule: values.schedule }
        : values.triggerKind === "platform_event" ? { kind: "platform_event", source: e && "source" in e ? e.source : undefined, type: e?.type, version: e?.version }
        : { kind: "event", coreId: e && "coreId" in e ? e.coreId : undefined, type: e?.type, version: e?.version },
      conditions: values.triggerKind !== "schedule" ? values.conditions : [],
      action: values.actionKind === "notification" ? { kind: "notification", recipient: "delegate", title: values.title, text: values.text }
        : { kind: "core", coreId: a?.coreId, id: a?.id, version: a?.version, input }, limits: values.limits });
  }
  const save = (_values: FormValue) => run(async () => {
    if (uncertain) throw new Error("original_save_requires_read");
    const valid = await api.validate(definition(form.getFieldsValue(true)));
    if (!current()) return;
    try { const result = await api.save(valid.definition, rule); if (current()) { setDirty(false); await onSaved(result); } return result; }
    catch (error) { if (current()) setUncertain(true); throw error; }
  });
  const edit = (section: Section) => {
    if (inFlight.current || activeSection.current || !current()) return;
    activeSection.current = { section, before: structuredClone(form.getFieldsValue(true)) };
    setEditing(activeSection.current);
    setSectionDirty(false);
  };
  const cancelSection = () => {
    if (!editing) return;
    // A trigger change can reset bindings in the action section. Restore both, including deleted keys.
    if (sectionDirty) {
      for (const name of Object.values(sectionFields).flat()) form.setFieldValue(name, editing.before[name]);
    }
    activeSection.current = undefined;
    setSectionDirty(false);
    setEditing(undefined);
  };
  const applySection = async () => {
    if (!editing || !current()) return;
    const names = form.getFieldsError().filter(field => fieldSection(field.name[0]) === editing.section).map(field => field.name);
    try {
      await form.validateFields(names);
    } catch (failure) {
      const first = form.getFieldsError().find(field => fieldSection(field.name[0]) === editing.section && field.errors.length);
      if (first) form.scrollToField(first.name, { focus: true, block: "nearest" });
      throw failure;
    }
    if (!current() || activeSection.current !== editing) return;
    if (sectionDirty) markChanged();
    activeSection.current = undefined;
    setSectionDirty(false);
    setEditing(undefined);
  };
  const previewSchedule = () => run(async () => {
    const schedule = AutomationScheduleSchema.parse(form.getFieldValue("schedule"));
    const now = Date.now();
    const after = new Date(now).toISOString(), through = new Date(now + previewDays * 86400000).toISOString();
    const result = await api.preview(schedule, after, through);
    if (current()) {
      setPreview({ ...result, after, through });
      setPreviewOpen(true);
    }
  }, text("无法预览计划，请核对时区、时刻和日期范围后重试。", "Check the time zone, time and date range and try again."));
  const scheduled = draft.triggerKind === "schedule";
  const notify = draft.actionKind === "notification";
  const steps = {
    trigger: { title: text("何时触发", "When to run"), icon: CalendarClock, tone: "info",
      summary: scheduled ? scheduleLabel(draft.schedule, text) : event?.title || text("选择已登记事件", "Choose a registered event") },
    action: { title: text("执行什么", "Action"), icon: Bell, tone: "violet",
      summary: notify ? text("站内通知发布者本人", "Notify the publisher in-app") : action?.title || text("选择业务动作", "Choose an action") },
    limits: { title: text("运行限制", "Execution limits"), icon: SlidersHorizontal, tone: "success",
      summary: text(`最多尝试 ${draft.limits.maxAttempts} 次 · 并发 ${draft.limits.concurrency} 个实例`, `${draft.limits.maxAttempts} attempts · ${draft.limits.concurrency} concurrent runs`) }
  };
  const stepIcon = (key: Section) => {
    const { icon: Icon, tone } = steps[key];
    return <span className="uxd-symbol" data-tone={tone} aria-hidden><Icon size={19} /></span>;
  };
  const next = preview?.occurrences[0];
  const required = [{ required: true, message: text("请填写此项", "This field is required") }];
  const numeric = (name: (string | number)[], label: string, min: number, max: number) => <Form.Item name={name} label={label}
    rules={[...required, { type: "integer", min, max }]} getValueFromEvent={e => e.target.value === "" ? undefined : Number(e.target.value)}>
    <Input type="number" min={min} max={max} step={1} /></Form.Item>;
  return <div className={styles.stack}>
    <UnsavedChangesGuard dirty={dirty || sectionDirty} busy={pending} />
    {error && <Alert type="error" showIcon title={error} />}
    {!catalog.events.length && !catalog.actions.length && <Alert type="info" showIcon
      title={text("当前组合未登记业务事件和动作，可使用定时站内通知。", "No business events or actions are registered. Scheduled in-app notifications are available.")} />}
    <Form form={form} layout="vertical" initialValues={defaults} disabled={pending} className={styles.editor}
      onValuesChange={() => editing ? setSectionDirty(true) : markChanged()}
      onFieldsChange={(_, all) => {
        if (editing) return;
        const first = all.find(field => field.errors?.length);
        const section = first && fieldSection(first.name[0]);
        if (section) edit(section);
      }}
      onFinish={fields => { if (!editing) void save(fields).catch(() => undefined); }} scrollToFirstError>
      {narrow && navigation}
      <div className={styles.editorActions}>
        {!narrow && navigation}
        {scheduled && <ActionButton variant="secondary" icon={<CalendarClock size={16} />} label={text(`预览未来 ${previewDays} 天`, `Preview next ${previewDays} days`)}
          disabled={pending || Boolean(editing)} onAction={previewSchedule} />}
        <SaveButton form={form} label={text("保存草稿", "Save draft")} pending={pending} focusFirstError
          disabled={uncertain || Boolean(editing)} onSave={save} />
        {rule && <ActionButton variant="secondary" label={text("校验发布内容", "Validate publication")} disabled={dirty || pending || uncertain || Boolean(editing)}
          onAction={() => run(async () => { const result = await api.validate(rule.definition); if (current()) setApproved({ hash: result.hash, revision: rule.revision }); })} />}
      </div>
      <header>
        <div className={styles.ruleTitle}>
          <h2>{draft.name?.trim() || rule?.name || text("新建规则", "New rule")}</h2>
          <DataTableStatus tone={uncertain ? "warning" : "info"} variant="soft">
            {uncertain ? text("结果待核", "Unconfirmed") : dirty || !rule ? text("编辑中", "Editing") : text("草稿已保存", "Saved draft")}
          </DataTableStatus>
        </div>
        {rule && <p className={styles.context}>{text("草稿修订", "Draft revision")} {rule.revision} · {text("已发布版本", "Published version")} {rule.publishedVersion ?? "—"}
          · {rule.enabled ? text("已启用", "Enabled") : text("已停用", "Disabled")}</p>}
      </header>
      <div className={styles.editorBody}>
      <div>
      {!rule && Boolean(catalog.suggestions?.length) && <FormSection title={text("从配置建议开始", "Start from a suggestion")}>
        <Form.Item label={text("选择流程步骤", "Choose a workflow step")}>
          <Select value={suggestionKey} placeholder={text("选择建议，也可以直接填写下方表单", "Choose a suggestion or fill in the form below")}
            disabled={pending || dirty || uncertain} options={catalog.suggestions?.map(item => ({
              value: `${item.id}@${item.version}`, label: `${item.definition.name} · v${item.version}`
            }))} onChange={key => { if (current() && !draftChanged.current && !inFlight.current && !uncertain) setSuggestionKey(key); }} />
        </Form.Item>
        {suggestion && <p className={styles.note}>{suggestion.description}</p>}
        <ActionButton variant="secondary" label={text("填入草稿", "Fill draft")} disabled={!suggestion || pending || dirty || uncertain} onAction={applySuggestion} />
        <p className={styles.note}>{dirty ? text("已有草稿不会被建议覆盖。", "Suggestions do not overwrite an existing draft.")
          : text("填入后可继续修改，保存草稿、校验和发布分别进行。", "Edit the suggested values, then save, validate and publish separately.")}</p>
      </FormSection>}
      <Form.Item name="name" label={text("规则名称", "Rule name")} rules={required}><Input maxLength={100} /></Form.Item>
      <div className={styles.steps}>
        {(Object.keys(steps) as Section[]).map(key => <div key={key} className={styles.step}>
          {stepIcon(key)}
          <div><strong>{steps[key].title}</strong><p className={styles.note}>{steps[key].summary}</p></div>
          <ChevronRight size={17} aria-hidden />
          <Button type="text" className={styles.stepHit} aria-label={steps[key].title} aria-haspopup="dialog" onClick={() => edit(key)} />
        </div>)}
      </div>
      </div>
      <aside className={styles.summary}>
        {scheduled && <div className={styles.stack}>
          <div className={styles.sectionHead}><CalendarClock size={17} /><h2>{text("下一次计划", "Next scheduled time")}</h2>
            {preview && <Button type="link" onClick={() => setPreviewOpen(true)}>{text("查看全部", "View all")}</Button>}
          </div>
          {next ? <div className={styles.nextTime}><time dateTime={next.at}>{next.localTime}</time>{next.localDate}</div>
            : <p className={styles.note}>{preview ? text("预览期内没有计划时刻", "No occurrences in the preview period")
              : text("预览并核对下一次计划时刻。", "Preview the schedule to check upcoming times.")}</p>}
          {draft.schedule.monthDays?.length ? <span className={styles.note}>{scheduleLabel(draft.schedule, text)}</span> : <>
            <div className={styles.week}>{[1, 2, 3, 4, 5, 6, 0].map(day => {
              const active = draft.schedule.weekdays.includes(day);
              return <div key={day}>
                <span data-active={active}>{text("日一二三四五六"[day], ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day])}</span>
                <small>{active ? draft.schedule.localTime : "—"}</small>
              </div>;
            })}</div>
            <span className={styles.note}>{draft.schedule.timeZone}</span>
          </>}
        </div>}
        {notify ? <div className={styles.stack}>
          <span className={styles.note}>{text("站内通知预览", "Notification preview")}</span>
          <div className={styles.message}><div>{stepIcon("action")}<strong>{draft.title || text("通知标题", "Notification title")}</strong></div>
            <p className={styles.value}>{draft.text || text("请在「执行什么」中填写通知正文。", "Add the message under Action.")}</p>
          </div>
        </div> : <p className={styles.note}>{steps.action.summary}</p>}
      </aside>
      </div>
      <div className={styles.runFooter}>
        <span><Info size={15} aria-hidden />{text("预览仅显示计划，发布后才会执行新规则。", "Preview shows the schedule only. Changes take effect after publication.")}</span>
        <Button type="link" onClick={onViewRuns}>{text("查看执行记录", "View runs")} <ArrowUpRight size={15} /></Button>
      </div>
      {uncertain && <Alert type="warning" title={text("保存或发布结果待核。返回列表读取当前记录后再编辑。", "Save or publication is unconfirmed. Read the current record from the list before editing again.")} />}
      {/* Keep every field registered so SaveButton validates unopened sections as well. */}
      <Drawer forceRender open={Boolean(editing)} onClose={cancelSection} placement={narrow ? "bottom" : "right"}
        size={narrow ? "min(88dvh, 740px)" : 660}
        title={editing && steps[editing.section].title} headerDescription={draft.name}
        headerIcon={editing && stepIcon(editing.section)}
        footer={<div className={styles.drawerActions}>
          <Button onClick={cancelSection}>{text("取消", "Cancel")}</Button>
          <ActionButton onAction={applySection} label={text("应用到草稿", "Apply to draft")} />
        </div>}>
      <div hidden={editing?.section !== "trigger"}>
        <Form.Item name="triggerKind" label={text("触发方式", "Trigger")}><Select options={[
          { value: "schedule", label: text("定时", "Schedule") },
          { value: "event", label: text("Core业务事件", "Core business event"), disabled: !catalog.events.some(item => "coreId" in item) },
          { value: "platform_event", label: text("平台经营事件", "Platform event"), disabled: !catalog.events.some(item => "source" in item) }
        ]} onChange={kind => {
          form.setFieldValue("input", {});
          form.setFieldsValue({ conditions: [], event: undefined,
            ...(kind === "platform_event" ? { actionKind: "notification" as const, action: undefined } : {}) });
        }} /></Form.Item>
        {triggerKind !== "schedule" ? <Form.Item name="event" label={text("已登记事件", "Registered event")} rules={required}>
          <Select options={catalog.events.filter(item => triggerKind === "platform_event" ? "source" in item : "coreId" in item)
            .map(item => ({ value: eventKey(item), label: `${item.title} · ${eventSource(item)} v${item.version}` }))}
            onChange={() => { form.setFieldValue("conditions", []); form.setFieldValue("input", {}); }} /></Form.Item> : <div className={styles.grid}>
          <Form.Item name={["schedule", "timeZone"]} label={text("时区", "Time zone")} rules={required}><Input placeholder="Asia/Shanghai" /></Form.Item>
          <Form.Item name={["schedule", "localTime"]} label={text("当地时间", "Local time")} rules={required}><TimeInput /></Form.Item>
          <Form.Item className={styles.full} name={["schedule", "weekdays"]} label={text("每周日期", "Weekdays")} rules={required}>
            <Select mode="multiple" showSearch={false} options={[text("周日", "Sunday"), text("周一", "Monday"), text("周二", "Tuesday"), text("周三", "Wednesday"), text("周四", "Thursday"), text("周五", "Friday"), text("周六", "Saturday")].map((label, value) => ({ label, value }))} />
          </Form.Item>
          <Form.Item className={styles.full} name={["schedule", "monthDays"]} label={text("月内日期（可选）", "Days of month (optional)")}
            normalize={days => days?.length ? days : undefined} extra={text("仅在同时符合星期和日期的当天触发，短月缺少的日期跳过。", "Both filters must match. Missing dates are skipped.")}>
            <Select mode="multiple" allowClear placeholder={text("不限日期", "Any date")} options={Array.from({ length: 31 }, (_, i) => ({ label: String(i + 1), value: i + 1 }))} />
          </Form.Item>
          <Form.Item name={["schedule", "startsAt"]} label={text("开始（本机时区）", "Start (browser time zone)")} rules={required}
            getValueProps={value => ({ value: value ? dayjs(value) : null })} normalize={value => value?.toISOString()}><DatePicker showTime /></Form.Item>
          <Form.Item name={["schedule", "endsAt"]} label={text("结束（可选）", "End (optional)")}
            getValueProps={value => ({ value: value ? dayjs(value) : null })} normalize={value => value?.toISOString() ?? null}><DatePicker showTime allowClear /></Form.Item>
          <Form.Item name={["schedule", "missingTime"]} label={text("夏令时缺失时刻", "Missing DST time")}><Select options={[{ value: "skip", label: text("跳过", "Skip") }]} /></Form.Item>
          <Form.Item name={["schedule", "repeatedTime"]} label={text("夏令时重复时刻", "Repeated DST time")}><Select options={[
            { value: "earlier", label: text("仅较早一次", "Earlier only") }, { value: "later", label: text("仅较晚一次", "Later only") }]} /></Form.Item>
          <Form.Item name={["schedule", "catchUp"]} label={text("停机补跑", "Catch-up")}><Select options={[
            { value: "skip", label: text("不补跑", "Skip missed runs") }, { value: "latest", label: text("只补最近一次", "Latest only") }, { value: "bounded", label: text("有限补跑", "Bounded") }]} /></Form.Item>
          <Form.Item name={["schedule", "overlap"]} label={text("尚有未完成实例", "Overlapping run")}><Select options={[
            { value: "skip", label: text("跳过新时刻", "Skip new occurrence") }, { value: "queue_one", label: text("最多排队一个", "Queue one") }]} /></Form.Item>
          {numeric(["schedule", "catchUpLimit"], text("最多补跑次数", "Catch-up limit"), 1, 24)}
          {numeric(["schedule", "catchUpHours"], text("补跑窗口（小时）", "Catch-up window (hours)"), 1, 168)}
        </div>}
      {triggerKind !== "schedule" && <FormSection title={text("需要满足的条件", "Conditions")}>
        <Form.List name="conditions">{(fields, { add, remove }) => <>
          {fields.map(field => <div className={styles.line} key={field.key}>
            <Form.Item name={[field.name, "field"]} label={text("字段", "Field")} rules={required}><Select onChange={() => form.setFieldValue(["conditions", field.name, "value"], undefined)} options={event?.fields.filter(f => f.required).map(f => ({ value: f.id, label: f.id })) ?? []} /></Form.Item>
            <Form.Item name={[field.name, "operator"]} label={text("比较", "Compare")} rules={required}><Select options={[
              ["eq", text("等于", "Equals")], ["ne", text("不等于", "Not equal")], ["in", text("属于候选值", "One of")], ["lt", text("小于", "Less than")], ["lte", "≤"], ["gt", text("大于", "Greater than")], ["gte", "≥"]].map(([value, label]) => ({ value, label }))}
              onChange={() => form.setFieldValue(["conditions", field.name, "value"], undefined)} /></Form.Item>
            <Form.Item noStyle shouldUpdate>{() => { const selected = event?.fields.find(f => f.id === form.getFieldValue(["conditions", field.name, "field"]));
              return <Form.Item name={[field.name, "value"]} label={text("值", "Value")}
                rules={[{ validator: async (_, value) => { if (value === undefined) throw new Error(text("请填写此项", "This field is required")); } }]}>
                <AutomationValueInput field={selected} multiple={form.getFieldValue(["conditions", field.name, "operator"]) === "in"} /></Form.Item>; }}</Form.Item>
            <Button onClick={() => remove(field.name)}>{text("移除", "Remove")}</Button>
          </div>)}
          <Button disabled={fields.length >= 10 || !event} onClick={() => add({ operator: "eq" })}>{text("添加条件", "Add condition")}</Button>
        </>}</Form.List>
      </FormSection>}
      </div>
      <div hidden={editing?.section !== "action"}>
        <Form.Item name="actionKind" label={text("动作类型", "Action type")}><Select options={[
          { value: "notification", label: text("通知本人", "Notify me") }, { value: "core", label: text("已登记业务动作", "Registered business action"), disabled: !catalog.actions.length || triggerKind === "platform_event" }
        ]} onChange={() => form.setFieldValue("input", {})} /></Form.Item>
        {actionKind === "notification" ? <>
          <p className={styles.note}>{text("发布者本人是委托人和站内收件人。", "The publisher is the delegate and in-app recipient.")}</p>
          <Form.Item name="title" label={text("通知标题", "Notification title")} rules={required}><Input maxLength={100} /></Form.Item>
          <Form.Item name="text" label={text("通知正文", "Message")} rules={required}><Input.TextArea maxLength={1000} rows={3} /></Form.Item>
        </> : <>
          <Form.Item name="action" label={text("业务动作", "Business action")} rules={required}><Select onChange={() => form.setFieldValue("input", {})}
            options={catalog.actions.map(item => ({ value: actionKey(item), label: `${item.title} · ${item.coreId} v${item.version}` }))} /></Form.Item>
          {action?.input.map(field => <div className={styles.binding} key={field.id}>
            <Form.Item name={["input", field.id, "kind"]} label={`${field.id} · ${text("来源", "Source")}`} rules={field.required ? required : []}><Select allowClear={!field.required} options={[
              { value: "literal", label: text("固定值", "Literal") }, ...(triggerKind === "event" ? [{ value: "event_field", label: text("事件字段", "Event field") },
                ...(field.type === "text" && (field.maxLength ?? 2000) >= 191 && !field.choices ? [{ value: "object_id", label: text("来源对象编号", "Source object ID") }] : [])] : [])]} /></Form.Item>
            <Form.Item noStyle shouldUpdate>{() => { const kind = form.getFieldValue(["input", field.id, "kind"]);
              return kind === "literal" ? <Form.Item name={["input", field.id, "value"]} label={text("固定值", "Literal value")}><AutomationValueInput field={field} /></Form.Item>
                : kind === "event_field" ? <Form.Item name={["input", field.id, "field"]} label={text("事件字段", "Event field")} rules={required}>
                  <Select options={event?.fields.filter(source => source.type === field.type && source.required && (!source.nullable || field.nullable)
                    && (source.type !== "text" || (source.maxLength ?? 2000) <= (field.maxLength ?? 2000))
                    && (!field.choices || source.choices?.every(value => field.choices!.includes(value))))
                    .map(source => ({ value: source.id, label: source.id })) ?? []} /></Form.Item> : null;
            }}</Form.Item>
          </div>)}
          {action?.approval === "original_authority" && <Alert type="info" title={text("此动作仍需原业务批准，发布规则不会代替批准。", "This action requires its original business approval.")} />}
        </>}
      </div>
      <div hidden={editing?.section !== "limits"}><div className={styles.grid}>
        {numeric(["limits", "maxAttempts"], text("最多尝试次数", "Maximum attempts"), 1, 5)}
        {numeric(["limits", "concurrency"], text("并发实例", "Concurrent runs"), 1, 5)}
        {numeric(["limits", "backoffSeconds"], text("初始退避（秒）", "Initial backoff (seconds)"), 1, 3600)}
        {numeric(["limits", "maxBackoffSeconds"], text("退避上限（秒）", "Maximum backoff (seconds)"), 1, 86400)}
        {numeric(["limits", "backlog"], text("未完成实例上限", "Backlog limit"), 1, 1000)}
        {numeric(["limits", "perMinute"], text("每分钟派发上限", "Dispatches per minute"), 1, 60)}
        {numeric(["limits", "maxDepth"], text("因果链深度", "Causal depth"), 1, 8)}
      </div></div>
      </Drawer>
    </Form>
    {preview && <SchedulePreviewDrawer open={previewOpen} timeZone={draft.schedule.timeZone} preview={preview} close={() => setPreviewOpen(false)} />}
    {approved && rule && <Alert type="info" showIcon title={text("发布将以当前账号作为执行委托人。", "Publishing makes your current account the execution delegate.")}
      description={<div className={styles.stack}><p>{rule.name} · {text("新版本", "New version")} {(rule.publishedVersion ?? 0) + 1}</p>
        <p>{steps.trigger.summary} · {steps.action.summary}</p>
        <p className={styles.note}>{text("每次执行仍复核当前权限，旧实例保留原版本。", "Each run rechecks current permissions. Existing runs keep their original version.")}</p>
        <ConfirmAction tone="neutral" label={text("发布并启用", "Publish and enable")} disabled={pending || dirty || uncertain || approved.revision !== rule.revision}
          onConfirm={() => run(async () => { try { const result = await api.publish(rule, approved.hash); if (current()) await onSaved(result); }
            catch (error) { if (current()) setUncertain(true); throw error; } })} /></div>} />}
  </div>;
}
