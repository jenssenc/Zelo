/** 报表页面沿原后台导航、HTTP与主题；宿主提供业务时区、公共文件及监管待办插槽。 */
import type { ReactNode } from "react";
export { at } from "../billing/shared";
import { useDirectoryNavigation, useFinanceObserver } from "../directory-shared";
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
  renderSupervisionSupplement?: (input: { enterpriseId: string; caseId: string; revision: number; disabled: boolean }) => ReactNode;
  upload?: (file: File, context: { enterpriseId: string; signal: AbortSignal }) => Promise<{ attachmentId: string; fileName: string; sha256: string }>;
  download?: (attachment: { attachmentId: string; fileName: string }, context: { enterpriseId: string; signal: AbortSignal }) => Promise<void>;
}
export const reportPath = (enterpriseId: string, suffix: string) => `/enterprises/${encodeURIComponent(enterpriseId)}/reporting/${suffix}`;
export const periodCategoryLabels = { external_revenue: "Core之外收入", external_cost: "Core之外业务成本", period_expense: "期间费用", tax_paid: "实际已缴税费", other_gain: "其他收益", other_loss: "其他损失" };
export const supervisionStateLabels = { awaiting_reply: "待企业说明", awaiting_review: "待监管复核", closed: "已办结" };
export const performanceWeightLabels = { onTime: "准时率", completion: "任务完成", safety: "已核安全事件", damage: "已核货损", rating: "客户评价" };

export function reportTime(value: string, timeZone: string) {
  try { return new Intl.DateTimeFormat("zh-CN", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)); }
  catch { return value; }
}
export const sourceNames: Record<import("../../src/reporting/contracts").ReportReference["kind"], string> = {
  order: "合同", waybill: "运单", trip: "趟次", freight: "货源", capacity: "运力", transfer: "中转", performance: "绩效",
  charge: "费用", revenue: "收入", allocation: "核销", cost: "成本", invoice: "票据", period: "期间损益"
};
