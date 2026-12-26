/** 原财务汇总的读取包装；核完整分页与原账主体，保留原Native、查询和金额计算，不授予业务范围或改历史报告。 */
import { MultimodalError } from "../contracts";
import type { ReportingContext, ReportingStore } from "./ports";

type PageQuery = { offset: number; limit: number };
type FinancialRecord = { id: string; tenantId: string; enterpriseId: string };
const conflict = (): never => { throw new MultimodalError("state_conflict", "财务汇总分页来源不完整、重复或已变化，请重新读取原范围"); };

// 可替换仓储可能使用私有字段；读取方法仍绑定原实例，不让包装改变其Native或内部调用。
function repositoryWithReads<Repository extends object>(repository: Repository, reads: Partial<Repository>): Repository {
  return new Proxy(repository, {
    get(target, key) {
      const value = Object.prototype.hasOwnProperty.call(reads, key) ? Reflect.get(reads, key) : Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

/** 调用者已核当前企业集合；本次扫描不能用空页、部分页或不稳定总数证明财务来源完整。 */
export function financialPagesIn(context: Pick<ReportingContext, "store" | "access">, enterpriseIds: readonly string[]): ReportingStore {
  const { store, access } = context, enterprises = new Set(enterpriseIds);
  if (enterprises.size !== enterpriseIds.length) conflict();
  function checked<Value extends FinancialRecord, Query extends PageQuery, Scope>(
    load: (enterpriseId: string, query: Query, scope?: Scope) => Promise<{ rows: Value[]; total: number }>
  ): typeof load {
    const scans = new Map<string, { total: number; nextOffset: number; seen: Set<string> }>();
    return async (enterpriseId, query, scope) => {
      if (!enterprises.has(enterpriseId)) throw new MultimodalError("denied", "财务汇总读取越出当前已核企业集合");
      if (!Number.isSafeInteger(query.offset) || query.offset < 0 || !Number.isSafeInteger(query.limit) || query.limit <= 0) conflict();
      const scan = scans.get(enterpriseId);
      if (query.offset !== (scan?.nextOffset ?? 0)) conflict();
      const page = await load(enterpriseId, query, scope);
      if (!page || !Array.isArray(page.rows) || !Number.isSafeInteger(page.total) || page.total < 0
        || scan && page.total !== scan.total || query.offset > page.total
        || page.rows.length !== Math.min(query.limit, page.total - query.offset)) conflict();
      const current = scan ?? { total: page.total, nextOffset: 0, seen: new Set<string>() };
      for (const value of page.rows) {
        if (!value || typeof value.id !== "string" || !value.id || current.seen.has(value.id)) conflict();
        if (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId)
          throw new MultimodalError("denied", "财务汇总原账记录与当前租户或企业不符");
        current.seen.add(value.id);
      }
      current.nextOffset = query.offset + page.rows.length;
      scans.set(enterpriseId, current);
      return page;
    };
  }
  return repositoryWithReads(store, {
    settlements: repositoryWithReads(store.settlements, {
      charges: checked(store.settlements.charges.bind(store.settlements)),
      movements: checked(store.settlements.movements.bind(store.settlements)),
      statements: checked(store.settlements.statements.bind(store.settlements)),
      costs: checked(store.settlements.costs.bind(store.settlements))
    }),
    invoices: repositoryWithReads(store.invoices, { books: checked(store.invoices.books.bind(store.invoices)) })
  });
}
