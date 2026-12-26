/** Shared presentation of published rules and original execution facts. Callers own navigation and all commands. */
import type { ReactNode } from "react";
import { CalendarClock, Check, CircleAlert, Clock3, FileText, History, Info, Mail, Workflow, Zap } from "lucide-react";
import type { AutomationExecutionSummary, AutomationPublicationLabel, AutomationSchedulePreview } from "@rental-os/platform-contracts/automation";
import { Button, CopyButton, DataTableStatus, DataTableText, Drawer, ListSection, RecordFacts, Table } from "../../components/ui";
import type { RuleRow, ExecutionRow } from "./client";
import { executionLabels, reasonLabels, useAutomationText } from "./labels";
import { useCompactList } from "../../components/ui/data-table/useCompactList";
import styles from "./Automation.module.css";

export function ExecutionBadge({ state }: { state: ExecutionRow["state"] }) {
  const text = useAutomationText();
  return <DataTableStatus variant="soft" tone={state === "success" ? "success" : ["failed", "denied"].includes(state) ? "error"
    : ["unknown", "manual", "cancel_requested", "waiting_approval"].includes(state) ? "warning" : "neutral"}>{text(...executionLabels[state])}</DataTableStatus>;
}
type Publication = AutomationExecutionSummary["publication"];
function RuleIcon({ publication }: { publication: Publication }) {
  const [Icon, tone] = publication?.trigger === "schedule" ? [CalendarClock, "violet"] as const
    : publication?.trigger === "platform_event" ? [Zap, "warning"] as const
    : publication?.action === "notification" ? [Mail, "success"] as const : [Workflow, "info"] as const;
  return <span className="uxd-symbol" data-tone={tone}><Icon size={19} aria-hidden /></span>;
}
function actionLabel(info: Publication, text: ReturnType<typeof useAutomationText>) {
  return info?.action === "notification" ? text("通知本人", "Notify me") : info?.actionTitle;
}
function triggerLabel(info: Publication, text: ReturnType<typeof useAutomationText>) {
  if (!info) return "—";
  if (!info.schedule) return info.eventTitle || text("业务事件", "Business event");
  return scheduleLabel(info.schedule, text);
}
export function scheduleLabel({ weekdays, monthDays, localTime, timeZone }: NonNullable<AutomationPublicationLabel["schedule"]>, text: ReturnType<typeof useAutomationText>) {
  const days = text("日一二三四五六", "Sun Mon Tue Wed Thu Fri Sat");
  const labels = days.includes(" ") ? days.split(" ") : Array.from(days, day => `周${day}`);
  const daysKey = [...new Set(weekdays)].sort().join("");
  const interval = daysKey === "0123456" ? text("每天", "Daily") : daysKey === "12345" ? text("周一至周五", "Mon–Fri") : weekdays.map(day => labels[day]).join(" ");
  if (!monthDays?.length) return `${interval} ${localTime} · ${timeZone}`;
  const dates = [...monthDays].sort((a, b) => a - b);
  const monthly = text(`每月 ${dates.join("、")} 日`, `Monthly on ${dates.join(", ")}`);
  return [monthly, daysKey === "0123456" ? null : interval, localTime, timeZone].filter(Boolean).join(" · ");
}
export function SchedulePreviewDrawer({ preview, timeZone, open, close }: {
  preview: AutomationSchedulePreview & { after: string; through: string }; timeZone: string; open: boolean; close: () => void;
}) {
  const text = useAutomationText();
  const { narrow } = useCompactList();
  const locale = text("zh-CN", "en-US");
  const range = new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "medium", timeStyle: "short" });
  const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: "short", month: "numeric", day: "numeric" });
  return <Drawer title={text("未来七天", "Next seven days")} headerDescription={timeZone}
    headerIcon={<span className="uxd-symbol" data-tone="info"><CalendarClock size={20} /></span>}
    placement={narrow ? "bottom" : "right"} style={narrow ? { height: "min(84dvh, 720px)", maxHeight: "100dvh" } : undefined}
    size={580} destroyOnHidden open={open} onClose={close}
    footer={<Button onClick={close}>{text("返回编辑", "Back to editor")}</Button>}>
    <div className={styles.stack}>
      <p className={styles.note}>{range.formatRange(new Date(preview.after), new Date(preview.through))}</p>
      <div className={styles.runTitle}>
        <h2>{text("计划时刻", "Scheduled times")} · {preview.occurrences.length}</h2>
        <DataTableStatus variant="soft">{text("仅预览", "Preview only")}</DataTableStatus>
      </div>
      <ol className={styles.preview}>
        {preview.occurrences.map((item, index) => <li key={item.at}>
          <span className={styles.occurrence} aria-hidden>{index + 1}</span>
          <span><strong>{day.format(new Date(item.at))}</strong><small>{item.at.slice(0, 10)} {item.at.slice(11, 16)} UTC</small></span>
          {index === 0 && <DataTableStatus tone="info" variant="soft">{text("下一次", "Next")}</DataTableStatus>}
          <time dateTime={item.at}>{item.localTime}</time>
        </li>)}
      </ol>
      {!preview.occurrences.length && <p>{text("此范围没有计划时刻。", "No occurrences in this range.")}</p>}
      {preview.skippedMissingDates.length > 0 && <p>{text("跳过缺失时刻：", "Skipped missing times: ")}{preview.skippedMissingDates.join(", ")}</p>}
      {preview.truncated && <p>{text("已达到预览上限，仅显示部分时刻。", "Preview limit reached. Some times are omitted.")}</p>}
    </div>
  </Drawer>;
}
export function localTime(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "medium" });
}
function reference(value: string) {
  return <span className={styles.reference}><span title={value}>{value.length > 25 ? `${value.slice(0, 14)}…${value.slice(-6)}` : value}</span><CopyButton allowManualSelection value={value} /></span>;
}

export function RuleList({ rows, partial, refresh, refreshing, create, actions }: {
  rows: RuleRow[]; partial?: boolean; refresh?: () => unknown; refreshing?: boolean;
  create: ReactNode; actions: (rule: RuleRow) => ReactNode;
}) {
  const text = useAutomationText();
  return <ListSection title={<span className={styles.ruleTitle}>{text("自动化规则", "Automation rules")}
    <small>{partial ? text("本页", "On this page") : text("共", "Total")} {rows.length} {text("条", "")}</small></span>} extra={create}>
    <Table<RuleRow> rowKey="id" dataSource={rows} pagination={false} toolbarNote={false} sorting={false}
      onRefresh={refresh ?? null} refreshing={refreshing} locale={{ emptyText: text("暂无自动化规则", "No automation rules") }}
      columns={[{ title: text("规则名称", "Rule name"), minWidth: 168, dataIndex: "name", render: (_, row) => <span className={styles.ruleLabel}><RuleIcon publication={row.publication}/>
        <DataTableText primary={row.name} secondary={actionLabel(row.publication, text) ?? (row.publishedVersion === null ? text("未发布", "Not published") : undefined)} /></span> },
        { title: text("触发条件", "Trigger"), minWidth: 148, render: (_, { publication: p }) => <DataTableText primary={triggerLabel(p, text)} secondary={p && [p.trigger === "schedule" ? text("定时", "Scheduled") : p.trigger === "event" ? text("业务事件", "Business event") : text("平台事件", "Platform event"), p.conditionCount ? `${p.conditionCount} ${text("项条件", "conditions")}` : ""].filter(Boolean).join(" · ")} /> },
        { title: text("状态", "Status"), minWidth: 88, render: (_, row) => <DataTableStatus variant="soft" tone={row.enabled ? "success" : "neutral"}>{row.enabled ? text("已启用", "Enabled") : text("已停用", "Disabled")}</DataTableStatus> },
        { title: text("发布版本", "Published version"), minWidth: 80, render: (_, row) => row.publishedVersion === null ? "—" : `v${row.publishedVersion}` },
        { title: text("更新时间", "Updated"), minWidth: 136, dataIndex: "updatedAt", render: localTime },
        { title: text("操作", "Action"), minWidth: 136, render: (_, row) => <div className={styles.actions}>{actions(row)}</div> }]} />
  </ListSection>;
}

function RunFacts({ row }: { row: AutomationExecutionSummary }) {
  const text = useAutomationText();
  const checking = row.recovery === "read_original_result";
  return <div className={styles.runBody}>
    <div className={styles.runData}>
      <h3><FileText size={18} />{text("执行信息", "Run details")}</h3>
      <RecordFacts layout="paired" items={[
        { key: "id", label: text("执行编号", "Run ID"), value: reference(row.id) },
        { key: "delegate", label: text("原委托账号", "Original delegate"), value: row.delegateUserId ? reference(row.delegateUserId) : text("原服务未提供", "Not provided by this server") },
        { key: "version", label: text("原规则版本", "Original rule version"), value: <>{row.publication?.name ?? reference(row.ruleId)} · v{row.ruleVersion}</> },
        { key: "attempt", label: text("实际尝试 / 上限", "Attempts / limit"), value: `${row.attempt} / ${row.maxAttempts}` },
        { key: "event", label: row.eventId ? text("来源事件", "Source event") : text("触发条件", "Trigger"), value: triggerLabel(row.publication, text) },
        row.eventId ? { key: "eventId", label: text("事件编号", "Event ID"), value: reference(row.eventId) }
          : { key: "schedule", label: text("计划时间", "Scheduled for"), value: localTime(row.scheduledFor) },
      ]} />
      <h3><Workflow size={18} />{text("原动作与结果", "Original action and outcome")}</h3>
      <RecordFacts layout="paired" items={[
        { key: "action", label: text("原动作", "Original action"), value: actionLabel(row.publication, text) },
        { key: "result", label: text("原结果引用", "Original result"), value: row.originalResult ? <>{row.originalResult.type} · {reference(row.originalResult.id)}</> : text("尚无可靠结果", "No confirmed result") },
        { key: "key", label: text("原动作键", "Original action key"), value: reference(row.actionKey) },
        { key: "hash", label: text("原发布摘要", "Original publication hash"), value: reference(row.ruleHash) },
        ...(row.approvalReference ? [{ key: "approval", label: text("原批准引用", "Original approval"), value: reference(row.approvalReference) }] : []),
      ]} />
    </div>
    <aside><h3><History size={18} />{text("处理进度", "Progress")}</h3>
      <ol className={styles.progress}>
        <li><Check size={15} /><strong>{text("已登记", "Recorded")}</strong><span>{localTime(row.createdAt)}</span></li>
        {(row.startedAt || row.attempt > 0) && <li><Zap size={15} /><strong>{text("已尝试执行", "Attempted")} · {row.attempt}</strong>{row.startedAt && <span>{localTime(row.startedAt)}</span>}</li>}
        <li data-checking={checking}><Clock3 size={15} /><strong>{row.state === "unknown" && checking ? text("等待核对", "Awaiting verification") : text(...executionLabels[row.state])}</strong>
          <span>{text(...reasonLabels[row.reason])}</span>{row.finishedAt && <span>{localTime(row.finishedAt)}</span>}</li>
      </ol>
      {!row.finishedAt && <div className={styles.next}>{checking ? text("下次核对时间", "Next check") : text("下次观察或尝试", "Next observation or attempt")}<span>{row.nextAttemptAt ? localTime(row.nextAttemptAt) : text("尚未安排", "Not scheduled")}</span></div>}
    </aside>
  </div>;
}

export function RunView({ row, checkAction, footerActions }: {
  row: AutomationExecutionSummary; checkAction?: ReactNode; footerActions?: ReactNode;
}) {
  const text = useAutomationText();
  return <>
    <header className={styles.runTitle}><RuleIcon publication={row.publication} />
      <div><h2>{row.publication?.name ?? text("执行详情", "Execution details")} <ExecutionBadge state={row.state} /></h2>
        <div className={styles.context}>{[actionLabel(row.publication, text), `v${row.ruleVersion}`, `${text("登记时间", "Created")} ${localTime(row.createdAt)}`].filter(Boolean).join("　·　")}</div>
      </div>
      {checkAction}
    </header>
    {row.recovery === "read_original_result" && <div className={styles.notice} role="status"><CircleAlert size={18} />
      <strong>{text("原动作结果尚未确认。", "The original result is unconfirmed.")}</strong>{text("核对时只查询这一次的结果，不会重复执行。", "A result check reads the original outcome without repeating the action.")}</div>}
    <RunFacts row={row} />
    <div className={styles.runFooter}>
      <span><Info size={15} />{text("请求取消不会撤销已经完成的业务操作。", "A cancellation request does not reverse completed operations.")}</span>
      {footerActions}
    </div>
  </>;
}
