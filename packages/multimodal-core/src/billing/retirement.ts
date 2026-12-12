/** 排定停用只限定后续新计费；价格、原有效期、发布快照和已保存报价不改变，不按版本号推定优先级。 */
import { MultimodalError } from "../contracts";
import type { PricingRule } from "./contracts";

export function pricingEffectiveUntil(value: { validUntil: string | null; retireAt?: string | null }) {
  return Math.min(value.validUntil === null ? Infinity : Date.parse(value.validUntil),
    value.retireAt === undefined || value.retireAt === null ? Infinity : Date.parse(value.retireAt));
}
export function assertScheduledRuleRetirement(previous: PricingRule, retireAt: string | null, recordedAt: string) {
  const now = Date.parse(recordedAt);
  if (previous.state !== "published" || !previous.snapshot || !Number.isFinite(now))
    throw new MultimodalError("state_conflict", "只能为原已发布计费版本排定停止新使用");
  if (previous.retireAt && Date.parse(previous.retireAt) <= now)
    throw new MultimodalError("state_conflict", "原停用时间已到，不能延后或撤销以重新启用旧版本");
  if (retireAt === null) {
    if (!previous.retireAt) throw new MultimodalError("state_conflict", "原版本没有可撤销的排定停用");
    return;
  }
  const at = Date.parse(retireAt);
  if (!Number.isFinite(at) || at <= now || previous.validUntil !== null && at > Date.parse(previous.validUntil))
    throw new MultimodalError("state_conflict", "排定停止时间须在未来且不晚于原有效期终点");
}
