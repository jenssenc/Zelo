/** 客户派生余额的来源标识；原对象修订不代表多笔调整/核销的版本，缺时间也不以读取时间补齐。 */
import { createHash } from "node:crypto";

type SourceRecord = { id: string; updatedAt: string | null };
export function customerFinanceSource(groups: Record<string, readonly SourceRecord[]>) {
  const ordered = Object.keys(groups).sort().map(kind => [kind, [...groups[kind]].sort((a, b) => a.id.localeCompare(b.id))] as const);
  const records = ordered.flatMap(([, values]) => values);
  const times = records.map(value => value.updatedAt === null ? NaN : Date.parse(value.updatedAt));
  const newest = times.length && times.every(Number.isFinite) ? records[times.indexOf(Math.max(...times))].updatedAt : null;
  return { fingerprint: createHash("sha256").update(JSON.stringify(ordered)).digest("hex"), sourceUpdatedAt: newest };
}
