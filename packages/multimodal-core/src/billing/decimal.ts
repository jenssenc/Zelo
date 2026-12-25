/** 本Core计量与金额的精确有理数计算；只在声明的舍入点转为十进制，禁止金额经Number运算。 */
import { BillingDecimal, type BillingTotals } from "./contracts";

export type Rounding = "half_up" | "half_even" | "up" | "down";
export interface Exact { numerator: bigint; denominator: bigint }
export const exact = (numerator: bigint, denominator = 1n): Exact => {
  if (denominator <= 0n) throw new Error("计量分母必须为正数");
  return { numerator, denominator };
};
export function decimal(value: string): Exact {
  BillingDecimal.parse(value);
  const [whole, fraction = ""] = value.split(".");
  return exact(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
}
/** 同一批次常累加数千笔分、重量或分摊量。用最小公分母，避免分母位数随行数增长。 */
export function add(left: Exact, right: Exact): Exact {
  if (left.denominator === right.denominator) return exact(left.numerator + right.numerator, left.denominator);
  let common = left.denominator, remainder = right.denominator;
  while (remainder !== 0n) {
    const next = common % remainder;
    common = remainder;
    remainder = next;
  }
  const leftFactor = right.denominator / common, rightFactor = left.denominator / common;
  return exact(left.numerator * leftFactor + right.numerator * rightFactor, left.denominator * leftFactor);
}
export const subtract = (left: Exact, right: Exact) => add(left, exact(-right.numerator, right.denominator));
export const multiply = (left: Exact, right: Exact) => exact(left.numerator * right.numerator, left.denominator * right.denominator);
export const divide = (left: Exact, right: Exact) => exact(left.numerator * right.denominator, left.denominator * right.numerator);
export const compare = (left: Exact, right: Exact) => {
  const difference = left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
};
export function roundInteger(value: Exact, mode: Rounding): bigint {
  if (value.numerator < 0n) throw new Error("计费量与原始价格不能为负数");
  const quotient = value.numerator / value.denominator, remainder = value.numerator % value.denominator;
  const increment = mode === "up" ? remainder > 0n : mode === "down" ? false
    : remainder * 2n > value.denominator || remainder * 2n === value.denominator && (mode === "half_up" || quotient % 2n !== 0n);
  return quotient + (increment ? 1n : 0n);
}
export function quantize(value: Exact, scale: number, mode: Rounding): Exact {
  const factor = 10n ** BigInt(scale);
  return exact(roundInteger(multiply(value, exact(factor)), mode), factor);
}
export function fixed(value: Exact, scale: number, mode: Rounding): string {
  const factor = 10n ** BigInt(scale), rounded = roundInteger(multiply(value, exact(factor)), mode);
  return scale === 0 ? String(rounded) : `${rounded / factor}.${String(rounded % factor).padStart(scale, "0")}`;
}
export const money = (value: Exact, mode: Rounding) => fixed(value, 2, mode);
export function fromMoney(value: string): Exact {
  if (!/^(0|[1-9]\d{0,23})\.\d{2}$/.test(value)) throw new Error("金额精度或范围不符");
  return exact(BigInt(value.replace(".", "")), 100n);
}
export function totalAmounts(values: BillingTotals[]): BillingTotals | null {
  if (!values.length) return null;
  const sum = (field: keyof BillingTotals) => money(values.reduce((total, value) => add(total, fromMoney(value[field])), exact(0n)), "down");
  return { net: sum("net"), tax: sum("tax"), gross: sum("gross") };
}
