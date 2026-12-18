/** 只编码显式选定的字段；空金额不是零。所有文本按CSV转义，公式前缀按文本输出。 */
import { createHash } from "node:crypto";
import { CrmError } from "./contracts";
import { CRM_EXPORT_MAX_BYTES, CRM_EXPORT_MAX_ROWS, type CrmExportReference, type CrmExportSelection } from "./export-contracts";
export interface CrmExportSourceRow { reference: CrmExportReference; values: Record<string, string | number | boolean | null | undefined> }
export function crmExportCsvCell(input: string | number | boolean | null | undefined) {
  const value = input == null ? "" : String(input);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) throw new CrmError("state_conflict", "导出来源含不可安全编码的控制字符");
  const text = /^[\t\r\n]|^[\s\uFEFF]*[=+\-@]/u.test(value) ? "'" + value : value;
  return '"' + text.replace(/"/g, '""') + '"';
}
export function renderCrmExportCsv(selection: CrmExportSelection, rows: CrmExportSourceRow[]) {
  if (rows.length > CRM_EXPORT_MAX_ROWS) throw new CrmError("state_conflict", "完整导出超过500行，请缩小查询或明确选择对象；未生成部分文件");
  const lines = ["\uFEFF" + selection.fields.map(crmExportCsvCell).join(",") + "\r\n"]; let size = Buffer.byteLength(lines[0]);
  for (const row of rows) {
    const line = selection.fields.map(field => crmExportCsvCell(row.values[field])).join(",") + "\r\n";
    if ((size += Buffer.byteLength(line)) > CRM_EXPORT_MAX_BYTES) throw new CrmError("state_conflict", "完整导出超过公共文件大小上限，请缩小查询；未生成部分文件");
    lines.push(line);
  }
  const bytes = Buffer.from(lines.join(""), "utf8");
  return { bytes, sizeBytes: bytes.byteLength, contentHash: createHash("sha256").update(bytes).digest("hex") };
}
