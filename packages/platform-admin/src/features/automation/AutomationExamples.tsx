/** Local visual review only. No real records, queries, writes or active business controls. */
import { ArrowLeft, ArrowUpRight, Plus, RefreshCw, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { AutomationExecutionSummary, AutomationRuleListItem } from "@rental-os/platform-contracts/automation";
import { Button, Tabs } from "../../components/ui";
import { AUTOMATION_PAGE_PATH } from "./client";
import { useAutomationText } from "./labels";
import { RuleList, RunView } from "./AutomationViews";
import styles from "./Automation.module.css";

const review = [
  ["运单延误跟进", "运单预计延误超过 2 小时", "登记跟进工单", 3, "14T09:18"],
  ["早班交接提醒", "08:30", null, 2, "14T08:04"],
  ["设备归还验收", "设备归还登记完成", "生成验收待办", 5, "13T16:40"],
  ["周一账单复核", "10:00", null, 1, "12T11:26"],
  ["运营账号入职跟进", "运营用户接受邀请", null, 2, "12T15:36"],
  ["下周排期检查", "16:30", null, 1, "11T17:45"],
  ["外观损伤复查", "验收发现外观损伤", "登记维修工单", 4, "10T14:23"],
  ["签约回访提醒", "企业合同签署完成", null, 2, "09T10:16"],
] as const;
const rows: AutomationRuleListItem[] = review.map(([name, trigger, action, version, date], index) => ({
  id: `example-${index}`, name, revision: version, enabled: index !== 5 && index !== 7, publishedVersion: version,
  updatedAt: `2026-12-${date}:00+08:00`,
  publication: {
    name, conditionCount: 0, action: action ? "core" : "notification", actionTitle: action ?? undefined,
    ...(trigger.includes(":") ? { trigger: "schedule" as const,
      schedule: { localTime: trigger, timeZone: "Asia/Shanghai", weekdays: index === 1 ? [1, 2, 3, 4, 5] : [index === 3 ? 1 : 5] } }
      : { trigger: index === 4 ? "platform_event" as const : "event" as const, eventTitle: trigger }),
  },
}));
const run: AutomationExecutionSummary = {
  id: "example_731a8c43_pending_6e21", ruleId: rows[0].id, publication: rows[0].publication, ruleVersion: 3,
  ruleHash: "example_834fe574b6c2_source_1037", actionKey: "example_followup_731a8c43_c210", delegateUserId: "lin.yue",
  eventId: "example_event_8d245a60_f363", state: "unknown", reason: "original_result_required", recovery: "read_original_result",
  attempt: 1, maxAttempts: 3, createdAt: "2026-12-14T09:42:16+08:00", startedAt: "2026-12-14T09:42:17+08:00",
  nextAttemptAt: null, scheduledFor: null, finishedAt: null, approvalReference: null, originalResult: null,
};

export default function AutomationDesignPreview({ example }: { example: "rules" | "run" }) {
  const navigate = useNavigate(), text = useAutomationText();
  const show = (detail: boolean) => navigate(`${AUTOMATION_PAGE_PATH}?${detail ? "view=executions&preview=run" : "preview=rules"}`);
  const exit = <Button type="text" onClick={() => navigate(AUTOMATION_PAGE_PATH)}>{text("退出示例", "Exit preview")}</Button>;
  const label = <span className={styles.context}>{text("只读示例 · 不会执行", "Read-only example · No actions")}</span>;
  return example === "run" ? <>
    <div className={styles.runToolbar}>
      <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => show(false)}>{text("返回规则示例", "Back to example rules")}</Button>
      {label}<div className={styles.actions}>{exit}
        <Button disabled icon={<ArrowUpRight size={16} />}>{text("查看当前规则", "View current rule")}</Button>
        <Button disabled icon={<RefreshCw size={16} />}>{text("刷新原记录", "Refresh original record")}</Button>
      </div>
    </div>
    <RunView row={run} checkAction={<Button type="primary" disabled icon={<Search size={16} />}>{text("安排原结果核对", "Schedule result check")}</Button>}
      footerActions={<Button disabled type="text">{text("请求取消", "Request cancellation")}</Button>} />
  </> : <>
    <div className={`${styles.overviewBar} page-toolbar-view`}>
      <Tabs className="uxd-section-tabs" activeKey="rules" onChange={key => { if (key === "run") show(true); }}
        items={[{ key: "rules", label: text("规则", "Rules") }, { key: "run", label: text("执行详情示例", "Example run") }]} />
      <div className={styles.actions}>{label}{exit}</div>
    </div>
    <RuleList rows={rows} create={<Button type="primary" disabled icon={<Plus size={16}/>}>{text("新建规则", "New rule")}</Button>}
      actions={row => <>{row === rows[0] ? <Button type="link" onClick={() => show(true)}>{text("查看执行示例", "Example run")}</Button>
        : <Button type="link" disabled>{text("查看与编辑", "View and edit")}</Button>}
        {row.enabled && <Button disabled type="text">{text("停用", "Disable")}</Button>}</>} />
  </>;
}
