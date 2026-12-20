import type { CommerceChangePreview, CommerceMoney } from "@rental-os/platform-contracts/commerce";
import { Alert, DataTableStatus, RecordFacts, type DataTableStatusTone } from "../../components/ui";
import { useCommerceText } from "./state";
import styles from "./Commerce.module.css";

/** 不先转浮点；API缺金额时由调用方展示缺失，不能落成零。 */
export function commerceAmount(money: CommerceMoney) {
  if (money.currency !== "USD" || money.minorUnit !== 2 || !/^(?:0|[1-9][0-9]{0,15})$/u.test(money.amountMinor)) return "—";
  const n = BigInt(money.amountMinor); return `USD ${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
}
export function commerceDate(value: string | null) {
  return value ? `${value.slice(0, 10)} ${value.slice(11, 19)} UTC` : "—";
}
const statusLabels: Record<string, [string, string]> = {
  legacy: ["原年费合同", "Original annual contract"], unconfigured: ["尚未办理", "Not configured"], unavailable: ["依据待核", "Evidence unavailable"],
  trial: ["试用中", "Trial"], active: ["使用中", "Active"], expired: ["已到期", "Expired"], cancelled: ["已取消", "Cancelled"],
  pending: ["待确认", "Pending"], open: ["待付款", "Awaiting payment"], paid: ["已到账", "Paid"],
  paid_pending_review: ["已到账待核", "Paid · review required"], applied: ["已生效", "Applied"], void: ["已作废", "Voided"], refunded: ["已退款关闭", "Closed after refund"],
  prepared: ["尚未派发", "Not dispatched"], dispatching: ["已派发待核", "Dispatched · unconfirmed"], unknown: ["结果待核", "Outcome unknown"],
  succeeded: ["已确认", "Confirmed"], failed: ["明确未成功", "Confirmed unsuccessful"]
};
export function CommerceStatus({ value }: { value: string }) {
  const text = useCommerceText(), label = statusLabels[value];
  const tone: DataTableStatusTone = ["active", "succeeded", "applied", "paid"].includes(value) ? "success"
    : ["trial", "pending", "open"].includes(value) ? "info"
      : ["unknown", "dispatching", "paid_pending_review", "unavailable"].includes(value) ? "warning"
        : ["failed", "expired"].includes(value) ? "error"
          : "neutral";
  return <DataTableStatus variant="soft" tone={tone}>
    {label ? text(...label) : text("状态待核", "Unrecognized state")}
  </DataTableStatus>;
}
export function CommercePreview({ value }: { value: CommerceChangePreview }) {
  const text = useCommerceText();
  return <div className={styles.stack}>
    <RecordFacts items={[
      { key: "price", label: text("本次应付", "Amount due"), value: commerceAmount(value.price) },
      { key: "tax", label: text("税口径", "Tax basis"), value: value.taxInclusive ? text("含税", "Tax inclusive") : text("未税", "Tax exclusive") },
      { key: "start", label: value.startsOnConfirmation ? text("预计开始（以确认付款为准）", "Estimated start (at payment confirmation)") : text("生效时间", "Effective at"), value: commerceDate(value.effectiveAt) },
      { key: "end", label: value.startsOnConfirmation ? text("预计截止", "Estimated end") : text("期间截止", "Period ends"), value: commerceDate(value.periodEnd) },
      { key: "expires", label: text("预览有效至", "Preview expires"), value: commerceDate(value.expiresAt) },
      { key: "version", label: text("原订阅修订", "Subscription revision"), value: value.expectedRevision }
    ]} />
    {value.overLimit.length > 0 && <Alert type="warning" title={text("所选套餐存在超额占用", "The selected plan has over-limit usage")}
      description={text("历史数据保留。生效后新增或恢复占用按新限额核对。", "Existing data is retained. New or restored occupancy uses the new limits.")} />}
    {value.pendingItems.length > 0 && <ul className={styles.list}>{value.pendingItems.map((item, index) => <li key={index}>{item}</li>)}</ul>}
  </div>;
}
