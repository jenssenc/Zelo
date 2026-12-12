/** 银行模板只解析原文和精确金额；原业务、重复来源及保存资格由服务端预检。 */
import { z } from "zod";
import { parseCsv } from "@rental-os/platform-admin/source/components/ui/data-table/listTransfer";
const columns = { sourceReference: "银行原流水号", amount: "金额（元）", occurredAt: "发生时间（含时区）", actualPayer: "实际付款人", actualPayee: "实际收款人", voucherEvidence: "凭证核对依据" };
export const movementImportTemplate = () => [Object.values(columns)];
export function parseMovementImportCsv(content: string): Record<string, unknown>[] {
  if (content.length > 1048576) throw new Error("银行凭证文件不能超过1MB");
  const [header, ...rows] = parseCsv(content.replace(/^\ufeff/, ""));
  const keys = header?.map(label => Object.keys(columns).find(key => columns[key as keyof typeof columns] === label.trim() || key === label.trim()));
  if (!keys || keys.length !== 6 || keys.some(key => !key) || new Set(keys).size !== keys.length) throw new Error("请使用银行凭证模板的六列，不要改动表头");
  if (!rows.length || rows.length > 500) throw new Error("银行凭证须为1至500行");
  return rows.map(row => {
    if (row.length !== keys.length) return { invalidColumns: true };
    const fields: Record<string, unknown> = Object.fromEntries(keys.map((key, index) => [key!, row[index].trim()]));
    const amount = fields.amount as string;
    fields.amount = /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(amount) ? `${amount.split(".")[0]}.${(amount.split(".")[1] ?? "").padEnd(2, "0")}` : amount;
    const time = z.string().datetime({ offset: true }).safeParse(fields.occurredAt);
    if (time.success) fields.occurredAt = new Date(time.data).toISOString();
    return fields;
  });
}
