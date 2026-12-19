/** 有界 RFC4180 CSV 解码和字段映射。文本只作数据，不解释公式、HTML、脚本或权限。 */
import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CRM_IMPORT_FIELDS, CRM_IMPORT_MAX_BYTES, CRM_IMPORT_MAX_ROWS, CrmImportMappingSchema, CrmImportRowKeySchema,
  type CrmImportMapping, type CrmImportStoredRow } from "./import-contracts";

export type CrmImportCells = Partial<Record<typeof CRM_IMPORT_FIELDS[number], string>>;
/** 只从已核定意图还原表单，不保存/回显未通过合同的原CSV正文。 */
export function crmImportIntentCells(row: CrmImportStoredRow): CrmImportCells {
  const intent = row.intent, base = { recordType: row.recordType, rowKey: row.rowKey };
  if (!intent) return base;
  if (intent.kind === "lead-create") return { ...base, ...intent.fields, nextContactAt: intent.fields.nextContactAt ?? "" };
  if (intent.kind === "customer-create") return { ...base, ...intent.fields, tags: JSON.stringify(intent.fields.tags) };
  if (intent.kind === "customer-reference") return { ...base, customerId: intent.customerId };
  return { ...base, ...intent.fields,
    ...(intent.target.kind === "existing" ? { customerId: intent.target.customerId } : { customerKey: intent.target.rowKey }),
    ...(intent.identity.kind === "existing" ? { personId: intent.identity.personId } : { personKey: intent.identity.personKey,
      ...(intent.identity.declarationRowKey === row.rowKey ? { personName: intent.fields.displayName } : {}) }) };
}
export function parseCrmImportCsv(bytes: Uint8Array): { headers: string[]; rows: string[][] } {
  if (bytes.byteLength < 1 || bytes.byteLength > CRM_IMPORT_MAX_BYTES) throw new CrmError("state_conflict", "CSV 大小须在 1B 到 1MB 之间");
  let value: string;
  try { value = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new CrmError("state_conflict", "CSV 必须是有效 UTF-8 文本"); }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) throw new CrmError("state_conflict", "CSV 含不可接受的控制字符");
  const records: string[][] = []; let record: string[] = [], cell = "", quoted = false, closed = false, touched = false;
  const endCell = () => { if (cell.length > 2000) throw new CrmError("state_conflict", "CSV 单个字段超过 2000 字符");
    record.push(cell); cell = ""; closed = false; if (record.length > 32) throw new CrmError("state_conflict", "CSV 超过 32 列"); };
  const endRecord = () => { endCell(); records.push(record); record = []; touched = false;
    if (records.length > CRM_IMPORT_MAX_ROWS + 1) throw new CrmError("state_conflict", "CSV 超过 500 个数据行，请拆分批次"); };
  for (let index = 0; index < value.length; ++index) {
    const char = value[index]; touched = true;
    if (quoted) {
      if (char === '"') { if (value[index + 1] === '"') { cell += '"'; ++index; } else { quoted = false; closed = true; } }
      else cell += char;
    } else if (char === ",") endCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && value[++index] !== "\n") throw new CrmError("state_conflict", "CSV 换行须使用 LF 或 CRLF");
      endRecord();
    } else if (char === '"' && !cell && !closed) quoted = true;
    else { if (closed || char === '"') throw new CrmError("state_conflict", "CSV 引号或字段边界不完整"); cell += char; }
    if (cell.length > 2000) throw new CrmError("state_conflict", "CSV 单个字段超过 2000 字符");
  }
  if (quoted) throw new CrmError("state_conflict", "CSV 引号未闭合");
  if (touched || record.length || cell.length || closed) endRecord();
  const headers = records.shift()?.map(name => name.trim());
  if (!headers || !records.length || headers.some(name => !name || name.length > 80 || /[\r\n\t]/u.test(name)) || new Set(headers).size !== headers.length)
    throw new CrmError("state_conflict", "CSV 需要唯一列名及至少一个数据行");
  if (records.some(row => row.length !== headers.length)) throw new CrmError("state_conflict", "CSV 数据行与表头的列数不一致");
  return { headers, rows: records };
}
export function mapCrmImportCsv(csv: ReturnType<typeof parseCrmImportCsv>, input: CrmImportMapping): { mapping: CrmImportMapping; rows: CrmImportCells[] } {
  const mapping = CrmImportMappingSchema.parse(input).sort((left, right) => CRM_IMPORT_FIELDS.indexOf(left.field) - CRM_IMPORT_FIELDS.indexOf(right.field));
  if (new Set(mapping.map(value => value.field)).size !== mapping.length || new Set(mapping.map(value => value.column)).size !== mapping.length
    || !mapping.some(value => value.field === "recordType") || !mapping.some(value => value.field === "rowKey")
    || mapping.some(value => !csv.headers.includes(value.column))) throw new CrmError("state_conflict", "字段映射重复、缺行键/类型或引用了不存在的列");
  const indices = mapping.map(value => ({ ...value, index: csv.headers.indexOf(value.column) }));
  const unmapped = csv.headers.flatMap((column, index) => mapping.some(value => value.column === column) ? [] : [index]);
  // 不静默丢掉负责人/同意等未登记字段，避免预览看似完整而实际遗漏重要事实。
  if (csv.rows.some(row => unmapped.some(index => row[index].trim()))) throw new CrmError("state_conflict", "CSV 含未映射的非空字段，请显式清理或映射后重新预览");
  return { mapping, rows: csv.rows.map(row => Object.fromEntries(indices.map(value => [value.field, row[value.index].trim()]))) };
}
export function importRowOperation(batchId: string, sourceHash: string, mappingHash: string, rowNumber: number, rowKey?: string): string {
  return "imp_" + createHash("sha256").update(JSON.stringify([batchId, sourceHash, mappingHash, rowNumber, rowKey ?? null])).digest("hex").slice(0, 32);
}
export function newCrmImportRows(batchId: string, sourceHash: string, mappingHash: string, cells: CrmImportCells[]): CrmImportStoredRow[] {
  const counts = new Map<string, number>();
  for (const cell of cells) if (cell.rowKey) counts.set(cell.rowKey, (counts.get(cell.rowKey) ?? 0) + 1);
  return cells.map((cell, index) => {
    const key = CrmImportRowKeySchema.safeParse(cell.rowKey), recordType = ["customer", "lead", "contact"].includes(cell.recordType ?? "")
      ? cell.recordType as "customer" | "lead" | "contact" : "invalid";
    const row: CrmImportStoredRow = { rowNumber: index + 1, rowKey: key.success ? key.data : undefined,
      operationId: importRowOperation(batchId, sourceHash, mappingHash, index + 1, key.success ? key.data : undefined),
      fingerprint: requestFingerprint({ batchId, sourceHash, mappingHash, rowNumber: index + 1, cells: cell }), recordType,
      state: "pending", dependencies: [], issues: [] };
    if (!key.success) row.issues.push({ code: "field_invalid", field: "rowKey", message: "行键须为 1～80 位字母、数字、下划线或连字符" });
    if (recordType === "invalid") row.issues.push({ code: "field_invalid", field: "recordType", message: "记录类型须为 lead、customer 或 contact" });
    if (cell.rowKey && (counts.get(cell.rowKey) ?? 0) > 1) row.issues.push({ code: "duplicate_key", field: "rowKey", message: "同批次行键重复，相关行均不执行" });
    return row;
  });
}
