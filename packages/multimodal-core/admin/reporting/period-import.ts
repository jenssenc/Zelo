/** 期间明细仅预检并填入原草稿；CSV沿底座正式导出解析，不建导入任务或绕过原保存/确认。 */
import { parseCsv } from "@rental-os/platform-admin/source/components/ui/data-table/listTransfer";
import { PeriodItem, type PeriodData } from "../../src/reporting/contracts";
type Item = PeriodData["items"][number];
type Labels = Record<Item["category"], string>;
const columns = { category: "类别", amount: "金额（元）", sourceReference: "来源凭据", coreExclusionConfirmed: "已排除系统内重复", evidence: "核对依据" };
export interface PeriodImportRow { row: number; category: string; amount: string; source: string; errors: string[]; value?: Item }
const display = (value: unknown) => value === null || value === undefined ? "" : typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "格式不符";
export function periodAmount(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return value;
  const text = value.trim(); if (!text) return null;
  return /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(text) ? `${text.split(".")[0]}.${(text.split(".")[1] ?? "").padEnd(2, "0")}` : text;
}
export function periodImportTemplate(labels: Labels): string[][] {
  return [Object.values(columns), ...Object.values(labels).map(label => [label, "", "", "否", ""])];
}
export function previewPeriodImport(content: string, filename: string, labels: Labels): PeriodImportRow[] {
  if (content.length > 1048576) throw new Error("明细文件不能超过1MB");
  let values: unknown[];
  if (/\.csv$/i.test(filename)) {
    const [header, ...rows] = parseCsv(content), keys = header?.map(label => Object.keys(columns).find(key => key === label.trim() || columns[key as keyof typeof columns] === label.trim()));
    if (!keys || keys.length !== Object.keys(columns).length || keys.some(key => !key) || new Set(keys).size !== keys.length) throw new Error("表头与期间明细模板不一致，请使用模板的五列");
    if (!rows.length || rows.length > 500) throw new Error("CSV明细须为1至500行");
    values = rows.map(row => row.length === keys.length ? Object.fromEntries(keys.map((key, index) => [key!, row[index]])) : { invalidColumns: true });
  } else if (/\.json$/i.test(filename)) {
    let value: unknown;
    try { value = JSON.parse(content.replace(/^\ufeff/, "")); } catch { throw new Error("JSON明细格式不完整，请修正后重新预览"); }
    if (!Array.isArray(value) || !value.length || value.length > 600) throw new Error("JSON明细须为1至600行的数组");
    values = value;
  } else throw new Error("请选择CSV模板文件或原JSON期间明细");
  const rows = values.map((input, index): PeriodImportRow => {
    const raw = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
    const category = Object.keys(labels).find(key => raw.category === key || typeof raw.category === "string" && raw.category.trim() === labels[key as keyof Labels]) ?? raw.category;
    const excluded = raw.coreExclusionConfirmed === "是" ? true : raw.coreExclusionConfirmed === "否" ? false : raw.coreExclusionConfirmed;
    const parsed = PeriodItem.safeParse({ ...raw, category, amount: periodAmount(raw.amount), coreExclusionConfirmed: excluded });
    return { row: index + 1, category: display(raw.category), amount: display(raw.amount), source: display(raw.sourceReference), value: parsed.success ? parsed.data : undefined,
      errors: parsed.success ? [] : parsed.error.issues.map(issue => `${columns[issue.path[0] as keyof typeof columns] ?? "明细字段"}：${issue.message}`) };
  });
  const sources = new Map<string, PeriodImportRow[]>();
  for (const row of rows) if (row.value) sources.set(row.value.sourceReference, [...(sources.get(row.value.sourceReference) ?? []), row]);
  for (const [source, duplicates] of sources) if (duplicates.length > 1) for (const row of duplicates) row.errors.push(`来源凭据“${source}”与第${duplicates.filter(other => other !== row).map(other => other.row).join("、")}项重复`);
  return rows;
}
export function periodImportItems(rows: readonly PeriodImportRow[]): Item[] {
  if (!rows.length || rows.some(row => row.errors.length || !row.value)) throw new Error("请修正全部明细错误后重新预览，不能跳过冲突行");
  const items = rows.map(row => PeriodItem.parse(row.value));
  if (new Set(items.map(item => item.sourceReference)).size !== items.length) throw new Error("来源凭据重复，不能重复计入期间损益");
  return items;
}
/** 只比较当前未保存草稿；已确认历史仍须原保存/确认入口建立替代版本。 */
export function periodImportChanges(rows: readonly PeriodImportRow[], current: unknown, labels: Labels) {
  const drafts = (Array.isArray(current) ? current : []).map((value: unknown, index) => {
    const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const source = typeof raw.sourceReference === "string" ? raw.sourceReference.trim() : "";
    return { row: index + 1, source, category: labels[raw.category as keyof Labels] ?? display(raw.category),
      amount: display(periodAmount(raw.amount)) || "未知", parsed: PeriodItem.safeParse({ ...raw, amount: periodAmount(raw.amount) }) };
  });
  const sources = new Set(rows.map(row => row.value?.sourceReference ?? row.source.trim()));
  return { rows: rows.map(row => {
    const previous = drafts.filter(item => item.source && item.source === (row.value?.sourceReference ?? row.source.trim()));
    const unchanged = previous.length === 1 && previous[0].parsed.success && row.value
      && Object.keys(columns).every(key => previous[0].parsed.success && previous[0].parsed.data[key as keyof Item] === row.value![key as keyof Item]);
    return { ...row, previous: previous.map(item => `${item.category}：${item.amount}`).join("；") || "无",
      change: row.errors.length ? "待修正" : !previous.length ? "新增" : unchanged ? "无变化" : `将替换原${previous.length}项` };
  }), removed: drafts.filter(item => !item.source || !sources.has(item.source)) };
}
