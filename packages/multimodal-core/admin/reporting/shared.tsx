/** 报表页面沿原后台导航、HTTP与主题；宿主提供业务时区、公共文件及监管待办插槽。 */
import { createContext, useContext, type ReactNode } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
export { at } from "../billing/shared";
import dayjs, { type Dayjs } from "dayjs";
import { Button, Form, Input, Select, useCoreSession } from "@rental-os/platform-admin/core";
import { DatePicker, ListFilterItem } from "@rental-os/platform-admin/ui";
import { MetricId, ReportingId, type ReportMetric, type ReportOutput, type ReportReference, type SupervisionFilters, type SupervisionIssuance, type SupervisionSchedule } from "../../src/reporting/contracts";
import { supervisionMetricDescription, supervisionMetricSource, type SupervisionMetricSelection } from "../../src/reporting/supervision-submissions/contracts";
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
export const metricLabels: Record<ReportMetric["id"], string> = { orders_created: "新增订单", orders_completed: "完成订单", orders_in_transit: "在途订单", orders_waiting: "待运订单", duration_trend: "运输时长趋势",
  region_ranking: "区域排行", order_map: "订单区域", orders_trend: "订单趋势", latest_orders: "最新订单", first_received_weight: "首接货量", freight_publications: "货源发布",
  route_adoptions: "线路采用", online_deals: "线上成交", regional_weight: "区域货量", revenue: "已确认收入", receivables: "待收余额", gross_margin: "业务毛利率",
  net_profit: "完整期间净利润", revenue_share: "收入占比", year_over_year: "收入同比", taxes: "实际税费", revenue_trend: "收入趋势", regional_revenue: "区域收入" };

type MetricOrigin = { enterpriseId: string; selection: SupervisionMetricSelection; basis?: SupervisionIssuance["metric"] };
export const ReportOrigin = createContext<{ enterpriseId: string; output: ReportOutput;
  scope: "enterprise" | "supervision" | { id: string; revision: number } } | undefined>(undefined);

// 页面只传一次性定位号。会话内保留查询条件，原指标、原件与授权均在服务端重读。
function useMetricNavigation() {
  const cache = useQueryClient(), session = useCoreSession();
  const grant = session.data?.cores.find(item => item.core.id === "multimodal");
  const key = ["multimodal", "metric-selection", session.data?.tenantId, session.data?.subjectId, grant];
  return { cache, key, active: Boolean(grant && session.isCurrent("multimodal")) };
}
export function useOpenMetricSource() {
  const origin = useContext(ReportOrigin), { cache, key, active } = useMetricNavigation();
  const { navigate, params, can } = useDirectoryNavigation();
  return (metricId: ReportMetric["id"], reference: ReportReference) => {
    const target = { enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version };
    if (origin && can("supervision:read")) {
      if (!active) return;
      const { scope, output, enterpriseId } = origin;
      const selection: SupervisionMetricSelection = typeof scope === "string" ? { origin: scope, query: output.query, metricId }
        : { origin: "report", reportId: scope.id, revision: scope.revision, metricId };
      const selectionId = crypto.randomUUID();
      const basis = supervisionMetricSource(output, selection, reference)?.basis;
      cache.setQueryData<MetricOrigin>([...key, selectionId, target], { enterpriseId, selection, basis });
      return navigate("reporting-metric-source", { ...target, selectionId });
    }
    if (params.recordId) return navigate("reporting-report-source", { ...target, reportId: params.recordId, reportEnterpriseId: params.enterpriseId });
    navigate("reporting-reference", target);
  };
}
export function useMetricOrigin() {
  const { key, active } = useMetricNavigation();
  const { params: { enterpriseId, kind, recordId, version, selectionId }, can } = useDirectoryNavigation();
  // 阅读明细和填写材料时保留本次定位。刷新或失去原授权后必须从统计重新选择。
  const source = useQuery<MetricOrigin>({ queryKey: [...key, selectionId, { enterpriseId, kind, recordId, version }],
    queryFn: skipToken, meta: { liveRefresh: false } });
  if (active && selectionId && can("supervision:read") && !source.isPlaceholderData) return source.data;
}

export function issuanceFacts(issuance?: SupervisionIssuance) {
  if (!issuance) return [];
  const { signer, requirements, metric } = issuance;
  return [
    ...(metric ? metricFacts(metric) : []),
    { key: "organization", label: "签发人所属单位", value: signer.organizationName ?? "签发时未登记单位" },
    { key: "signer", label: "签发人", value: signer.name },
    { key: "purpose", label: "核查用途", value: requirements.purpose, wide: true },
    { key: "materials", label: "所需最少材料", value: requirements.materials, wide: true }
  ];
}
export function metricFacts(metric: NonNullable<SupervisionIssuance["metric"]>) {
  const { label, scope } = supervisionMetricDescription(metric);
  const window = (value: { from: string; until: string; timeZone: string }) =>
    reportTime(value.from, value.timeZone) + " 至 " + reportTime(value.until, value.timeZone) + "（不含） · " + value.timeZone;
  return [
    { key: "metric", label: "核查指标", value: label },
    { key: "scope", label: "统计范围", value: scope },
    { key: "period", label: "数据期间", value: window(metric), wide: true },
    ...(metric.comparison ? [{ key: "comparison", label: "对比期间", value: window(metric.comparison), wide: true }] : []),
    { key: "cutoff", label: "数据截止", value: reportTime(metric.cutoff, metric.timeZone) },
    { key: "definition", label: "口径版本", value: metric.definitionVersion },
    { key: "basis-time", label: "统计口径", value: metric.timeBasis, wide: true },
    ...(metric.report ? [{ key: "origin-report", label: "原报告", value: metric.report.id + " · 第 " + metric.report.revision + " 版" }] : [])
  ];
}
export const performanceWeightLabels = { onTime: "准时率", completion: "任务完成", safety: "已核安全事件", damage: "已核货损", rating: "客户评价" };

export function reportTime(value: string, timeZone: string) {
  try { return new Intl.DateTimeFormat("zh-CN", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)); }
  catch { return value; }
}
export const sourceNames: Record<import("../../src/reporting/contracts").ReportReference["kind"], string> = {
  order: "合同", waybill: "运单", trip: "趟次", freight: "货源", capacity: "运力", transfer: "中转", performance: "绩效",
  charge: "费用", revenue: "收入", allocation: "核销", movement: "原收款", statement: "账单", cost: "成本", invoice: "票据", period: "期间损益"
};

export function replyDeadline(schedule?: SupervisionSchedule) {
  if (!schedule) return "待核实";
  if (!schedule.dueAt) return "原事项未指定";
  return shortAt(schedule.dueAt) + (schedule.overdue ? " · 已逾期" : "");
}

// 监管日期与核算期筛选均按上海业务日选择。显示的结束日含当天，服务端按次日零点截断。
const businessDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const start = (date: Dayjs) => new Date(date.format("YYYY-MM-DD") + "T00:00:00+08:00").toISOString();
export function reportingDates(label: string, from: string | undefined, until: string | undefined,
  apply: (from?: string, until?: string) => void) {
  return <ListFilterItem label={label} width="dateRange" active={!!(from || until)}>
    <DatePicker.RangePicker placeholder={[label + "起日", label + "止日"]}
      value={from && until ? [dayjs(businessDay.format(new Date(from))), dayjs(businessDay.format(new Date(until))).subtract(1, "day")] : null}
      onChange={dates => dates?.[0] && dates[1] ? apply(start(dates[0]), start(dates[1].add(1, "day"))) : apply()} />
  </ListFilterItem>;
}
export function supervisionFilters(current: SupervisionFilters & { assignment?: string }, apply: (value: SupervisionFilters) => void,
  counts?: Record<keyof typeof supervisionStateLabels, number>, allowMetric = true) {
  const { search, sourceKind, metricId, state, from, until, dueFrom, dueUntil, timing = "all" } = current;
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
    {allowMetric && <ListFilterItem label="核查指标" width="select" active={!!metricId}>
      <Select aria-label="核查指标" allowClear showSearch={{ optionFilterProp: "label" }} placeholder="全部指标" value={metricId}
        options={MetricId.options.map(value => ({ value, label: metricLabels[value] }))} onChange={metricId => apply({ ...current, metricId })} />
    </ListFilterItem>}
    {reportingDates("首次签发", from, until, (from, until) => apply({ ...current, from, until }))}
    {reportingDates("回复期限", dueFrom, dueUntil, (dueFrom, dueUntil) => apply({ ...current, dueFrom, dueUntil }))}
    {(search || sourceKind || metricId || state || timing !== "all" || from || until || dueFrom || dueUntil || current.assignment) &&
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
