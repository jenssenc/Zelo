/** 运输和场站按同一截止时间恢复原修订，按稳定的完整分页取数。 */
import { MultimodalError } from "../contracts";
import { knownBy, reportingConflict } from "./rules";

export async function atCutoff<T extends { revision: number; createdAt: string; updatedAt: string }>(current: T, cutoff: string,
  version: (revision: number) => Promise<T | undefined>): Promise<T | undefined> {
  if (!knownBy(current.createdAt, cutoff)) return undefined;
  for (let revision = current.revision; revision >= 1; revision--) {
    const value = revision === current.revision ? current : await version(revision);
    if (!value) throw new MultimodalError("state_conflict", "原报表来源缺少历史修订，不能用当前资料替代");
    if (knownBy(value.updatedAt, cutoff)) return value;
  }
  throw new MultimodalError("state_conflict", "原业务创建时间与历史版本不一致");
}
/** 确认全范围后才允许输出订单数、营业额和空账。分页漂移、缺页或重复对象都拒绝本次汇总。 */
export async function* pages<T>(read: (offset: number, limit: number) => Promise<{ rows: T[]; total: number }>, identity: (row: T) => string) {
  const seen = new Set<string>(), limit = 100;
  let total: number | undefined;
  for (let offset = 0; ; offset += limit) {
    const page = await read(offset, limit);
    if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && page.total !== total
      || page.rows.length !== Math.min(limit, page.total - offset)) return reportingConflict("报表原对象分页缺失或总数已变化");
    total = page.total;
    for (const row of page.rows) {
      const id = identity(row);
      if (seen.has(id)) return reportingConflict("报表来源分页含重复对象");
      seen.add(id);
    }
    yield page.rows;
    if (seen.size === total) return;
  }
}
