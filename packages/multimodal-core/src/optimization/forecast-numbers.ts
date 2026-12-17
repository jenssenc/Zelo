/** 预测汇总允许八位小数和多任务合计；沿原有理数运算，不把汇总值送回单货物六位小数合同。 */
import { exact } from "../billing/decimal";
import { planConflict } from "../transport-plans/rules";
export function forecastDecimal(value: string) {
  if (!/^(0|[1-9]\d*)(\.\d{1,8})?$/.test(value)) planConflict("预测汇总数量格式无效");
  const [whole, fraction = ""] = value.split(".");
  return exact(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
}
