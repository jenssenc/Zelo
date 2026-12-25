/** 历史报告与治理记录只具备逐引用授权；在原事务完整核权后分页，不裁剪历史快照或泄露不可见总数。 */
import { MultimodalError } from "../contracts";
import type { ReportingQuery } from "./contracts";

export async function visibleReportingPage<Value extends { id: string }>(query: ReportingQuery,
  load: (query: ReportingQuery) => Promise<{ rows: Value[]; total: number }>,
  validate: (value: Value) => void, authorize: (value: Value) => Promise<void>,
  matches?: (value: Value) => boolean): Promise<{ rows: Value[]; total: number }> {
  const rows: Value[] = [], seen = new Set<string>();
  let offset = 0, total = 0, sourceTotal: number | undefined;
  do {
    const page = await load({ ...query, offset, limit: 100 });
    sourceTotal ??= page.total;
    if (!Number.isSafeInteger(page.total) || page.total < 0 || page.total !== sourceTotal || page.rows.length > 100
      || offset + page.rows.length > sourceTotal || !page.rows.length && offset < sourceTotal)
      throw new MultimodalError("state_conflict", "报表列表来源不完整或已变化，请重新读取");
    for (const value of page.rows) {
      // 范围或正文损坏必须显式失败，不能被下面的不可见记录过滤掩盖。
      validate(value);
      if (seen.has(value.id)) throw new MultimodalError("state_conflict", "报表列表来源重复，不能据此计算总数");
      seen.add(value.id);
      if (matches && !matches(value)) continue;
      try { await authorize(value); }
      catch (error) {
        if (error instanceof MultimodalError && (error.code === "denied" || error.code === "not_found")) continue;
        throw error;
      }
      if (total >= query.offset && rows.length < query.limit) rows.push(value);
      total++;
    }
    offset += page.rows.length;
  } while (offset < sourceTotal);
  return { rows, total };
}
