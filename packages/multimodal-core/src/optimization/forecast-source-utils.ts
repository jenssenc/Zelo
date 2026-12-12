/** 有界完整读取与准确单位转换供预测来源复用；截断、重复分页不成为零值。 */
import { compare, decimal } from "../billing/decimal";
import { planConflict } from "../transport-plans/rules";
import { forecastQuantity } from "./forecast-demand-source";
export async function forecastPages<T>(page: (offset: number, limit: number) => Promise<{ rows: T[]; total: number }>, key: (row: T) => string) {
  const rows: T[] = [], seen = new Set<string>(); let total: number | undefined;
  for (let offset = 0; offset < 10000; offset += 100) {
    const next = await page(offset, 100);
    if (!Number.isSafeInteger(next.total) || next.total < 0 || total !== undefined && total !== next.total) planConflict("原来源分页范围变化，须重新观察");
    total = next.total;
    for (const row of next.rows) { const id = key(row); if (seen.has(id)) planConflict("原来源分页出现重复记录"); seen.add(id); rows.push(row); }
    if (rows.length >= total) {
      if (rows.length !== total) planConflict("原来源分页与总数不符");
      return { rows, complete: true };
    }
    if (next.rows.length !== 100) planConflict("原来源分页有缺行，不能作为完整观察");
  }
  return { rows, complete: false };
}
type Dimension = { unit: string; declared: string | null; confirmed: string | null };
export const forecastCompatibleUnit = (from: string, to: string) => from === to || [from, to].every(value => ["tonne", "kg"].includes(value));
export function forecastDimension(dimensions: readonly Dimension[], unit: string) {
  const selected = dimensions.filter(row => forecastCompatibleUnit(row.unit, unit));
  const amount = (field: "declared" | "confirmed") => {
    const originals = selected.filter(row => row[field] !== null);
    // 先在原精度内比较两种重量口径，避免微小千克换吨时把null传给数值运算。
    for (const row of originals.slice(1)) {
      const first = originals[0], inOriginalUnit = forecastQuantity(row[field]!, row.unit, first.unit),
        inOtherUnit = forecastQuantity(first[field]!, first.unit, row.unit);
      if (inOriginalUnit === null && inOtherUnit === null) return null;
      if (inOriginalUnit !== null ? compare(decimal(inOriginalUnit), decimal(first[field]!)) !== 0
        : compare(decimal(inOtherUnit!), decimal(row[field]!)) !== 0) planConflict("原同一能力的重量单位换算不一致，不能任选其一");
    }
    const values = originals.map(row => forecastQuantity(row[field]!, row.unit, unit));
    return values.some(value => value === null) ? null : values[0] ?? null;
  };
  return { declared: amount("declared"), confirmed: amount("confirmed") };
}
