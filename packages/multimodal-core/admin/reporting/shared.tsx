/** 报表页面沿原后台导航、HTTP与主题；宿主提供业务时区、公共文件及监管待办插槽。 */
import type { ReactNode } from "react";
export { at } from "../billing/shared";
import dayjs, { type Dayjs } from "dayjs";
import { Button, Form, Input, Select } from "@rental-os/platform-admin/core";
import { DatePicker, ListFilterItem } from "@rental-os/platform-admin/ui";
import { ReportingId, type SupervisionFilters, type SupervisionIssuance, type SupervisionSchedule } from "../../src/reporting/contracts";
import { options, useDirectoryNavigation, useFinanceObserver } from "../directory-shared";
import { AppliedListSearch } from "../transport-resources/shared";
import { shortAt } from "../list-ui";
export { destination, options, permit } from "../directory-shared";

// 跨企业读取、监管办理与企业经营分别核对。服务端继续逐对象复核范围、在岗关系与原版本。
export function useReportingNavigation() {
  const nav = useDirectoryNavigation(), observer = useFinanceObserver();
  return { ...nav, observer, can: (permission: string) => {
    if (permission === "reporting:supervision-note" && !nav.can("supervision:read")) return false;
    if (observer && ["reporting:supervision-reply", "reporting:performance-configure",
      "reporting:performance-confirm", "reporting:period", "reporting:reports"].includes(permission)) return false;
    return nav.can(permission);
  } };
}
export interface ReportingAdminContext {
  timeZone: string;
  renderSupervisionSupplement?: (input: { enterpriseId: string; caseId: string; revision: number;
    responsibility: "unclaimed" | "mine"; disabled: boolean }) => ReactNode;
  upload?: (file: File, context: { enterpriseId: string; signal: AbortSignal }) => Promise<{ attachmentId: string; fileName: string; sha256: string }>;
  download?: (attachment: { attachmentId: string; fileName: string }, context: { enterpriseId: string; signal: AbortSignal }) => Promise<void>;
}
export const reportPath = (enterpriseId: string, suffix: string) => `/enterprises/${encodeURIComponent(enterpriseId)}/reporting/${suffix}`;
export const periodCategoryLabels = { external_revenue: "Core之外收入", external_cost: "Core之外业务成本", period_expense: "期间费用", tax_paid: "实际已缴税费", other_gain: "其他收益", other_loss: "其他损失" };
export const supervisionStateLabels = { awaiting_reply: "待企业说明", awaiting_review: "待监管复核", closed: "已办结" };
export function issuanceFacts(issuance?: SupervisionIssuance) {
  if (!issuance) return [];
  const { signer, requirements } = issuance;
  return [
    { key: "organization", label: "签发人所属单位", value: signer.organizationName ?? "签发时未登记单位" },
    { key: "signer", label: "签发人", value: signer.name },
    { key: "purpose", label: "核查用途", value: requirements.purpose, wide: true },
    { key: "materials", label: "所需最少材料", value: requirements.materials, wide: true }
  ];
}
export const performanceWeightLabels = { onTime: "准时率", completion: "任务完成", safety: "已核安全事件", damage: "已核货损", rating: "客户评价" };

export function reportTime(value: string, timeZone: string) {
  try { return new Intl.DateTimeFormat("zh-CN", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)); }
  catch { return value; }
}
export const sourceNames: Record<import("../../src/reporting/contracts").ReportReference["kind"], string> = {
  order: "合同", waybill: "运单", trip: "趟次", freight: "货源", capacity: "运力", transfer: "中转", performance: "绩效",
  charge: "费用", revenue: "收入", allocation: "核销", cost: "成本", invoice: "票据", period: "期间损益"
};

export function replyDeadline(schedule?: SupervisionSchedule) {
  if (!schedule) return "待核实";
  if (!schedule.dueAt) return "原事项未指定";
  return shortAt(schedule.dueAt) + (schedule.overdue ? " · 已逾期" : "");
}

// 签发日与回复期限均按上海业务日选择。显示的结束日含当天，服务端按次日零点截断。
const businessDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const start = (date: Dayjs) => new Date(date.format("YYYY-MM-DD") + "T00:00:00+08:00").toISOString();
function supervisionDates(label: string, from: string | undefined, until: string | undefined,
  apply: (from?: string, until?: string) => void) {
  return <ListFilterItem label={label} width="dateRange" active={!!(from || until)}>
    <DatePicker.RangePicker placeholder={[label + "起日", label + "止日"]}
      value={from && until ? [dayjs(businessDay.format(new Date(from))), dayjs(businessDay.format(new Date(until))).subtract(1, "day")] : null}
      onChange={dates => dates?.[0] && dates[1] ? apply(start(dates[0]), start(dates[1].add(1, "day"))) : apply()} />
  </ListFilterItem>;
}
export function supervisionFilters(current: SupervisionFilters & { assignment?: string }, apply: (value: SupervisionFilters) => void,
  counts?: Record<keyof typeof supervisionStateLabels, number>) {
  const { search, sourceKind, state, from, until, dueFrom, dueUntil, timing = "all" } = current;
  const states = options(supervisionStateLabels).map(item => ({ ...item, label: counts
    ? item.label + " · " + counts[item.value as keyof typeof counts] : item.label }));
  return <>
    <ListFilterItem kind="search" label="查询监管事项" active={!!search}>
      <AppliedListSearch label="查询监管事项" placeholder={counts ? "企业、事项或原业务编号" : "事项号、问题或原业务编号"}
        value={search ?? ""} maxLength={191} onApply={search => apply({ ...current, search })} />
    </ListFilterItem>
    <Select aria-label="监管办理状态" allowClear placeholder="全部状态" value={state} options={states} onChange={state => apply({ ...current, state })} />
    <ListFilterItem label="回复进度" width="select" active={timing !== "all"}>
      <Select aria-label="回复进度" value={timing} options={options({ all: "全部期限", overdue: "已逾期待回复", pending: "期限内待回复", unspecified: "未指定期限" })}
        onChange={timing => apply({ ...current, timing: timing ?? "all" })} />
    </ListFilterItem>
    <Select aria-label="原业务类型" allowClear placeholder="全部业务类型" value={sourceKind} options={options(sourceNames)} onChange={sourceKind => apply({ ...current, sourceKind })} />
    {supervisionDates("首次签发", from, until, (from, until) => apply({ ...current, from, until }))}
    {supervisionDates("回复期限", dueFrom, dueUntil, (dueFrom, dueUntil) => apply({ ...current, dueFrom, dueUntil }))}
    {(search || sourceKind || state || timing !== "all" || from || until || dueFrom || dueUntil || current.assignment) &&
      <Button type="text" data-list-filter-reset onClick={() => apply({ timing: "all" })}>重置</Button>}
  </>;
}

// 选择器按本机日历显示，提交仍保留原始时间点，业务期间按报表时区计算。
export function ReportQueryFields({ allowCustomer = true }: { allowCustomer?: boolean }) {
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dates = [["from","开始时间"],["until","结束时间（不含）"],["cutoff","数据截止"],
    ["comparisonFrom","对比开始"],["comparisonUntil","对比结束（不含）"]] as const;
  return <>
    {dates.map(([name,label]) => <Form.Item key={name} name={name} label={label}
      extra={name === "from" ? "选择时间按 " + localZone + " 显示" : undefined}
      dependencies={name === "until" ? ["from"] : name === "cutoff" ? ["until", "comparisonUntil"] :
        name === "comparisonFrom" ? ["comparisonUntil"] : name === "comparisonUntil" ? ["comparisonFrom"] : undefined}
      getValueProps={value => ({ value: value ? dayjs(value as string) : null })}
      getValueFromEvent={(value: Dayjs | null) => value?.toISOString()}
      rules={[{ required: !name.startsWith("comparison"), message: "请选择" + label }, ({ getFieldValue }) => ({
        async validator(_, value) {
          const from = getFieldValue("comparisonFrom"), until = getFieldValue("comparisonUntil");
          if (name === "comparisonFrom" && !value && until) throw new Error("请补充对比开始时间");
          if (name === "comparisonUntil" && !value && from) throw new Error("请补充对比结束时间");
          if (!value) return;
          if (name === "until" && Date.parse(value) <= Date.parse(getFieldValue("from"))) throw new Error("结束时间须晚于开始时间");
          if (name === "comparisonUntil" && Date.parse(value) <= Date.parse(from)) throw new Error("对比结束须晚于对比开始");
          if (name === "cutoff" && (Date.parse(value) < Date.parse(getFieldValue("until")) || Date.parse(value) < Date.parse(until)))
            throw new Error("数据截止不能早于任一期间结束时间");
        }
      })]}>
      <DatePicker showTime format="YYYY-MM-DD HH:mm:ss" placeholder={name.startsWith("comparison") ? "可选" : "选择日期和时间"} />
    </Form.Item>)}
    <Form.Item name="timeZone" label="统计时区" rules={[{ required: true }, { async validator(_, value) {
      if (value) try { new Intl.DateTimeFormat("zh-CN", { timeZone: value }); } catch { throw new Error("请输入有效的业务时区"); }
    } }]}><Input placeholder="Asia/Shanghai" /></Form.Item>
    {[["customerId", "客户编号"], ["routeId", "线路编号"]].filter(([name]) => allowCustomer || name !== "customerId").map(([name,label]) =>
      <Form.Item key={name} name={name} label={label} normalize={v => String(v ?? "").trim()} rules={[{ async validator(_, value) {
        if (value && !ReportingId.safeParse(value).success) throw new Error("请输入完整的" + label);
      } }]}><Input maxLength={36} placeholder={"输入完整" + label} /></Form.Item>)}
    <Form.Item name="region" label="区域"><Input maxLength={160} /></Form.Item>
  </>;
}
