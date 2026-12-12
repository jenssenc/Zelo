/** 审核和外发结果登记直接展示原申请快照；不以当前费用或配置改写原金额，不代替服务端审批。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { DataTableMoney, RecordFacts } from "@rental-os/platform-admin/ui";
import { InvoiceRequestSchema, type InvoiceRequest } from "../../src/invoices/contracts";
import { at, InvoiceStatus } from "./shared";

export function invoiceRequestReviewSource(input: unknown, scope: { tenantId: string; enterpriseId: string; requestId: string }) {
  const value = InvoiceRequestSchema.parse(input);
  if (value.tenantId !== scope.tenantId || value.enterpriseId !== scope.enterpriseId || value.id !== scope.requestId)
    throw new Error("请读取当前企业的准确原开票申请后办理");
  return value;
}
const invoiceTypes = { digital_special: "数字化电子专用发票", digital_ordinary: "数字化电子普通发票", other_legal: "其他合法票种" };
const taxTreatments = { standard: "普通计税", exempt: "免税", external_only: "外部核实" };
const money = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
export function InvoiceRequestReview({ value }: { value: InvoiceRequest }) {
  return <>
    <ListSection title="本次办理的原申请">
      <RecordFacts items={[
        { key: "id", label: "申请编号／修订", value: `${value.id} / ${value.revision}` },
        { key: "state", label: "原申请状态", value: <InvoiceStatus state={value.state} /> },
        { key: "colour", label: "申请类型", value: value.colour === "blue" ? "开具蓝票" : value.purpose === "correction" ? "隔离原票红字更正" : "原蓝票红冲" },
        { key: "type", label: "原票种", value: invoiceTypes[value.header.invoiceType] },
        { key: "channel", label: "原开票渠道", value: value.header.channel },
        { key: "merge", label: "原合并条件", value: value.header.mergeBasis, wide: true },
        { key: "net", label: "申请未税额", value: money(value.amounts.net) },
        { key: "tax", label: "申请税额", value: money(value.amounts.tax) },
        { key: "gross", label: "申请价税合计", value: money(value.amounts.gross) },
        { key: "evidence", label: "申请原依据", value: value.evidence, wide: true },
        ...(value.header.agencyEvidence ? [{ key: "agency", label: "原代理关系依据", value: value.header.agencyEvidence, wide: true }] : [])
      ]} />
    </ListSection>
    {(["seller", "buyer"] as const).map(kind => <ListSection key={kind} title={kind === "seller" ? "原销售方抬头" : "原购买方抬头"}>
      <RecordFacts items={[
        { key: "name", label: "原名称", value: value.header[kind].legalName },
        { key: "taxId", label: "原税务识别号", value: value.header[kind].taxId ?? "原申请未记录" },
        { key: "identity", label: "原税务身份", value: value.header[kind].taxpayerIdentity },
        { key: "address", label: "原地址及电话", value: value.header[kind].addressAndPhone || "原申请未记录", wide: true },
        { key: "bank", label: "原开户行及账户", value: value.header[kind].bankDetails || "原申请未记录", wide: true }
      ]} />
    </ListSection>)}
    <ListSection title="原申请逐行价税">
      <Table rowKey={(_, index) => String(index)} pagination={false} dataSource={value.lines} columns={[
        { title: "原费用", dataIndex: "chargeId" },
        { title: "服务", key: "service", render: (_, row) => row.basis?.serviceName ?? row.rawOriginal?.line.serviceName ?? "原依据未记录" },
        { title: "原依据数量", key: "quantity", render: (_, row) => {
          const original = row.basis ?? row.rawOriginal?.line;
          return original ? `${original.quantity} ${original.unit}` : "原依据未记录";
        } },
        { title: "税目及税率", key: "tax", render: (_, row) => {
          const tax = row.basis?.tax ?? row.rawOriginal?.line.tax;
          return tax ? `${tax.category} · ${taxTreatments[tax.treatment]}${tax.rate === null ? "" : ` · 税率小数 ${tax.rate}`}` : "原依据未记录";
        } },
        { title: "未税额", key: "net", render: (_, row) => money(row.amounts.net) },
        { title: "税额", key: "tax-amount", render: (_, row) => money(row.amounts.tax) },
        { title: "含税额", key: "gross", render: (_, row) => money(row.amounts.gross) },
        { title: "原蓝票关联", key: "original", render: (_, row) => row.originalAllocationId ?? (row.rawOriginal
          ? `${row.rawOriginal.documentId} / ${row.rawOriginal.line.lineId}` : value.colour === "red" ? "原申请未记录" : "不适用") }
      ]} />
    </ListSection>
    <ListSection title="原办理与红字确认依据">
      <RecordFacts items={[
        { key: "operation", label: "原外发操作号", value: value.externalOperationId ?? "尚未登记外发" },
        { key: "reference", label: "原官方受理或结果引用", value: value.externalReference ?? "原申请尚无引用" },
        { key: "result", label: value.state === "returned" ? "原退回说明" : "原办理说明", value: value.resultEvidence ?? "尚无办理说明", wide: true },
        { key: "updated", label: "原修订时间", value: at(value.updatedAt) },
        ...(value.redConfirmation ? [
          { key: "required", label: "原渠道确认要求", value: value.redConfirmation.required ? "要求对方确认" : "不要求对方确认" },
          { key: "red-state", label: "原红字确认状态", value: value.redConfirmation.state === "confirmed" ? "已取得确认" : value.redConfirmation.state === "pending" ? "待对方确认" : "不要求确认" },
          { key: "deadline", label: "原确认期限", value: value.redConfirmation.deadline ? at(value.redConfirmation.deadline) : "原记录未给期限" },
          { key: "red-evidence", label: "原红字确认依据", value: value.redConfirmation.evidence, wide: true }
        ] : [])
      ]} />
      <Alert type="info" title="核对原申请后再填写本次办理结果"
        description="以上为当前读取的原申请快照。实际外票另行登记并匹配；待核结果继续使用原外发号及占用。" />
    </ListSection>
  </>;
}
