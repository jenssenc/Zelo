/** 计费页面只消费公共UI及登记导航，不在浏览器计算费用或推定业务权。 */
import { DataTableStatus } from "@rental-os/platform-admin/ui";
import { useDirectoryNavigation } from "../directory-shared";
export { destination, permit, options } from "../directory-shared";
export const useBillingNavigation = useDirectoryNavigation;
export type BillingKind = "charges" | "taxes" | "rules";
export const kindLabels = { charges: "收费项与科目", taxes: "税务配置", rules: "计费规则" };
export const unitLabels = { tonne: "吨", piece: "件", container: "箱", vehicle: "车", trip: "趟", cubic_metre: "立方米",
  chargeable_kg: "计费重量（千克）", tonne_km: "吨公里", tonne_day: "吨·天", cubic_metre_day: "立方米·天", container_day: "箱·天", fixed: "固定金额" };
export const roundingLabels = { half_up: "四舍五入", half_even: "银行家舍入（五成双）", up: "向上进位", down: "向下截取" };
export const categoryLabels = { transport: "运输", handling: "装卸", transfer: "中转", storage: "仓储", container: "箱使用",
  insurance_service: "保险相关服务", waiting: "等待", amendment: "改单", compensation: "赔付", other: "其他服务" };
export const stateLabels: Record<string, string> = { draft: "草稿", active: "启用", inactive: "停用", published: "已发布", retired: "停止新使用", deleted: "已删除草稿" };
export const treatmentLabels = { standard: "普通计税", exempt: "免税", external_only: "特殊方式，外部核实金额" };
export const directionLabels = { sales: "对客销售", purchase: "采购成本" };
export const billingPath = (enterpriseId: string, kind: BillingKind, id?: string) => `/enterprises/${encodeURIComponent(enterpriseId)}/billing/${kind}${id ? `/${encodeURIComponent(id)}` : ""}`;
export const at = (value: string | null) => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "无固定截止";
export function BillingStatus({ state }: { state: string }) {
  return <DataTableStatus variant="soft" tone={state === "active" || state === "published" ? "success" : state === "draft" ? "warning" : "neutral"}>{stateLabels[state] ?? state}</DataTableStatus>;
}
