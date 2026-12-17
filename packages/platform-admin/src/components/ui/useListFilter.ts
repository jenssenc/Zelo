/** Filter a complete, already-authorized result before Table performs local pagination.
 * Never pass a remotely paged subset; searchable fields must be explicitly public to this list. */
import { useMemo, useState } from "react";

type SearchValue = string | number | null | undefined;
type FilterFields<T> = { fields: (row: T) => readonly SearchValue[]; status?: (row: T) => string | undefined };
const normalize = (value: SearchValue) => String(value ?? "").normalize("NFKC").toLocaleLowerCase().trim();

type FieldNormalizer = (value: SearchValue) => string;

function cachedNormalizer(): FieldNormalizer {
  const fields = new Map<SearchValue, string>();
  return value => {
    const cached = fields.get(value);
    if (cached !== undefined) return cached;
    const normalized = normalize(value);
    // A search may include free text. Bound both count and retained key/value size.
    if (fields.size < 16_384 && normalized.length <= 128 && (typeof value !== "string" || value.length <= 128))
      fields.set(value, normalized);
    return normalized;
  };
}

function interactiveNormalizer() {
  let firstKeyword: string | undefined;
  let fold: FieldNormalizer | undefined;
  return (keyword: string): FieldNormalizer => {
    if (fold) return fold;
    if (!keyword.trim()) return normalize;
    firstKeyword ??= keyword;
    // One-off searches follow the old lazy path: don't build a cache unless
    // the person actually changes their keyword within the same dataset.
    if (keyword === firstKeyword) return normalize;
    firstKeyword = undefined;
    return (fold = cachedNormalizer());
  };
}

export function filterListRows<T>(rows: readonly T[], keyword: string, status: string, fields: FilterFields<T>): T[] {
  return selectListRows(rows, keyword, status, fields, normalize);
}

function selectListRows<T>(rows: readonly T[], keyword: string, status: string, fields: FilterFields<T>, foldField: FieldNormalizer): T[] {
  const terms = normalize(keyword).split(/\s+/u).filter(Boolean);
  if (!terms.length) return status ? rows.filter(row => fields.status?.(row) === status) : rows.slice();
  const matches = (value: SearchValue) => foldField(value).includes(terms[0]);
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
          normalized[i] = foldField(values[i]);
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
  // Share only within this authorized dataset and field projection, never
  // across replacements, clear, another page or another session.
  const fieldNormalizer = useMemo(() => search && rows && rows.length >= 128 ? interactiveNormalizer() : () => normalize, [rows, search]);
  const filtered = useMemo(() => selectListRows(rows ?? [], keyword, status, {
    fields: search ?? (() => []), status: statusOf
  }, fieldNormalizer(keyword)), [rows, keyword, status, search, statusOf, fieldNormalizer]);
  return {
    keyword, status,
    setKeyword: (next: string) => { updateKeyword(next); setPage(1); },
    setStatus: (next: string) => { updateStatus(next); setPage(1); },
    clear: () => { updateKeyword(""); updateStatus(""); setPage(1); },
    rows: filtered,
    pagination: { current: page, pageSize, onChange: (next: number, size: number) => { setPage(size === pageSize ? next : 1); setPageSize(size); } },
  };
}
