/** 一行对应原票一行明细，同票汇成完整登记；不推算税额、不补纳税身份或附件摘要。 */
import { parseCsv } from "@rental-os/platform-admin/source/components/ui/data-table/listTransfer";
export const invoiceImportColumns = {
  identityNumber: "票据号码", direction: "收销方向", colour: "蓝红类型", counterpartyId: "往来主体编号", requestId: "原申请编号",
  invoiceType: "票据类型", channel: "原开具渠道", issuedAt: "开具时间", mergeBasis: "合并依据", agencyEvidence: "代理核实依据",
  sellerName: "销售方名称", sellerKind: "销售方类型", sellerTaxId: "销售方税号", sellerTaxpayer: "销售方纳税身份", sellerContact: "销售方地址电话", sellerBank: "销售方开户信息",
  buyerName: "购买方名称", buyerKind: "购买方类型", buyerTaxId: "购买方税号", buyerTaxpayer: "购买方纳税身份", buyerContact: "购买方地址电话", buyerBank: "购买方开户信息",
  currency: "币种", totalNet: "整票未税", totalTax: "整票税额", totalGross: "整票含税", affectedChargeIds: "原费用编号", attachmentNames: "原票文件名", evidence: "核对依据",
  lineId: "原票行号", serviceName: "项目名称", unit: "单位", quantity: "数量", taxCategory: "税目", taxTreatment: "税务处理", rate: "税率", rounding: "舍入方式",
  net: "行未税", tax: "行税额", gross: "行含税", originalDocumentId: "原蓝票记录编号", originalLineId: "原蓝票行号"
} as const;
export const invoiceImportTemplate = () => [Object.values(invoiceImportColumns)];
export interface ImportedInvoice { row: Record<string, unknown>; attachmentNames: string[]; sourceLines: number[]; error?: string }
const nullable = (value: string) => value || null;
const split = (value: string) => value.split(/[;；]/).map(item => item.trim()).filter(Boolean);
const valueOf = (value: string, options: Record<string, string>) => options[value] ?? value;
export function parseInvoiceImportCsv(content: string): ImportedInvoice[] {
  if (content.length > 1048576) throw new Error("票据明细文件不能超过1MB");
  const [header, ...lines] = parseCsv(content.replace(/^\ufeff/, ""));
  const keys = header?.map(label => Object.keys(invoiceImportColumns).find(key => key === label.trim() || invoiceImportColumns[key as keyof typeof invoiceImportColumns] === label.trim()));
  if (!keys || keys.length !== Object.keys(invoiceImportColumns).length || keys.some(key => !key) || new Set(keys).size !== keys.length)
    throw new Error("请使用真实票据CSV模板；整票金额、身份及附件不可省略列");
  if (!lines.length || lines.length > 500) throw new Error("文件须为1至500行票据明细");
  const groups = new Map<string, ImportedInvoice>(), result: ImportedInvoice[] = [];
  for (const [index, cells] of lines.entries()) {
    if (cells.length !== keys.length) { result.push({ row: { invalidColumns: true }, attachmentNames: [], sourceLines: [index + 2], error: "列数与模板不符" }); continue; }
    const v = Object.fromEntries(keys.map((key, i) => [key!, cells[i].trim()]));
    const party = (prefix: string) => ({ kind: valueOf(v[`${prefix}Kind`], { 企业: "organization", 个人: "individual" }), legalName: v[`${prefix}Name`],
      taxId: nullable(v[`${prefix}TaxId`]), taxpayerIdentity: v[`${prefix}Taxpayer`], addressAndPhone: v[`${prefix}Contact`], bankDetails: v[`${prefix}Bank`] });
    const common = { identityNumber: v.identityNumber, direction: valueOf(v.direction, { 销项: "outgoing", 来票: "incoming" }),
      colour: valueOf(v.colour, { 蓝票: "blue", 红票: "red" }), counterpartyId: v.counterpartyId, requestId: nullable(v.requestId),
      header: { seller: party("seller"), buyer: party("buyer"), currency: v.currency, invoiceType: valueOf(v.invoiceType, { 数电专票: "digital_special", 数电普票: "digital_ordinary", 其他合法票据: "other_legal" }),
        channel: v.channel, mergeBasis: v.mergeBasis, agencyEvidence: nullable(v.agencyEvidence) }, issuedAt: v.issuedAt,
      amounts: { net: v.totalNet, tax: v.totalTax, gross: v.totalGross }, affectedChargeIds: split(v.affectedChargeIds), evidence: v.evidence };
    const line = { lineId: v.lineId, serviceName: v.serviceName, unit: v.unit, quantity: v.quantity,
      tax: { category: v.taxCategory, treatment: valueOf(v.taxTreatment, { 标准: "standard", 免税: "exempt", 外部原票: "external_only" }), rate: nullable(v.rate),
        rounding: valueOf(v.rounding, { 四舍五入: "half_up", 银行家舍入: "half_even", 向上: "up", 向下: "down" }) },
      amounts: { net: v.net, tax: v.tax, gross: v.gross }, originalDocumentId: nullable(v.originalDocumentId), originalLineId: nullable(v.originalLineId) };
    const names = split(v.attachmentNames), key = JSON.stringify([common.header.invoiceType, v.channel, v.sellerTaxId, v.identityNumber]);
    const previous = groups.get(key);
    if (previous) {
      const { lines: _lines, attachments: _attachments, ...old } = previous.row;
      if (JSON.stringify(old) !== JSON.stringify(common) || JSON.stringify(previous.attachmentNames) !== JSON.stringify(names)) previous.error = "同票各行的整票资料或附件不一致";
      (previous.row.lines as unknown[]).push(line); previous.sourceLines.push(index + 2);
    } else {
      const item = { row: { ...common, lines: [line], attachments: [] }, attachmentNames: names, sourceLines: [index + 2] };
      groups.set(key, item); result.push(item);
    }
  }
  if (result.length > 200) throw new Error("一次最多导入200张票据");
  return result;
}
