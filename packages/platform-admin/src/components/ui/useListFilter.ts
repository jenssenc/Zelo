/** Filter a complete, already-authorized result before Table performs local pagination.
 * Never pass a remotely paged subset; searchable fields must be explicitly public to this list. */
import { useMemo, useState } from "react";

type SearchValue = string | number | null | undefined;
type FilterFields<T> = { fields: (row: T) => readonly SearchValue[]; status?: (row: T) => string | undefined };
const normalize = (value: SearchValue) => String(value ?? "").normalize("NFKC").toLocaleLowerCase().trim();

export function filterListRows<T>(rows: readonly T[], keyword: string, status: string, fields: FilterFields<T>): T[] {
  const terms = normalize(keyword).split(/\s+/u).filter(Boolean);
  if (!terms.length) return status ? rows.filter(row => fields.status?.(row) === status) : rows.slice();
  const matches = (value: SearchValue) => normalize(value).includes(terms[0]);
  if (terms.length === 1) return rows.filter(row =>
    (!status || fields.status?.(row) === status) && fields.fields(row).some(matches));
  // 多词可分别命中不同字段，同一行只对实际查到的字段做一次 Unicode 规范化。
  const normalized: string[] = [];
  return rows.filter(row => {
    if (status && fields.status?.(row) !== status) return false;
    const values = fields.fields(row);
    let prepared = 0;
    for (const term of terms) {
      let found = false;
      for (let i = 0; i < values.length; i++) {
        if (i === prepared) {
          normalized[i] = normalize(values[i]);
          prepared++;
        }
        if (normalized[i].includes(term)) { found = true; break; }
      }
      if (!found) return false;
    }
    return true;
  });
}

export function useListFilter<T>(rows: readonly T[] | undefined, fields: FilterFields<T>) {
  const [keyword, updateKeyword] = useState("");
  const [status, updateStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  // 空条件不依赖行提取器，调用方的内联函数不应让翻页重建整张表。
  const search = keyword ? fields.fields : undefined;
  const statusOf = status ? fields.status : undefined;
  const filtered = useMemo(() => filterListRows(rows ?? [], keyword, status, {
    fields: search ?? (() => []), status: statusOf
  }), [rows, keyword, status, search, statusOf]);
  return {
    keyword, status,
    setKeyword: (next: string) => { updateKeyword(next); setPage(1); },
    setStatus: (next: string) => { updateStatus(next); setPage(1); },
    clear: () => { updateKeyword(""); updateStatus(""); setPage(1); },
    rows: filtered,
    pagination: { current: page, pageSize, onChange: (next: number, size: number) => { setPage(size === pageSize ? next : 1); setPageSize(size); } },
  };
}
