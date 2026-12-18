/** 费用CSV只承载原来源引用，不接受金额、税率或当前配置替换历史计价。 */
import { parseCsv } from "@rental-os/platform-admin/source/components/ui/data-table/listTransfer";
export const feeSourceLabels = { order: "订单", service: "独立服务", commission: "采购委托", job: "作业", claim: "索赔" };
const columns = { kind: "来源类型", id: "来源业务编号", lineId: "来源费用行编号", evidence: "核对依据" };
export const chargeImportTemplate = () => [Object.values(columns)];
export function parseChargeImportCsv(content: string): Record<string, unknown>[] {
  if (content.length > 1048576) throw new Error("费用来源文件不能超过1MB");
  const [header, ...rows] = parseCsv(content.replace(/^\ufeff/, "")), keys = header?.map(label => Object.keys(columns).find(key => key === label.trim() || columns[key as keyof typeof columns] === label.trim()));
  if (!keys || keys.length !== 4 || keys.some(key => !key) || new Set(keys).size !== keys.length) throw new Error("请使用费用来源模板的四列，金额由原业务读取");
  if (!rows.length || rows.length > 500) throw new Error("费用来源须为1至500行");
  return rows.map(row => {
    if (row.length !== keys.length) return { invalidColumns: true };
    const fields = Object.fromEntries(keys.map((key, index) => [key!, row[index].trim()]));
    const kind = Object.keys(feeSourceLabels).find(key => key === fields.kind || feeSourceLabels[key as keyof typeof feeSourceLabels] === fields.kind) ?? fields.kind;
    return { source: { kind, id: fields.id, lineId: fields.lineId }, evidence: fields.evidence };
  });
}
